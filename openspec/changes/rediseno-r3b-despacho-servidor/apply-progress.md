# Apply Progress: rediseno-r3b-despacho-servidor

**Mode**: Strict TDD, adapted for SQL. There is no local Postgres runner. The "tests" are the self-verifying DO blocks inside the migration (catalog A + behavior B). They were designed against the spec scenarios before the function bodies, then statically reviewed. GREEN has never been executed. The first real run is the auto-apply on push to main, in a single transaction, so any failure rolls everything back.

## Batch 1 — SQL migration + rollback: 1.1–1.5 COMPLETE (1.6 blind review, 1.7 fixes pending)

- [x] 1.1 `supabase/migrations/20261225090000_despacho_rpcs.sql`: 4 RPCs, all with DEFINER, `search_path = public, pg_temp`, `#variable_conflict use_column`, and `assert_internal_user()` followed by `has_permission` (42501). Each locks with `FOR UPDATE` before reading status and runs one `UPDATE public.orders`. REVOKE from PUBLIC/anon/authenticated/service_role; GRANT EXECUTE to authenticated. The file sets `SET LOCAL lock_timeout = '3s'`. The header documents the codes, the rollback, and that the direct-UPDATE bypass is still open.
- [x] 1.2 Catalog block `$verify_catalog$` (strict, `R3B VERIFY FAIL`)
- [x] 1.3 Behavior block `$verify_behavior$` (ZZ001 sentinel; only the `auth.users` insert is guarded)
- [x] 1.4 `supabase/rollback/20261225090000_despacho_rpcs.down.sql`: BEGIN, lock_timeout 3s, 4× `DROP FUNCTION IF EXISTS`, a `$down_verify$` block, COMMIT. The header OJO note covers the schema_migrations row and reverting the front first (else 42883).
- [x] 1.5 Static self-review (below)
- [x] 1.6 Independent blind review (orchestrator): SHIP with MINOR findings
- [x] 1.7 Fix review findings (M1–M8, see below)

## Files

| File | Action |
|---|---|
| `supabase/migrations/20261225090000_despacho_rpcs.sql` | Created (sorts after `20261224090000`) |
| `supabase/rollback/20261225090000_despacho_rpcs.down.sql` | Created |

## RPC summary

| RPC | Gate | Accepts | Writes | Returns |
|---|---|---|---|---|
| `start_order_preparation(uuid)` | `despacho.edit` | Approved | status=In Preparation, `handled_by = COALESCE(handled_by, auth.uid())`, `shipped_at = now()` | text order_number |
| `confirm_order_delivery(uuid)` | `despacho.edit` | In Preparation | status=Delivered, `delivered_at = now()` | text |
| `cancel_dispatch_order(uuid)` | `despacho.delete` | Approved, In Preparation | status=Cancelled (stock restored by the `on_order_cancelled` trigger) | text |
| `assign_order_dispatcher(uuid[], uuid)` | `pedidos.approve` | per order: Approved / In Prep; NULL target only on Approved | handled_by only | jsonb `[{id,ok,code,order_number}]` |

Error order (single-order RPCs): 42501 (assert/permission) → lock → WA004 (not found / other tenant) → WA001 (state) → UPDATE with a guarded WHERE and `ROW_COUNT <> 1` → WA001.
Error order (assign): 42501 → 22023 (NULL / empty / >100 / NULL element) → WA006 (once, only when target non-NULL) → dedup + `ORDER BY o.id FOR UPDATE` → a per-order sub-block that returns WA004 / WA001 / ok-no-op (same dispatcher) / UPDATE, with `EXCEPTION WHEN OTHERS` → raw SQLSTATE.

## TDD Cycle Evidence (SQL-adapted)

