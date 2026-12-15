# Tasks: Rediseño R4a — Productos (inventario por lote)

Strict TDD: RED test first, then GREEN, then refactor. Test: `npx vitest run <path>`. Typecheck: `npx tsc --noEmit -p tsconfig.app.json`. Accepted failure: `src/utils/excelUtils.test.ts` 'Manzana'. No build, commit, migrations. `list/` = `src/ui/features/products/list/`. Specs: AIL = admin-inventory-list, UI = ui-primitives.

## Conflicts resolved (design wins unless stated)

- R1 Default sort = `menos-stock` (PDF); spec updated (done).
- R2 URL values per design: `tab` inventario|cuarentena|importaciones, `orden` menos-stock|mas-dias|reciente, `cat` = category_id, `page` int >= 1 (spec round-trip updated).
- R3 "Dados de baja" chip lists all `unavailable` lots, bypassing `excludeHistorical` only via new `options` arg; outside KPIs/counts; scenarios added to spec (done).
- R4 Reactivar = current toggle semantics (characterized in B1); incomplete lot dado de baja returns as toggle does today (documented).
- R5 StatCard/FilterChips props follow design interfaces.
- R6 `daysInStorage` local-date fix and quarantine-when-list-empty fix are intended; B1 tests must NOT lock either bug.

## Batch 1: Characterization (green on current code)

- [x] 1.1 Create `products/ProductManagementView.characterization.test.tsx` with mocks of `productService`, `useInventoryImport`, `utils/exportUtils`, `xlsx`, `auditService`, `authStore`, `ToastContext`, `i18nMock`, stubs of `AddProductModal`/`ProductHistoryModal`. Assert at service boundary: list `getProducts(1,'',20,['active','incomplete','unavailable'],INITIAL_FILTERS,true)`; search reaches service; stock save -> `updateStock(id,v,'active')`, unavailable preserved; price -> `updatePrice`; no UI-only assertions.
- [x] 1.2 Same file: availability toggle -> `updateStock(id,qty,newStatus)` + revert on error (record what it restores; defines R4 Reactivar); export -> `getAllProductsForExport` + `exportToExcel`; template -> `xlsx.writeFile`; import ok -> summary modal; import with errors -> quarantine; history tab -> `getImportHistory`; `can_create` gates add; history modal opens. Header: dropped behaviors (inline editors, page size, load more, caliber sort). No quarantine-only-when-list-nonempty assertion (R6).

## Batch 2: Pure modules, constants, service, hooks

- [x] 2.1 RED `src/utils/stockUtils.test.ts` (39 low, 40 not) -> GREEN `stockUtils.ts` `isLowStock`; add `LOW_STOCK_THRESHOLD=40`, `AGED_LOT_DAYS=24` to `src/config/constants.ts`. AIL Low-stock Boundary.
- [x] 2.2 RED/GREEN `list/productListParams.ts` (+test): parse/serialize `tab,cat,q,orden,page`, `PRODUCT_PAGE_SIZE=25`, defaults omitted, invalid fallback, round trip. AIL URL state.
- [x] 2.3 RED/GREEN `list/inventorySummary.ts` (+test): `computeInventorySummary(rows,today)` (clamp, unavailable excluded, incomplete included, aged 23/24 boundary, stock>0, null date, null category only in Todos), `stockBarRatio`, `daysInStorage` local-date (TZ test, null -> null). AIL KPIs, Row.
- [x] 2.4 RED/GREEN `list/lotRules.ts` (+test): `statusAfterStockEdit` (unavailable stays, else active), `applyGroupImage` (name+caliber+quality), toggle target status per 1.2.
- [x] 2.5 RED/GREEN `productService.getProducts` 7th arg `options {sort,categoryId,searchSku,status?}` (+service test, mocked chain): order specs with `nullsFirst:false`, `id` tie-breaker, `.eq('category_id')` skipping name pre-fetch, sku in search, `status:'unavailable'` bypasses `excludeHistorical`; defaults unchanged for `CatalogView`/import/export callers. AIL Sort, Dados de baja, Default callers.
- [x] 2.6 RED/GREEN `productService.getInventorySummary()` (+test): minimal columns, active+incomplete, `order('id')`, chunk loop 1000/1000/3. AIL Summary exceeds cap.
- [x] 2.7 RED/GREEN `list/useInventorySummary.ts` (+test): `Promise.all[summary, getCategories]`, `{kpis,countsByCategory,maxStock}`, `refetch`.
- [x] 2.8 RED/GREEN `list/useProductListQuery.ts` (+test): seq guard, keyed result, `patchRow`, `refetch`.

## Batch 3: Primitives + list UI

