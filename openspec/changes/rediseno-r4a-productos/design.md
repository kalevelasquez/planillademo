# Design: Rediseño R4a — Productos (inventario por lote)

## Technical Approach

`/inventario` becomes a URL-driven lot list (R2a/R3a pattern). `ProductManagementView.tsx` (1362 lines) shrinks to a container; presentation lives in `src/ui/features/products/list/`. Rules (URL parse, sort mapping, KPIs, bar ratio, days, low stock, stock-edit status) are **pure modules tested first**. Two read paths: the paged list (`getProducts` + new `options`) and ONE light summary fetch (KPIs + chip counts + bar max). Writes reuse `updateStock`/`updatePrice` (`productService.ts:382,416`). No migrations.

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| State | `useSearchParams` → pure `parseProductListParams` (`tab, cat, q, orden, page`); writes merge onto `latestSearch` ref (`DispatcherDashboard.tsx:51-67`) | local state (today, `:37-76`); `OrderListView.tsx:74` style (stale `searchParams`) | Deep links, back button; stale-prev bug |
| Service API | `getProducts(..., excludeHistorical, options?: { sort?: ProductSort; categoryId?: string; searchSku?: boolean })` (7th arg, additive) | new list method; changing defaults | Catalog/export/import callers (`CatalogView.tsx:131`, `useInventoryImport.ts:105`, `productService.ts:534`) keep `shipment_number DESC` |
| Sort SQL | `menos-stock`: `available_quantity ASC, id ASC`. `mas-dias`: `entry_date ASC NULLS LAST, created_at ASC, id ASC`. `reciente`: `entry_date DESC NULLS LAST, created_at DESC, id ASC` (`.order(col,{ascending, nullsFirst:false})`) | client caliber sort (`ProductManagementView.tsx:423-436`) | Server order is correct across pages; `id` tie-breaker makes `range()` pages stable |
| Category filter | URL `cat` = `category_id`; `options.categoryId` → `.eq('category_id')`, skips name pre-fetch (`:159-167`) | name + `ilike` | Rename-safe; `ilike` treats `_`/`%` as wildcards |
| Search | Existing multi-word clause + `sku_sintetico` when `options.searchSku` | always add sku | Catalog behavior untouched; generated column has trigram index (`20260320182000…sql:34`) |
| Summary | `getInventorySummary()`: `select('id,available_quantity,price,entry_date,category_id')`, `.in('status',['active','incomplete'])`, `.order('id')`, loop `range(i, i+999)` until a chunk < 1000 | RPC; reuse list rows | PostgREST cap (same loop as `getAllProductsForExport`, `:527-545`); RPC later if volume grows |
| Scope | KPIs, chips, bar max = summary scope (active+incomplete, qty clamped ≥0). List keeps today's scope (`['active','incomplete','unavailable']` + `excludeHistorical=true`) | align list to summary | Preserves characterized list; "Todos" chip = lots in force |
| Days | Pure `daysInStorage(entryDate, today)` parsing `YYYY-MM-DD` as local date; `null` → `null` ("N/D") | `new Date(entry_date)` (`:439-445`) | DATE parsed as UTC midnight is off by one in UTC-6; `today` injected (no `Date.now()` in render) |
| Threshold | `LOW_STOCK_THRESHOLD = 40`, `AGED_LOT_DAYS = 24` in `src/config/constants.ts`; `isLowStock(q) = q < 40` in `src/utils/stockUtils.ts` | per-feature constants | Shared with `ProductCard.tsx:150`, `ProductListItem.tsx:101,119` (`> 10` today) |
| Stock edit status | Pure `statusAfterStockEdit(status)`: `unavailable` stays, else `active` | — | Same rule as `:324-326` |
| Row edits | Patch row in list state + `summary.refetch()`; no list refetch | full refetch | Row doesn't jump under `menos-stock`; baja'd non-latest lots would vanish (see Risks) |
| Photo | Menu "Cambiar foto" opens `ProductPhotoModal` wrapping unchanged `ProductImageControl`; row shows `ProductImage` only | imperative ref into control | Zero change to tested control; group-patch logic (`:350-357`) moves to pure `applyGroupImage` |
| Import/export button | `RowActionsMenu` gains additive `triggerContent?: ReactNode` (label+icon instead of `MoreHorizontal`, `RowActionsMenu.tsx:209`) | new dropdown primitive | One menu primitive; a11y/sheet already tested |
| Layout switch | `isDesktop = useMediaQuery('(min-width: 1024px)')` renders table XOR cards; menu `presentation` popover/sheet | CSS `hidden lg:` both trees | No duplicated menus/inputs in DOM/tests |

