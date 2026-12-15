# Tasks: R2b — Asignar vendedor a pedidos

Strict TDD (RED → GREEN → refactor). Tests: `npx vitest run <path>`; types: `npx tsc --noEmit -p tsconfig.app.json`.

## Batch 1: Migration + rollback (SQL)

- [x] 1.1 Create `supabase/migrations/20261224090000_asignar_vendedor_pedidos.sql` header: `lock_timeout 3s`; self-verifying DO block skeleton (ZZ001 sentinel rollback, NOTICE+skip if fixtures fail).
- [x] 1.2 Add `assign_order_seller(uuid[], uuid)`: DEFINER, `search_path=public,pg_temp`, GRANT authenticated only; 42501 / 22023 (NULL, 0, >100) / WA006 seller checks; dedup ids, `FOR UPDATE ORDER BY id`.
- [x] 1.3 Per-order sub-block: WA004, WA001 (status ∉ Pending/Approved/In Preparation), same seller = ok no UPDATE; set `teknergy.web_order_op`, UPDATE only `seller_id`, clear flag after.
- [x] 1.4 Replace `approve_web_order` copying 20261215090000 verbatim except `seller_id = COALESCE(seller_id, v_uid)`.
- [x] 1.5 Replace policy `orders_select_web_pending`: `seller_id IS NULL OR has_permission('pedidos','approve')`.
- [x] 1.6 DO-block catalog asserts: DEFINER, search_path, grants, `FOR UPDATE`, `web_order_op` set/clear, `COALESCE(seller_id` in approve, policy text; products never updated.
- [x] 1.7 DO-block behavior asserts: happy paths, 42501, WA004, WA001, WA006, 22023, WA005 attacks still fail (with/without flag), approve keeps/assigns seller, stock once, policy visibility.
- [x] 1.8 Create `supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql` (follow existing naming): DROP RPC; restore approve + policy literal from 20261215090000.
- [x] 1.9 Static review (no local Postgres): `diff` approve body vs 20261215090000 shows only the COALESCE line; same for policy/rollback; check syntax, quoting, ZZ001 flow.

## Batch 2: Service + pure modules

- [x] 2.1 RED/GREEN `src/services/orderService.test.ts` + `orderService.ts`: `assignSeller(ids, sellerId)` RPC call, map result to `AssignResultItem`; errors WA006→`invalid_seller`, 42501, WA004, WA001, 22023→generic.
- [x] 2.2 RED/GREEN `src/ui/features/orders/list/assignSeller.test.ts` + `assignSeller.ts`: `isAssignableSeller`, `summarizeAssignResult`.
- [x] 2.3 RED/GREEN `useSellerOptions.test.ts` + `useSellerOptions.ts`: return `{ sellers, assignableSellers }` from one fetch; update existing consumers.

## Batch 3: Row actions + selection

- [x] 3.1 RED/GREEN `ordersTableHelpers` (+test): `isAssignableOrder`; `isSelectableOrder` = `canApprove && isAssignableOrder`.
- [x] 3.2 RED/GREEN `orderRowActions.test.ts` + `orderRowActions.ts`: `assignSeller` (icon `user`) per spec matrix; order; legacy Pending (Aprobar disabled, Asignar enabled); absent without canApprove / Draft/Delivered/Cancelled.
- [x] 3.3 Update affected R2 tests (`OrderListView.web.test.tsx`, `list/OrderListView.porAprobar.test.tsx`, selection/bulk tests); bulk Approve receives `selected.filter(isWebPending)`, disabled at 0.

## Batch 4: Hook, modal, wiring, i18n

- [x] 4.1 RED/GREEN `useAssignSeller.test.ts` + `useAssignSeller.ts`: `run(ids, sellerId)`, loading, summary, refresh list/counts/navBadges, clear selection.
- [x] 4.2 Extract generic `orderNumber — reason` failure list from `BulkApproveResultModal`.
- [x] 4.3 RED/GREEN `AssignSellerModal.test.tsx` + `AssignSellerModal.tsx`: portal, `max-w-[28rem]`, picker of `assignableSellers`, submit, inline per-order failures.
- [x] 4.4 Wire `OrderListView.tsx`: row action case, `BulkActionBar` "Asignar vendedor" (count), modal; RTL tests for bulk visibility, partial result, refresh called, hidden without canApprove.
- [x] 4.5 i18n es+en `public/locales/*/common.json`: `orders.list.actions.assignSeller`, `orders.list.assign.*`, `orders.web.errors.invalid_seller`; parity, no `[EN]`.

## Batch 5: Verification + QA

- [x] 5.1 `npx vitest run` full (only known failure: `excelUtils.test.ts` 'Manzana').
- [x] 5.2 `npx tsc --noEmit -p tsconfig.app.json`; eslint on touched files.
- [ ] 5.3 Manual QA: row/bulk assign per tab, partial failure, approve keeps seller, approver sees assigned, other vendedor does not.
- [ ] 5.4 Post-deploy SQL (Supabase editor): check migration log, `pg_proc` for RPC and `COALESCE(seller_id`, policy text, `has_function_privilege`.
