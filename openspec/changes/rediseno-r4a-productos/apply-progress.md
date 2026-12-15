# Apply Progress: rediseno-r4a-productos

Mode: Strict TDD (characterization / approval tests). Store: hybrid.

## Batch 1 — Characterization (DONE, 2/2)

- [x] 1.1 `src/ui/features/products/ProductManagementView.characterization.test.tsx` (list call, search, stock, price)
- [x] 1.2 same file (toggle, export, template, import ok/errors/fail/size, history tab, quarantine tab, can_create gate, history modal)

Production code NOT modified (git status: only the new test file is untracked under src).

### TDD Cycle Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 1.1 | ProductManagementView.characterization.test.tsx | Integration (RTL, service-boundary mocks) | N/A (new file; no existing view test) | Characterization: written against existing code (approval test) | 25/25 passed | stock: active/incomplete/unavailable/unchanged/error; price: change/unchanged/error | Clean |
| 1.2 | same | Integration | N/A | Characterization | 25/25 passed | toggle: active/unavailable/incomplete round-trip/revert; import: ok/errors/fail/>10MB; export: rows/empty; can_create on/off | Clean |

Mutation proof: temporarily changed `toggleProductAvailability` so `unavailable -> 'incomplete'` instead of `'active'`; 2 tests failed (Reactivar + incomplete round-trip). Reverted; suite back to 25/25.

### Test counts
- New file: 25 tests, 25 passing.
- Full suite `npx vitest run`: 198 files, 2478 tests -> 2477 passed, 1 failed (accepted pre-existing: `src/utils/excelUtils.test.ts` 'should map a raw row to a clean product object' / Manzana).
- `npx tsc --noEmit -p tsconfig.app.json`: exit 0.

### KEY DISCOVERY — availability toggle semantics (defines R4 "Reactivar")
`toggleProductAvailability(product)`: `newStatus = product.status === 'unavailable' ? 'active' : 'unavailable'`; calls `productService.updateStock(id, available_quantity, newStatus)` (quantity re-sent unchanged).
- active -> unavailable; **incomplete -> unavailable** (the list loads all 3 statuses).
- unavailable -> **always 'active'** (never restores prior status). An `incomplete` lot (qty 0) dado de baja then reactivated returns as `active` with qty 0 (status inconsistency, current behavior; documented per R4).
- Optimistic local update; on error reverts to the original status and toasts `products.availability_error`; success toast `products.availability_success` with disponible/no_disponible.
- Stock edit: `unavailable` is preserved; any other status (including `incomplete`) becomes `active` (so editing stock of an incomplete lot with 0 -> N activates it; editing it to the same value does nothing).

### Not locked (R6)
- `daysInStorage` / "dias en bodega" column (UTC off-by-one) — not asserted (export row also leaves DIAS_EN_BODEGA unasserted).
- Quarantine content only when list non-empty — all tests keep the list non-empty and never assert the empty-inventory + quarantine case.

### Dropped-by-design behaviors (not tested)
Inline stock/price editors (trigger points isolated in helpers `openStockEditor`/`openPriceEditor`/`clickToggle`), page-size selector, mobile "Load more", client-side caliber sort and client text filter.

### Notes for later batches
- "Agregar producto" is a hard-coded Spanish string; `addButton()` helper matches `/Agregar producto/` and must be updated in 3.7 (ImportExportMenu "Registrar lote").
- Mocks: `productService` module mock exposes its own `INITIAL_FILTERS` copy (same shape as real).
- Real `useQuarantine` runs (mocking `getQuarantinedProducts`); `useInventoryImport` is mocked with a stub `productSchema`.

## Batch 2 — Pure modules, constants, service, hooks (DONE, 8/8)

- [x] 2.1 `src/utils/stockUtils.ts` (`isLowStock`) + `LOW_STOCK_THRESHOLD=40`, `AGED_LOT_DAYS=24` in `src/config/constants.ts`
- [x] 2.2 `list/productListParams.ts` (parse/serialize/`toLegacyTab`, `PRODUCT_PAGE_SIZE=25`, `PRODUCT_CAT_DADOS_DE_BAJA='baja'`)
- [x] 2.3 `list/inventorySummary.ts` (`computeInventorySummary`, `stockBarRatio`, `daysInStorage` local-date)
- [x] 2.4 `list/lotRules.ts` (`statusAfterStockEdit`, `toggleTargetStatus`, `canDarDeBaja`, `applyGroupImage`)
- [x] 2.5 `productService.getProducts` 7th arg `options {sort,categoryId,searchSku,status}`; types `ProductSort`, `GetProductsOptions`
- [x] 2.6 `productService.getInventorySummary()` (+ `InventorySummaryRow`)
- [x] 2.7 `list/useInventorySummary.ts`
- [x] 2.8 `list/useProductListQuery.ts` (+ exported `buildProductListOptions`)