| Task | RED (assertion designed first) | GREEN | REFACTOR / review |
|---|---|---|---|
| 1.1–1.2 | Catalog checks per function: signature/result, prosecdef, exact search_path regex, privileges (has_function_privilege + aclexplode PUBLIC), the order assert → has_permission → FOR UPDATE → UPDATE, exactly one UPDATE…SET statement on public.orders, no `products`/`web_order_op`/`_metadata`. Specific checks: COALESCE/shipped_at, delivered_at only, cancel touches only status, assign lock/regex/role/is_active/NULL-only-Approved, env triggers + CHECK. Against a DB without the functions all fail (`to_regprocedure` NULL → FAIL) | 4 functions written | Replaced a fragile "single UPDATE" regex with `\mupdate\s+(schema.)?table\s+set\M` = 1. `v_seen = 4` guard against an empty VALUES loop |
| 1.3 | Behavior cases P/B/D/T/E/S/C/K/A/L/AU written to the spec scenarios; they fail on a missing function (42883 ≠ expected) or on wrong semantics | same | Added an outer `WHEN OTHERS` → `R3B VERIFY FAIL (fixtures / ejecucion)` so non-sentinel errors are loud and labeled |
| 1.4 | `$down_verify$` asserts all 4 `to_regprocedure` are NULL | DROPs written | — |

## Spec scenario → assertion mapping (order-dispatch-transitions)

| Spec scenario | Assertions |
|---|---|
| Common: Anonymous caller | Catalog: `has_function_privilege('anon')=false`, PUBLIC aclexplode=0 (×4). Behavior P1 (anon ×4 RPCs → 42501) |
| Common: Cross-tenant order | T1 (start/confirm/cancel on oB → WA004), T3 (admin B starts an A order → WA004), T4 (snapshot of all fixtures unchanged), L3 (assign) |
| Common: Unknown order | T2 (start/confirm/cancel random id → WA004), L4 (assign) |
| Common: assert_internal_user / FOR UPDATE / no products | Catalog order + prosrc checks; P2 (store customer → 42501), P5 (inactive → 42501); E7/S7/C4/L7 stock unchanged |
| Start: Unassigned order | S1 (returns order_number), S2 (In Prep, handled_by=uDes, shipped_at=now() vs pre-set 2000-01-01) |
| Start: Assigned dispatcher preserved | S3 + S4 (supervisor starts oA2 assigned to uDe2 → stays uDe2, shipped_at=now()) |
| Start: Concurrent start | S5/S6 sequential second start → WA001, handled_by unchanged. The real race is covered by the catalog (FOR UPDATE before the status read; `status='Approved'` in UPDATE WHERE + ROW_COUNT). True concurrency cannot be exercised in one session |
| Start: Wrong state | E1 (Draft/Delivered/Cancelled/In Prep/web Pending → WA001) + E5 snapshot |
| Start: Permission denied | P3 vendedor (no despacho.edit) → 42501, P6 snapshot |
| Confirm: Deliver | C1 (returns number), C2 (Delivered, delivered_at=now(), handled_by & shipped_at untouched) |
| Confirm: Deliver from Approved | E2 confirm oS1 (Approved) → WA001 |
| Confirm: Double confirm | C3 sequential → WA001 (same caveat as concurrent start) |
| Cancel: Cancel restores stock | F0 (10→7 by insert trigger), K1/K2 (oA3 cancelled, stock exactly 10), K5/K6 (oP2 In Prep: +2 exactly, relative delta) |
| Cancel: Already cancelled | K3/K4 (2nd cancel WA001, stock still 10), K7/K8 (Delivered → WA001, stock unchanged), E3 (Draft/Delivered/Cancelled/web Pending) |
| Cancel: Despachador cannot cancel | P4 despachador cancel → 42501 |
| Assign: Assign | A1/A2/A3 (ok, handled_by=D, still Approved, result shape + order_number) |
| Assign: Reassign in preparation | A6/A7 |
| Assign: Unassign in Approved | A10/A11 |
| Assign: Unassign in preparation rejected | A8/A9 |
| Assign: Invalid dispatcher | D1 vendedor, D2 inactive, D3 other tenant, D4 nonexistent, D5 store customer → WA006; D6 snapshot (no order changes) |
| Assign: Partial bulk | L1–L6 (Approved ok, Delivered WA001, other tenant WA004, nonexistent WA004; WA004 entries have null order_number; only the Approved one changed) |
| Assign: Limits and permission | B1–B4 (NULL, empty, 101, NULL element → 22023); P3/P4 (vendedor, despachador → 42501) |
| Assign: Idempotent | A4/A5 (ok; row snapshot identical; audit_log row count unchanged when audit is active, which proves no UPDATE ran) |
| Scope: Catalog check | Catalog block A entirely (exists once, DEFINER, authenticated yes / anon no) |
| Scope: Generic cancel untouched | Not a DB assertion: no trigger/policy/table DDL in the migration (only CREATE OR REPLACE FUNCTION + GRANT/REVOKE). Frontend scope |
| (design) web Pending untouched | E1–E4 on oW → WA001; E6 oW snapshot identical, still Pending/web/seller NULL (WA005 never reached) |
| (design) audit row | AU1 audit_log has an UPDATE row for oA1 by uDes with new status In Preparation (only if `tr_audit_orders` is enabled; otherwise NOTICE) |

