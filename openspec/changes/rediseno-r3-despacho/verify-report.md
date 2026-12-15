# Verification Report: rediseno-r3-despacho (R3a)

**Change**: rediseno-r3-despacho (frontend only, no migrations)
**Mode**: Strict TDD (artifact store: hybrid)
**Date**: 2026-12-15
**Verdict**: PASS WITH WARNINGS (0 CRITICAL / 8 WARNING / 6 SUGGESTION)

---

## Completeness

| Metric | Value |
|--------|-------|
| Tasks total | 33 (1.1-1.12, 2.1-2.6, 3.1-3.7, 4.1-4.4, 5.1-5.4) |
| Complete | 32 (5.1-5.3 marked [x] by this verification) |
| Incomplete | 1: 5.4 manual QA (PENDING, human) |

---

## Build & Tests Execution

**Tests** (`npx vitest run`): 196 files passed, 1 failed (197); 2437 passed, 1 failed (2438). Only failure: `src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row to a clean product object` ('Manzana'), accepted pre-existing baseline. Matches the orchestrator's run.

**Type check** (`npx tsc --noEmit -p tsconfig.app.json`): exit 0, no output.

**ESLint** (`npx eslint src/ui/features/dispatch src/ui/features/orders src/ui/components src/services src/store src/hooks src/utils/permissionUtils.ts`): exit 1, 104 problems (87 errors, 17 warnings). ALL are in files NOT touched by this change, except two lines in touched files that are old committed code:
- `src/services/orderService.ts:710,713` `no-explicit-any` in `getOrderItems` (git blame: commit 7e6f91d, 2026-11-16).
- `src/ui/features/orders/OrderListView.web.test.tsx:14` `no-explicit-any` (commit 5d1d19eb, 2026-12-02).
- Zero findings in any new/modified file under `dispatch/`, `SidePanel*`, `RowActionsMenu*`, `PDFPreviewModal*`, `useMediaQuery*`, `navBadgesStore*`, `useNavBadges*`, `permissionUtils*`, `orderSearch*`. The only `react-hooks/set-state-in-effect` hits are `EmpleadoCombobox.tsx:47` and `PWAInstallPrompt.tsx:24` (untouched). No new warnings. Task 5.3 = PASS (baseline-relative).

**Coverage**: not run (not requested; no threshold configured).

---

## TDD Compliance

| Check | Result |
|-------|--------|
| apply-progress has TDD evidence tables per batch | Yes (Batches 1-4) |
| RED observed on pure modules / service / SidePanel / RowActionsMenu / nav store | Yes ("module not found" / N failing) |
| Characterization first, green on OLD code (1.1) | Yes (16/16), migrated in 3.7 changing only isolated points |
| Safety net on modified files | Yes (existing tests kept green: RowActionsMenu 13, orderSearch 13, nav store 9, useNavBadges 6, OrderListView 22) |
| Triangulation | Adequate (it.each on status/tone/panel primary; both-direction toggles; multi-role matrix) |

**TDD WARNING (W1)**: Batch 3 admits container tests (3.4 board, 3.5 realtime, 3.6 mobile) and `useMediaQuery` were written before/alongside implementation and first run green with NO observed RED against the new code (RED was "old table container does not provide new API"). Task 2.6 (interim wiring) is explicitly an integration of already-green components with no new production code. Behavior is covered, but the test-first proof is weaker for these.

**Hook test naming deviation**: hook tests are `.test.tsx` not `.test.ts` as in tasks.md (renderHook convention). Cosmetic.

### i18n determinism (Batch 1 order-dependent bug)
All new component/integration tests mock `react-i18next` via `dispatchTestUtils.i18nMock` (t returns key + `k=v`) or an inline key-echo mock; `dispatchI18n.test.ts` builds an isolated `i18next.createInstance()` and reads locale JSON via `import.meta.glob`. `SidePanel` is i18n-free (`closeLabel` prop). No test depends on the global i18n singleton. Deterministic.

