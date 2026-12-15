# Design: R3b — Despacho en servidor

## Technical Approach

Four SECURITY DEFINER RPCs become the only write path that Despacho uses. They follow R2b's `assign_order_seller` pattern line by line: `assert_internal_user()` + `has_permission` → 42501, a `FOR UPDATE` lock before reading status, a fixed `search_path`, and grants only to `authenticated`. The migration does not change `orders` (no DDL, policies or triggers). The existing triggers keep doing their jobs: `on_order_cancelled` restores stock and `tr_audit_orders` writes the audit log. The front swaps `.update()` for `.rpc()` and sends every SQLSTATE through one mapper. The panel gets an editable Despachador select.
Migration: `supabase/migrations/20261225090000_despacho_rpcs.sql` (the latest one today is `20261224090000`).

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| Gates | start/confirm `has_permission('despacho','edit')`; cancel `('despacho','delete')`; assign `('pedidos','approve')` | `despacho.view` / role names | `view` is not `edit`. The seed already gives this split (despachador delete=false). Assign follows R2b, so a despachador cannot reassign |
| Single-order shape | `RETURNS text` (order_number); errors raised | jsonb | Same contract as `approve_web_order`; the whole call fails |
| Assign shape | `uuid[]` 1..100 → `jsonb [{id,ok,code,order_number}]`, one sub-block per order | single id | Reuses the R2b pattern and tests. The panel sends 1 id |
| Unassign | `p_dispatcher_id NULL` allowed **only for Approved**; In Preparation + NULL → per-order WA001 | always / never | An order in preparation must have someone responsible |
| Dispatcher validation | Checked once per call, when non-NULL: same tenant, `coalesce(is_active,true)`, `role && ARRAY['despachador','admin','supervisor']::text[]` → else **WA006** (reused) | new WA007 | Same meaning as in R2b ("target user invalid"). The front maps it by context |
| `handled_by` on start | `COALESCE(handled_by, auth.uid())` | overwrite | Keeps the assigned dispatcher (P1) |
| Timestamps | `shipped_at = now()`, `delivered_at = now()` | client clock | Server time. `now()` is the transaction time, so tests can compare exactly |
| `web_order_op` mark | Not used | set it | Only Approved/In Prep are touched. Web Pending raises WA001 **before** any UPDATE. The catalog check forbids the mark |
| Cancel stock | RPC never mentions `products`; trigger restores once | RPC restores | Avoids counting twice; Cancelled→Cancelled does not fire the trigger |
| Error mapper | `toDispatchError(err)`: WA001→`DispatchStaleError`, 42501→forbidden, WA004→notFound, WA006→invalidDispatcher, other→generic | reuse `toWebOrderError` | Dispatch needs its own copy text. `instanceof DispatchStaleError` keeps working |
| Panel assign UX | Not optimistic: select disabled + pending value while the RPC runs; ok → toast + `await board.refetch()`; failure → reverts to `order.handled_by` | optimistic / ConfirmModal | Reversible, low-risk action. The server is the source of truth |
| Per-order failures | Toast from `result[0].code`. `OrderFailureList` is **not** reused | modal | Single order in the panel; the list fits bulk work only |
| `startPreparation(orderId)` | Drop the `userId` argument; update its 3 callers | keep it unused | Misleading API; the server derives the caller |

## SQL Contract (outline)

All four: `LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp`, `#variable_conflict use_column`, `v_tenant := public.assert_internal_user();`, a permission check → `RAISE … USING ERRCODE='42501'`, then
`REVOKE ALL … FROM PUBLIC, anon, authenticated, service_role; GRANT EXECUTE … TO authenticated;`.

