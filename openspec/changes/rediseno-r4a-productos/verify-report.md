# Verification Report: rediseno-r4a-productos

**Change**: rediseno-r4a-productos
**Mode**: Strict TDD (orchestrator-injected). Store: hybrid.
**Verdict**: PASS WITH WARNINGS (0 CRITICAL, 6 WARNING, 6 SUGGESTION)

## Completeness

| Metric | Value |
|--------|-------|
| Tasks total | 34 (1.1-1.2, 2.1-2.8, 3.1-3.7, 4.1-4.8, 5.1-5.4) |
| Complete | 30 checked in tasks.md + 5.1/5.2/5.3 verified in this run (checkbox not ticked) |
| Incomplete | 5.4 Manual QA (human, by design) |

## Build & Tests Execution

- Tests (`npx vitest run`, output `/tmp/claude-1000/s/772565927860/scratchpad/r4a-verify.txt`): 220 files, 2752 tests, 2751 passed, 1 failed, 0 skipped. Only failure: `src/utils/excelUtils.test.ts` "should map a raw row to a clean product object" (accepted, Manzana, pre-existing).
- Type check `npx tsc --noEmit -p tsconfig.app.json`: exit 0.
- ESLint on changed/new files: all NEW files clean. Remaining errors in the changed-file set are all pre-existing/untouched legacy code: `productService.ts` 541/552/569/577 (`no-explicit-any`, legacy export/import code outside the diff hunks; diff only touches lines 72-250), `products/components/*`, `hooks/useQuarantine.ts`, `useInventoryImport.ts` (not in git status). Not introduced by R4a.
- Coverage: not run (not requested/configured for this verify).

## TDD Compliance

| Check | Result | Details |
|-------|--------|---------|
| TDD evidence table in apply-progress | OK | Batches 1-4 each have a cycle table |
| Test files exist for each task | OK | all referenced files exist and pass |
| Characterization safety net (B1) | OK | 25 tests green on old code, mutation proof recorded |
| RED evidence | WARNING | 4.1, 4.4 not run in isolation; 4.5 GREEN-on-first-run; 3.7 extractions tested after moving |
| Triangulation | OK | multi-case tables on pure modules, service, modals |

Judgement of admitted gaps (coverage still adequate):
- 4.1 (5-item menu): `InventoryRowParts.test.tsx` "offers EXACTLY five actions..." plus `ProductManagementView.test.tsx` "con can_edit ofrece EXACTAMENTE las cinco acciones y ningun Editar producto" / "sin can_edit no hay menu" assert ids and labels; they cannot pass with the previous 2-item menu. Adequate.
- 4.4 (ConfirmModal): characterization toggle tests were updated to click confirm BEFORE the wiring (effective RED), plus new cancel/confirm/reactivar/chip tests. Adequate.
- 4.5 (tabs): behavior wired in Batch 3, tests added after (no RED). Tests are meaningful (URL write/omit, empty inventory + quarantine) but never observed failing. Acceptable; flagged.
- 3.7 (extractions): moved verbatim under the characterization net, unit tests added later (13 tests in `ImportComponents.test.tsx`). Adequate.

## Spec Compliance Matrix (admin-inventory-list)