## Static self-review (1.5)

- Signatures are identical across migration CREATE / REVOKE / GRANT, the catalog VALUES, the rollback DROP and `$down_verify$`, and the design: `start_order_preparation(uuid)`, `confirm_order_delivery(uuid)`, `cancel_dispatch_order(uuid)`, `assign_order_dispatcher(uuid[], uuid)`.
- Dollar quotes are balanced: `$$` ×8 (4 functions), `$zz$` ×14 (7 helpers), `$verify_catalog$` ×2, `$verify_behavior$` ×2. One `BEGIN;`/`COMMIT;` per file.
- Function bodies contain none of `products`, `web_order_op` or `_metadata` (checked with rg on the body range). Each body has exactly one `UPDATE public.orders`, and its first `FOR UPDATE` comes before it.
- ZZ001 flow: every fixture write is inside the inner BEGIN, which always ends with `RAISE … ZZ001`, so everything rolls back. That includes the `UPDATE tenants SET store_enabled=false`. Outside the sub-block only `set_config('request.jwt.claims','',true)` runs. Failures travel in DETAIL through the sentinel. Any other error is re-raised as `R3B VERIFY FAIL (fixtures / ejecucion)`, which is fatal.
- Only the `auth.users` insert catches `insufficient_privilege`. It sets `v_err`, and after the sub-block the NOTICE `R3B VERIFY: bloque de comportamiento OMITIDO … Motivo: %` is raised.
- `orders_seller_required_chk`: every fixture except oW has a seller (uVen, or uAdB for oB). oW is web+Pending with seller NULL, which the CHECK allows. Every transition keeps seller_id, and a web order never gets past WA001.
- FK `orders.handled_by → user_profiles(id)`: every handled_by fixture and target (uDes, uDe2, uSup) has a profile. uCus has none and is rejected (WA006) before any UPDATE.
- Anti-vacuous measures:
  - The catalog loop asserts `v_seen = 4`.
  - The fixture count is asserted (F0 = 12 orders).
  - `zz_chk` fails on NULL.
  - `zz_ex` fails on NULL.
  - `zz_st` returns `SIN-ENTRADA` when an id is missing.
  - The L5 `bool_and` over zero rows gives NULL, which fails.
  - Snapshot md5 uses the `SIN-PEDIDOS` sentinel, and F0 guarantees the rows exist.
  - The behavior flow is linear: only the audit assertions are conditional, and that is logged with a NOTICE.
- Timestamps: `now()` is the transaction start, shared by the DO block and the RPCs, so the exact equality is deterministic. Pre-set values of 2000-01-01 mean a no-op would fail.

## Deviations from design