```
start_order_preparation(p_order_id uuid) RETURNS text
  SELECT order_number,status INTO v FROM orders WHERE id=p_order_id AND tenant_id=v_tenant FOR UPDATE;
  NOT FOUND → WA004 ; status<>'Approved' → WA001
  UPDATE public.orders SET status='In Preparation', handled_by=COALESCE(handled_by, auth.uid()), shipped_at=now()
   WHERE id=p_order_id AND tenant_id=v_tenant AND status='Approved'; ROW_COUNT<>1 → WA001
confirm_order_delivery(p_order_id uuid) RETURNS text   -- 'In Preparation' → 'Delivered', delivered_at=now()
cancel_dispatch_order(p_order_id uuid) RETURNS text    -- status IN ('Approved','In Preparation') → 'Cancelled'
assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid) RETURNS jsonb
  ids NULL/0/>100/any NULL → 22023 ; p_dispatcher_id NOT NULL AND invalid → WA006
  v_ids := array_agg(DISTINCT x ORDER BY x); PERFORM … WHERE id=ANY(v_ids) AND tenant_id=v_tenant ORDER BY o.id FOR UPDATE;
  FOREACH id: BEGIN  not found→WA004 | status∉{Approved,In Preparation}→WA001
                     | NULL target AND status='In Preparation'→WA001 | same handled_by→ok (no UPDATE)
                     | UPDATE public.orders SET handled_by = p_dispatcher_id WHERE … AND status IN (...)
              EXCEPTION WHEN OTHERS THEN v_code:=SQLSTATE; END
```

Header comment: codes, lock_timeout, rollback path, a note that a raw `code` may fall outside the documented set (→ generic), and a note that direct-UPDATE bypass is still open (guard trigger planned for a later change).

## Self-verification

`BEGIN; SET LOCAL lock_timeout='3s';` … `COMMIT;`. Messages are prefixed `R3B VERIFY FAIL`.

**A — catalog (always strict):**
- Each of the 4 exists exactly once, with the exact `pg_get_function_arguments`/`result`, `prosecdef`, and `proconfig` search_path.
- Privileges: authenticated yes; anon, service_role and PUBLIC no (`aclexplode`).
- `prosrc` contains `assert_internal_user()` and the exact `has_permission('<res>', '<act>')` with 42501.
- `FOR UPDATE` comes before `UPDATE public.orders`. Exactly one `UPDATE public.`. No `products`, no `web_order_op`, no `*_metadata`.
- Start contains `COALESCE(handled_by, auth.uid())` and `shipped_at = now()`. Confirm contains `delivered_at = now()`.
- Assign has `ORDER BY o.id\s+FOR UPDATE`, `EXCEPTION WHEN OTHERS`, the role regex and `is_active`, and the codes 22023/WA006/WA004/WA001.
- Environment: `on_order_cancelled` and `aa_guard_pedido_web_orders` are enabled, and `orders_seller_required_chk` exists.

**B — behavior** (`DO`, inner `BEGIN … RAISE 'ZZ001' … EXCEPTION WHEN SQLSTATE 'ZZ001'`, so everything rolls back):
- Helpers: copied from R2b (`zz_try`, `zz_q`, `zz_chk`, `zz_ex`, `zz_json`, `zz_st`). Impersonation: `set_config('request.jwt.claims', {sub, role:'authenticated', app_metadata:{tenant_id, roles}}, true)` + `SET LOCAL ROLE authenticated|anon`.
- Setup: `UPDATE tenants SET store_enabled=false`, then tenants tA/tB.
- **The only guarded step** is the `auth.users` insert. On `insufficient_privilege` it sets `v_err` and NOTICE `R3B VERIFY: bloque de comportamiento OMITIDO … Motivo: %` after the sub-block. Any other fixture error fails the deploy.

Users:
- uAdm admin A
- uSup supervisor A
- uDes despachador A
- uDe2 despachador A
- uVen vendedor A
- uIna despachador A (inactive)
- uAdB admin B
- uCus without a profile

`permission_matrix` (upsert, values as in the seed):
- `despacho`: admin/supervisor all true; despachador view/create/edit/export/approve true, delete false; vendedor all false.
- `pedidos`: as in R2b.
- tB admin has both resources.

Product p1 (tA, stock 10).

Fixture orders. Every one except oW has `seller_id = uVen` and origin `interno`, which satisfies `orders_seller_required_chk`:

