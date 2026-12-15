# Apply Progress: rediseno-r3-despacho (R3a)

Mode: Strict TDD (`npx vitest run <path>`). Store: hybrid. No migrations, no build, no commit.

## Batch 1 (1.1 - 1.12): COMPLETE (12/12)

### TDD Cycle Evidence

| Task | Test file | Layer | Safety net | RED observed | GREEN | Triangulation | Refactor |
|------|-----------|-------|------------|--------------|-------|---------------|----------|
| 1.1 | `dispatch/DispatcherDashboard.characterization.test.tsx` | Integration (RTL, mocks at orderService / supabase.channel / toast / auth / useOrderActions) | N/A (new file; OLD code untouched) | N/A by design (characterization: must be green on old code) | 16/16 on OLD `DispatcherDashboard.tsx` | admin/supervisor/multi-role/despachador/Delivered for cancel; confirm vs dismiss for start | Single migration points `loadOrders` / `lastListCall` documented |
| 1.2 | `dispatch/dispatchParams.test.ts` | Unit | N/A (new) | Module not found | 10/10 | invalid orden/tab/dates, round-trip, defaults omitted | Clean |
| 1.3 | `dispatch/dispatchColumns.test.ts` | Unit | N/A (new) | Module not found | 8/8 | asc/desc, window vs range (desde / hasta), filters on all columns | `DispatchColumnQuery` extends service type |
| 1.4 | `dispatch/dispatchFormat.test.ts` | Unit | N/A (new) | Module not found | 15/15 | 2+ cases each (shortFolio, goodsSummary, mapsUrl, telUrl, shortDate) | Clean |
| 1.5 | `src/utils/permissionUtils.test.ts` | Unit | existing 9/9 | 5 new failing (getUserRoles missing) | 14/14 | string/array/roles/dedupe/null | Clean |
| 1.6 | `dispatch/dispatchActions.test.ts` | Unit | N/A (new) | Module not found | 12/12 | status x perms matrix, panel helpers | Removed unused-var hack for separator |
| 1.7 | `dispatch/dispatcherCandidates.test.ts` | Unit | N/A (new) | Module not found | 5/5 | each role, vendedor, multi-role, inactive, empty | Clean |
| 1.8 | `src/services/orderSearch.test.ts` | Unit | existing 13/13 | 3 new failing (handledBy) | 17/17 | none / id / absent / with sellerId | Clean |
| 1.9 | `src/services/orderService.dispatch.test.ts` | Unit (mocked supabase chain) | existing service tests stay green | 17 failing (symbols missing) | 14/14 of 1.9 cases | search once, sanitize, window, filters, error isolation, getDispatchOrder null/error | Logger mocked to silence output |
| 1.10 | same file | Unit | same | 4 failing (stale) observed after 1.9 GREEN | 18/18 | success payload, 0 rows (x2), real DB error propagates | Clean |
| 1.11 | `useDispatchBoard.test.tsx`, `useDispatchSelectedOrder.test.tsx`, `useDispatcherOptions.test.tsx` | Hook (renderHook, spied services) | N/A (new) | Modules not found (referenced before creation) | 8 + 9 + 2 all green | seq guard, derived reset, loadMore/refetch/retry, deep link, not found, network error | Clean |
| 1.12 | n/a | Refactor | - | - | targeted 28 files / 410 tests green | - | Shared types (`DispatchColumnQueryInput`), no duplicated helpers |

Hook test files are `.test.tsx` (project convention for renderHook tests) instead of `.test.ts` named in tasks.md.

### Verification
- Targeted: `npx vitest run src/ui/features/dispatch src/services src/utils/permissionUtils.test.ts` -> 28 files, 410 tests passed.
- Full: `npx vitest run` -> 165/166 files, 2109 passed, 1 failed = accepted pre-existing `src/utils/excelUtils.test.ts` 'Manzana'.
- `npx tsc --noEmit -p tsconfig.app.json` -> exit 0.
- `npx eslint` on touched files: my files clean; 8 pre-existing `no-explicit-any` errors remain in untouched code (`orderService.getOrderItems`, old `DispatcherDashboard.tsx`, old `useDispatchActions.ts`).