1. Single-order RPCs with `p_order_id NULL` → WA004 (not found). The design does not specify NULL for the single-order RPCs, and the spec's "Unknown order" fits.
2. Assign UPDATE WHERE adds `AND (p_dispatcher_id IS NOT NULL OR status = 'Approved')` as defense in depth. The row is already locked, so this changes nothing in practice.
3. Catalog adds a few checks beyond the design list:
   - authorization order (assert → permission → lock → update)
   - `#variable_conflict use_column`
   - confirm/cancel must not reference other timestamp/handled_by columns
   - the NULL-only-Approved clause in assign
4. Behavior:
   - inactive user tested on start + confirm (assign 42501 for inactive is implied by `assert_internal_user`, shared code path)
   - vendedor tested on all 4 RPCs
   - store customer and anon on all 4
5. Audit assertion is strict only when `tr_audit_orders` is enabled and `audit_log` exists; otherwise NOTICE (design said "if the table exists"). Same condition gates the idempotency audit-count check A5.
6. The rollback adds a `$down_verify$` block (R2b pattern). The design only listed BEGIN/DROP/COMMIT.

## Risks

- Never executed. A plpgsql or regex error only shows up on deploy. The whole migration rolls back, so this is safe, but it blocks the push until fixed.
- F0 strictly asserts that the `on_order_item_created` trigger deducts on insert into an Approved order (10→7), which the design requires. If prod has drifted, the deploy fails loudly by design.
- The audit assertion relies on `fn_capture_audit`, which swallows its own errors as a WARNING. If it is silently failing in prod, AU1 fails the deploy. This is intended, but the reviewer should weigh it.
- The `has_function_privilege('service_role') = false` check assumes service_role is neither superuser nor the owner (same assumption as R2b).
- True concurrency (two sessions) cannot be tested in a migration. It is covered statically (FOR UPDATE + guarded WHERE + ROW_COUNT) and by the sequential second call.
- lock_timeout 3s covers the whole migration, including the fixture row locks. Under load, retry.

## Blind review + fixes (1.6 / 1.7)

Verdict of the independent blind review: **SHIP with MINOR findings**. All of them were applied to `supabase/migrations/20261225090000_despacho_rpcs.sql`. The rollback needed no change, because the signatures are unchanged. Line numbers below refer to the file after the fixes.

| ID | Fix | Lines |
|---|---|---|
| M1 | The idempotency check no longer depends on the audit trigger. The `ctid` of oS1 is captured before and after the same-dispatcher reassign and asserted equal: any UPDATE, including a HOT update, produces a new tuple version, while FOR UPDATE does not. The audit-count check stays as an extra assertion when `v_aud` is true. New variable `v_ctid tid` | 550, 887, 895-898 |
| M2 | Stock assertions are now deltas. The baseline is read after the fixtures. E7/S7/C4 assert delta 0. K2 asserts +3 relative to a reading taken just before the cancel. K4 asserts delta 0 relative to a reading taken after K2. K6/K8/L7 were already relative. F0's stock check is now NOTICE-only and cannot fail the deploy | 745-750, 836, 849, 857, 859-867 |
| M3 | The skip decision is made up front with `has_table_privilege(current_user, 'auth.users', 'INSERT')`. If false: `v_err` is set and the OMITIDO NOTICE is raised; nothing is written. If true: the auth.users insert runs **without** an exception handler, so any error (including a 42501 from auth.users triggers) is fatal, through the outer `WHEN OTHERS` → `R3B VERIFY FAIL (fixtures / ejecucion)` | 638-664, header 63-66 |
| M4 | **Kept global, with a comment.** `handle_new_user` (20261127100000) creates a `customers` row in *the* `store_enabled` tenant (partial unique index: at most one, the real store) for every auth.users insert that has no invitation. Scoping the UPDATE to tA/tB would not work, because they are never store-enabled. The UPDATE now runs only inside `IF v_ready` (no write at all when skipped). It touches at most one row, locked only for the duration of the migration and reverted by the ZZ001 sentinel | 649-656 |
| M5 | The dispatcher validation subquery in `assign_order_dispatcher` now ends with `FOR SHARE` (blocks deactivation or role change of the target between validation and COMMIT). New catalog check: `ARRAY[...]::text[]\s+FOR SHARE` | 271-278, 492-494 |
| M6 | In the 3 single-order RPCs, `p_order_id IS NULL` → `22023`, placed after the permission check and before the lock. The header CODIGOS section is updated. New catalog check (only when `r.fret = 'text'`) asserts its presence and its position between has_permission and the first FOR UPDATE. New behavior cases: B5 (start/confirm/cancel NULL → 22023) and B6 (NULL with no permission still gives 42501) | 7-8, 40-42, 100-102, 154-156, 206-208, 433-440, 786-789 |
| M7 | New header section CONCURRENCIA. It says that exclusion between concurrent calls relies on the design (FOR UPDATE + guarded WHERE + ROW_COUNT), and that the self-verification runs only a sequential second call, never a real race. Labels S5/C3 now say SECUENCIAL | 44-47, 846, 856 |
| M8 | Re-verified every catalog regex and strpos against the new bodies. `FOR SHARE` does not match `FOR UPDATE`, so the "first FOR UPDATE" position check is unchanged. No new body comment contains `products`, `web_order_op`, `_metadata` or `update`. Each body still has exactly one `UPDATE public.orders` (assign: line 208 relative to function bodies). The `p_order_id NULL` check precedes the lock in all three bodies | — |