| Requirement | Scenario | Test | Result |
|---|---|---|---|
| Header | Registrar lote with permission | `ProductManagementView.characterization.test.tsx > permisos y modales > con inventario.can_create se ofrece agregar producto y al exito recarga la lista pag. 1` | COMPLIANT |
| Header | Registrar lote without permission | same file > `sin inventario.can_create NO se ofrece agregar producto` | COMPLIANT |
| Header | Import/export menu | characterization > `exportar -> getAllProductsForExport...`, `plantilla -> ...`, `import exitoso...`; `list/ImportComponents.test.tsx > ImportExportMenu > offers import, export and template...` | COMPLIANT |
| KPIs | Totals and value; unavailable excluded; incomplete; negative clamp; 24-day boundary; requires stock; NULL date | `list/inventorySummary.test.ts` (24 tests incl. 23/24 boundary) | COMPLIANT |
| KPIs | KPIs ignore filters | no container test asserting KPIs stay constant under cat/q/page. Structurally true (`useInventorySummary({tenantId})` takes no filter); `InventoryKpis.test.tsx` renders values only | PARTIAL |
| KPIs | Summary exceeds row cap | `productService.list.test.ts > getInventorySummary > chunks past the PostgREST 1000-row cap: 1000, 1000, 3` | COMPLIANT |
| Low-stock constant | Boundary 39/40 | `utils/stockUtils.test.ts` | COMPLIANT |
| Low-stock constant | Seller catalog colors | `orders/components/ProductCard.test.tsx`, `ProductListItem.test.tsx` (25 low, 39 low, 40 normal) | COMPLIANT |
| Category chips | Counts are global | `list/CategoryChips.test.tsx > shows Todos with the global total...`; `inventorySummary.test.ts` | PARTIAL (no test with search active; summary independence is structural) |
| Category chips | Select category -> URL `cat`, page reset | `CategoryChips.test.tsx > selecting a category emits its category_id`; container wiring `updateParams({cat,page:1})` (`ProductManagementView.tsx:338`) has NO test (only `cat=baja` read path at `ProductManagementView.test.tsx:230-240`) | UNCOVERED at integration level (PARTIAL) |
| Search | Search by lot / code and name | `productService.list.test.ts > searchSku adds sku_sintetico to every word clause`; characterization `la busqueda llega al servicio (con debounce) y vuelve a pagina 1`; `InventoryToolbar.test.tsx > debounces...` | COMPLIANT (lot = pre-existing shipment_number clause) |
| Sort | Sort is server-side | characterization `carga la lista pidiendo pagina 1, 25, los 3 estados... y orden del servidor` + `productService.list.test.ts > options.sort` | COMPLIANT |
| Sort | Nulls last | `productService.list.test.ts` mas-dias / reciente assert `nullsFirst:false` | COMPLIANT (query shape; DB behavior is manual) |
| Sort | Default sort | `productListParams.test.ts` + characterization (`sort:'menos-stock'`) | COMPLIANT |
| Sort | sort change -> URL + page 1 | `InventoryToolbar.test.tsx > offers the three server sorts ... emits {orden,page:1}`; container URL write untested | PARTIAL |
| URL state | Round trip / invalid params | `list/productListParams.test.ts` (17) | COMPLIANT |
| URL state | Page size 25 / 3 pages | `InventoryList.test.tsx > paginates 25 per page (60 rows -> 3 pages)`; characterization list call | COMPLIANT |
| URL state | No advanced filters | no explicit absence test; `rg FilterState/advanced` in `products/` (non-test) finds only `INITIAL_FILTERS` in `useProductListQuery.ts:45` | UNCOVERED (code correct) |
| Lot row | Bar relative to global max | `InventoryRowParts.test.tsx > StockCell > ...bar relative to the GLOBAL max (50/200 = 0.25)` | COMPLIANT |
| Lot row | Low stock row | `StockCell > stock 39 is low...`, `stock 40 is normal...` | COMPLIANT |
| Lot row | Days chip | `DaysChip > highlights >= 24 days (boundary) and not 23`, `a recent lot`, `NULL entry date shows N/D` | COMPLIANT |
| Lot row | Unit/price labels i18n | `QualityChip / PriceCell > shows the price ... "por caja" from i18n`; `inventoryI18n.test.ts` (key parity es/en, real English, plural) | COMPLIANT |
| Row menu | Menu content / no permission / Detalle | `ProductManagementView.test.tsx > menu de fila (4.1)` (3 tests); characterization `"ver historial" de un lote abre el modal de historial` | COMPLIANT |
| Adjust stock/price | Stock update / invalid / price update | `list/AdjustLotModal.test.tsx` (15) + characterization 7 re-enabled + `ProductManagementView.test.tsx > ajustar stock / precio (4.2)` | COMPLIANT |
| Change photo | Photo applies to group | `ProductPhotoModal.test.tsx` (4) + `ProductManagementView.test.tsx > cambiar foto (4.3)` | COMPLIANT |
| Baja/Reactivar | Baja confirmed / cancelled / Reactivar | `ProductManagementView.test.tsx > dar de baja / reactivar con confirmacion (4.4)` (3 tests) + characterization toggle (4) | COMPLIANT |
| Baja/Reactivar | Dados de baja survives reload | `ProductManagementView.test.tsx:230` chip query + URL; `productService.list.test.ts > options.status` | COMPLIANT |
| Baja/Reactivar | Default callers unaffected | `productService.list.test.ts > default behavior (catalog / import / export callers)` (4) ; `rg getProducts(` callers unchanged (`productStore.ts:40`, `CatalogView.tsx:131`, `useInventoryImport.ts:105`, `productService.ts:609`) | COMPLIANT |
| Tabs | Tab from URL / import history | `ProductManagementView.test.tsx > pestanas desde la URL (4.5)` (4), characterization `pestanas` (2) | COMPLIANT |
| Tabs | Quarantine unchanged | characterization `cuarentena visible desde la BD...`, import-with-errors; promote path reuses untouched `useQuarantine` | PARTIAL (approve/promote not exercised in R4a tests) |
| Mobile | Mobile cards + sheet | `InventoryList.test.tsx > InventoryCards > opens the row menu as a sheet`, `mobile renders the cards and NOT the table`, `pagination stays available on mobile` | COMPLIANT |
| Loading/empty/i18n | Empty result | `InventoryList.test.tsx > shows the empty state...`; KPIs unchanged not asserted | PARTIAL |
| Loading/empty/i18n | New keys translated | `inventoryI18n.test.ts`, `enLocalePlaceholders.test.ts` (green); verified manually: 73 keys es = 73 en, 0 `[EN]`, only 3 neutral EN==ES | COMPLIANT |