Also: delta spec Reactivar wording updated (reactivated lot ALWAYS returns `active`, incl. former `incomplete`).

### TDD Cycle Evidence (Batch 2)

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 2.1 | src/utils/stockUtils.test.ts | Unit | N/A (new) | module missing (`isLowStock`) | 7/7 | 39/40/41/0/-5/25 | Clean |
| 2.2 | list/productListParams.test.ts | Unit | N/A (new) | "Failed to resolve import" | 17/17 | 7 invalid-input cases, round trip, tab, baja chip | Clean |
| 2.3 | list/inventorySummary.test.ts | Unit | N/A (new) | "Failed to resolve import" | 24/24 | 23/24 boundary, TZ America/El_Salvador, DST, future date, null/malformed | Clean |
| 2.4 | list/lotRules.test.ts | Unit | N/A (new) | "Failed to resolve import" | 10/10 | incomplete->unavailable, unavailable->active always, group match/non-match | Clean |
| 2.5 | src/services/productService.list.test.ts | Service (mocked chain) | no prior getProducts test; full suite green before (2477/1) | 8 failures (order, categoryId, sku, status) | 100% | 3 sorts, legacy default untouched, options-without-sort, status+others | Clean |
| 2.6 | same | Service | same | `getInventorySummary is not a function` (5) | 100% | 1 / 1000+1000+3 / 999 / empty / error | Clean |
| 2.7 | list/useInventorySummary.test.tsx | Hook (renderHook) | N/A (new) | "Failed to resolve import" | 6/6 | refetch, no zero-flash, seq guard, error, no tenant | REFACTOR: effect no longer calls setState synchronously (eslint `set-state-in-effect`); fetch is pure, setState in promise callback |
| 2.8 | list/useProductListQuery.test.tsx | Hook | N/A (new) | "Failed to resolve import" | 10/10 | cat->categoryId / baja->status, keyed loading, seq guard, patchRow/patchRows, refetch, error, disabled | Clean |

Batch-2 test counts: 91 new tests in 7 files (stockUtils 7, params 17, summary 24, lotRules 10, service 17, useInventorySummary 6, useProductListQuery 10).
Full suite `npx vitest run`: 205 files, 2569 tests -> 2568 passed, 1 failed (accepted `excelUtils.test.ts` Manzana). Baseline 2477/1 + 91 new = 2568/1.
`npx tsc --noEmit -p tsconfig.app.json`: exit 0. ESLint on new/changed Batch-2 files: clean (pre-existing `any` errors in untouched legacy files not addressed).

### Decisions / deviations (Batch 2)
- "Dados de baja" chip URL value: `cat=baja` (`PRODUCT_CAT_DADOS_DE_BAJA`); `cat` otherwise = category_id. `buildProductListOptions` maps it to `options.status='unavailable'`.
- `options.status` REPLACES the positional `status` filter (eq) and, when `'unavailable'`, skips both `excludeHistorical` and the `inventory_imports` pre-fetch.
- `getInventorySummary` also selects `status` (`id,status,available_quantity,price,entry_date,category_id`) so `computeInventorySummary` can defensively exclude `unavailable` (design listed 5 columns).
- `daysInStorage` clamps future dates to 0; `getProducts` search with `searchSku` appends `sku_sintetico.ilike` per word clause.
- Default `getProducts` path verified unchanged (shipment_number DESC, created_at DESC, same filters) by tests; no existing caller edited.

## Batch 3 — Primitives + list UI (DONE, 7/7)

- [x] 3.1 `src/ui/components/StatCard.tsx` (+test)
- [x] 3.2 `src/ui/components/FilterChips.tsx` (+test)
- [x] 3.3 `RowActionsMenu.tsx` `triggerContent?` (+3 tests; existing 15 untouched/green)
- [x] 3.4 `list/InventoryKpis.tsx`, `CategoryChips.tsx`, `InventoryToolbar.tsx` (+ `list/format.ts`)
- [x] 3.5 `list/InventoryRowParts.tsx` (+ `list/lotMenu.ts`: `LotAction`, `buildLotMenuItems`)
- [x] 3.6 `list/InventoryTable.tsx`, `InventoryCards.tsx`, `InventoryList.tsx` (XOR via useMediaQuery, Skeleton, empty, Pagination)
- [x] 3.7 `ProductManagementView.tsx` rewritten as container; extracted `ImportExportMenu`, `ImportSummaryModal`, `TemplateModal`, `ImportHistoryPanel`, `inventoryTemplate.ts`

