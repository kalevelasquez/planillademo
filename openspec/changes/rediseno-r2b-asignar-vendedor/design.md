# Design: R2b — Asignar vendedor a pedidos

## Technical Approach

One DEFINER RPC `assign_order_seller` is the ONLY write path. `approve_web_order` keeps an assigned seller; `orders_select_web_pending` lets approvers see assigned web Pending. UI pushes one entry into `getOrderRowActions` and one into `BulkActionBar.actions`. Migration `20261224090000_asignar_vendedor_pedidos.sql` sorts last (latest today: `20261223090000`).

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| Bulk shape | One RPC call, `uuid[]` (1..100), per-order `BEGIN…EXCEPTION` sub-block | client loop like `runBulkApprove` | No stock/ordering semantics; one round-trip; partial success server-side |
| Locking | `PERFORM … WHERE id = ANY(dedup ids) AND tenant_id = v_tenant ORDER BY id FOR UPDATE` once, then loop ids sorted | lock per iteration | Deterministic order = no deadlock vs. approve/assign |
| Seller validation | Once, whole call: `WA006` if NULL / not in tenant / `NOT is_active` / `NOT role && ARRAY['admin','supervisor','vendedor']` | per order | Same seller for all orders |
| Bad array (NULL, 0, >100) | `22023` whole call | WA001 | It's a parameter error; UI never sends it (→ `generic`) |
| Per-order codes | `WA004` not in tenant · `WA001` status ∉ {Pending, Approved, In Preparation} · other SQLSTATE echoed | — | Matches D1.2 vocabulary; reuses `toWebOrderError` |
| Same seller | `ok:true`, no UPDATE | update anyway | Idempotent; no trigger noise |
| WA005 | `set_config('teknergy.web_order_op', id, true)` before each UPDATE, `''` after (and after the sub-block) | touch guard | Guard intact; same pattern as vínculo migrations |
| Approve | `seller_id = COALESCE(seller_id, v_uid)`; rest of 20261215090000 body verbatim | new function | Minimal diff; signature/grants unchanged |
| Selection | `isSelectableOrder` → `canApprove && isAssignableOrder(o)` (web/legacy Pending, Approved, In Preparation) | keep web-Pending-only | Bulk assign in every tab; bulk Approve receives `selected.filter(isWebPending)`, disabled when 0 |
| Seller options | `useSellerOptions` returns `{ sellers, assignableSellers }` (one fetch; pure `isAssignableSeller(u)`) | filter `sellers` in place | Filter "Vendedor" must still list any active user who owns orders |
| Result UI | `AssignSellerModal` (portal, `max-w-[28rem]`) shows select → submit → inline per-order failures; generic `orderNumber — reason` list extracted from `BulkApproveResultModal` | second result modal | One modal; same visual pattern |

## Data Flow

```
RowMenu "assignSeller" ─┐
BulkBar "Asignar"  ─────┴─▶ AssignSellerModal(orders) ─▶ useAssignSeller.run(ids, sellerId)
   ─▶ orderService.assignSeller ─rpc─▶ assign_order_seller ─▶ AssignResult[]
   ─▶ summarizeAssignResult (pure) ─▶ modal summary ─▶ refreshAll (list + counts + navBadges) + clear selection
```

## File Changes

| File | Action |
|---|---|
| `supabase/migrations/20261224090000_asignar_vendedor_pedidos.sql` | Create |
| `supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql` | Create: DROP RPC; `approve_web_order` + policy copied literally from 20261215090000 |
| `src/services/orderService.ts` (+test) | Modify: `assignSeller`, `WA006 → invalid_seller` in `WEB_ORDER_ERRORS` |
| `src/ui/features/orders/list/orderRowActions.ts` (+test) | Modify: `assignSeller` (icon `user`), after view items, only `canApprove` and assignable status |
| `src/ui/features/orders/list/ordersTableHelpers.ts` | Modify: `isAssignableOrder`, `isSelectableOrder` |
| `src/ui/features/orders/list/assignSeller.ts` (+test) | Create: `isAssignableSeller`, `summarizeAssignResult` |
| `src/ui/features/orders/list/{useAssignSeller.ts,AssignSellerModal.tsx}` (+tests) | Create |
| `src/ui/features/orders/list/useSellerOptions.ts` (+test) | Modify |
| `src/ui/features/orders/OrderListView.tsx` | Modify: action case, bulk entry, modal |
| `public/locales/{es,en}/common.json` | Modify: `orders.list.actions.assignSeller`, `orders.list.assign.*`, `orders.web.errors.invalid_seller` |

## Interfaces / Contracts

```sql
assign_order_seller(p_order_ids uuid[], p_seller_id uuid) RETURNS jsonb
-- SECURITY DEFINER, SET search_path = public, pg_temp; GRANT EXECUTE TO authenticated only
-- [{ "id": uuid, "ok": bool, "code": text|null, "order_number": text|null }]
```
```ts
type AssignResultItem = { id: string; ok: boolean; code: string | null; orderNumber: string | null };
assignSeller(orderIds: string[], sellerId: string): Promise<AssignResultItem[]> // whole-call errors → WebOrderError
```

## Testing Strategy

| Layer | What | How |
|---|---|---|
| SQL catalog | DEFINER, search_path, grants, `FOR UPDATE`, `web_order_op`, `COALESCE(seller_id` in approve, policy text | DO block, RAISE on fail |
| SQL behavior | happy path (web Pending/legacy/Approved/In Prep); 42501 (vendedor, despachador, anon, store customer); WA004 cross-tenant; WA001 Draft/Delivered/Cancelled; WA006 inactive/despachador/other tenant; 22023; WA005 attacks still fail (authenticated + service_role, with/without flag); flag cleared; approve assigned keeps seller / unassigned → approver; stock deducted once; policy: approver sees assigned, other `own` vendedor doesn't, assignee does | fixtures in ZZ001 sub-block; fixture failure → NOTICE + skip; `lock_timeout` 3s |
| Unit | row-action matrix × status × canApprove, `isAssignableOrder/Seller`, summarizer, service mapping | vitest tables |
| Integration | modal (select, submit, per-order failures), bulk entry visibility, refresh called | RTL |

## Migration / Rollout

Auto-applies on push to main: verification runs in the same transaction; any failure rolls back all. Manual `.down.sql`.

## Seller-semantics impact (documented, accepted)

- Assigned vendedor sees the web Pending via `orders_select_v4` (`seller_id = auth.uid()`); detail view stays read-only (`isWebPending` blocks edit/cancel/delete; WA005 server-side).
- Other `own`-scope vendedores stop seeing it (they saw unassigned ones).
- Reassigning Approved/In Preparation moves edit/cancel rights (`isOwner`, `orders_update_v4`) and dashboard/report attribution to the new seller; the old one loses visibility.
- Draft unique index `(seller_id, customer_id)` unaffected (Draft excluded). `customers.assigned_seller_id` untouched (R4).

## Open Questions

None.
