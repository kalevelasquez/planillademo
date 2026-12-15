# Admin Inventory List Specification

`/inventario` as a lot list: header, whole-inventory KPIs, category chips, search, server sort, URL state, row menu, tabs, mobile cards. Frontend only; no migrations.

## Requirements

### Requirement: Header and actions

The page MUST show `PageHeader` with eyebrow OPERACIÓN and title Productos. Actions: one "Importar o exportar" menu (import Excel, export all, download template) and a primary "Registrar lote" button opening `AddProductModal`, shown only with `inventario.can_create`. The import/export menu MUST keep the current Excel import, export and template behavior and the import summary.

#### Scenario: Registrar lote with permission
- GIVEN a user with `inventario.can_create`
- WHEN the page renders and "Registrar lote" is clicked
- THEN `AddProductModal` opens

#### Scenario: Registrar lote without permission
- GIVEN a user without `inventario.can_create`
- WHEN the page renders
- THEN "Registrar lote" is absent

#### Scenario: Import/export menu
- GIVEN the "Importar o exportar" menu open
- WHEN the user picks export all, template or import
- THEN the same service/handler as before runs and, for import, the import summary is shown

### Requirement: Inventory KPIs

Four KPIs MUST be computed over the WHOLE inventory (independent of page, search, category chip and sort) from rows with status `active` or `incomplete`; `unavailable` rows MUST be excluded. Negative `available_quantity` MUST be clamped to 0 before any KPI. KPIs: Stock total = sum of clamped stock; Valor en bodega = sum(clamped stock × price); Stock bajo = count of lots with clamped stock < `LOW_STOCK_THRESHOLD`; Lotes ≥24 días = count of lots with `entry_date` ≤ today−24 days AND stock > 0. Lots with NULL `entry_date` MUST be excluded from the 24-day KPI. Pure `inventoryKpis(rows, today)` MUST implement this.

#### Scenario: Totals and value
- GIVEN lots (stock 10, price 5) and (stock 20, price 2)
- WHEN KPIs are computed
- THEN Stock total is 30 and Valor en bodega is 90

#### Scenario: Unavailable excluded
- GIVEN an `unavailable` lot with stock 100
- WHEN KPIs are computed
- THEN it contributes to none of the four KPIs

#### Scenario: Incomplete included
- GIVEN an `incomplete` lot with stock 8
- WHEN KPIs are computed
- THEN it counts in Stock total and in Stock bajo

#### Scenario: Negative stock clamped
- GIVEN a lot with stock -5 and price 10
- WHEN KPIs are computed
- THEN it adds 0 to Stock total and Valor en bodega and counts in Stock bajo (0 < 40)

#### Scenario: 24-day KPI boundary
- GIVEN today D, a lot with `entry_date` = D−24 and stock 5, one with D−23 and stock 5
- WHEN KPIs are computed
- THEN Lotes ≥24 días is 1

#### Scenario: 24-day KPI requires stock
- GIVEN a lot with `entry_date` D−30 and stock 0
- WHEN KPIs are computed
- THEN it is not counted in Lotes ≥24 días

#### Scenario: NULL entry date
- GIVEN a lot with NULL `entry_date` and stock 10
- WHEN KPIs are computed
- THEN it is excluded from Lotes ≥24 días and counted in the other KPIs

#### Scenario: KPIs ignore filters
- GIVEN category chip "Cítricos", search "xyz" and page 2 active
- WHEN the KPIs render
- THEN their values equal those with no filters

#### Scenario: Summary failure is visible, not silent
- GIVEN the inventory summary request fails
- WHEN the page renders
- THEN a non-blocking error banner with a "Reintentar" action is shown, KPIs and chip counts show the neutral dash (never 0), stock bars show no fill, and the list stays usable
- AND choosing "Reintentar" refetches the summary and, on success, removes the banner and shows the real values

#### Scenario: Summary exceeds PostgREST row cap
- GIVEN more lots than the PostgREST max-rows
- WHEN the summary loads
- THEN it fetches in chunks (`range`) with only the minimal columns and totals cover every lot