- [x] 3.1 RED/GREEN `src/ui/components/StatCard.tsx` (+test): label/value/optional hint, `tone` neutral|alert, token classes, no i18n. UI StatCard.
- [x] 3.2 RED/GREEN `src/ui/components/FilterChips.tsx` (+test): `aria-pressed`, count, no onChange on selected. UI FilterChips.
- [x] 3.3 RED/GREEN `RowActionsMenu.tsx` `triggerContent?` (+extend test; existing behavior unchanged).
- [x] 3.4 RED/GREEN `list/InventoryKpis.tsx`, `CategoryChips.tsx` (Todos + categories + "Dados de baja" chip without count), `InventoryToolbar.tsx` (debounce 300 via ref, sort select) (+tests). AIL KPIs ignore filters, Chips counts global.
- [x] 3.5 RED/GREEN `list/InventoryRowParts.tsx` (StockCell bar vs global max, low red + label, DaysChip >=24/N-D, quality chip, price) (+test). AIL Lot row.
- [x] 3.6 RED/GREEN `list/InventoryTable.tsx`, `InventoryCards.tsx` (+tests); `useMediaQuery('(min-width: 1024px)')` renders XOR; Skeleton, empty, `Pagination` desktop. AIL Mobile, Loading/empty.
- [x] 3.7 RED/GREEN rewrite `ProductManagementView.tsx` as container (URL via latest-search ref, hooks, PageHeader OPERACIÓN/Productos); extract `ImportExportMenu.tsx` (Registrar lote gated `can_create`), `ImportSummaryModal`, `TemplateModal`, `ImportHistoryPanel` (+tests). Characterization stays green except documented drops. AIL Header.

## Batch 4: Menu, modals, baja/reactivar, tabs, i18n, cleanup

- [x] 4.1 RED/GREEN row menu in table/cards (gated `can_edit`, exactly 5 actions, sheet on mobile): Ver detalle -> `ProductHistoryModal`.
- [x] 4.2 (RE-ENABLE the 7 `describe.skip` stock/price tests in `ProductManagementView.characterization.test.tsx`, re-pointing `openStockEditor`/`openPriceEditor`/`commitEditor`) RED/GREEN `list/AdjustLotModal.tsx` (mode stock|price; same validation, `updateStock`/`updatePrice`; patchRow + `summary.refetch`) (+test). AIL Adjust.
- [x] 4.3 RED/GREEN `list/ProductPhotoModal.tsx` wrapping unchanged `ProductImageControl` + group patch (+test). AIL Change photo.
- [x] 4.4 (Batch 3 wired baja/reactivar DIRECTLY via the row menu, no ConfirmModal; characterization toggle tests use it -> add the confirm step) RED/GREEN Dar de baja (ConfirmModal, cancel = no call) / Reactivar (toggle semantics) and "Dados de baja" chip query (`status:'unavailable'`, survives reload); patchRow + summary refetch. AIL Baja, Reactivar, Dados de baja.
- [x] 4.5 RED/GREEN tabs from URL: Cuarentena shown if items>0 or DB count>0 or `tab=cuarentena`; `toLegacyTab`; quarantine renders even with empty inventory (R6); import with errors -> `tab=cuarentena`; import/add/promote -> refetch + summary + counts. AIL Tabs.
- [x] 4.6 RED/GREEN threshold swap: `orders/components/ProductCard.tsx`, `ProductListItem.tsx` use `isLowStock` (+update tests: 25 low, 40 normal); remove hard-coded `10` in view. AIL seller catalog.
- [x] 4.7 RED/GREEN i18n: `inventory.list.*` in `public/locales/{es,en}/common.json` (real EN, `boxes_one/_other`) + `list/inventoryI18n.test.ts`; run `src/config/enLocalePlaceholders.test.ts`. AIL i18n.
- [x] 4.8 Cleanup: `rg` dead code in view (inline editors, page-size, load more, caliber sort, hard-coded strings) and unused imports. (Done: the Batch 3 rewrite already removed them; verified with rg + tsc + ESLint; every file in `products/` is still referenced; `AddProductModal` keeps its own hard-coded title, out of R4a scope.)

## Batch 5: Verification

- [x] 5.1 `npx vitest run` full (accepted failure only 'Manzana').
- [x] 5.2 `npx tsc --noEmit -p tsconfig.app.json` clean.
- [x] 5.3 `npx eslint` on changed files (`src/ui/features/products src/ui/components src/ui/features/orders/components src/services src/utils src/config`).
- [ ] 5.4 Manual QA (human): KPIs/chip counts global across page/filters; sort/page/cat/q in URL and reload; stock/price/foto/baja/reactivar via menu; Dados de baja chip after reload; import/export/template; quarantine; history; permissions; seller catalog colors (25 low); mobile 390px cards + sheet; es/en.
