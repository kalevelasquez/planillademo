# Tasks: R3b — Despacho en servidor

Strict TDD for TS (RED → GREEN → refactor). Tests: `npx vitest run <path>`; types: `npx tsc --noEmit -p tsconfig.app.json`. SQL: no local Postgres; validated by self-verifying migration + static review + independent blind review. Format: `id` — description. Files · Accept (spec) · Deps.

## Spec/design conflicts (design wins)

- C1 Reversed range in URL: spec "ignored (defaults)"; design: `parseDispatchParams` SWAPS desde/hasta. Use swap. **Before archive: fix delta spec scenario "Reversed range in URL" to "swapped".**
- C2 Deep link Pending: spec opens Pending read-only; design S2 `.in(status,[Approved,In Preparation,Delivered,Cancelled])` excludes Pending (and Draft). Use design (Pending → not found + info toast). **Before archive: fix spec "Cancelled or Pending deep link" and the requirement text.**
- C3 Stale copy: spec says "cambió de estado" toast; design makes `dispatch.errors.stale` neutral ("…Se actualizaron los datos."). Use design wording; tests assert the i18n key, not text. Align spec wording at archive.
- C4 Draft deep link: spec requires info toast + `pedido` removal; design only says S2 excludes Draft. Task 3.6 verifies the existing not-found path (toast + replace) fires; no new toast code unless the test shows it missing.

## Batch 1: SQL migration + rollback + blind review

- [x] 1.1 Create `supabase/migrations/20261225090000_despacho_rpcs.sql` header + 4 RPCs: DEFINER, `search_path=public,pg_temp`, `#variable_conflict use_column`, `assert_internal_user()`, gates (start/confirm `despacho.edit`, cancel `despacho.delete`, assign `pedidos.approve`), `FOR UPDATE` before status read, single `UPDATE public.orders`, errors 42501/22023/WA001/WA004/WA006, start `COALESCE(handled_by, auth.uid())` + `shipped_at=now()`, confirm `delivered_at=now()`, assign per design (dedup, ORDER BY o.id FOR UPDATE, sub-block, NULL only Approved, jsonb result). No `products`/`web_order_op`/`*_metadata`. REVOKE ALL (PUBLIC, anon, authenticated, service_role); GRANT authenticated. `lock_timeout 3s`; header notes codes, rollback, bypass-by-direct-UPDATE still open. Accept: order-dispatch-transitions "Common contract", Start/Confirm/Cancel/Assign reqs. Deps: none.
- [x] 1.2 Section A strict catalog DO block (`R3B VERIFY FAIL`): existence/args/result, prosecdef, proconfig, `aclexplode` privileges, prosrc patterns (design list), env checks (`on_order_cancelled`, `aa_guard_pedido_web_orders`, `orders_seller_required_chk`). Accept: "Catalog check". Deps: 1.1.
- [x] 1.3 Section B behavior DO block: ZZ001 sentinel, helpers copied from R2b, JWT impersonation, tenants tA/tB, users (8), `permission_matrix` upsert, product p1, fixture orders (all with `seller_id` except oW), only `auth.users` insert guarded (`insufficient_privilege` → NOTICE `R3B VERIFY: ... OMITIDO ... Motivo`). Cases: all scenarios in design (42501 matrix, timestamps pre-set 2000-01-01, WA001/WA004 matrices, 22023 x4, WA006 x5, idempotent, dedup 100, partial batch, unassign Approved ok / In Prep WA001, stock 10→7→10 once, relative delta for oP2, audit row). Accept: all scenarios of order-dispatch-transitions. Deps: 1.1, 1.2.
- [x] 1.4 Create `supabase/rollback/20261225090000_despacho_rpcs.down.sql`: `BEGIN; lock_timeout 3s; DROP FUNCTION IF EXISTS` x4 signatures; `COMMIT`; header OJO (schema_migrations row stays; revert front first, else 42883). Accept: "Scope boundaries". Deps: 1.1.
- [x] 1.5 Static self-review: signatures match between migration/rollback/design, quoting, `$$` balance, ZZ001 flow, every fixture satisfies `orders_seller_required_chk`, no statement outside the inner sentinel mutates data. Deps: 1.1–1.4.
- [x] 1.6 INDEPENDENT BLIND REVIEW: a separate reviewer agent receives ONLY the migration, rollback and order-dispatch-transitions spec (no design reasoning, no author notes); reports CRITICAL/WARNING/SUGGESTION on correctness, security (DEFINER, grants, search_path), self-verification flakiness at auto-apply. Deps: 1.5.
- [x] 1.7 Fix review findings (CRITICAL/WARNING) in migration/rollback; re-run 1.5 on changed lines. Deps: 1.6.

## Batch 2: Service layer + hooks (strict TDD)

