# Verification Report

**Change**: rediseno-r2-pedidos
**Version**: N/A (4 delta specs: admin-orders-list, admin-shell-navigation, ui-primitives, web-order-approval)
**Mode**: Strict TDD (orchestrator-injected)

---

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 33 (1.1-1.7 incl. 1.6b, 2.1-2.5, 3.1-3.3, 4.1-4.5, 5.1-5.8, 5.x, 5.y, 5.z) |
| Tasks complete | 32 |
| Tasks incomplete | 1 |

Incomplete: 5.8 Manual browser QA (human, intentionally pending, NOT a failure).

---

### Build & Tests Execution

**Typecheck** (`npx tsc --noEmit -p tsconfig.app.json`): Passed (exit 0, no output). Build not run (rule: never build).

**Tests** (`npx vitest run`): 2113 passed / 1 failed / 0 skipped reported (168 files: 167 passed, 1 failed).
```
FAIL src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row to a clean product object   (accepted known failure 'Manzana')
```
Exit code 1 solely due to the accepted failure; zero regressions.

**Coverage**: Not available (not run).
**ESLint**: not re-run in this phase; apply-progress reports clean on files created/rewritten, with pre-existing errors in untouched logic (RepeatOrderBanner, useOrderActions, useOrderCalculations, webOrderRules.test, NotificationBell any/empty-catch, UserMenu).

---