Static self-review re-run:
- Dollar quotes are balanced: `$$`×8, `$zz$`×14, `$verify_catalog$`×2, `$verify_behavior$`×2.
- IF / END IF counts in the behavior block are equal (14/14).
- Sentinel flow is unchanged: all writes, including the `tenants` UPDATE, now sit inside `IF v_ready` inside the ZZ001 sub-block.
- No new check can pass without testing anything:
  - the ctid assertion requires `v_ctid IS NOT NULL`;
  - every delta assertion compares against a non-NULL baseline read from an existing product, guaranteed by F0's 12-order count and the RETURNING of p1.

Superseded notes from earlier sections:
- The "F0 strictly asserts 10→7" risk is gone (M2).
- The "only the auth.users insert is guarded by insufficient_privilege" description is replaced by M3.
- Deviation 1 ("NULL id → WA004") is replaced by M6 (NULL → 22023).

Mapping additions:
- Common contract "22023 (invalid argument)" → B5.
- Assign idempotent → A5 ctid (primary), audit count (extra).


---

## Batch 2 — Service layer + hooks: 2.1–2.6 COMPLETE (strict TDD, RED observed before GREEN)

- [x] 2.1 `DispatchError {kind, i18nKey}` base + `DispatchStaleError extends DispatchError` (kind `stale`) + `toDispatchError` (WA001 stale, 42501 forbidden, WA004 notFound, WA006 invalidDispatcher, 22023 invalidInput -> `dispatch.errors.assign`, else generic -> `dispatch.errors.generic`).
- [x] 2.2 `startPreparation(orderId)` / `completeDelivery` / `cancelDispatchOrder` via `supabase.rpc(start_order_preparation | confirm_order_delivery | cancel_dispatch_order, {p_order_id})`; errors through the mapper. Callers' call sites updated (type level only; UI guards `profile?.id` kept for Batch 3).
- [x] 2.3 `assignDispatcher(orderIds, dispatcherId|null): Promise<AssignResultItem[]>` via `assign_order_dispatcher`.
- [x] 2.4 `useOrderApproval` + `canDispatchEdit` (`despacho.can_edit`) and `canDispatchCancel` (`despacho.can_delete`).
- [x] 2.5 `useDispatchActions`: `onStale` awaited (toast -> await -> resolve), non-stale `DispatchError` -> its i18nKey (generic falls back to the per-action message), `handleStartPreparation(orderId)` (no userId), new `handleAssignDispatcher(orderId, dispatcherId|null)` + optional `onAssigned` (awaited refetch on success).
- [x] 2.6 `orderRowActions` ctx `canDispatchEdit` gates `startPreparation`; `viewDispatch` stays on `canDispatch`.

