# Apply Progress: rediseno-r2-pedidos

Mode: Strict TDD. Batches 1-4 complete (tasks 1.1-1.7, 1.6b, 2.1-2.5, 3.1-3.3, 4.1-4.5). Batch 5 pending.

## Completed
- Batch 1: orderListParams (+formatRange, ORDER_PAGE_SIZE=25), orderAvailability, orderWaiting, orderRowActions, bulkApprove, orderSearch (sanitize, customer/order search filters, applyOrderFilters).
- Batch 2: OrderFilters (channel, sellerId, ascending, withItems), ORDER_LIST_SELECT with address/department/municipality, ORDER_WITH_ITEMS_SELECT, shared applyOrderFilters in getOrders + getAllOrders, countByStatus(status?) + countTabCounts, sanitized search wiring (customers pre-query limit 50 / 100 for export), "Por aprobar" label, orders.list.* i18n es+en.
- Batch 3: primitives Tabs (count pill, roving arrows), Checkbox (indeterminate), RowActionsMenu (portal popover/sheet, flip-up, Esc/outside/arrows, disabled reason).
- Batch 4: hooks useOrderListQuery, useOrderTabCounts, useSellerOptions, useBulkApprove; components OrdersToolbar, PendingOrdersTable, AllOrdersTable, OrderExpandedRow, OrderCard, BulkActionBar (actions[]), BulkApproveResultModal, OrdersFooter; shared ordersTableParts.tsx (cells + OrderRowMenu) and ordersTableHelpers.ts (pure helpers); orderListFixtures.ts (test fixtures).

## TDD Cycle Evidence
| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 1.1 | list/orderListParams.test.ts | Unit | N/A (new) | Written | 27 pass | invalid tab/canal/page/dates, round-trip | None needed |
| 1.2 | list/orderAvailability.test.ts | Unit | N/A (new) | Written | 9 pass | shared lot 6+6/10, 4+5/10, inactive, null product, empty | None needed |
| 1.3 | list/orderWaiting.test.ts | Unit | N/A (new) | Written | 8 pass | 59m,60m,23h59,24h,26h,49h,future | None needed |
| 1.4 | list/orderListParams.test.ts (formatRange) | Unit | N/A (new) | Written | pass | page 2/60, partial last, empty, single | Co-located in orderListParams |
| 1.5 | list/orderRowActions.test.ts | Unit | N/A (new) | Written | 15 pass | matrix per status x perms | Shared make()/ACTIONS table |
| 1.6 | list/bulkApprove.test.ts | Unit | N/A (new) | Written | 10 pass | partial failure, ordering, legacy, abort, progress, sequential | toError helper |
| 1.6b | (all above) | - | - | - | green | - | Shared types, no dup helpers |
| 1.7 | services/orderSearch.test.ts | Unit | N/A (new) | Written | 12 pass | `a,b)(`, 7777-1234, empty | None needed |
| 2.1 | services/orderService.list.test.ts | Unit (mock chain) | orderService tests green | Written | 16 pass | web/whatsapp, none/id, asc/withItems, getAll parity | applyOrderFilters shared |
| 2.2 | services/orderService.countTabs.test.ts | Unit (mock chain) | count tests 4/4 | Written | 3 pass | with/without status, 7 counts | - |
| 2.3 | services/orderService.list.test.ts (search) | Unit | - | Written | pass | customers/none/sanitized/empty | resolveSearchFilter |
| 2.4 | list/ordersListI18n.test.ts, config/orderStatusTone.test.ts | Unit | tone tests green | Written | pass | key parity es/en, real English, actions keys | - |
| 2.5 | n/a | - | - | - | - | - | listPendingWebOrders intentionally kept |
| 3.1 | components/Tabs.test.tsx | RTL | N/A (new) | Written | 5 pass | count 0/undefined/1234, arrows wrap, Home/End | - |
| 3.2 | components/Checkbox.test.tsx | RTL | N/A (new) | Written | 5 pass (disabled guard fixed after RED) | indeterminate, disabled, label | - |
| 3.3 | components/RowActionsMenu.test.tsx | RTL | N/A (new) | Written | 10 pass | portal, separator, disabled reason, Esc, outside, arrows skip disabled, flip, sheet | - |
| 4.1 | list/use*.test.tsx (4 files) | RTL renderHook | N/A (new) | Written | 15 pass | stale response guard, error, abort, legacy | effects rewritten to setState-in-promise-callback (lint) |
| 4.2 | list/OrdersToolbar.test.tsx | RTL fake timers | N/A (new) | Written | 6 pass | debounce, external q change, filters | - |
| 4.3 | list/PendingOrdersTable + AllOrdersTable tests | RTL | N/A (new) | Written | 13 pass | selectable rules, indeterminate, expand, menu matrix | helpers split to ordersTableHelpers.ts (react-refresh lint) |
| 4.4 | list/OrderExpandedRow + OrderCard tests | RTL | N/A (new) | Written | 11 pass | shared-lot short, inactive, no items, sheet | - |
| 4.5 | list/BulkActionBar, BulkApproveResultModal, OrdersFooter tests | RTL | N/A (new) | Written | 13 pass | actions[], progress/abort, portal modal, bounds | - |