### Test layer distribution
Unit: params, columns, format, actions, candidates, permissionUtils, orderSearch, service (mocked chain), nav store. Hook (renderHook): board, selectedOrder, dispatcherOptions, dispatchActions, useNavBadges, useMediaQuery. Component (RTL): SidePanel, RowActionsMenu, PDFPreviewModal, Card, Column, Board, Toolbar, GoodsTable, Panel. Integration (RTL, MemoryRouter): container board/realtime/mobile/characterization, OrderListView deep link. No E2E (none configured).

---

## Spec Compliance Matrix

Legend: COMPLIANT = passing test proves it; PARTIAL = passes but covers part or relies on unchanged/mocked behavior; no scenario is FAILING or UNTESTED.

### admin-dispatch-board

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Header and layout | Three columns | `board.test > header ... three columns with REAL counters`; `DispatchBoard.test > never renders a Cancelled column` | COMPLIANT |
| | No route sheet | `board.test > no route-sheet print button...`; `DispatchBoard.test` | COMPLIANT |
| Column data/counters | Counter is real | `DispatchColumn.test > REAL counter (not loaded length)`; `orderService.dispatch.test > 3 consultas con count exacto` | COMPLIANT (count = filtered exact, SPEC DRIFT D3) |
| | Delivered window | `dispatchColumns.test > sin rango: ventana 7 dias`; `orderService.dispatch.test > ventana de Entregados` | COMPLIANT |
| | Delivered order | `dispatchColumns.test > orden antiguos ... Entregados delivered_at DESC fijo`; service `orden por columna` | COMPLIANT |
| Load-more | Load more | `board.test > load more asks ONLY that column`; `useDispatchBoard.test > loadMore(col)`; `DispatchColumn.test > +N más N = count - loaded` | COMPLIANT |
| | Exhausted | `DispatchColumn.test > hides +N más when everything is loaded` | COMPLIANT |
| Order card | Assigned dispatcher | `DispatchCard.test > Despacha: <name>` | COMPLIANT |
| | Unassigned | `DispatchCard.test > Sin despachador in alert style` | COMPLIANT |
| | Multiple products | `DispatchCard.test > summarizes several products` | COMPLIANT |
| Card actions menu | Menu order Approved | `DispatchCard.test > menu in matrix order`; `dispatchActions.test > Approved + todos...` | COMPLIANT |
| | Confirmar entrega first | `board.test > In Preparation: Confirmar entrega is first`; `dispatchActions.test` | COMPLIANT |
| | Cancel gated | `board.test > cancel hidden for despachador`; `multi-role`; characterization `despachador puro NO ve Cancelar` | COMPLIANT |
| | Whoever starts handles | `board.test > Empezar a preparar ... calls the service and refetches`; `service > startPreparation conserva handled_by = actor` | COMPLIANT (modal kept, DRIFT D1) |
| | Confirm delivery | `board.test > Confirmar entrega ... confirms through a modal`; `dismissing the ConfirmModal does not call the service` | COMPLIANT |
| | Action failure | `useDispatchActions.test > generic failure`; `board.test > a failed action does NOT refresh badge` | COMPLIANT |
| Side panel content | Maps link | `DispatchPanel.test > open in map link`; `dispatchFormat.test > mapsUrl` | COMPLIANT |
| | Contact links | `DispatchPanel.test > contact: WhatsApp and tel`; `dispatchFormat > telUrl/whatsappUrl` | COMPLIANT (WhatsApp via `buildWhatsAppChatUrl` link, not `openWhatsApp` call; equivalent) |
| | Missing data | `DispatchPanel.test > missing address/phone/notes degrade` | COMPLIANT |
| | Dispatcher read-only | `DispatchPanel.test > dispatcher is READ-ONLY plain text` | COMPLIANT |
| | Product without photo | `DispatchGoodsTable.test > placeholder and no broken img` | COMPLIANT |
| Loaded checkboxes | Toggle updates counter | `DispatchGoodsTable.test > X de N cargado both ways` | COMPLIANT |
| | Never blocks | `DispatchGoodsTable.test > never blocks`; `board.test > panel primary goes through ConfirmModal` (0 checked) | PARTIAL (no dedicated "0 of 2 checked then confirm delivery" test; no gating code exists) |
| | Not persisted | `DispatchGoodsTable.test > never persists (fetch spy)`; `DispatchPanel.test > switching order resets` | PARTIAL (no explicit close+reopen test; reset proven via remount on key) |
| Panel footer | Approved footer | `DispatchPanel.test > Approved: primary Empezar a preparar` | COMPLIANT |
| | In Preparation footer | `DispatchPanel.test > In Preparation: Confirmar entrega` + `board.test` modal | COMPLIANT |
| | Delivered | `DispatchPanel.test > it.each Delivered/Cancelled/Pending: no primary` | COMPLIANT |
| | Double click | `DispatchPanel.test > disabled while processing`; `useDispatchActions.test > processing flag` | COMPLIANT |
| Search/filters/order | Search by folio | `orderService.dispatch.test > busqueda UNA pre-consulta`; existing `orderSearch.test` | PARTIAL (mocked; real DB match not exercised) |
| | Special characters | `service > caracteres especiales a,b)(`; `orderSearch.test` | COMPLIANT |
| | Sin despachador | `board.test > Sin despachador goes to URL and every column query`; `orderSearch.test handledBy none` | COMPLIANT |
| | Dispatcher options source | `useDispatcherOptions.test`; `dispatcherCandidates.test` | COMPLIANT |
| | Order flip | `dispatchColumns.test > orden recientes`; `DispatchToolbar.test > both sort orders` | COMPLIANT (values DRIFT D2) |
| | Date range | `dispatchColumns.test > rango REEMPLAZA la ventana`; `DispatchToolbar.test > ISO desde/hasta`; `DispatchColumn.test > subtitle range` | COMPLIANT (DRIFT D4: spec says window "in addition") |
| URL parameters | Restore filters | `board.test > restores filters from URL`; `dispatchParams.test` | COMPLIANT (DRIFT D2) |
| | Deep link | `board.test > pedido beyond loaded cards fetches and opens` | COMPLIANT |
| | Unknown pedido | `board.test > unknown pedido: info toast and pedido removed`; `useDispatchSelectedOrder.test` | COMPLIANT (toast = info message, DRIFT D5) |
| | Invalid param | `dispatchParams.test > orden invalido`; `board.test > invalid params fall back` | COMPLIANT |
| | Close clears param | `board.test > opening a card sets pedido ...; closing removes it` | COMPLIANT |
| | (Cancelled pedido) | `board.test > a Cancelled order opens read-only` | DRIFT D6 (spec says panel MUST NOT open) |
| Loading/empty/error | Loading | `DispatchBoard.test > skeletons`; `DispatchColumn.test` | COMPLIANT |
| | Empty column | `DispatchColumn.test > empty distinguishes filtered from nothing` | COMPLIANT |
| | Column error | `DispatchBoard.test > an error in one column does not break others`; `useDispatchBoard.test > error aislado + retry`; `service > aislamiento de error` | COMPLIANT |
| Realtime | Cancellation toast | `realtime.test > remote cancellation toasts + refetches`; characterization (d) | COMPLIANT |
| | Open panel cancelled | `realtime.test > cancelling the OPEN order closes panel and removes pedido` | COMPLIANT |
| Mobile | Tabs per status | `mobile.test > 3 tabs with REAL counts`; `only active column visible` | COMPLIANT |
| | Fullscreen panel | `mobile.test > panel w-full md:w-[36rem]`; sheet menu test | PARTIAL (class assertion only; jsdom has no layout) |
| Access control | No permission | none new (gating unchanged: old container had no `canView` either; route/nav level) | PARTIAL (unchanged behavior, no test) |
| | Despachador role | `dispatchActions.test > despachador sin canCancel`; `board.test` | COMPLIANT |
| Status tone | Same tone as StatusBadge | `DispatchColumn.test > it.each shared status tone literal classes`; `orderStatusTone.test` | COMPLIANT |
| i18n | Locale parity | `dispatchI18n.test > same keys / used keys exist / no [EN]` | COMPLIANT |
| | English | `dispatchI18n.test > English render smoke` | COMPLIANT |