### TDD Cycle Evidence (Batch 2)

| Task | Test file | Layer | Safety net | RED (observed) | GREEN | Triangulate | Refactor |
|---|---|---|---|---|---|---|---|
| 2.1 | `src/services/orderService.dispatch.test.ts` | Unit | 12/12 pre-existing | 19 failed (`toDispatchError is not a function`, rpc not called) | 33/33 | 6 codes (it.each) + stale instanceof + no-code | none needed |
| 2.2 | same | Unit | (same file) | included in the 19 | 33/33 | 3 RPCs x (ok, WA001, 42501, WA004) + generic + cancelOrder untouched | none |
| 2.3 | same | Unit | (same file) | included in the 19 | 33/33 | assign ok mapping / null dispatcher / WA006,42501,22023 / data null | none |
| 2.4 | `src/hooks/useCanApproveOrders.test.tsx` | Unit (renderHook) | 3/3 | 4 failed | 4/4 | custom matrix: edit-only vs delete-only | extracted `NO_ACCESS` |
| 2.5 | `src/ui/features/dispatch/useDispatchActions.test.tsx` | Unit (renderHook) | 9/9 | 12 failed | 21/21 | ordering test; 3 non-stale kinds; generic fallback; assign ok/null/WA001/WA004+other/RPC-level/unexpected | extracted `handleStale` + `tr` |
| 2.6 | `src/ui/features/orders/list/orderRowActions.test.ts` | Unit | 15/15 | 1 failed | 16/16 | canDispatch true/edit false and inverse | none |

### Full verification
- `npx vitest run`: Test Files 1 failed | 196 passed (197); Tests 1 failed | 2476 passed (2477). Only failure: `excelUtils.test.ts` 'Manzana' (accepted baseline).
- `npx tsc --noEmit -p tsconfig.app.json`: 0 errors. `npx eslint` on touched files: clean for the changed lines (pre-existing `any` errors in orderService/OrderDetailView/hook test untouched).

### Other files touched
- `public/locales/{es,en}/common.json`: `dispatch.errors.{forbidden,notFound,invalidDispatcher,assign,generic}` + `dispatch.success_assigned/unassigned` (real English). Needed because `dispatchI18n.test.ts` parity scans keys used by code. Remaining 3.10 items (assignLabel, neutral stale copy) stay for Batch 3.
- `ordersTableParts.tsx`: `OrderRowMenu` gets optional `canDispatchEdit` falling back to `canDispatch` until Batch 3 wires the list.
- Updated existing assertions `startPreparation(id,'u1')` -> `(id)` in DispatcherDashboard.board/characterization tests; `ordersListI18n.test.ts` ctx.

### Deviations
1. Added optional `onAssigned` to `useDispatchActions` for the success refetch (design only names `onStale`); Batch 3 should pass `board.refetch` to both.
2. `useDispatchActions` types dynamic keys with `t(key as never)` (repo pattern from CustomerLinkError) instead of literal keys.
3. Added `invalidInput` kind (22023) -> `dispatch.errors.assign` and `generic` -> `dispatch.errors.generic`.
4. `OrderRowMenu` fallback `canDispatchEdit ?? canDispatch` (temporary; Batch 3.3 must pass the real value from `useOrderApproval`).

### Follow-up fix M9: the audit check can no longer fail the deploy

Same reasoning as M2. `fn_capture_audit` swallows its own errors and only emits a WARNING. If auditing is silently broken in prod, that has nothing to do with R3b and must not abort this migration.