### Files
Created: `dispatch/{dispatchParams,dispatchColumns,dispatchFormat,dispatchActions,dispatcherCandidates}.ts`, `dispatch/{useDispatchBoard,useDispatchSelectedOrder,useDispatcherOptions}.ts`, their tests, `dispatch/DispatcherDashboard.characterization.test.tsx`, `src/services/orderService.dispatch.test.ts`.
Modified: `src/services/orderService.ts` (DISPATCH_SELECT, getDispatchColumns, getDispatchOrder, DispatchStaleError, stale detection, `delivered_at`/`image_url`/`handledBy` types), `src/services/orderSearch.ts` (+test), `src/utils/permissionUtils.ts` (+test), `public/locales/{es,en}/common.json` (only `dispatch.panel.notFound`, real EN), `tasks.md`.
NOT touched: old `DispatcherDashboard.tsx`, `useDispatchActions.ts`, `fetchOrdersForDispatch` (deleted in 3.7).

### Decisions / deviations (see report)
- design.md wins: `orden = 'antiguos' | 'recientes'` (spec said asc/desc); filtered exact count in the row query; unknown `pedido` = toast (`info`).
- "Empezar a preparar" KEEPS a ConfirmModal (user decision 2026-12-15). Characterization 1.1(a) stays valid for task 3.4; tasks.md 3.4 text updated.
- `getDispatchColumns` is generic over column id and uses service-owned `DispatchColumnQueryInput` (avoids service -> UI import).
- `DispatchAction` is its own type (id union incl. `confirmDelivery`), same field shape as `RowAction`; `RowActionsMenu.onSelect` takes `string`, so compatible.
- `useDispatchBoard`: `loadMore`/`retry` query ONLY that column (merge), `refetch` re-queries all 3 with current limits; loading per column in `loadingColumns`.
- `useDispatchSelectedOrder` signature: `{tenantId, pedido, boardOrders, boardReady, boardStamp, removePedido}`; `boardStamp` (= board `fetchedAt` ms) refreshes a separately-fetched order when the board refreshes; toast + removePedido on null OR network error.
- `dispatch.panel.notFound` added to es/en now (typed i18n keys make tsc fail otherwise); task 4.3 should still finalize the rest.

### For later batches
- 3.4: ConfirmModal for start stays. Old container passes `handleStartPreparation(order.id, profile.id)` in `onConfirm`.
- 4.3: existing `dispatch.unassigned` and `dispatch.filter_all_dispatchers` have `[EN]` placeholders in en (pre-existing); give real EN when reusing.
- Old `useDispatchActions` now surfaces `DispatchStaleError` as a generic error (3.3 will add the dedicated toast).

## Batch 2 (2.1 - 2.6): COMPLETE (6/6)

### TDD Cycle Evidence

