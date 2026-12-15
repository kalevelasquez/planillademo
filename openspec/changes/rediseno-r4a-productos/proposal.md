# Proposal: Rediseño R4a — Productos (inventario por lote)

## Intent

`/inventario` (PDF p. 7, "06/10") is a 1362-line monolith (`ProductManagementView`) with zero characterization tests, client-side caliber sort that breaks pagination, and no inventory KPIs. Redesign it as a lot list with KPIs, category chips, server sort and a row menu. Frontend only, no migrations.

## Scope

### In Scope
- PageHeader OPERACIÓN / Productos; actions "Importar o exportar" (one menu: import, export all, template) + primary "Registrar lote" (`AddProductModal`, `inventario.can_create`)
- 4 KPIs over the WHOLE inventory (status active+incomplete; `unavailable` excluded; negative stock clamped to 0): Stock total, Valor en bodega (stock × price), Stock bajo (`available < 40`), Lotes ≥24 días (`entry_date` ≤ today−24 and stock > 0)
- Category chips with global counts; search (producto, código, lote); sort: menos stock / más días en bodega / más reciente — server-side
- URL-as-state (`cat`, `q`, `orden`, `page`, `tab`), 25/page, `Pagination` (desktop)
- Row: foto + nombre + `sku_sintetico` + brand ("finca") · categoría; stock + "cajas" (i18n) + bar relative to catalog max (red + "Stock bajo" < 40); lote + ingreso; calidad chip + calibre; días chip (≥24 highlighted; null `entry_date` → N/D); precio "por caja"
- `RowActionsMenu`: Ver detalle del lote (→ `ProductHistoryModal`), Ajustar stock, Cambiar precio (small modals, same `updateStock`/`updatePrice` + DB audit), Cambiar foto (`ProductImageControl`, group name+caliber+quality), Dar de baja / Reactivar (`status='unavailable'`, ConfirmModal), gated by `inventario.can_edit`
- `LOW_STOCK_THRESHOLD = 40` single constant, replacing the hard-coded `10` in `ProductManagementView` and orders catalog (`ProductListItem`, `ProductCard`)
- Tabs Inventario / Cuarentena / Importaciones preserved; mobile: stacked cards + menu in sheet mode
- Preserved: Excel import/export/template, import summary, quarantine flow, `incomplete` status, permissions

### Out of Scope
- R4b Clientes (separate change); "Editar producto"; tenant-configurable threshold; stock bar denominator column
- RPC/migrations for aggregates; FilterState advanced filters in UI (service untouched); translating the legacy `products` namespace (stays in [EN] ratchet allowlist)

## Capabilities

### New Capabilities
- `admin-inventory-list`: header, KPIs, chips, sort, URL state, row, menu actions, tabs, mobile

### Modified Capabilities
- `ui-primitives`: new `StatCard` (KPI) and `FilterChips` (chip + count) primitives, reusable by R4b

## Approach

Exploration approach 1. Strict TDD, characterization first. Container/presentational split under `src/ui/features/products/list/`: pure `productListParams` (parse/serialize, like `orderListParams`), pure `inventoryKpis(rows)` + `stockBarRatio`, `useInventorySummary` (ONE light select `id,available_quantity,price,entry_date,category_id,status` paged under PostgREST max-rows; feeds KPIs, chip counts and bar max), `useProductList`. Bar max = global (same scope as KPIs), NOT filtered: bars stay comparable across filters/pages. `productService.getProducts` gains additive `sort` arg; caliber client sort removed. Reuse PageHeader, Tabs, Badge/StatusBadge, RowActionsMenu, Pagination, ConfirmModal, Skeleton.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/ui/features/products/ProductManagementView.tsx` | Modified | Thin container |
| `src/ui/features/products/list/` | New | Params, KPIs, hooks, table, card, modals |
| `src/services/productService.ts` | Modified | `sort` arg, `getInventorySummary` |
| `src/ui/components/{StatCard,FilterChips}.tsx` | New | Primitives |
| `src/ui/features/orders/components/{ProductListItem,ProductCard}.tsx` | Modified | Threshold constant |
| `public/locales/{es,en}/common.json` | Modified | New keys, real English |

DB/RLS: none. Tenant isolation via existing RLS.

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Monolith hides behavior | High | Batch 1 characterization tests (service mocks) |
| KPI fetch cost / 1000-row cap | Med | Minimal columns, chunked `range`; RPC later |
| `entry_date` is nullable DATE | Med | Nulls excluded from ≥24 KPI, sort NULLS LAST |
| Negative/unavailable stock distorts totals | Med | Clamp ≥0, exclude unavailable |
| Catalog threshold 10→40 changes seller colors | Low | Flag in spec; same concept |
| Existing product tests break | Med | Run full suite each batch |

## Rollback Plan

Revert R4a commits; no migrations, old view returns intact.

## Batches

1. Characterization tests of current view (list, search, tabs, inline stock/price, availability toggle, import/export, quarantine)
2. Pure helpers (params, KPIs, bar, threshold) + service sort/summary + hooks
3. Primitives + header/KPIs/chips/toolbar + table/cards
4. Row menu + modals + baja/reactivar + tabs wiring + i18n + cleanup

## Success Criteria

- [ ] KPIs/chip counts match whole inventory regardless of page/filters
- [ ] Sort/page/filters persist in URL; server-side order correct across pages
- [ ] Stock/price/baja/foto work from menu with same permissions and audit
- [ ] Import/export/template, quarantine, history unchanged (characterization green)
- [ ] No migrations; vitest + tsc green; [EN] ratchet passes