### ui-primitives
| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Single status color source | Each status / Unknown | `src/config/orderStatusTone.test.ts` (existing, green); `DispatchColumn.test` consumes it; `ORDER_STATUS_CONFIG` kept derived | COMPLIANT |
| SidePanel | Open and label | `SidePanel.test > modal dialog labelled by title, portaled` | COMPLIANT (prop `isOpen`/`closeLabel`, DRIFT D7) |
| | Close paths | `SidePanel.test > button / overlay / Escape` | COMPLIANT |
| | Focus handling | `SidePanel.test > initial focus, Tab, Shift+Tab traps, restore focus` | COMPLIANT (see W3) |
| | Closed | `SidePanel.test > renders nothing when closed, no scroll lock` | COMPLIANT |
| | Width/no max-w-md | `SidePanel.test > literal layout, never max-w-md`; rg confirms no `max-w-md` in new code (only a comment) | COMPLIANT (spec text `max-w-[40rem]` vs impl `md:w-[36rem]`, DRIFT D7) |

### admin-shell-navigation
| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Nav badges | Count service filters | existing `orderService` countByStatus tests (green) | COMPLIANT |
| | Tenant isolation | `navBadgesStore.test > aislamiento entre tenants` (4 cases) | COMPLIANT |
| | Pedidos badge | `navBadgesStore.test > consulta Pending...` | COMPLIANT |
| | Despacho badge 9+2=11 | `navBadgesStore.test > Despacho = Approved + In Preparation`; `MainLayout.test` 7+2=9 | COMPLIANT |
| | Only one status | `navBadgesStore.test > solo hay pedidos en un estado` | COMPLIANT |
| | Zero hides | `SidebarNav.test > oculto con 0`; store `cero se guarda como 0` | COMPLIANT |
| | No permission, no query | `navBadgesStore.test > canDespacho=false`; `useNavBadges.test > gating por canView` | COMPLIANT |
| | Failure degrades silently | `navBadgesStore.test > error: Logger.warn, conserva valor previo`; `useNavBadges.test > si falla...` | COMPLIANT |