### Requirement: Low-stock threshold constant

A single `LOW_STOCK_THRESHOLD = 40` constant MUST define "stock bajo" everywhere: KPI, row bar/label, and the seller order catalog (`ProductListItem`, `ProductCard`), replacing the hard-coded `10`. Low means `available < 40`.

#### Scenario: Boundary
- GIVEN stock 39 and stock 40
- WHEN evaluated by the shared predicate
- THEN 39 is low and 40 is not

#### Scenario: Seller catalog colors change (explicit behavior change)
- GIVEN a product with available stock 25 in the seller catalog
- WHEN `ProductListItem` and `ProductCard` render
- THEN they show the low-stock color/state (previously shown only below 10), and stock 40 shows the normal state

### Requirement: Category chips

`FilterChips` MUST show "Todos" plus one chip per category, each with its global count (active+incomplete lots, independent of search and page). Selecting a chip MUST filter the list server-side and reset `page` to 1; the selection is stored in URL `cat`.

#### Scenario: Counts are global
- GIVEN 120 lots, 30 in Cítricos, and search "lim" active
- WHEN chips render
- THEN Todos shows 120 and Cítricos 30

#### Scenario: Counts while the summary loads
- GIVEN the summary has not resolved yet
- WHEN chips render
- THEN every count shows the neutral dash (like the KPIs), not 0, and the chips stay selectable

#### Scenario: Select category
- GIVEN page 3
- WHEN the user clicks Cítricos
- THEN URL has `cat=<id>`, `page` is dropped/1 and only that category's lots are queried

#### Scenario: Unknown category in the URL
- GIVEN `?cat=garbage` (not a uuid and not `baja`) or a uuid that is not a known category once categories load
- WHEN the page loads
- THEN the view falls back to "Todos" and a non-uuid value NEVER reaches `.eq('category_id', ...)`

### Requirement: Search

A search box MUST filter by product name, code (`sku_sintetico`) and lot, stored in URL `q`, resetting `page` to 1.

#### Scenario: Search by lot
- GIVEN lot "L-2041" exists
- WHEN the user types "L-2041"
- THEN URL has `q=L-2041` and the list shows that lot

#### Scenario: Search by code and name
- GIVEN a term matching a SKU of one lot and a name of another
- WHEN searching each
- THEN each query returns the matching lot

### Requirement: Server-side sort

A sort menu MUST offer "Menos stock" (available asc), "Más días en bodega" (entry_date asc, NULLS LAST) and "Más reciente" (entry_date desc, NULLS LAST), executed by the server (`productService.getProducts` additive `sort` arg) so order is correct across pages. The previous client-side caliber sort MUST be removed. Default: "Menos stock" (`menos-stock`, matches the PDF). URL `orden` values: `menos-stock` | `mas-dias` | `reciente`.

#### Scenario: Sort is server-side
- GIVEN sort "Menos stock" on page 2
- WHEN the list loads
- THEN the service is called with the sort arg and page 2, and rows are not re-sorted client-side

#### Scenario: Nulls last
- GIVEN lots with NULL `entry_date`
- WHEN sorting by "Más días en bodega" or "Más reciente"
- THEN NULL lots appear after all dated lots

#### Scenario: Default sort
- GIVEN URL without `orden`
- WHEN the page loads
- THEN "Menos stock" is applied

### Requirement: URL as state and pagination

`productListParams` (pure parse/serialize) MUST own `cat`, `q`, `orden`, `page`, `tab`. Defaults MUST be omitted from the URL; invalid values (unknown `orden`, `page` < 1 or non-numeric, unknown `tab`, `cat` that is neither a uuid nor the `baja` sentinel) MUST fall back to defaults. The list MUST page 25 rows per page with `Pagination` (desktop). Reloading or sharing the URL MUST restore the same view. Advanced filters (`FilterState`) MUST NOT appear in the UI; the service stays unchanged for them.