| Change | Lines |
|---|---|
| The header now says auditing is reported only through the NOTICE `R3B VERIFY AVISO`, and that idempotency is proven strictly through `ctid` | 67-68 |
| The A5 audit-count comparison is now NOTICE-only (`R3B VERIFY AVISO: auditoria registro filas nuevas …`). It is nested under `IF v_aud`, so `audit_log` is never parsed when the table is absent. The strict idempotency assertion is still the `ctid` check (M1) | 901-906 |
| AU1 is now NOTICE-only (`R3B VERIFY AVISO: auditoria no registro el inicio de preparacion de oA1 …`). Also nested under `IF v_aud` | 944-952 |

Static re-check:
- Dollar quotes are balanced: `$$`×8, `$zz$`×14, `$verify_catalog$`×2, `$verify_behavior$`×2.
- `IF` and `END IF` balance in the behavior block: 16/16, after nesting.
- No `zz_chk` call reads `audit_log` any more.

Updated risk:
- The audit trigger can no longer fail the deploy. Before M9 it could abort the migration whenever audit logging was broken, which was not R3b's fault.

Updated mapping:
- "(design) audit row": AU1 is now informational only.
- Assign Idempotent: A5 `ctid` (strict). The audit count is informational.


---

## Batch 3 — UI + i18n: 3.1–3.10 COMPLETE (strict TDD, RED observed before GREEN)

- [x] 3.1 `DispatchPanel`: props `canAssign`, `dispatcherOptions`, `isAssigning`, `onAssignDispatcher(order, id|null)`. The select shows only when `canAssign` and the status is Approved or In Preparation. "Sin despachador" shows only on Approved. It is disabled and shows the pending value while the RPC runs (local `pendingDispatcher` state, set in the handler), then reverts to `order.handled_by` (not optimistic). An inactive current dispatcher appears as a disabled option. Everyone else sees the read-only text. `SelectField` gets `SelectOption.disabled?` (additive).
- [x] 3.2 `DispatcherDashboard`: `canDispatch = canDispatchEdit`, `canCancel = canDispatchCancel`, `canAssign = canApprove`. `getUserRoles`/`ROLES` removed (rg confirmed no other use there). `useDispatchActions({ onStale: board.refetch, onAssigned: board.refetch })`. The `profile?.id` guard is dropped. `assigningId` local state drives `isAssigning`.
- [x] 3.3 `OrderListView`: `useDispatchActions({ onStale: refreshAll })`, no raw `err.message`. Real `canDispatchEdit` flows through `OrdersTableProps`, `AllOrdersTable`, `PendingOrdersTable`, `OrderCard` and `OrderRowMenu`. The `?? canDispatch` fallback is removed (prop now required). The `profile?.id` guard is dropped.
- [x] 3.4 `OrderDetailView`: `useDispatchActions({ onStale: fetchOrderData })`. The call was moved below `fetchOrderData` (it must be defined first). The `profile?.id` guard is dropped.
- [x] 3.5 `getDispatchOrder` adds `.in('status', [Approved, In Preparation, Delivered, Cancelled])`.
- [x] 3.6 `useDispatchSelectedOrder` tests for Draft/Pending deep links (service returns null → info toast + `removePedido`). Cancelled read-only is already covered in the hook and dashboard tests. No new code was needed (C4: the existing not-found path fires).
- [x] 3.7 `parseDispatchParams` swaps a reversed `desde`/`hasta` (C1: design wins).
- [x] 3.8 Realtime handler ignores `payload.new.tenant_id !== tenantId` (strict: an absent tenant_id is ignored too).
- [x] 3.9 S5 DONE (see below).
- [x] 3.10 i18n: `dispatch.panel.assignLabel` (es + en). `dispatch.errors.stale` made neutral (es/en). `dispatch.confirm.startMessage` updated (es/en) because "you will be set as dispatcher" is no longer true when one is already assigned. No `[EN]`. `dispatchI18n` parity passes.