| Var | Status | handled_by | Note |
|---|---|---|---|
| oA1 | Approved | NULL | start by uDes → handled_by=uDes |
| oA2 | Approved | uDe2 | start by uSup → stays uDe2 (COALESCE) |
| oP1 | In Preparation | uDes | confirm |
| oA3 | Approved | NULL | +item qty 3 (insert trigger deducts: 10→7); cancel → 10; 2nd cancel WA001, still 10 |
| oP2 | In Preparation | uDes | +item qty 2 (no deduction); cancel → +2 (relative delta) |
| oS1 / oS2 | Approved / In Preparation | NULL / uDes | assign / reassign / unassign matrix |
| oDr, oDe, oCa | Draft / Delivered / Cancelled | — | WA001 for all 4 RPCs |
| oW | Pending, origin `web` | — | `seller_id NULL` (allowed by CHECK); WA001, row snapshot unchanged (no WA005) |
| oB | Approved (tB) | — | `seller_id uAdB`; WA004 from A |

Cases:
- 42501: anon, store customer, vendedor (start/assign), despachador cancel + assign, inactive user.
- Timestamps: pre-set `shipped_at/delivered_at='2000-01-01'`, then assert `= now()`.
- WA001/WA004 matrices, 22023 ×4, WA006 (vendedor, inactive, other tenant, nonexistent, store customer).
- Idempotent same-dispatcher, dedup 100 ids, partial batch, unassign Approved ok, unassign In Prep WA001.
- Audit row exists for one transition (`audit_log` count >0, if the table exists).

## Rollback

`supabase/rollback/20261225090000_despacho_rpcs.down.sql`: `BEGIN; SET LOCAL lock_timeout='3s'; DROP FUNCTION IF EXISTS` the 4 signatures; `COMMIT`. There are no previous objects to restore. Header OJO: applying it by hand leaves the `schema_migrations` row behind, so prefer a forward migration. Revert the front first, or a 42883 shows up.

## Front Data Flow

```
Panel select ─onAssign(order,id|null)─▶ useDispatchActions.handleAssignDispatcher ─▶ orderService.assignDispatcher([id],d)
   ─rpc─▶ assign_order_dispatcher ─▶ result[0] ok? toast+await refetch : code→toast (WA001 → stale+await onStale)
Confirm(start/deliver/cancel) ─▶ handle* ─▶ service.rpc ─error─▶ toDispatchError ─▶ stale: toast+await onStale | i18nKey toast
```

- **Service**: `startPreparation(orderId)`, `completeDelivery`, `cancelDispatchOrder` call `rpc` (`p_order_id`). Add `assignDispatcher(orderIds, dispatcherId|null): Promise<AssignResultItem[]>`, which reuses the `AssignResultItem` type. `DispatchError {kind, i18nKey}`; `DispatchStaleError extends DispatchError` (kind `stale`).
- **useDispatchActions**: `onStale?: () => void | Promise<void>` is **awaited** inside `run`. Non-stale `DispatchError` → `t(err.i18nKey)`. Add `handleAssignDispatcher`.
- **Permissions**: `useOrderApproval` adds `canDispatchEdit` (`despacho.can_edit`) and `canDispatchCancel` (`despacho.can_delete`). Dashboard: `canDispatch = canDispatchEdit`, `canCancel = canDispatchCancel` (drop `getUserRoles`), `canAssign = canApprove`. `orderRowActions` ctx gets `canDispatchEdit` for `startPreparation`; `viewDispatch` stays on `canDispatch` (view).
- **Panel**: new props `canAssign`, `dispatcherOptions`, `isAssigning`, `onAssignDispatcher`. The select appears only when `canAssign && status ∈ {Approved, In Preparation}`. "Sin despachador" is offered only for Approved. A current dispatcher who is missing from the options (inactive) is shown as a disabled option. Everyone else gets today's read-only text.
- **OrderListView**: uses `useDispatchActions({ onStale: refreshAll })` instead of calling the service directly. No more raw `err.message`.
- **OrderDetailView**: passes `onStale: fetchOrderData`, plus the new signature. Its cancel goes through the generic `useOrderActions.handleCancelOrder` (out of scope; the exploration was wrong about this).
- **S2**: `getDispatchOrder` gets `.in('status',[Approved, In Preparation, Delivered, Cancelled])`.
- **S4**: `parseDispatchParams` swaps `desde`/`hasta` when `desde > hasta`. This is a pure function; the toolbar keeps its `min`/`max`.
- **S3 (included, one line)**: the realtime handler ignores `payload.new.tenant_id !== tenantId`.
- **S5 (optional, last)**: `useDispatchSelectedOrder` keeps the last order for the same `pedido` while `!boardReady`.
- **i18n (es + real en)**: `dispatch.errors.{forbidden,notFound,invalidDispatcher,assign}`, `dispatch.success_assigned`, `dispatch.success_unassigned`, `dispatch.panel.assignLabel`. `dispatch.errors.stale` becomes neutral wording ("…Se actualizaron los datos.").