### admin-orders-list
| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Row actions menu | Ver en Despacho deep link | `OrderListView.web.test > "Ver en Despacho" abre el panel: /despacho?pedido=ord-77` | COMPLIANT |
| | Other menu scenarios | existing R2a tests (green, unchanged semantics) | COMPLIANT |

**Compliance summary**: ~56 scenarios checked; ~50 COMPLIANT, 6 PARTIAL, 0 FAILING, 0 UNTESTED. (Plus 6 spec-drift items below where tests prove the design, not the spec text.)

---

## Design Adherence

| Decision | Followed? | Notes |
|---|---|---|
| URL state via `useSearchParams` + pure parse | Yes | |
| `getDispatchColumns` 1+3 requests, search resolved once, `range(0,limit-1)`, filtered count | Yes | `resolveSearchFilter(tenantId, q, 50)` once |
| Load-more per-column limit, derived reset | Yes, with edge bug (W3b) | |
| Panel data embedded in `DISPATCH_SELECT` | Yes | |
| Delivered 7d window replaced by date range | Yes | |
| `orden` antiguos/recientes | Yes | |
| Dispatcher options from `user_profiles` (`getUsers` + `isDispatcherCandidate`), not `dispatchers` | Yes | rg: `dispatchers` only in comments |
| Selected order: board first, else `getDispatchOrder`, not found -> toast + remove (replace) | Yes | `removePedido` uses `{replace:true}` and preserves other params |
| `getDispatchActions` matrix; panel primary/menu helpers | Yes | |
| Gating: `canDispatch` (despacho.can_view), cancel via `getUserRoles` admin/supervisor | Yes | |
| Stale write: `.select('id')` -> `DispatchStaleError` -> warning toast + refetch | Yes | start + deliver only; cancel unguarded (W4) |
| "Cargado" as `Set` in component state, `key` remount | Yes | |
| `navBadgesStore.refetch()` w/ remembered params | Yes | tenant isolation preserved (refetch delegates to `refresh`; `lastParams` nulled on logout) |
| `useDispatchActions` slim, `Promise<boolean>` | Yes | `OrderDetailView` unaffected |
| Realtime: one channel, deps `[tenantId]`, refs for handlers | Yes | |
| SidePanel layout literal, never `max-w-md` | Yes | |
| RowActionsMenu `elevated` + Esc preventDefault; PDF `z-[100]` | Yes | |
| No direct UPDATE of `handled_by` for assignment | Yes | only `startPreparation` sets it (as spec'd) |
| No new `[EN]` | Yes | parity test + removed 15 legacy dispatch `[EN]` keys; `dispatch` removed from ratchet allowlist |
| File changes table | Yes, extra: `DispatchActionsMenu.tsx`, `dispatchTestUtils.ts`, `useMediaQuery.ts`, deleted `ReadOnlyOrderItemsTable.tsx` (zero importers) | benign |

---

## SPEC DRIFT (design/user decision wins; orchestrator to edit specs)

**D1. "Empezar a preparar" keeps a ConfirmModal** (user decision 2026-12-15). `admin-dispatch-board`, requirement "Card actions menu": replace
"Confirmar entrega y Cancelar pedido MUST ask confirmation (ConfirmModal) before executing."
with
"Empezar a preparar, Confirmar entrega y Cancelar pedido MUST ask confirmation (ConfirmModal) before executing; dismissing the modal MUST NOT call the service."
Scenario "Whoever starts handles": "WHEN D confirms Empezar a preparar" (already worded as confirm; keep). Requirement "Panel footer actions": change "for Approved the panel footer MUST show primary "Empezar a preparar"" to add "(ConfirmModal)".

**D2. `orden` values.** Requirement "URL parameters": replace "`orden` (`asc`|`desc`)" with "`orden` (`antiguos`|`recientes`; default `antiguos` omitted)". Scenario "Restore filters": `/despacho?q=Maria&orden=recientes`.

**D3. Counter = filtered exact count from the same row query (not head-only).** Requirement "Column data and counters": replace "(head-only exact count for the same filters, not the loaded rows)" with "(exact `count` of the same filtered query that returns the rows, obtained in that same request; not the number of loaded rows)".

**D4. Date range replaces the Entregados 7-day window.** (a) "Column data and counters": append "when no date range (`desde`/`hasta`) is set; with a date range, the range replaces the 7-day window and the counter counts the range". (b) "Search, filters and order": replace `"Entregados" window is applied in addition to date filters` with `with a date range set, the range replaces the Entregados 7-day window (Entregados subtitle reads "En el rango de fechas")`. Add scenario: "GIVEN desde/hasta set WHEN rendered THEN Entregados lists deliveries whose order was created in range regardless of age and the subtitle changes".

**D5. Unknown pedido info message = toast** (`dispatch.panel.notFound`, type info). "URL parameters": replace "an info message MUST be shown" with "an info toast MUST be shown and `pedido` MUST be removed from the URL with history replace".

**D6. Cancelled/Pending (and any existing, accessible) order opens read-only.** "URL parameters": replace "(not found, Cancelled, or no access) the panel MUST NOT open" with "(not found or no access) the panel MUST NOT open; an existing order that is not on the board (e.g. Cancelled, Pending) MUST open read-only with no workflow actions". Add scenario "Cancelled deep link: panel opens without footer actions". Consider restricting to board-relevant statuses (see S2).

**D7. SidePanel contract** (`ui-primitives`): replace "when `open`" with "when `isOpen`"; add "required `closeLabel` (accessible text of the close button; the primitive is i18n-free)"; replace "width capped by an arbitrary-value class (e.g. `max-w-[40rem]`, not `max-w-md`)" with "fixed width `md:w-[36rem]` (literal arbitrary-value class; never `max-w-md`), `w-full` on mobile"; add layering "panel z-[60], overlay z-[55]".

**D8. Realtime scope.** `Realtime` requirement says "subscribe to order changes and refresh columns and counters"; implementation (as old code and design) subscribes only to `UPDATE status=Cancelled`. Replace with "The board MUST subscribe to order cancellations (UPDATE with `status=Cancelled`) and, on event, show a toast, refresh columns and nav badges, and close the open panel if it is that order. Live refresh for other status changes is out of scope (R3b)."

---

## Issues Found

**CRITICAL**: None.

**WARNING**

- **W1 (TDD)** Batch 3 container tests and `useMediaQuery` written alongside code, no observed RED (see TDD Compliance). Accepted by apply-progress; record only.
- **W2 SidePanel Esc/focus robustness** `src/ui/components/SidePanel.tsx:49-67,76-83`. Esc and the Tab trap live on the dialog container `onKeyDown`, and the dialog has no `tabIndex={-1}`. Clicking non-focusable panel content (text, empty area) moves `document.activeElement` to `body`; from then on Esc does NOT close the panel and Tab escapes behind the overlay. Fix: `tabIndex={-1}` on the dialog div (clicks then focus the container, keeping key events inside) and/or re-focus the close button/container when focus leaves; add a test "click on panel text then Esc closes".
- **W3 SidePanel accessible name** `SidePanel.tsx:85` + `DispatchPanel.tsx:50-75`. `aria-labelledby` points to the whole title block (badge, date, customer, folio, vendedor, total, "contra entrega"): screen readers read a long paragraph as the dialog name. Fix: label only the customer `h2` (give SidePanel an optional `labelId`/`ariaLabel`, or move the metadata out of the labelled node).
- **W3b Load-more limits restored on A -> B -> A filter change** `useDispatchBoard.ts:44-50`. `limitsState` keeps `{filterKey: A, limits: 20}`; after changing to B and back to A, `limits` is derived as 20 again but the fetch effect loads with `DEFAULT_DISPATCH_LIMITS` (10). UI shows 10 rows while `refetch`/`loadMore` use 20/30 (jumps). Fix: on filter change reset `limitsState` (e.g. set it inside the same promise callback that stores `state`, or fetch with `limits` and key them together). Add test: loadMore, change filter, restore filter, assert the request limit is 10.
- **W4 `cancelOrder` has no status guard** `orderService.ts:818-827`. If another user delivers the order while a cancel confirm is open, `cancelOrder` cancels a Delivered order and the stale-detection added for start/deliver does not cover it. Pre-existing and R3b territory (design: "detection only, no DB guard"), but now reachable from a panel that may be stale. Fix (cheap): `.in('status', [Approved, In Preparation]).select('id')` + `DispatchStaleError` on 0 rows, or defer explicitly to R3b and note it.
- **W5 Stale closure in toolbar patches** `DispatcherDashboard.tsx:55-56` + `DispatchToolbar.tsx:40-44`. `patch` spreads the `params` captured at render time; the debounced search timer (300ms) calls the `onChange` of the render where the key was typed. Changing another filter (or opening/closing a panel) inside that window gets overwritten when the timer fires. Fix: `setSearchParams(prev => serialize({...parse(prev), ...next}))` (functional form).
- **W6 Panel stays actionable until refetch lands** `DispatcherDashboard.tsx:104-121`. After a successful start/deliver `isProcessingId` clears before `board.refetch()` resolves, so the primary button is clickable again with the OLD status for a moment; a second confirm yields a `DispatchStaleError` toast (handled, but confusing). Fix: await `board.refetch()` before `setConfirm(null)`/clearing processing, or disable actions until `board.fetchedAt` changes.
- **W7 Search/filter writes use history push** `patch` in `DispatcherDashboard.tsx:55`. Every debounced search and filter change adds a history entry, and closing the panel (`patch({pedido:''})`) pushes too, so Back after closing reopens the panel. Matches R2a pattern? (R2a also uses push for filters.) Consider `replace` for `q` and for closing the panel, push only for opening.

**SUGGESTION**
- S1 `orderService.ts` diff: unrelated reformat `const BLANK_REASON =/^[\s ]*$/;` (missing space). Restore `= /`.
- S2 `getDispatchOrder` returns any order of the tenant (Draft included). `/despacho?pedido=<draft>` opens a read-only panel for a Draft/Pending order. Restrict deep-link fetch to statuses Approved/In Preparation/Delivered/Cancelled or show notFound for Draft/Pending.
- S3 Realtime channel filter is only `status=eq.Cancelled` (no tenant filter); RLS on realtime covers tenant isolation, same as the old code. Optionally add a tenant guard in the handler (`payload.new.tenant_id === tenantId`).
- S4 Toolbar does not validate `desde > hasta` (min/max on the date field only constrains the picker). A reversed range returns empty columns.
- S5 Filter change while the panel is open (browser Back) blanks the board and unmounts the panel until the new board loads, then refetches by id (flicker). Keep the last selected order while `board.isLoading`.
- S6 Extra tests worth adding: "close and reopen panel -> unchecked" and "deliver with 0 of N checked proceeds" at container level (PARTIAL rows above); a `useMediaQuery` mobile-sheet assertion with real `matchMedia` stub is present, keep.

---

## Pre-existing / out of scope
- `src/utils/excelUtils.test.ts` 'Manzana' failure.
- 87 ESLint errors / 17 warnings in untouched legacy files (`OrderDetailView`, `OrderSummaryView`, stores, `useNetworkHealth`, `PWAInstallPrompt`, `EmpleadoCombobox`, `ProductGrid`, ...).

---

## Post-verify fixes (2026-12-15, orchestrator-confirmed)

W2, W3, W3b, W4, W5, W6, W7 and S1 fixed under strict TDD (RED observed per finding; details in apply-progress.md "Verify fixes", tasks 5.5-5.12). W4: guard lives in new `orderService.cancelDispatchOrder` (Approved/In Preparation only, 0 rows -> DispatchStaleError); `cancelOrder` unchanged because `useOrderActions` (OrderListView, OrderDetailView) cancels other statuses. Spec drift D1-D8 plus the fixed behaviors applied to the delta specs. W1 (TDD evidence gap in batch 3) remains recorded. Deferred to R3b: DB-level state guards, S2 (deep-link status restriction), S3, S4, S5; awaiting the onStale refetch.

Re-run by orchestrator: `Test Files 1 failed | 196 passed (197)`, `Tests 1 failed | 2452 passed (2453)` (only the accepted excelUtils 'Manzana'); tsc exit 0.

## Manual QA checklist (5.4, PENDING for the human)

Probar en desktop (>= 1024px) y mobile (390px), con usuarios admin, supervisor, despachador puro, y un usuario multi-rol (despachador + supervisor):

1. Tablero: 3 columnas (Por preparar, En preparacion, Entregados) con contadores reales (comparar con el conteo en BD); no hay columna Cancelados ni "Imprimir hoja de ruta".
2. "+N mas": con >10 pedidos en una columna aparece "+N mas" (N = restantes), carga 10 mas solo en esa columna; desaparece al agotar.
3. Entregados: solo ultimos 7 dias; al poner un rango de fechas el subtitulo cambia a "En el rango de fechas" y aparecen entregas mas antiguas creadas en ese rango.
4. Busqueda: por folio (ej. 0025) y por nombre de cliente; probar `a,b)(` sin errores; limpiar con la X.
5. Despachador: opciones = Todos / Sin despachador / usuarios activos despachador, admin, supervisor (sin vendedores ni contactos de la tabla `dispatchers`); filtra todas las columnas y sus contadores.
6. Orden: "Mas antiguos primero" (default) y "Mas recientes primero" voltean Por preparar y En preparacion.
7. URL: recargar con `?q=Maria&orden=recientes` restaura filtros; `?orden=zzz` usa el default; boton Atras restaura el estado anterior; escribir en el buscador no llena el historial en exceso.
8. Deep link: `/despacho?pedido=<id>` abre el panel (probar un pedido mas alla de los primeros 10 y uno En preparacion); un id inexistente muestra toast informativo y limpia `pedido`; cerrar el panel quita `pedido` y conserva los demas parametros.
9. Panel: estado + "Recibido el", cliente + folio (ultimos 4 en negrita), "Vendedor · Total · Contra entrega"; direccion con "Abrir en mapa" (pestana nueva); contacto con WhatsApp y Llamar; notas solo si existen; tabla de mercaderia con foto/placeholder; "X de N cargado" se reinicia al cerrar/cambiar de pedido y NUNCA bloquea acciones; Despachador solo lectura; pedido sin direccion/telefono/notas no rompe.
10. Acciones (desde tarjeta y desde panel): Empezar a preparar (pide confirmacion; queda `handled_by` = quien empieza), Confirmar entrega (confirmacion), Cancelar pedido (solo admin/supervisor, tambien multi-rol; el despachador puro no lo ve); descartar el modal no cambia nada; doble clic en el boton primario no envia dos solicitudes.
11. Estado viejo: abrir el mismo pedido en dos navegadores, mover en uno, accionar en el otro -> toast "cambio de estado" y el tablero se refresca.
12. Capas: "Ver PDF" abre el modal por encima del panel; Esc con el menu "..." abierto dentro del panel cierra solo el menu; luego Esc cierra el panel; Tab no sale del panel; hacer clic en texto del panel y pulsar Esc (verificar W2).
13. Realtime: otro usuario cancela un pedido visible -> toast con folio, la tarjeta desaparece; si su panel esta abierto, se cierra y `pedido` se quita.
14. Badge del sidebar = Aprobados + En preparacion; se actualiza tras acciones sin borrar el badge de Pedidos; 0 oculta el badge.
15. R2a: en Pedidos, "Ver en Despacho" de un pedido En preparacion aterriza en `/despacho?pedido=<id>` con el panel abierto.
16. Mobile 390px: pestanas con conteos (una columna a la vez), panel a pantalla completa y cerrable, menu de tarjeta como bottom sheet, el contenido no queda tapado por la barra inferior.
17. i18n: cambiar a ingles: etiquetas del tablero/panel/filtros en ingles real, sin textos "[EN]".

---

## Verdict

**PASS WITH WARNINGS.** Suite green apart from the accepted baseline failure, tsc clean, ESLint clean on all new/changed code (87 remaining errors are pre-existing in untouched files), every spec scenario has passing evidence or a documented design-wins drift. 0 CRITICAL; 8 WARNING (notably W2 SidePanel Esc after clicking panel text, W3b load-more limit restore, W4 unguarded cancel, W5 stale patch closure) should be addressed or consciously deferred to R3b before archive. Spec drift items D1-D8 must be applied to the delta specs before `sdd-archive`. 5.4 manual QA remains pending.