| Task | Test file | Layer | Safety net | RED observed | GREEN | Triangulation | Refactor |
|------|-----------|-------|------------|--------------|-------|---------------|----------|
| 2.1 | `src/ui/components/SidePanel.test.tsx` | Component (RTL) | N/A (new) | Module not found | 14/14 | open/label/portal, literal layout (no `max-w-md`), closed, 3 close paths, Esc ignored when defaultPrevented, initial focus, Tab + Shift+Tab trap, no hijack mid-panel, restore focus, scroll lock | Test helper fixed (children override) |
| 2.2 | `RowActionsMenu.test.tsx` (+5), `orders/PDFPreviewModal.test.tsx` (new, 1) | Component | existing 13/13 RowActionsMenu green | 5 failing (elevated z, Esc preventDefault, panel integration, PDF z-[100]) | 18 + 1 | popover vs sheet elevated, non-elevated unchanged, Esc inside SidePanel closes only the menu, then Esc closes panel | Clean |
| 2.3 | `dispatch/board/DispatchCard.test.tsx` | Component | N/A (new) | Module not found | 9/9 | boxes vs products, assigned vs unassigned, open highlight, menu does not open panel, permission gating | `classList.contains` instead of substring (hover:border-primary/50) |
| 2.4 | `board/DispatchColumn.test.tsx` (10), `board/DispatchBoard.test.tsx` (5) | Component | N/A (new) | Module not found | 15/15 | 3 tones (it.each), real counter vs loaded, "+N mas" N/exhausted/loading, skeleton, empty vs filtered, column error isolated, no Cancelled / no "hoja de ruta" | Clean |
| 2.5 | `board/DispatchToolbar.test.tsx` | Component (fake timers) | N/A (new) | Module not found | 6/6 | debounce single patch, external q sync, unmount cancels timer, dispatcher options, order, ISO dates | Clean |
| 2.6 | `dispatch/DispatcherDashboard.board.test.tsx` | Integration (MemoryRouter, spy on `orderService.getDispatchColumns`) | N/A (new) | N/A: assembled from already-green components (no new production code; the interim composition lives only in the test) | 7/7 | restore filters, invalid params, defaults omitted round-trip, Sin despachador, debounced q, pedido set/removed keeping other params, load-more one column | Clean |

### Verification
- Full: `npx vitest run` -> Test Files 1 failed | 189 passed (190); Tests 1 failed | 2352 passed (2353). The single failure is the accepted baseline `src/utils/excelUtils.test.ts` 'Manzana'.
- `npx tsc --noEmit -p tsconfig.app.json` -> exit 0.
- `npx eslint` on all touched/new files (SidePanel, RowActionsMenu, PDFPreviewModal, dispatch/board, DispatchActionsMenu, dispatchTestUtils, board wiring test) -> exit 0, no output.

### Files
Created: `src/ui/components/SidePanel.tsx` (+test), `src/ui/components/orders/PDFPreviewModal.test.tsx`, `dispatch/DispatchActionsMenu.tsx`, `dispatch/dispatchTestUtils.ts`, `dispatch/board/{DispatchCard,DispatchColumn,DispatchBoard,DispatchToolbar}.tsx` (+tests), `dispatch/DispatcherDashboard.board.test.tsx`.
Modified: `RowActionsMenu.tsx` (+test: `elevated`, Esc preventDefault), `orders/PDFPreviewModal.tsx` (z-[100]), `public/locales/{es,en}/common.json` (dispatch.board/filters/card/actions keys, real EN; `dispatch.unassigned` and `dispatch.filter_all_dispatchers` EN now real), `tasks.md`.

### Decisions / deviations (Batch 2)
- `SidePanel` takes a required `closeLabel` prop (primitive stays i18n-free, like RowActionsMenu `triggerLabel`) and an overlay at z-[55] (`data-testid="side-panel-overlay"`); design did not specify the overlay layer.
- `PDFPreviewModal` lives at `src/ui/components/orders/` (tasks.md said `features/orders`); a new minimal test asserts z-[100].
- RowActionsMenu Esc: handled in BOTH the menu React `onKeyDown` (bubbles through the React tree/portal to SidePanel, which sees `defaultPrevented`) and the existing document listener (also `preventDefault`). Document-only would be too late: React's root listener runs before document's.
- `DispatchActionsMenu` (shared menu mapping `DispatchAction` -> `MenuItem`, icons) added as the single menu builder for card (now) and panel (3.2).
- Mobile (`Tabs`, `hidden lg:flex`, sheet) intentionally NOT done: Batch 3 (3.6). Board takes `menuPresentation` prop ready for it.
- i18n: only keys used by Batch 2 components + the action labels already referenced by `dispatchActions.ts`; `panel.*` (except `notFound`), `realtime`, `errors` stay for Batch 3/4.3. `dispatch` namespace still has legacy `[EN]` keys (ratchet list unchanged).
- Tests mock `react-i18next` (t returns key + `k=v` options) through `dispatchTestUtils.i18nMock`, so they pass in isolation and in the full suite.