#### Scenario: Round trip
- GIVEN `?cat=<uuid>&q=lim&orden=mas-dias&page=2`
- WHEN parsed then serialized
- THEN the result equals the original and defaults are omitted

#### Scenario: Invalid params
- GIVEN `?orden=foo&page=-2&tab=zzz`
- WHEN parsed
- THEN sort, page and tab are defaults

#### Scenario: Out-of-range page is clamped
- GIVEN `?page=99` (or a stale shared URL) and 60 matching lots (3 pages)
- WHEN the list settles
- THEN `page` is replaced (no history entry) with the last page (3); with no results it returns to page 1 and the URL is clean

#### Scenario: Page size
- GIVEN 60 matching lots
- WHEN page 1 loads
- THEN 25 rows are requested and Pagination shows 3 pages

#### Scenario: No advanced filters
- GIVEN the page renders
- THEN no advanced-filter controls are present

### Requirement: Lot row

Each row MUST show: photo, product name, `sku_sintetico`, brand ("finca") · category; stock with the i18n unit "cajas" and a bar whose ratio is `stock / max stock of the whole inventory` (clamped 0..1, max ≤ 0 → 0; global, not filtered); lot and entry date; quality chip + caliber; days-in-warehouse chip; price "por caja". Stock < `LOW_STOCK_THRESHOLD` MUST render the bar red with a "Stock bajo" label. Days ≥ 24 MUST be highlighted; NULL `entry_date` MUST show "N/D" without highlight.

#### Scenario: Bar relative to global max
- GIVEN global max stock 200, a lot with 50, and a chip filter whose visible max is 60
- WHEN the row renders
- THEN its bar ratio is 0.25

#### Scenario: Low stock row
- GIVEN stock 39
- WHEN rendered
- THEN the bar is red and "Stock bajo" is shown; at 40 neither appears

#### Scenario: Unavailable lot is not flagged low
- GIVEN an `unavailable` (dado de baja) lot with stock 5
- WHEN rendered
- THEN neither the "Stock bajo" label nor the red bar is shown (it is outside the KPI)

#### Scenario: Days chip
- GIVEN `entry_date` 24 days ago, 10 days ago, and NULL
- WHEN rendered
- THEN the first chip is highlighted, the second is not, the third shows "N/D"

#### Scenario: Unit and price labels from i18n
- GIVEN language es or en
- WHEN a row renders
- THEN the unit and "por caja" come from i18n keys (new keys have real English)

### Requirement: Row actions menu

Each row MUST have a `RowActionsMenu`, gated by `inventario.can_edit` (without it the menu is hidden), with: Ver detalle del lote, Ajustar stock, Cambiar precio, Cambiar foto, Dar de baja / Reactivar. There MUST be no "Editar producto". "Ver detalle del lote" MUST open the existing `ProductHistoryModal` (the former "Historial de movimientos"). On mobile the menu uses sheet mode.

#### Scenario: Menu content
- GIVEN a user with `inventario.can_edit`
- WHEN the row menu opens
- THEN exactly the five actions appear and none is "Editar producto"

#### Scenario: No permission
- GIVEN a user without `inventario.can_edit`
- WHEN the row renders
- THEN no actions menu is shown

#### Scenario: Detalle del lote
- GIVEN the menu open
- WHEN "Ver detalle del lote" is chosen
- THEN `ProductHistoryModal` opens for that product

### Requirement: Adjust stock and change price

"Ajustar stock" and "Cambiar precio" MUST open small modals that call the same `updateStock` / `updatePrice` as today with the same validation and DB audit.

#### Scenario: Stock update
- GIVEN the stock modal with a valid value
- WHEN confirmed
- THEN `updateStock` is called with the same arguments as the legacy inline edit, the list and KPIs refresh

#### Scenario: Invalid value
- GIVEN an invalid value (the same one the legacy edit rejected)
- WHEN confirmed
- THEN the service is not called and the error is shown

#### Scenario: Price update
- GIVEN a valid price
- WHEN confirmed
- THEN `updatePrice` is called and the row shows the new price

### Requirement: Change photo