i18n: `inventory.list.*` added to `public/locales/{es,en}/common.json` (real EN; no new [EN]).

### TDD Cycle Evidence (Batch 3)

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-----------|-------------|----------|
| 3.1 | components/StatCard.test.tsx | Unit (RTL) | N/A (new) | module missing | 6/6 | neutral/alert, hint absent, numeric value, no raw palette | Clean |
| 3.2 | components/FilterChips.test.tsx | Unit | N/A (new) | module missing | 5/5 | selected/other/re-click, count 0 vs omitted, group+buttons | Clean |
| 3.3 | components/RowActionsMenu.test.tsx | Unit | 15/15 existing green first | 1 failed (triggerContent text) | 18/18 | custom trigger, select via it, icon trigger unchanged | trigger classes extracted to literal consts |
| 3.4 | list/{format,InventoryKpis,CategoryChips,InventoryToolbar}.test | Unit | N/A (new) | 4 files "Failed to resolve import" | 17/17 | loading dash, alert tone on/off, baja sentinel, debounce 299/300ms, unmount cancel, external q sync | Clean |
| 3.5 | list/InventoryRowParts.test.tsx | Unit | N/A (new) | module missing | 17/17 | 39/40, ratio 0.25/clamp/max 0/cap, 24/23/10/null days, menu by status | REFACTOR: menu builder -> `lotMenu.ts` (react-refresh lint), labels object (typed i18n keys) |
| 3.6 | list/InventoryList.test.tsx | Component (matchMedia mock) | N/A (new) | module missing | 13/13 | desktop XOR mobile, loading, empty, 60 rows -> 3 pages, mobile pagination, single page | Clean |
| 3.7 | list/ImportComponents.test.tsx + characterization (18 active) | Component + Integration | characterization 25/25 on old code | characterization failed vs new UI selectors until updated (approval-test update, documented) | 13 + 18 passing | errors/no errors, close X, history empty/error/refresh/no tenant, menu routes, importing state | Extracted components were moved verbatim BEFORE their unit tests (covered by characterization as safety net); unit tests added after |

Batch-3 counts: new tests 74 (StatCard 6, FilterChips 5, RAM +3, format 3, Kpis 4, Chips 6, Toolbar 4, RowParts 17, List 13, Import 13); characterization 25 -> 18 active + 7 `describe.skip`.
Full `npx vitest run`: 214 files, 2643 tests -> 2635 passed, 1 failed (accepted `excelUtils.test.ts` Manzana), 7 skipped. Baseline 2568/1 + 74 new - 7 skipped = 2635/1.
`npx tsc --noEmit -p tsconfig.app.json`: exit 0. ESLint on all changed/new Batch-3 files: exit 0.

### Characterization changes (documented, intentional)
- list call now `getProducts(page, q, 25, [3 statuses], INITIAL_FILTERS, true, objectContaining({sort:'menos-stock', searchSku:true}))`.
- selectors: "Registrar lote" (was "Agregar producto"), export/template inside the "Importar o exportar" menu, tabs are `role=tab` (`inventory.list.tabs.*`), row menu for history/baja/reactivar, search placeholder `inventory.list.search.placeholder`, size-limit toast now i18n (`inventory.list.errors.fileTooLarge|size=10`).
- All service-boundary assertions kept (toggle/updateStock semantics, import/export/template/history/quarantine/permissions).
- **7 tests in `describe.skip` (stock 5 + price 2)**: bodies unchanged; inline editors are dropped and the replacement (AdjustLotModal) is task 4.2. MUST be re-enabled in 4.2.