### For later batches
- 3.2: use `DispatchActionsMenu` with `elevated` inside `SidePanel`; pass `closeLabel` (needs an i18n key, e.g. `dispatch.panel.close`).
- 3.4: replace the interim composition in `DispatcherDashboard.board.test.tsx` with the real container.
- 3.6: add `activeTab` handling in `DispatchBoard`/`DispatchColumn` (`className` prop already exists on the column).

## Batch 3 (3.1 - 3.7): COMPLETE (7/7)

### TDD Cycle Evidence

| Task | Test file | Layer | Safety net | RED observed | GREEN | Triangulation | Refactor |
|------|-----------|-------|------------|--------------|-------|---------------|----------|
| 3.0 (support) | `dispatch/dispatchFormat.test.ts` (+4) | Unit | existing 15/15 | 4 failing (`whatsappUrl`, `shortDateTime` missing) | 19/19 | valid/invalid phone, local vs DB format, invalid date | Clean |
| 3.1 | `dispatch/panel/DispatchGoodsTable.test.tsx` | Component | N/A (new) | Module not found | 7/7 | toggle both ways, never persists (fetch spy), never blocks, placeholder vs photo, empty | Clean |
| 3.2 | `dispatch/panel/DispatchPanel.test.tsx` | Component (SidePanel portal, i18nMock) | N/A (new) | Module not found | 21/21 | header/maps/contact/notes/degraded data/read-only dispatcher/reset on switch/primary per status (it.each)/disabled while processing/menu gating/elevated z-[70] | Clean |
| 3.3 | `dispatch/useDispatchActions.test.tsx` | Hook | old hook (list state) | 8 failing (old API) | 9/9 | 3 handlers success, processing flag, stale (start + deliver), generic failure, no options | Clean; OrderDetailView tests green |
| 3.4 | `dispatch/DispatcherDashboard.board.test.tsx` (replaces interim 2.6 wiring) | Integration (real container) | characterization (old code) | written before the rewrite against the OLD container: container did not satisfy the new API | 27/27 | URL restore/invalid/round-trip/Sin despachador/debounce/pedido, deep link (loaded, beyond first 10, Cancelled read-only, unknown), actions (start modal, dismiss, deliver first option, panel primary, admin cancel closes panel, despachador/multi-role, no permission, stale, PDF, detail) | Clean |
| 3.5 | `dispatch/DispatcherDashboard.realtime.test.tsx` | Integration | n/a | container did not exist in new form | 6/6 | one channel, no resubscribe on filter change, toast+refetch, open order cancelled closes panel, other order keeps it, removeChannel | Refs for callbacks, deps = tenantId |
| 3.6 | `dispatch/DispatcherDashboard.mobile.test.tsx` (+ `src/hooks/useMediaQuery.test.ts`) | Integration | n/a | container did not exist in new form | 7/7 + 2/2 | tabs+counts, hidden lg:flex, tab param, restore tab, pb-24, w-full md:w-[36rem], sheet vs popover | `DispatchColumn` className default `flex` |
| 3.7 | `dispatch/DispatcherDashboard.characterization.test.tsx` (migrated) | Integration | green on OLD code (Batch 1) | n/a (migration; only `loadOrders` / `lastListCall` + trigger path changed) | 16/16 on the NEW container | same cases a-f | `fetchOrdersForDispatch` deleted |

Note: for the container tests (3.4-3.6) and `useMediaQuery` the test files were written before/alongside the implementation and first run after it (all green on first run); the RED for the container is the old table container not providing the new behavior.