- [x] 2.1 RED/GREEN `src/services/orderService.dispatch.test.ts` + `orderService.ts`: `DispatchError {kind,i18nKey}`, `DispatchStaleError extends DispatchError`, `toDispatchError` (WA001→stale, 42501→forbidden, WA004→notFound, WA006→invalidDispatcher, other→generic). Accept: Start "Wrong state", Permission denied; Dispatch board "Permission denied by server". Deps: none (Batch 1 independent for mocks).
- [x] 2.2 RED/GREEN same test + service: `startPreparation(orderId)` (drop `userId`), `completeDelivery`, `cancelDispatchOrder` via `supabase.rpc(..., {p_order_id})`, errors through the mapper; update the 3 callers' call sites for signature. Accept: Start/Confirm/Cancel reqs. Deps: 2.1.
- [x] 2.3 RED/GREEN same test + service: `assignDispatcher(orderIds, dispatcherId|null): Promise<AssignResultItem[]>` (rpc `assign_order_dispatcher`, result mapping, RPC-level errors via mapper). Accept: Assign scenarios, Partial bulk. Deps: 2.1.
- [x] 2.4 RED/GREEN `src/hooks/useCanApproveOrders.test.ts` + hook: add `canDispatchEdit` (`despacho.can_edit`), `canDispatchCancel` (`despacho.can_delete`). Accept: Access control "Custom tenant matrix". Deps: none.
- [x] 2.5 RED/GREEN `src/ui/features/dispatch/useDispatchActions.test.ts` + hook: `onStale` awaited inside `run` (ordering test: toast → await onStale → done), non-stale `DispatchError` → `t(err.i18nKey)`, add `handleAssignDispatcher` (ok→success toast + refetch; WA001→stale+await onStale; WA004/other→toast). Accept: "Start on changed status", "Assign stale". Deps: 2.2, 2.3.
- [x] 2.6 RED/GREEN `list/orderRowActions.test.ts` + `orderRowActions.ts`: ctx `canDispatchEdit` gates `startPreparation`; `viewDispatch` stays on `canDispatch`. Accept: "View-only user". Deps: 2.4.

## Batch 3: UI + i18n

- [x] 3.1 RED/GREEN `dispatch/panel/DispatchPanel.test.tsx` + `DispatchPanel.tsx`: props `canAssign`, `dispatcherOptions`, `isAssigning`, `onAssignDispatcher`; select only if `canAssign` && status ∈ {Approved, In Preparation}; "Sin despachador" only Approved; disabled + pending value while assigning; inactive current dispatcher as disabled option; otherwise plain text. Accept: Dispatcher editable / read-only / Unassign only in Approved / closed orders. Deps: 2.5.
- [x] 3.2 RED/GREEN `DispatcherDashboard` test + component: `canDispatch=canDispatchEdit`, `canCancel=canDispatchCancel` (drop `getUserRoles`), `canAssign=canApprove`, wire panel props + `handleAssignDispatcher`, `onStale: board.refetch` awaited. Accept: "Despachador role", "Cancel gated". Deps: 2.4, 2.5, 3.1.
- [x] 3.3 RED/GREEN `OrderListView` test + `OrderListView.tsx`: use `useDispatchActions({onStale: refreshAll})`, no raw `err.message`; stale toast + refresh, 42501 permission toast; row-action gate. Accept: "Start preparation stale/denied". Deps: 2.5, 2.6.
- [x] 3.4 RED/GREEN `OrderDetailView` test + `OrderDetailView.tsx`: `onStale: fetchOrderData`, new `startPreparation` signature (generic cancel untouched). Accept: "Generic cancel untouched". Deps: 2.5.
- [x] 3.5 RED/GREEN `orderService.dispatch.test.ts` + `getDispatchOrder`: `.in('status',[Approved,In Preparation,Delivered,Cancelled])` (S2). Accept: "Draft deep link" (C2). Deps: 2.1.
- [x] 3.6 RED/GREEN `useDispatchSelectedOrder` test: Draft/Pending/unknown → no panel, info toast, `pedido` removed (replace); Cancelled opens read-only (C4). Deps: 3.5.
- [x] 3.7 RED/GREEN `dispatchParams.test.ts` + `parseDispatchParams`: swap when `desde > hasta` (S4, C1); valid range unchanged. Accept: "Reversed range" (design). Deps: none.
- [x] 3.8 RED/GREEN realtime test + `DispatcherDashboard`/board hook: ignore `payload.new.tenant_id !== tenantId` (S3). Accept: Realtime scenarios. Deps: 3.2.
- [x] 3.9 (optional, last) RED/GREEN `useDispatchSelectedOrder` test: keep last order for same `pedido` while `!boardReady` (S5). Deps: 3.6.
- [x] 3.10 i18n `public/locales/{es,en}/common.json`: `dispatch.errors.{forbidden,notFound,invalidDispatcher,assign}`, `dispatch.success_assigned`, `dispatch.success_unassigned`, `dispatch.panel.assignLabel`, neutral `dispatch.errors.stale`; real English (no `[EN]`); key-parity test/check. Deps: 3.1–3.4.

## Batch 4: Verification

- [x] 4.1 `npx vitest run` full (accepted failure: `excelUtils.test.ts` 'Manzana' only). Deps: Batch 2–3. (verify run: 198/199 files, 2508/2509 tests; only Manzana fails)
- [x] 4.2 `npx tsc --noEmit -p tsconfig.app.json` + eslint on touched files. Deps: 4.1. (tsc exit 0; eslint: 12 problems, all pre-existing, identical set at HEAD)
- [ ] 4.3 PRE-DEPLOY (user, read-only, BLOCKING before push): run the `permission_matrix` query of design Rollout; expected despachador `despacho.can_edit`; admin/supervisor `despacho.can_edit/can_delete`, `pedidos.can_approve`. If different: stop, user chooses data fix or gate change. Deps: 1.7.
- [ ] 4.4 Manual QA (human): Preparar/Entregar/Cancelar (stock restored once), Asignar/Quitar, assigned dispatcher preserved on start, stale in board/detail/list, despachador role cannot cancel/assign, reversed range URL swaps, Draft deep link toast.
- [ ] 4.5 Post-deploy SQL (editor): `pg_proc` has 4 names; `prosecdef`=true; `proconfig` search_path; `has_function_privilege` authenticated=true/anon=false; `schema_migrations` row `20261225090000`; deploy log has no unexpected `OMITIDO`. Deps: 4.3 + push.