## Spec Compliance Matrix (ui-primitives)

| Scenario | Test | Result |
|---|---|---|
| StatCard label/value/hint, alert tone, hint optional | `components/StatCard.test.tsx` (6) | COMPLIANT |
| FilterChips selected, select other, re-click selected, count omitted | `components/FilterChips.test.tsx` (5) | COMPLIANT |

Compliance: 24 COMPLIANT / 6 PARTIAL / 2 UNCOVERED of the 32 grouped rows (no FAILING; none UNTESTED at logic level).

## Binding user decisions

| Decision | Status | Evidence |
|---|---|---|
| Low stock < 40 global incl. seller catalog | OK | `stockUtils.ts:4`, `ProductCard.tsx:151`, `ProductListItem.tsx:102,120`; no residual `> 10` |
| Bar relative to global max | OK | `InventoryRowParts.tsx:16`, `useInventorySummary` max |
| "cajas", finca=brand | OK | `row.boxes`, `LotProductCell` brand · category |
| No Editar producto | OK | `lotMenu.ts:18-26` |
| Ver detalle -> history modal | OK | `ProductManagementView.tsx:271,462` |
| Baja reversible with ConfirmModal + chip | OK | `:450-459`, `CategoryChips.tsx:25`, `productService.ts:133-135` |
| Tabs kept, URL driven | OK | `:289-298`, `productListParams.ts` |
| Stock/price same rules/audit | OK | `AdjustLotModal.tsx:58-66` same `updateStock/updatePrice` (audit is DB-side); added stricter empty/NaN/negative rejection (documented deviation) |
| URL state, 25/page, default menos-stock server | OK | `productListParams.ts:20,29`; `productService.ts:149-171` |
| Advanced filters removed, service intact | OK | no UI; `FilterState` path untouched |
| Mobile cards XOR table + sheet | OK | `InventoryList.tsx:47` via `useSyncExternalStore` media query |
| Real English only new keys | OK | verified |

## Design coherence

Followed: URL via latest-search ref (`ProductManagementView.tsx:62-75`), `options` 7th arg, id tie-breaker, chunked summary, `daysInStorage` local date, patch-not-refetch, `triggerContent`, XOR layout. Documented deviations (acceptable): summary also selects `status`; `cat=baja` sentinel; `options.status` replaces positional status; `InventoryList.tsx` added; `useProductListQuery` always enabled.

## Issues

**CRITICAL**: None.

**WARNING**
1. Summary failure is silent. `ProductManagementView.tsx:81` ignores `summary.error`; on failure KPIs show 0 (not the loading dash, `useInventorySummary.ts:65`), chips show 0 and bars are empty (maxStock 0), with no banner or retry. Misleading data instead of an error.
2. Chips show "0" while the summary loads. `ProductManagementView.tsx:336` passes `summary.kpis.lotCount` (0 until loaded) and `CategoryChips.tsx:23-24` has no loading state, while KPIs correctly show a dash.
3. Page out of range has no way back. `?page=99` (or a stale shared URL) renders the empty state (`InventoryList.tsx:37-45`) with no pagination because rows are empty; user must edit filters. Nothing clamps `page` to `totalPages`.
4. "Todos" count and list total can disagree. Summary is active+incomplete only (`productService.ts:getInventorySummary`), the list scope also includes `unavailable` from the latest import (`useProductListQuery.ts:19`), so Todos(N) can show more rows than N and the pagination total includes them. Matches design Scope decision but is visible to users.
5. Container-level URL wiring untested: chip select -> `cat` + page reset (`ProductManagementView.tsx:338`), sort/page -> URL (`:340,:353`) only covered by presentational unit tests. A regression in `updateParams` merging (the stale-merge area the design called out) would not be caught except via search.
6. TDD evidence: 4.1/4.4/4.5/3.7 gaps as described above (judged adequate, but 4.5 tests were never seen red).

**SUGGESTION**
1. Unknown/garbage `cat` (non-UUID) goes straight to `.eq('category_id', ...)` (`useProductListQuery.ts:25`, `productListParams.ts:43`) and produces a Postgres uuid error -> error banner; validate against known categories/fall back to Todos.
2. Add explicit tests: KPIs unchanged under filters, no advanced-filter controls, empty result keeps KPIs.
3. `AdjustLotModal.tsx:79-90` is a hand-rolled modal without focus trap/focus restore (Escape and labelled dialog are fine); consider reusing the shared modal primitive.
4. `today` is frozen at mount (`ProductManagementView.tsx:77`); a tab left open past midnight shows stale day counts. Low impact.
5. `StockCell` shows "Stock bajo" on `unavailable` lots (`InventoryRowParts.tsx:17-28`) although they are outside the KPI; consider suppressing for dados de baja.
6. `tasks.md` 5.1-5.3 can be ticked after this report; 4 legacy `no-explicit-any` in `productService.ts:541-577` remain (pre-existing).