### Verification
- Full: `npx vitest run` -> Test Files 1 failed | 195 passed (196); Tests 1 failed | 2423 passed (2424). The single failure is the accepted baseline `src/utils/excelUtils.test.ts` 'Manzana'.
- `npx tsc --noEmit -p tsconfig.app.json` -> exit 0.
- `npx eslint src/ui/features/dispatch src/hooks/useMediaQuery*.ts` -> clean (old `no-explicit-any` in the dashboard / `useDispatchActions` are gone). Remaining errors only in untouched legacy files (`orderService.getOrderItems`, `OrderDetailView`, stores, `useNetworkHealth`, `PWAInstallPrompt`, ...).

### Files
Created: `dispatch/panel/{DispatchGoodsTable,DispatchPanel}.tsx` (+tests), `dispatch/useDispatchActions.test.tsx`, `dispatch/DispatcherDashboard.realtime.test.tsx`, `dispatch/DispatcherDashboard.mobile.test.tsx`, `src/hooks/useMediaQuery.ts` (+test).
Modified: `dispatch/DispatcherDashboard.tsx` (rewritten as container), `dispatch/useDispatchActions.ts` (slim), `dispatch/dispatchFormat.ts` (+`whatsappUrl`, `shortDateTime`) (+test), `dispatch/board/{DispatchBoard,DispatchColumn}.tsx` (`activeTab`, display className), `DispatcherDashboard.board.test.tsx` (now real container), `DispatcherDashboard.characterization.test.tsx` (migrated), `src/services/orderService.ts` (deleted `fetchOrdersForDispatch`), `public/locales/{es,en}/common.json`, `tasks.md`.

### Decisions / deviations (Batch 3)
- `DispatchPanel` renders its own `SidePanel` (title/footer built inside); the "cargado" reset is `key={order.id}` on `DispatchGoodsTable` inside the panel (container does not need to key it).
- `useDispatchActions({ onStale })`: optional callback (via ref) so the container refetches on `DispatchStaleError`; no options = OrderDetailView usage. New toasts keys `dispatch.success_cancelled`, `dispatch.errors.{stale,start,deliver,cancel}`.
- Container keeps the ConfirmModal open while the request runs (spinner), closes after resolve; on success `board.refetch()`; cancelling the open order calls `removePedido()`.
- Nav badge refresh: NOT called (store has no `refetch` yet). `TODO(4.1)` left in `DispatcherDashboard.runConfirmed`.
- Mobile sheet menu: new `useMediaQuery('(max-width: 767px)')` hook (no existing one in repo).
- `PageHeader` without icon; eyebrow/title/subtitle keys `dispatch.board.{eyebrow,title,subtitle,tabsLabel}`.
- The 4 legacy `[EN]` en keys the container reuses (`modal_start_prep_title`, `modal_deliver_title`, `success_prep_started`, `success_delivered`) were given real English (no new `[EN]`).
- WhatsApp link only when the phone is a valid SV number (same validity as `telUrl`); 8-digit local phones get the 503 prefix.
- Old `dispatch.*` keys now unused by the new dashboard (tab_*, card_*, btn_*, no_orders*, header_*, search_placeholder, filter_status, btn_refresh) are NOT removed: cleanup is 4.4.

### For later batches
- 4.1: add `navBadgesStore.refetch()` and call it from `runConfirmed` (TODO marker) and from the realtime handler (`live.current`).
- 4.3: remaining `dispatch.*` keys are already in es/en with real English; add `dispatchI18n.test.ts` parity test.
- 4.4: dead legacy keys listed above; `Pagination`/`ReadOnlyOrderItemsTable` may now be unused by dispatch (verify other users before deleting).

## Batch 4 (4.1 - 4.4): COMPLETE (4/4)

### TDD Cycle Evidence