### TDD Compliance
| Check | Result | Details |
|-------|--------|---------|
| TDD evidence reported | Yes | apply-progress has per-task RED/GREEN/TRIANGULATE/REFACTOR tables for batches 1-4 and RED/GREEN for batch 5 |
| All tasks have tests | Yes | every code task maps to a test file present on disk |
| RED confirmed (tests exist) | Yes | all referenced test files exist (list/*.test.*, orderService.list/countTabs, orderSearch, Tabs/Checkbox/RowActionsMenu, enLocalePlaceholders, useCanApproveOrders, OrderListView.web/porAprobar) |
| GREEN confirmed | Yes | all pass in current run (only accepted failure remains) |
| Triangulation | Yes | boundary tables (waiting 59m/60m/23h59/24h/26h), shared lot 6+6/10 and 4+5/10, legacy/partial bulk |
| Safety net for modified files | Yes | existing orderService/NotificationBell/AdminApp/viewTitle/orderStatusTone tests updated and green |

### Test Layer Distribution
| Layer | Approx files | Tools |
|-------|--------------|-------|
| Unit (pure) | orderListParams, orderAvailability, orderWaiting, orderRowActions, bulkApprove, orderSearch, i18n parity, enLocalePlaceholders | vitest |
| Unit (mock chain) | orderService.list, orderService.countTabs | vitest |
| Component/Integration (RTL) | Tabs, Checkbox, RowActionsMenu, tables, cards, toolbar, footer, bulk bar/modal, hooks, OrderListView.web, OrderListView.porAprobar, NotificationBell, AdminApp | RTL + vitest |
| E2E | none (manual QA 5.8 pending) | n/a |

---

### Spec Compliance Matrix

**admin-orders-list**

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Header and status tabs | Counts are global | `OrderListView.web.test.tsx > muestra los 7 tabs con conteos globales` + `useOrderTabCounts.test > loads global counts` (hook has no search/filter dependency) | COMPLIANT (search-active combo not asserted end to end; structural) |
| | Default tab | `OrderListView.porAprobar.test > con can_approve abre en Por aprobar...` | COMPLIANT |
| | Count refresh | `porAprobar.test > confirma, llama approve y refresca lista, conteos y badges` | COMPLIANT (asserts refresh calls, not decrease/increase values) |
| Ordering and pagination | Per-tab order | `orderListParams.test > por-aprobar -> ascendente / todos -> descendente`; `orderService.list.test > ascending + withItems...` | COMPLIANT |
| | Range label | `OrdersFooter.test > Mostrando X-Y de N page 2 of 60`; `orderListParams.test > 26-50 de 60` | COMPLIANT |
| Search | Phone match | `orderService.list.test > telefono con guion se normaliza a digitos`; `orderSearch.test > con >=3 digitos agrega phone` | COMPLIANT |
| | Special characters | `orderSearch.test > a,b)( ...`; `orderService.list.test > entrada "a,b)(" se sanitiza` | COMPLIANT |
| Filters | Web excludes internal | `orderService.list.test > canal web -> origin=web y channel=tienda` | COMPLIANT |
| | Sin asignar | `orderService.list.test > sellerId 'none' -> is(seller_id, null)` | COMPLIANT |
| Availability | Shared lot summed | `orderAvailability.test > lote compartido 6+6 contra 10`; `PendingOrdersTable.test > availability ... plural` | COMPLIANT |
| | Inactive product | `orderAvailability.test > producto inactivo -> short` | COMPLIANT |
| | All available | `orderAvailability.test > todo disponible -> ok`; `PendingOrdersTable.test > row cells` | COMPLIANT |
| Row columns and waiting | Overdue waiting | `PendingOrdersTable.test > marks overdue waiting (>= 1 day)`; `orderWaiting.test` boundaries | COMPLIANT |
| | Payment by origin | `PendingOrdersTable.test > row cells: ... payment` | COMPLIANT |
| Expandable row | Single expansion | only `OrderListView.web.test > la fila se expande y muestra los productos` and `PendingOrdersTable > expand button toggles`; no test with row A then row B | PARTIAL |
| Row actions menu | Pending menu order | `orderRowActions.test > Pending web...`; `OrderListView.web.test > web Pending: Aprobar ... Rechazar al final` | COMPLIANT |
| | Legacy Pending | `orderRowActions.test > Pending legacy`; `OrderListView.web.test > interno Pending (legacy)` | COMPLIANT |
| | Multi-role cancel | `OrderListView.web.test > supervisor multi-rol ve Cancelar...; vendedor no` | COMPLIANT |
| | No approve permission | `orderRowActions.test > Pending web sin canApprove`; `OrderListView.web.test > sin can_approve abre en Todos...` | COMPLIANT |
| Bulk approve | Partial success | `bulkApprove.test > 3 pedidos, el 2do falla`; `OrderListView.web.test > 2 pedidos, el segundo falla: resumen...` | COMPLIANT |
| | Oldest first | `bulkApprove.test > seleccion en orden arbitrario` | COMPLIANT |
| | Legacy excluded | `bulkApprove.test > pedido interno legacy: no llama al RPC` | COMPLIANT |
| | Hidden without permission | `OrderListView.web.test > sin can_approve ... sin checkboxes`; `PendingOrdersTable > selection checkboxes only ... canApprove` | COMPLIANT |
| Mobile layout | Mobile render | `OrderListView.web.test > tabs con scroll horizontal; tarjetas ... bottom sheet`; `BulkActionBar > sits above the mobile bottom nav`; `> pb-40` test | COMPLIANT (class-level; real viewport = 5.8) |
| Labels and i18n | Locale parity | `ordersListI18n.test > paridad es/en`; `enLocalePlaceholders.test` | COMPLIANT |

**web-order-approval / admin-shell-navigation / ui-primitives** (verified via same suites): `/pedidos/web` redirect (`AdminApp.test > /pedidos/web redirige a /pedidos?tab=por-aprobar`), breadcrumb (`viewTitle.test`), NotificationBell (`NotificationBell.test > pedido_web navega a /pedidos?tab=por-aprobar`), approve/reject/WA002/WA001 migrated from WebOrdersInbox (`OrderListView.porAprobar.test`, 9 tests), Tabs/Checkbox/RowActionsMenu primitives (own RTL suites, all pass).

**Compliance summary**: 24/25 admin-orders-list scenarios fully compliant, 1 PARTIAL (Single expansion), 0 FAILING, 0 UNTESTED. Other three delta specs covered by passing tests.

---

### Correctness (Static)
| Invariant | Status | Evidence |
|---|---|---|
| No DB migrations in this change | OK | `git status --short supabase` empty; migrations referenced (approve_web_order 20261215090000, rpcs 20261217100000) are pre-existing |
| "Editar cantidades"/"Asignar vendedor" absent from UI | OK | `rg` hits only in a code comment (BulkActionBar.tsx:15, orderRowActions.ts:53) and a generic BulkActionBar test fixture label; guard test `orderRowActions.test > nunca ofrece editar cantidades ni asignar vendedor` |
| Preparation first action "Ver en Despacho" gated by canDispatch | OK | orderRowActions.ts L198-202; tests for presence/absence; container navigates `/despacho` (test) |
| "Por aprobar" only es label for Pending order status | OK with notes | constants + `status.pending` es "Por aprobar"/en "To approve". Remaining "Pendiente" hits classified below |
| Search sanitization before `.or()` | OK | orderSearch.ts strips `, ( ) * % \ :` quotes/backtick; both customer pre-query and order filter use sanitized term; customer ids are UUIDs from DB |
| tenant_id on every new/changed query | OK | getOrders, getAllOrders, countByStatus (hence countTabCounts) and customer pre-query all `.eq('tenant_id', tenantId)`. Items embed (`order_items(... products(...))`) is a child of a tenant-filtered parent and relies on RLS, no explicit tenant filter in the embed (see SUGGESTION) |
| Canal filter | OK | Web = origin='web' AND channel='tienda'; WhatsApp = channel='whatsapp' (orderSearch.ts L38-39, tested) |
| Availability mirrors approve_web_order | OK | SQL groups by product_id summing qty, short if product missing / status != 'active' / available < qty. TS identical (missing product => short); tests incl. shared lot |
| Bulk approve | OK | sequential, sorted created_at asc, legacy (origin !== 'web') never calls RPC, failures do not stop, abort between orders, selectable only web Pending with canApprove, container refreshes list + counts + navBadges (tested) |
| /pedidos/web redirect + bell | OK | AdminApp.tsx:273 `<Navigate to="/pedidos?tab=por-aprobar" replace />`; NotificationBell.tsx:185 |
| WebOrdersInbox removed, no dangling | OK | `rg "WebOrdersInbox\|listPendingWebOrders" src` hits only two test describe titles ("migrado de WebOrdersInbox"); DB RPC list_pending_web_orders left (no migration) |
| Cancel multi-role; single expanded row; expand only Por aprobar; empty/loading/error | OK | canCancel from merged roles (admin/supervisor); expand hidden in AllOrdersTable/OrderCard 'all'; `role=status`/`role=alert`+retry; tests present |
| en locale no "[EN]" in status/common/orders | OK | ratchet test `enLocalePlaceholders.test` passes. Remaining "[EN]" debt: 2171 occurrences in other namespaces (en/common.json) |

**"Pendiente" classification** (`rg -n "Pendiente" src public/locales`, 12 es-locale + 11 en-locale + src hits):
- Order-status label hits in the new screen: none. 
- Unrelated meanings (OK): payroll/finiquito/liquidacion (`sueldoPendiente`, `PENDIENTE DE DEFINIR` PDF), vacaciones.estado_pendiente, quincenas.modulo_requiere_datos_badge, anticipos/descuentos col_pendiente/detalle_*, team.status_pending (user invite), AprobadorDashboard quincenaPendiente*, file upload `pendientes` state, contarPendientesProcesar, store "Pendiente de confirmación" (customer storefront sub-label, tests MyOrdersPage/AccountPage/OrderStatusList), DesignSystemView demo badge, orderService.ts:737 comment (dispatch).
- Possibly order-related, outside R2a scope: `DashboardView.tsx:189` KPI "Pedidos Pendientes" (hardcoded, counts `pending_orders`); `dispatch.tab_pending` "Pendientes" (Despacho tab, different queue).

---

### Coherence (Design)
| Decision | Followed? | Notes |
|---|---|---|
| Thin container, URL as single source of state | Yes | OrderListView.tsx via parseOrderListParams; per-query keyed UI state |
| Shared applyOrderFilters for list and export | Yes | used by getOrders and getAllOrders |
| Availability via items embed only in Por aprobar | Yes | `withItems` only for por-aprobar tab |
| Row actions single source (getOrderRowActions) | Yes | table, card, sheet |
| In Preparation first action "Ver en Despacho" (spec amended) | Yes | gated on canDispatch; completeDelivery not wired |
| No migrations, frontend-only | Yes | |
| Extras not in spec/tasks | Deviation (benign) | `useOrderApproval` now returns canDispatch; `toWebOrderError` exported; legacy Pending also gets gated Cancelar; `customers.source` in select for guest-WhatsApp note |

---

### Issues Found

**CRITICAL**: None.

**WARNING**:
1. Scenario "Single expansion" (row A expanded, expanding row B collapses A) has no test at container or table level; implementation uses a single `{key,value}` expanded id so it is structurally correct but unproven. Add one RTL test in OrderListView.web.test.tsx.
2. Scenario "Count refresh" test asserts that list/counts/badges refresh is invoked, not that Por aprobar decreases and Aprobado increases (acceptable given mocks; consider value assertion).

**SUGGESTION**:
1. `src/ui/features/reports/DashboardView.tsx:189` still says "Pedidos Pendientes" (hardcoded) for the pending-orders KPI; align to "Por aprobar" in a follow-up (out of R2a scope). Also review `dispatch.tab_pending` naming.
2. Items embed `order_items(... products(...))` has no explicit tenant filter (relies on parent tenant filter + RLS). Safe today; consider documenting.
3. Unused i18n keys remain (`orders.web.inbox/inboxDesc/goToInbox/empty/loading/refresh/retry...`); cleanup optional.
4. Pre-existing date asymmetry: `dateFrom` uses `T00:00:00` (no Z) while `dateTo` uses `T23:59:59Z`; also `_` is not stripped from ilike terms (harmless wildcard).
5. [EN] placeholder debt: 2171 occurrences in other en/common.json namespaces (customers, empleados, quincenas, ...), tracked by the ratchet test allowlist; schedule separate i18n change.
6. ESLint was not re-run during verify; apply-progress lists pre-existing errors in untouched logic.

**PENDING (not failure)**: Task 5.8 manual browser QA (human).

---

### Verdict
PASS WITH WARNINGS

All 32 non-manual tasks complete; 2113/2114 tests pass (only the accepted excelUtils 'Manzana' failure), tsc clean, no migrations, all key invariants verified; one scenario (single expansion) lacks a dedicated test and manual QA 5.8 remains for the user.

---

### Post-verify

Both WARNINGS closed with tests only (no production code changes; no bug found).

1. **Single expansion: RESOLVED.** `src/ui/features/orders/OrderListView.web.test.tsx > OrderListView - expansion solo donde hay datos > Por aprobar: expandir la fila B colapsa la fila A (una sola expandida)`. Two Pending rows; expands A, then B (queries scoped to the desktop `table`); asserts A's items disappear, B's appear, A `aria-expanded=false` and exactly one expanded button. Proven able to fail: flipping the "A collapsed" expectation made it fail.
2. **Count refresh: RESOLVED.** `src/ui/features/orders/list/OrderListView.porAprobar.test.tsx > OrderListView - Por aprobar: aprobar (migrado de WebOrdersInbox) > tras aprobar, los conteos de los tabs se renderizan actualizados (Por aprobar baja, Aprobado sube)`. `countTabCounts` returns Por aprobar 7 / Aprobado 3 first, then 6 / 4; after approve+Confirmar the tab pills render 6 and 4 (and no longer 7 / 3). Proven able to fail: making the refreshed mock return aprobado 3 made it fail.

Result: `npx vitest run src/ui/features/orders` 23 files, 278 tests passed; `npx tsc --noEmit -p tsconfig.app.json` exit 0.