## Component Tree

```
ProductManagementView (container: URL, hooks, modals, import/export handlers)
├─ PageHeader eyebrow/title/desc + actions [ImportExportMenu, Registrar lote]
├─ InventoryKpis → StatCard ×4                  (ui primitive)
├─ Tabs: inventario | cuarentena* | importaciones   (*shown if items>0 ∨ DB count>0 ∨ tab=cuarentena)
├─ tab=inventario: CategoryChips(FilterChips) · InventoryToolbar(search debounce 300, sort select)
│    InventoryTable | InventoryCards → InventoryRow parts (StockCell bar, DaysChip, RowActionsMenu)
│    Pagination · Skeleton · empty state
├─ tab=cuarentena: Banner + QuarantineTable/Cards (unchanged)
├─ tab=importaciones: ImportHistoryPanel (extracted verbatim)
└─ ImportSummaryModal · TemplateModal · AdjustLotModal(mode stock|price) · ProductPhotoModal
   ConfirmModal (baja/reactivar) · ProductHistoryModal · AddProductModal · QuarantineEditModal
```

## Data Flow

```
URL ─parse─▶ params ─▶ useProductListQuery (seq guard, keyed result, patchRow) ─▶ getProducts(opts)
                     └▶ useInventorySummary(tenantId) ─▶ Promise.all[getInventorySummary, getCategories]
                              ─▶ computeInventorySummary(rows, today) ─▶ {kpis, countsByCategory, maxStock}
menu ─▶ modal/Confirm ─▶ updateStock|updatePrice ─▶ toast ─▶ list.patchRow + summary.refetch
import ok / AddProduct ok / promote ─▶ list.refetch (page→1) + summary.refetch + loadInventoryCounts
import with errors ─▶ updateParams({tab:'cuarentena'})
```

Summary refetches on: stock, price, baja/reactivar, import, add lot, quarantine promote. Not on photo or filter/page changes. `useQuarantine` receives `toLegacyTab(tab)` (`'active'|'quarantine'|'history'`, `useQuarantine.ts:56`).

## Interfaces

```ts
type ProductTab = 'inventario' | 'cuarentena' | 'importaciones';
type ProductSort = 'menos-stock' | 'mas-dias' | 'reciente';
interface ProductListParams { tab: ProductTab; cat: string; q: string; orden: ProductSort; page: number }
// defaults omitted on serialize: tab=inventario, orden=menos-stock, page=1
const PRODUCT_PAGE_SIZE = 25;
interface InventoryKpis { stockTotal: number; lotCount: number; value: number; lowStock: number; aged: number }
computeInventorySummary(rows, today): { kpis; countsByCategory: Record<string, number>; maxStock: number }
stockBarRatio(qty, max): number      // clamp(qty,0)/max ∈ [0,1]; max<=0 → 0
daysInStorage(entry: string|null, today: Date): number | null
```

`aged` = `entry_date ≤ today−24` ∧ qty > 0. Rows without `category_id` count only in "Todos".

## File Changes