| Task | Test file | Layer | Safety net | RED observed | GREEN | Triangulation | Refactor |
|------|-----------|-------|------------|--------------|-------|---------------|----------|
| 4.1 | `src/store/navBadgesStore.test.ts`, `src/hooks/useNavBadges.test.tsx` | Unit / hook | existing 9 + 6 green | 12 failing (Despacho = Approved+InPrep, refetch missing, 9+2=11, partial failure) | 24/24 | 9+2=11, only InPrep present, one of two queries fails -> keeps previous value, refetch reuses params / keeps Pedidos / no-op after logout, tenant isolation tests kept | Clean |
| 4.1 (consumers) | `DispatcherDashboard.board.test.tsx` (+2), `DispatcherDashboard.realtime.test.tsx` (+1 assert) | Integration | 25 + 6 green | 3 failing (`navBadgesStore.refetch` not called after action / realtime cancel) | green | success calls refetch once; failed action does NOT call it | Logger mocked in board test (real Logger threw with mocked supabase) |
| 4.2 | `src/ui/features/orders/OrderListView.web.test.tsx` | Integration | 22 green | 1 failing (`/despacho` without `?pedido=`) | 22/22; orders folder 28 files / 337 tests | id asserted in URL | `encodeURIComponent(order.id)` |
| 4.3 | `dispatch/dispatchI18n.test.ts` | Unit | n/a (new) | 2 failing (15 `[EN]` legacy keys, 15 orphan keys) | 7/7 + enLocalePlaceholders 4/4 | es/en same keys, used keys exist, no `[EN]`, no orphans, EN != ES on labels, real i18next EN render + plural | Removed `dispatch` from ratchet allowlist (now fully translated) |
| 4.4 | covered by 4.3 orphan test + tsc | Cleanup | - | orphan test red before key removal | green | - | see removed list below |

### Verification
- Full: `npx vitest run` -> Test Files 1 failed | 196 passed (197); Tests 1 failed | 2437 passed (2438). Only failure = accepted baseline `src/utils/excelUtils.test.ts` 'Manzana'.
- `npx tsc --noEmit -p tsconfig.app.json` -> exit 0.
- `npx eslint` on touched files -> only a pre-existing `no-explicit-any` at `OrderListView.web.test.tsx:14` (committed code, untouched); everything else clean.

### Files
Created: `dispatch/dispatchI18n.test.ts`.
Modified: `src/store/navBadgesStore.ts` (+test), `src/hooks/useNavBadges.ts` (doc only) (+test), `dispatch/DispatcherDashboard.tsx` (nav refetch in `runConfirmed` + realtime handler), `DispatcherDashboard.board.test.tsx`, `DispatcherDashboard.realtime.test.tsx`, `src/ui/features/orders/OrderListView.tsx` + `.web.test.tsx`, `src/ui/layout/MainLayout.test.tsx` (Despacho badge now Approved+InPrep: mock 7+2=9), `src/config/enLocalePlaceholders.test.ts` (removed `dispatch`), `public/locales/{es,en}/common.json`, `tasks.md`.
Deleted: `src/ui/components/orders/ReadOnlyOrderItemsTable.tsx` (zero importers).
Removed i18n keys (es + en, all verified unused by `rg`): dispatch.{btn_confirm_delivery, btn_refresh, btn_start_prep, card_customer, card_folio, card_items, filter_status, header_desc, header_title, no_orders, no_orders_desc, search_placeholder, tab_delivered, tab_in_preparation, tab_pending} (the 15 legacy `[EN]` ones).
Kept: `Pagination` (still used by 5 other screens), `ORDER_STATUS_CONFIG` (derives from the single tone source; StatusBadge/Badge/DispatchColumn all use `orderStatusTone`).

### Decisions / deviations (Batch 4)
- Despacho badge: if either of the two count queries fails, no partial total is written (previous value kept, Logger.warn).
- `refetch()` uses module-level `lastParams` (null after logout / no permissions) and delegates to `refresh` so tenant isolation / seq guard logic is shared.
- URL uses `encodeURIComponent(order.id)`.
- i18n parity test scans all non-test `src/**` via `import.meta.glob(?raw)` so legacy orphans are caught automatically.
- No new `[EN]`; `dispatch` namespace removed from the ratchet list.