"Cambiar foto" MUST use `ProductImageControl` with the existing grouping (name + caliber + quality), preserving product-images behavior.

#### Scenario: Photo applies to group
- GIVEN lots sharing name, caliber and quality
- WHEN a photo is uploaded from one row
- THEN the same group semantics as before apply

### Requirement: Dar de baja y Reactivar

"Dar de baja" MUST ask confirmation via `ConfirmModal` and then set `status='unavailable'` (reversible, no deletion). Unavailable lots MUST show "Reactivar" instead, which restores availability with the SAME semantics as the current availability toggle (characterized in Batch 1): a reactivated lot ALWAYS returns as `active` (the toggle never restores the prior status), including lots that were `incomplete` before the baja (so an incomplete lot with stock 0 reactivates as `active` with stock 0, as today). "Dar de baja" applies to `active` and `incomplete` lots; editing the stock of an `unavailable` lot keeps it `unavailable`. A "Dados de baja" chip MUST list ALL `unavailable` lots (bypassing `excludeHistorical` for that filter only, via the optional `options` arg of `getProducts`; default behavior of other callers unchanged) so Reactivar is reachable after reload. Dados de baja lots stay outside KPIs and chip counts. Unavailable lots MUST leave KPIs and chip counts.

#### Scenario: Baja confirmed
- GIVEN an active lot
- WHEN "Dar de baja" is chosen and confirmed
- THEN the lot becomes `unavailable` and KPIs/counts refresh without it

#### Scenario: Baja cancelled
- GIVEN the ConfirmModal open
- WHEN cancelled
- THEN no service call is made

#### Scenario: Reactivar
- GIVEN an `unavailable` lot
- WHEN its menu opens
- THEN "Reactivar" is shown instead of "Dar de baja", and choosing it restores the lot as `active` (toggle semantics, also for a lot that was `incomplete`) and it counts again in KPIs

#### Scenario: Dados de baja filter survives reload
- GIVEN an `unavailable` lot not from the latest import
- WHEN the user selects the "Dados de baja" chip (also after a page reload)
- THEN the list queries `status=unavailable` bypassing `excludeHistorical`, the lot appears with "Reactivar", and KPIs/counts exclude it

#### Scenario: Default callers unaffected
- GIVEN catalog/export/import callers of `getProducts` without the new option
- WHEN they run
- THEN `excludeHistorical` behavior is unchanged

### Requirement: Tabs and preserved flows

Tabs Inventario / Cuarentena / Importaciones MUST be kept, driven by URL `tab`. Quarantine flow, import history, the `incomplete` status behavior and permissions MUST behave as before. Characterization tests of the legacy behavior MUST pass before and after the refactor.

#### Scenario: Tab from URL
- GIVEN `?tab=cuarentena`
- WHEN the page loads
- THEN the quarantine view is shown

#### Scenario: Quarantine unchanged
- GIVEN quarantined items
- WHEN approving/resolving as before
- THEN the same service calls and results occur

#### Scenario: Import history unchanged
- GIVEN the Importaciones tab
- WHEN opened
- THEN the import history lists as before

### Requirement: Mobile layout

Below the desktop breakpoint, rows MUST render as stacked cards with the same information and the actions menu in sheet mode; the desktop table MUST NOT be shown. Pagination MUST remain usable.

#### Scenario: Mobile cards
- GIVEN a mobile viewport
- WHEN the list renders
- THEN cards are shown with the menu opening as a sheet

### Requirement: Loading, empty and i18n

While loading, `Skeleton` MUST be shown; with no results an empty state MUST be shown. New i18n keys MUST exist in es and en with real English; the [EN] ratchet MUST NOT grow (legacy `products` namespace untouched).

#### Scenario: Empty result
- GIVEN a search with no matches
- WHEN the list loads
- THEN an empty state is shown and KPIs remain unchanged

#### Scenario: New keys translated
- GIVEN new keys in `common.json`
- WHEN the ratchet test runs
- THEN no new [EN]-placeholder entries appear