### S5 decision
Implemented and tested: `useDispatchSelectedOrder` remembers the last shown order with render-time derived state (same pattern as `useDispatchBoard`). While `!boardReady` and `lastShown.id === pedido` it returns that order. A different id or an empty `pedido` gets nothing. Cost: 5 lines plus 3 tests.

### TDD Cycle Evidence (Batch 3)

| Task | Test file | RED (observed) | GREEN | Triangulation |
|---|---|---|---|---|
| 3.7 | `dispatchParams.test.ts` | 1 failed (reversed range not swapped) | 12/12 | valid range, equal dates, a single bound |
| 3.5 | `orderService.dispatch.test.ts` | 1 failed (`in` calls = []) | all green | exact status list |
| 3.6 | `useDispatchSelectedOrder.test.tsx` | none: GREEN on arrival (characterization, the not-found path already existed) | pass | it.each Draft/Pending |
| 3.1 | `panel/DispatchPanel.test.tsx` | 6 failed | 29/29 | Approved vs In Prep options, change/null, assigning+revert, inactive dispatcher, Delivered/Cancelled/Pending, no canAssign |
| 3.2 | `DispatcherDashboard.board.test.tsx` | 18 failed (new required panel props, role gating) | 37/37 | cancel by `canDispatchCancel` not role name, view-only (canDispatch without edit), assign ok/null/disabled-while-running/stale + refetch, no select without canApprove |
| 3.8 | `DispatcherDashboard.realtime.test.tsx` | 1 failed (S3 other tenant) | pass | other-tenant payload: no toast, no refetch, panel intact |
| 3.3 | `orders/OrderListView.dispatch.test.tsx` (new) | 5 failed | 5/5 | gate, success, stale, 42501, unexpected (never raw message) |
| 3.4 | `orders/OrderDetailView.dispatch.test.tsx` (new) | 2 failed | 2/2 | onStale refetches, start without `profile.id` |
| 3.9 | `useDispatchSelectedOrder.test.tsx` | 1 failed (S5 keeps order) | 14/14 | other id, empty pedido |
| 3.10 | `dispatchI18n.test.ts` | 1 failed (assignLabel missing) | pass | es/en parity |

### Existing tests adapted (intentional behavior change)
- Mocks of `useOrderApproval` in the dashboard board/characterization/mobile/realtime tests now return `canDispatchEdit`/`canDispatchCancel`.
- The role-name cancel tests in board were replaced by permission-driven ones. In characterization the mock derives `canDispatchCancel` from the profile roles, which simulates the seed matrix.
- Realtime payloads in tests now carry `tenant_id: 't1'`.
- `orderListFixtures.ALL_PERMS` gets `canDispatchEdit: true`.

### Full verification
- `npx vitest run`: Test Files 1 failed | 198 passed (199); Tests 1 failed | 2508 passed (2509). Only failure: `excelUtils.test.ts` 'Manzana' (accepted baseline).
- `npx tsc --noEmit -p tsconfig.app.json`: 0 errors.
- `npx eslint` on touched files: only pre-existing `no-explicit-any` errors and hook warnings (orderService, OrderDetailView, `useCanApproveOrders*`). New and changed lines are clean.

### Deviations
1. `startMessage` i18n copy changed (not in the task list) because it became false with preserved assignment.
2. Dashboard passes `board.refetch` as `onStale` directly (returns a Promise, awaited inside `run`).
3. Characterization role-based cancel tests kept via a mock that simulates the matrix, not rewritten.
4. 3.6 produced no production change.
5. `OrderDetailView` with a `propOrder` does not re-read the order on stale (`fetchOrderData` only reloads items in that case). This is pre-existing behavior.

### Risks / notes for Batch 4
- Strict realtime tenant guard: if a payload ever lacks `tenant_id` (it should not; UPDATE payloads carry the full row), the cancel toast would be ignored. Verify in manual QA (4.4).
- The old list-level `canCancel` in `OrderListView`/`OrderDetailView` is still role-name based (generic cancel is out of scope).