## Remaining: Batch 5 (5.1-5.4)

## Verify fixes (post-verify batch, 2026-12-15, Strict TDD)

Scope: W2, W3, W3b, W4, W5, W6, W7, S1 (user approved). No migrations, no spec edits.

| Finding | RED observed | Fix (GREEN) | Files |
|---------|--------------|-------------|-------|
| W2 SidePanel focus/Esc after clicking panel text | `SidePanel.test > click on panel text then Escape still closes` failed (focus fell to body) | `tabIndex={-1}` + `focus:outline-none` on the dialog; Shift+Tab from the container wraps to last | `src/ui/components/SidePanel.tsx` (+test) |
| W3 accessible name | `SidePanel.test > titleId labels ONLY that node` and `DispatchPanel.test > dialog accessible name is the customer name` failed | New optional `titleId` prop on SidePanel; DispatchPanel puts `useId` on the customer `h2` | `SidePanel.tsx`, `panel/DispatchPanel.tsx` (+tests) |
| W3b limits stale on A->B->A | `useDispatchBoard.test > A -> B -> A` failed (limit stayed 20) | Render-phase derived reset of `limitsState` when `filterKey` changes (no setState in effect) | `useDispatchBoard.ts` (+test) |
| W4 cancel without status guard | `orderService.dispatch.test > cancelDispatchOrder ...` (x2) and `useDispatchActions.test > stale on cancel` failed | New `orderService.cancelDispatchOrder` (`.in('status',[Approved,In Preparation]).select('id')`, 0 rows -> `DispatchStaleError`); `useDispatchActions.handleCancelOrder` uses it, already handled as stale (toast + `onStale` refetch). `cancelOrder` untouched | `orderService.ts`, `useDispatchActions.ts` (+tests; board/characterization tests renamed to the new method) |
| W5 stale closure in `patch` | `board.test > W5 (x2)` failed: debounced `q` dropped `orden`/`pedido` | `patch` merges onto the LATEST URL read from a ref (see gotcha) | `DispatcherDashboard.tsx` (+test) |
| W6 panel re-enabled before refetch | `board.test > W6` failed (primary enabled while refetch pending) | `refreshingId` state: `runConfirmed` awaits `board.refetch()` (try/finally) before clearing; panel `isProcessing` includes it | `DispatcherDashboard.tsx` (+test) |
| W7 history | `board.test > W7 debounced search REPLACE` and `closing REPLACEs` failed | `patch` uses `replace` when `'q' in next` or `pedido === ''`; opening a panel / other filters still PUSH (tests assert both) | `DispatcherDashboard.tsx` (+test) |
| S1 unrelated reformat | n/a (formatting) | restored `const BLANK_REASON = /^.../` (git diff no longer shows the line) | `orderService.ts` |

### cancelOrder callers analysis (W4 decision)
`rg cancelOrder`: callers are `useDispatchActions` (Despacho) and `useOrderActions.handleCancelOrder` (used by `OrderListView` row action and `OrderDetailView`), which cancel orders in other statuses (Pending/Draft/Approved...). A guard inside `cancelOrder` would break those. Decision: keep `cancelOrder` unchanged and add the dispatch-specific wrapper `cancelDispatchOrder` with the guard. Frontend query only, no migration (DB-level guard remains R3b).

### Gotchas
- react-router 7 `setSearchParams(prev => ...)`: `prev` is the searchParams of the render that created the callback, NOT a queued latest value (unlike React setState). The functional form alone does NOT fix W5; the latest URL is read from a ref updated in an effect.
- Existing tests that mocked `orderService.cancelOrder` (board, characterization, useDispatchActions) were renamed to `cancelDispatchOrder` (contract change, same semantics).