| File | Action |
|---|---|
| `products/ProductManagementView.characterization.test.tsx` | Create FIRST (green on old code) |
| `products/list/{productListParams,inventorySummary,lotRules}.ts` (+tests) | Create, pure |
| `products/list/{useProductListQuery,useInventorySummary}.ts` (+tests) | Create |
| `products/list/{InventoryKpis,CategoryChips,InventoryToolbar,InventoryTable,InventoryCards,InventoryRowParts,ImportExportMenu,AdjustLotModal,ProductPhotoModal,ImportSummaryModal,TemplateModal,ImportHistoryPanel}.tsx` (+tests) | Create |
| `products/ProductManagementView.tsx` | Rewrite as container |
| `src/services/productService.ts` | `options` arg, `getInventorySummary` |
| `src/ui/components/{StatCard,FilterChips}.tsx` (+tests), `RowActionsMenu.tsx` | Create / `triggerContent` |
| `src/config/constants.ts`, `src/utils/stockUtils.ts` (+test) | Threshold |
| `orders/components/{ProductCard,ProductListItem}.tsx` | Use `isLowStock` |
| `public/locales/{es,en}/common.json`, `products/list/inventoryI18n.test.ts` | Keys |

Deleted from the view: inline stock/price editors, page-size selector (`:77`), mobile Load More (`:1321`), caliber sort, folder tabs, three separate import/export/template buttons, hard-coded "Agregar producto" (`:477`) and size-limit message (`:271`).

## i18n

New keys under `inventory.list.*` (`header, actions, kpi, chips, search, sort, table, row, menu, modals, confirm, tabs, empty, errors`), real EN (namespace `inventory` is outside the ratchet allowlist, `enLocalePlaceholders.test.ts:9-15`). `row.boxes_one/_other`. Existing `products.*` toasts/quarantine/history keys reused; `products` stays in debt.

## Testing Strategy (Strict TDD)

| Layer | What | How |
|---|---|---|
| Characterization (Batch 1) | list call `getProducts(1,'',20,['active','incomplete','unavailable'],INITIAL_FILTERS,true)`; search reaches service; stock save → `updateStock(id,v,'active')`, unavailable preserved; price → `updatePrice`; toggle → `updateStock(id,qty,newStatus)` + revert on error; export → `getAllProductsForExport` + `exportToExcel`; template → `xlsx.writeFile`; import ok/with errors → summary modal / quarantine tab; history tab → `getImportHistory`; `can_create` gates add; history modal opens | RTL + MemoryRouter. Mock: `productService`, `useInventoryImport`, `utils/exportUtils`, `xlsx`, `services/auditService`, `authStore` (profile+permissions), `ToastContext`, `react-i18next` (`i18nMock`), `AddProductModal`/`ProductHistoryModal` stubs. Assert at service boundary; rewrite updates UI-only steps. Documented drops: inline editors, page-size, load more, caliber sort |
| Unit | params round-trip/invalid; sort→order spec; summary (clamp, exclusions, aged boundary 23/24, null date, null category); bar ratio; days TZ; `isLowStock` 39/40 | vitest tables |
| Service | order calls + `nullsFirst:false`, categoryId, searchSku, summary chunk loop (1000, 1000, 3) | mocked supabase chain |
| Hooks | seq guard, patchRow, summary refetch | renderHook |
| Integration | chips/sort/page → URL; menu actions → service + summary refetch; baja ConfirmModal; tabs via URL; mobile sheet (matchMedia mock) | RTL |

## Migration / Rollout

No migration required. Rollback = revert R4a commits.

## Risks

- **Baja hides lots**: with `excludeHistorical`, an `unavailable` lot not from the latest import (incl. manual lots, `last_import_id` null) disappears on reload (`productService.ts:135-137`), so "Reactivar" is unreachable. Same as today; mitigated in-session by patching instead of refetching.
- Summary cost grows linearly; ~N/1000 requests.
- Default sort `menos-stock` puts 0/negative lots first.
- Old quarantine branch only renders when the inventory list is non-empty (`:864` before `:872`); the new tab fixes this. Characterization must not lock in that bug.

## Open Questions

- [ ] Should a "Dados de baja" chip/filter exist so non-latest baja lots can be reactivated? (Recommend: R4a follow-up; not blocking.)
- [ ] Default `orden`: `menos-stock` (PDF) vs `reciente` (closest to today). Align with spec.