### Decisions / deviations (Batch 3)
- Baja/Reactivar wired DIRECTLY from the row menu (no ConfirmModal yet) so the 4 toggle characterization tests stay green; 4.4 adds the confirm step. Menu currently has 2 items (detail + baja|reactivar); 4.1 completes the 5.
- Added `InventoryList.tsx` (not in tasks): hosts the table XOR cards switch, skeleton, empty state, pagination.
- `useProductListQuery` is always enabled (not only on tab inventario) so list data is never stale after an import/add done from another tab.
- `updateParams` writes `latestSearch.current` immediately (not only in effect) so two patches in one tick do not overwrite each other.
- `daysInStorage` now used for the Excel export "DIAS EN BODEGA" column too (fixes UTC off-by-one there; R6).
- Quarantine tab renders even with empty inventory (R6). Tab visible if items>0 or DB count>0 or `tab=cuarentena`.
- Inventario tab count = summary `lotCount` (was stats.activeCount); `getInventoryStats` still called for the quarantine alert.
- i18n keys also added now (4.7 should verify/complete, add inventoryI18n test): `actions.close`, `errors.fileTooLarge`, `importHistory.tableLabel`.

## Batch 4 — Menu, modals, baja/reactivar, tabs, i18n, cleanup (DONE, 8/8)

- [x] 4.1 `list/lotMenu.ts` now builds the 5 actions (`detail, stock, price, photo, baja|reactivar`), `LotAction` extended, labels added to `LotActionsMenu`; gated by `can_edit` (container passes `onAction` only with it). `Ver detalle` -> `ProductHistoryModal`.
- [x] 4.2 `list/AdjustLotModal.tsx` (mode stock|price; `updateStock(id, v, statusAfterStockEdit)` / `updatePrice`; same toasts; unchanged value -> close without call; `onSaved(patch)` -> container `patchRow` + `summary.refetch`). The 7 `describe.skip` characterization tests RE-ENABLED with unchanged assertions (only `openStockEditor`/`openPriceEditor`/`commitEditor` re-pointed to row menu + modal "Guardar").
- [x] 4.3 `list/ProductPhotoModal.tsx` wraps the unchanged `ProductImageControl`; container applies `applyGroupImage` via `list.patchRows` + toast `inventory.image.updated|removed`.
- [x] 4.4 Dar de baja / Reactivar now go through `ConfirmModal` (cancel = no service call); `toggleAvailability` semantics unchanged. "Dados de baja" chip behavior (status=unavailable query, `cat=baja` in URL, survives reload) covered by integration tests.
- [x] 4.5 Tabs from URL covered (Cuarentena visible with items/DB count/`tab=cuarentena`, quarantine renders with empty inventory, tab clicks write/omit `tab`, `toLegacyTab` drives `getImportHistory`). Logic was wired in Batch 3; Batch 4 added the integration tests.
- [x] 4.6 `orders/components/ProductCard.tsx` and `ProductListItem.tsx` use `isLowStock` (25 -> warning, 39 low / 40 normal); new tests `ProductCard.test.tsx`, `ProductListItem.test.tsx` (there were none).
- [x] 4.7 i18n: `inventory.list.menu.{adjustStock,changePrice,changePhoto}`, `modals.*`, `confirm.*` in es/en (real English); JSON indentation of `errors.fileTooLarge` fixed; `list/inventoryI18n.test.ts` (static + dynamic keys exist in both, same key sets and interpolations, plural keys, no `[EN]`, EN != ES except neutral words); `enLocalePlaceholders.test.ts` green.
- [x] 4.8 Cleanup verified (no dead code left from the old view; unused imports caught by tsc/ESLint = clean).

### TDD Cycle Evidence (Batch 4)

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 4.6 | orders/components/ProductCard.test.tsx, ProductListItem.test.tsx | Component (RTL, real store) | none existed | 4 failed (25 and 39 still success-colored) | 6/6 | 25/39/40/120, desktop+mobile span | Clean |
| 4.1 | list/InventoryRowParts.test.tsx (menu), ProductManagementView.test.tsx | Unit + Integration | 17/17 existing | menu tests updated first (5 ids/labels); impl written right after in the same step (RED not run in isolation) | pass | active/incomplete/unavailable, can_edit on/off, exactly 5 | Clean |
| 4.2 | list/AdjustLotModal.test.tsx + characterization (7 re-enabled) | Component + Integration | characterization 18/18 + 7 skipped | `Failed to resolve import ./AdjustLotModal` | 16/16 + 25/25 | active/incomplete/unavailable, unchanged, empty/negative, failure stays open, in-flight disable, Esc/cancel/Enter, price paths | Mutation proof: forcing `status='active'` failed exactly the 2 "unavailable preserved" tests (modal + characterization); reverted |
| 4.3 | list/ProductPhotoModal.test.tsx + view test | Component + Integration | n/a | module missing | 4/4 + group patch | upload/remove/error/close; group of 2 patched, other group untouched | Clean |
| 4.4 | ProductManagementView.test.tsx + characterization toggles | Integration | 4 toggle tests green (direct) | toggle tests updated to confirm; ConfirmModal not wired yet | 10/10 | cancel, confirm baja (message names lot), reactivar, chip bypass + reload | Clean |
| 4.5 | ProductManagementView.test.tsx | Integration | characterization quarantine/history | covered behavior already wired in Batch 3 (tests are the new safety net, GREEN on first run) | 4/4 | empty inventory + quarantine, hidden/visible tab, URL write/omit, legacy tab | Clean |
| 4.7 | list/inventoryI18n.test.ts | Unit (JSON) | enLocalePlaceholders 7/7 | 1 failed (`row.daysValue` language-neutral, allow-listed) after adding keys | all green | ~65 static keys + dynamic + plural + interpolation parity | Clean |