## Race / stale checks (no defects found)
- Stale URL merge: `updateParams` merges on `latestSearch` ref and updates it immediately (`:71-75`); effect resyncs on back/forward. OK.
- List race: seq guard + keyed result (`useProductListQuery.ts:54-60`), `patchRows` ignores results of another key. OK.
- Summary refetch race: single `seqRef` shared by mount fetch and `refetch` (`useInventorySummary.ts:48,53`), latest wins, no zero flash. OK.
- Dados de baja bypass confined to `options.status==='unavailable'` (`productService.ts:133`); all other callers untouched. OK.
- Accessibility: FilterChips native buttons, `aria-pressed`, group label; StatCard group with label and readable text; token class `text-status-alert-fg` exists (`ui/styles/index.css:71`). OK.
- Mobile/desktop XOR: single `View` rendered (`InventoryList.tsx:47`). OK.

## Manual QA checklist (5.4, for the human)
- KPIs y conteos de chips no cambian al cambiar pagina, busqueda, categoria u orden.
- Orden por defecto "Menos stock"; probar los tres ordenes y paginar (25 por pagina); recargar y compartir la URL (`cat`, `q`, `orden`, `page`, `tab`).
- Probar `?page=99` y una categoria inexistente en la URL.
- Menu de fila: exactamente Ver detalle, Ajustar stock, Cambiar precio, Cambiar foto, Dar de baja/Reactivar; sin "Editar producto".
- Ajustar stock y precio (valores validos e invalidos); verificar auditoria en historial.
- Cambiar foto: se aplica al grupo nombre+calibre+calidad.
- Dar de baja (confirmar y cancelar); chip "Dados de baja" tambien tras recargar; Reactivar devuelve `active`; KPIs se actualizan.
- Importar Excel (ok y con errores -> Cuarentena), exportar todo, descargar plantilla.
- Cuarentena (promover un item) e Importaciones (historial).
- Permisos: sin `can_edit` no hay menu; sin `can_create` no hay "Registrar lote".
- Catalogo de vendedor: stock 25 sale como bajo, 40 como normal.
- Movil 390px: tarjetas, menu como sheet, paginacion usable; escritorio >= 1024px: tabla.
- es/en: textos nuevos traducidos; simular fallo de red en el resumen y observar KPIs/chips.

## Verdict
PASS WITH WARNINGS. No failing or untested-at-logic scenarios; full suite, tsc and lint of new code are clean. Fix or consciously accept the six warnings before archive (items 1-3 are the user-visible ones).

## Post-verify fixes

Applied after the user approved the fixes (strict TDD, RED observed first: 18 failing tests before any production change). W4 (Todos count scope, design decision) and S4 (frozen `today`) intentionally NOT changed.

| Item | Fix | Evidence |
|---|---|---|
| W1 | Summary failure shows a non-blocking error banner with "Reintentar" (`summary.refetch`); KPIs and chip counts show the dash, bars empty | `ProductManagementView.test.tsx > fallo del resumen (W1)` (3) |
| W2 | `CategoryChips` `loading` prop: dash while the summary loads/fails | `CategoryChips.test.tsx` + container W2 test |
| W3 | Out-of-range `page` clamped to the last page (replace, no history); 0 results -> page 1 | container `pagina fuera de rango (W3)` (3) |
| S1 | `cat` validated at parser level (uuid shape or `baja`) and, once categories load, against known categories (fallback to Todos) | `productListParams.test.ts` (+6), container `categoria invalida en la URL (S1)` (3) |
| W5 + S2 | Container tests: chip/sort/page/search write URL and reset page, KPIs and chip counts unchanged under filters (summary fetched once), no advanced-filter controls (single select + single search, `INITIAL_FILTERS`), empty result keeps KPIs | container `URL y KPIs a nivel contenedor (W5 / S2)` (7) |
| S3 | `AdjustLotModal` focus trap (Tab/Shift+Tab wrap), initial focus on the input, focus restored to the opener on close. No shared modal primitive with a trap exists (only `SidePanel`, a side panel); implemented the same trap | `AdjustLotModal.test.tsx > focus management` (4) |
| S5 | `StockCell` `unavailable` prop: no "Stock bajo" label and no red bar for dados de baja | `InventoryRowParts.test.tsx` |
| S6 | `tasks.md` 5.1-5.3 ticked | - |

Notes: some W5/S2 tests passed on first run (they characterize existing wiring; they now guard it). New i18n keys `inventory.list.errors.summaryFailed` / `retry` (real English).