## File Changes

| File | Action |
|---|---|
| `supabase/migrations/20261225090000_despacho_rpcs.sql` | Create |
| `supabase/rollback/20261225090000_despacho_rpcs.down.sql` | Create |
| `src/services/orderService.ts` (+`orderService.dispatch.test.ts` rewritten for `rpc`) | Modify |
| `src/hooks/useCanApproveOrders.ts` (+test) | Modify: `canDispatchEdit`, `canDispatchCancel` |
| `src/ui/features/dispatch/{useDispatchActions,DispatcherDashboard,dispatchParams,useDispatchSelectedOrder}.ts(x)` (+tests) | Modify |
| `src/ui/features/dispatch/panel/DispatchPanel.tsx` (+test) | Modify: dispatcher select |
| `src/ui/features/orders/{OrderListView,OrderDetailView}.tsx`, `list/orderRowActions.ts` (+tests) | Modify |
| `public/locales/{es,en}/common.json` | Modify |

## Testing Strategy (Strict TDD)

| Layer | What | How |
|---|---|---|
| SQL | Catalog plus the behavior suite above | The self-verifying migration. **Independent blind review of SQL + rollback before push** (as in R2b). No local Postgres run is assumed |
| Service | rpc name/args, WA001→stale, 42501/WA004/WA006/unknown mapping, assign result mapping, S2 `.in` | Mocked `supabase.rpc` chain, written red first |
| Pure | S4 swap, row-action gating with `canDispatchEdit` | Vitest tables |
| Hooks | Awaited onStale ordering, i18nKey toast, assign ok/WA001/WA004 | `renderHook` |
| Integration | Panel select visibility × perms × status, NULL option only for Approved, disabled while assigning, refetch; OrderListView stale toast + refresh; realtime tenant guard | RTL with mocked react-i18next |

## Migration / Rollout

1. **Pre-deploy (read-only, in the SQL editor):**
   ```sql
   SELECT tenant_id, role_name, resource, can_view, can_edit, can_delete, can_approve
   FROM permission_matrix
   WHERE resource IN ('despacho','pedidos') AND role_name IN ('admin','supervisor','despachador')
   ORDER BY 1,2,3;
   ```
   Expected: despachador `despacho.can_edit`; admin/supervisor `despacho.can_edit/can_delete`, `pedidos.can_approve`. If it differs, stop and let the user choose a data fix or a gate change.
2. Batches: SQL + rollback → blind review → service → UI. Push the migration and the front together; the old front still works against the new DB, because the RPCs are additive.
3. **Post-deploy:**
   - The log has no unexpected `OMITIDO`.
   - `SELECT proname FROM pg_proc WHERE proname IN (…4…)`, plus `has_function_privilege('anon'|'authenticated', …)`.
   - Smoke test: Preparar, Entregar, Cancelar (stock restored once), Asignar/Quitar.

## Open Questions

None blocking. Accepted risk: direct PostgREST UPDATE still bypasses the RPCs until the column-guard change.