## Test Summary
- New tests: ~139 (list/* 81 + orderService.list/countTabs 19 + i18n ~40+).
- Full suite after Batch 4: 2109 passed, 1 failed (accepted: excelUtils 'Manzana'). tsc clean. eslint clean on list/, Tabs, Checkbox, RowActionsMenu.

## Deviations / Notes
- `toWebOrderError` is now exported from orderService (needed by bulkApprove).
- "Ver en Despacho" is gated by `canDispatch` (route requires dispatch permission); absent without it.
- Pending web without canApprove: no Aprobar/Rechazar; legacy Pending without canApprove hides Aprobar too.
- Search matches business_name/contact_name/phone on customers; date/status `dateTo` still `T23:59:59Z`.
- orders.list.* i18n keys are defined here; later batches may add keys (keep es/en parity test green).
- Existing `status.*` in en still has "[EN] ..." placeholders except pending ("To approve").
- Batch 4 i18n additions (es+en): filters.{channel,seller,dateFrom,dateTo}, bulk.{aborted,clear,selectAll,selectRow,reason}, footer.{prev,next,page}, row.{expand,collapse}, items.title.
- Tables: only web Pending rows selectable (both Pending and All tables, canApprove only); All table hides select column when none selectable. Expanded row omits items table when order_items absent (non-Pending tabs).
- useOrderListQuery depends on primitive params (object identity unstable); isLoading derived from result.key !== queryKey; hooks take `onFinished` (useBulkApprove) so container (Batch 5) wires list+counts+navBadgesStore refresh.
- Batch 5 remains: container rewrite, redirect, bell, WebOrdersInbox deletion, mobile wiring (cards use OrderCard, pb-40 while bar visible), full verification.

---

## Batch 5 (Container, routing, removal, mobile, verification) — COMPLETE (5.1–5.7, 5.x, 5.y, 5.z); 5.8 is human QA

### Completed
- 5.1 `list/OrderListView.porAprobar.test.tsx` (9 tests: default call shape, empty, error+retry, approve refresh list/counts/navBadges + toast, WA002 stays in modal w/o refresh, WA001 refresh, reject blank/with reason/cancel) written RED first, then GREEN.
- 5.2 `OrderListView.tsx` rewritten as thin container (URL single source, per-query `{key,value}` state, Tabs global counts, OrdersToolbar, Pending/All tables + mobile OrderCard list, OrdersFooter, BulkActionBar + result modal, decision/PDF/WhatsApp/confirm modals, full RowActionId dispatch). `OrderListView.web.test.tsx` rewritten (16 tests incl. mobile).
- 5.3 `/pedidos/web` -> `<Navigate to="/pedidos?tab=por-aprobar" replace />`; viewTitle maps to Pedidos leaf (tests added).
- 5.4 NotificationBell navigates to `/pedidos?tab=por-aprobar` (test updated).
- 5.5 Deleted `WebOrdersInbox.tsx` + test; removed `listPendingWebOrders` and types (no callers) and its tests. DB RPC `list_pending_web_orders` left untouched (no migration).
- 5.6 Mobile: tablist `overflow-x-auto`, row menu `data-presentation="sheet"`, bulk bar fixed `bottom-16`, `pb-40` while visible (RTL class assertions).
- 5.7 Verification below.
- 5.x EN placeholders: 110 translated (status 5, common 28, orders 77); `src/config/enLocalePlaceholders.test.ts` ratchet added. 2171 "[EN]" remain in other namespaces (customers, empleados, quincenas, configuracion, empresa, asistenteIa, permisosMatrix, goLive, horasExtras, viaticos, incapacidades, permisos, anticipos, descuentos, vacaciones, reportes, etc.) of 2281 original: pre-existing app-wide debt, out of scope, listed in test allowlist.
- 5.y Expand hidden outside Por aprobar (AllOrdersTable, OrderCard `expandable = variant==='pending'`), tests added.
- 5.z Loading `role="status"`, error `role="alert"` + retry, empty states by tab/filters.

### Extras beyond tasks
- `useOrderApproval` (`useCanApproveOrders.ts`) now returns `{canApprove, canDispatch, isLoading}` (canDispatch = despacho.can_view) for navBadges refresh and "Ver en Despacho"; new `useCanApproveOrders.test.tsx` (3 tests).
- `ORDER_LIST_SELECT` customers now includes `source`; `OrderExpandedRow` keeps the guest-WhatsApp "confirm by WhatsApp" note for Pending (2 tests).
- New key `orders.list.error.title` (es+en).

### TDD evidence (Batch 5)
| Task | RED | GREEN |
|---|---|---|
| 5.1/5.2 container | 9 porAprobar tests failing vs old container | 9 pass after rewrite |
| 5.3/5.4 | 5 failures (AdminApp redirect, viewTitle, Bell) | pass after source edits |
| 5.x | enLocalePlaceholders test failing | pass after translation |
| 5.y | has-no-expand tests failing | pass |
| canDispatch/guest note/select source | tests failing | pass |

### Verification (5.7)
- `npx vitest run`: 168 files (167 passed, 1 failed), 2114 tests (2113 passed, 1 failed: accepted excelUtils 'Manzana').
- `npx tsc --noEmit -p tsconfig.app.json`: clean.
- eslint on touched dirs: no errors in files created/rewritten by this batch (after fixing one `any`). Pre-existing errors remain in untouched logic: RepeatOrderBanner.tsx, useOrderActions.ts, useOrderCalculations.ts, webOrderRules.test.ts, NotificationBell.tsx (any/empty catch), NotificationBell.test.tsx (any, only mocks), UserMenu.tsx; plus other dirs' pre-existing warnings.
- i18n es/en parity: covered by the existing parity test (passing).

### Notes / gotchas
- Desktop tables (`hidden md:block`) and mobile cards (`md:hidden`) are both in the DOM; tests use `getAllBy*`.
- Mocking authStore without `getState` requires also mocking `utils/logger` (real Logger calls `useAuthStore.getState`).
- Unused i18n keys remain: `orders.web.inbox/inboxDesc/goToInbox/empty/loading/refresh/retry...` (parity kept; cleanup optional).

### 5.8 Manual QA checklist (human, NOT performed)
See task 5.8 in tasks.md: default tab Por aprobar + global counts unaffected by search; ordering; search folio/name/phone/special chars; Canal Web; Vendedor "Sin asignar"; availability; Esperando alert; single expand; menu per status/portal/keyboard; legacy Pending Aprobar disabled; vendedor-only no approve/bulk -> Todos; bulk approve 3 with one stock failure; multi-role supervisor Cancelar; `/pedidos/web` and bell redirect; mobile 390px cards/sheet/bulk bar above bottom nav; es/en labels.