Batch-4 counts: new tests 109 (ProductCard 3, ProductListItem 3, AdjustLotModal 15, ProductPhotoModal 4, ProductManagementView 15, inventoryI18n ~70 incl. per-key cases; RowParts menu tests re-written; characterization 25 all active).
Full `npx vitest run`: 220 files, 2752 tests -> 2751 passed, 1 failed (accepted `excelUtils.test.ts` Manzana), 0 skipped. `npx tsc --noEmit -p tsconfig.app.json`: exit 0. ESLint on all changed/new files: clean except 4 pre-existing `no-explicit-any` in untouched `productService.ts` legacy export code.

### Decisions / deviations (Batch 4)
- `AdjustLotModal` calls the service and toasts itself and reports the persisted patch via `onSaved`; container does patchRow + summary refetch (no list refetch).
- Validation: legacy inline editors only had `min="0"` and "unchanged => no call". Modal keeps both and ADDS rejecting empty / NaN / negative (legacy turned an empty field into 0 silently). Non-integer stock is NOT rejected (legacy did not).
- Failure keeps the modal open (legacy kept the inline editor open) with the error toast; success closes.
- Characterization: toggle trigger now includes the confirm click; stock/price trigger goes through the menu + "Guardar" (assertions unchanged).
- `ConfirmModal` variant: `danger` for baja, `success` for reactivar.
- No test existed for the seller catalog components; created them (task said update).
- i18n keys added: `menu.{adjustStock,changePrice,changePhoto}`, `modals.{stock,price,photo,invalidValue,save,cancel}`, `confirm.{baja,reactivar}.{title,message,confirm}`.

## Remaining
Batch 5 (5.1-5.3 verified in Batch 4 final run; 5.4 manual QA by a human).

## Verify fixes (post-verify batch)

Strict TDD. RED observed first: 18 failing tests across 5 files before any production change; then GREEN. W4 and S4 intentionally untouched.

| Fix | Tests (RED -> GREEN) | Production change |
|-----|----------------------|-------------------|
| W1 summary failure | container W1 x2 failed -> pass | `ProductManagementView.tsx` error Banner + Reintentar (`summary.refetch`); `summaryUnavailable` (loading or error) drives dash in KPIs/chips/tab count |
| W2 chips loading | `CategoryChips` loading + container W2 failed -> pass | `CategoryChips` `loading` prop; `FilterChips` `count?: number \| string` |
| W3 page clamp | container W3 x2 failed (3rd characterizes) -> pass | clamp effect `updateParams({page:last},{replace:true})`; `updateParams` got `opts.replace` |
| S1 invalid cat | params x5 + container x2 failed -> pass | `parseCat` uuid-shape/`baja` in `productListParams.ts`; container `catUnknown` -> Todos once categories load |
| W5/S2 container tests | 7 tests; 1 failed (needed `findByRole` for page button), rest GREEN on first run (characterize existing wiring) | none |
| S3 modal focus | trap + initial focus + restore x3 failed -> pass | `AdjustLotModal.tsx`: focus input, trap Tab, restore opener (SidePanel pattern; no shared modal primitive with trap exists) |
| S5 StockCell | 1 failed -> pass | `StockCell` `unavailable` prop (no label, no red bar); passed from Table/Cards |
| S6 | - | tasks 5.1-5.3 ticked |

i18n: `inventory.list.errors.summaryFailed`, `inventory.list.errors.retry` (es + real en). `productListParams.test.ts` round-trip now uses a uuid.
Final: `npx vitest run` 220 files, 2783 tests -> 2782 passed, 1 failed (accepted excelUtils Manzana), 0 skipped; tsc exit 0; ESLint on changed files exit 0.
