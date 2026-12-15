# Admin Home Dashboard Specification

## Purpose

`/inicio` as the operational home (PDF p. 2): greeting, "Requiere atención", Ventas panel, "Vender primero" and "Últimos pedidos". Frontend only; no migrations. "Ventas por vendedor" and the `get_sales_trend` timezone fix are OUT (R6b). `DashboardView` stays at `src/ui/features/reports/DashboardView.tsx` as a thin container; each block loads independently.

Definitions: "SV" = El Salvador, fixed UTC-6, no DST. "Sale" = status Approved | In Preparation | Delivered (D2). Rolling period of N days = the N SV calendar days ending today (inclusive); "previous period" = the N days before it. `now` is always injected into the pure helpers.

## Requirements

### Requirement: Header and greeting

The page MUST show the long SV date (localized es/en), a greeting by SV local hour (morning 05:00-11:59, afternoon 12:00-18:59, night otherwise) with the first word of `profile.full_name`, and "Actualizado a la h:mm · se actualiza solo" on the right. There MUST be NO manual refresh button. "h:mm" is the time of the last successful refresh. Pure `greetingFor(hour)` and SV date helpers MUST take an injected `now`.

#### Scenario: Morning greeting
- GIVEN now = 2026-12-14 15:00 UTC (09:00 SV) and profile "Claudia Pérez"
- WHEN the page renders
- THEN "Buenos días, Claudia" and "lunes 14 de diciembre de 2026" are shown

#### Scenario: Hour uses SV, not browser zone
- GIVEN now = 2026-12-15 02:00 UTC (20:00 SV, 14 Dec) and a browser in UTC+9
- WHEN the page renders
- THEN the greeting is the night one and the date is 14 de diciembre

#### Scenario: No refresh button
- GIVEN the page rendered
- WHEN the DOM is inspected
- THEN no "Refrescar" button exists and "se actualiza solo" is visible

### Requirement: Auto-refresh

Every block MUST refetch every 60 s while the document is visible, MUST refetch immediately when `visibilitychange` fires with the document visible, and MUST NOT poll while hidden. Realtime subscriptions MUST NOT be used. Timers and listeners MUST be cleaned on unmount. A refetch MUST NOT replace already-shown data with a skeleton.

#### Scenario: Polling
- GIVEN the page mounted and visible
- WHEN 60 s elapse
- THEN each block's service is called once more

#### Scenario: Paused while hidden
- GIVEN `document.hidden` is true
- WHEN 120 s elapse
- THEN no service call is made

#### Scenario: Refetch on return
- GIVEN the tab was hidden
- WHEN `visibilitychange` fires with the document visible
- THEN every block refetches immediately and "Actualizado a la" shows the new time

#### Scenario: Unmount
- GIVEN the page unmounted
- WHEN 60 s elapse
- THEN no service call is made

### Requirement: Attention cards

"Requiere atención" MUST show up to three cards, each a link with chevron:
- **Por aprobar**: count of Pending orders + oldest Pending age ("Llegó de la tienda hace N días"; origin from the oldest order; N from SV calendar-day difference, 0 = "hoy") → `/pedidos?tab=por-aprobar`.
- **Por preparar**: count of Approved ONLY (not In Preparation), subtitle "Aprobados, esperando bodega" → `/despacho`.
- **Stock bajo**: count of lots with status active|incomplete and `0 < available_quantity < LOW_STOCK_THRESHOLD` (40) — zero-stock lots are EXCLUDED (differs from Productos KPI) — plus the 2 lowest-stock names ("A y B"; one name if count is 1) → Productos (`/inventario`, default `menos-stock` sort; no new filter in R6a).
A card with count 0 MUST be hidden. If all permitted cards are 0 the block MUST show one "Todo al día" empty state.

#### Scenario: Por aprobar with age
- GIVEN 1 Pending order created 7 SV days ago from origin "tienda"
- WHEN rendered
- THEN the card shows 1, the 7-day age text, and links to the Pedidos "Por aprobar" tab

#### Scenario: Por preparar excludes In Preparation
- GIVEN 9 Approved and 2 In Preparation orders
- WHEN rendered
- THEN the card shows 9 and links to Despacho

#### Scenario: Stock bajo rule
- GIVEN lots with stock 0, 12, 30, 40 and an `unavailable` lot with stock 5
- WHEN rendered
- THEN the count is 2 (12 and 30), names are the 2 lowest, and the link goes to `/inventario` (default menos-stock sort); the count may differ from that page's list, which includes zero-stock lots (accepted)

#### Scenario: Todo al día
- GIVEN all three counts are 0
- WHEN rendered
- THEN a single "Todo al día" state replaces the cards

#### Scenario: Zero card hidden
- GIVEN Pending 0, Approved 3, low stock 0
- WHEN rendered
- THEN only "Por preparar" is shown and "Todo al día" is not

### Requirement: Sales panel

"Ventas" MUST have a selector Semana (7) | Mes (30) | 90 días (default Semana) and four `StatCard`s that follow it: **Hoy** (today's SV total, "N pedidos"), **current period** total with delta, **previous period** total ("N pedidos"), **orders in current period** ("N el periodo anterior"). Labels per selection: Semana → "Esta semana / Semana anterior / Pedidos esta semana"; Mes → "Últimos 30 días / 30 días anteriores / Pedidos últimos 30 días"; 90 días → analogous with 90. Period totals MUST be the sum of the `get_sales_trend(N)` series (`current`/`previous`); Hoy MUST use `get_dashboard_metrics` with SV day bounds; order counts MUST use D2 statuses over SV window bounds. Currency in USD, 2 decimals. Changing the selector MUST refetch the series and counts for the new N.

#### Scenario: Selector drives KPIs and labels
- GIVEN Semana selected
- WHEN the user selects "Mes"
- THEN `get_sales_trend(30)` is requested and the card labels become the 30-day labels

#### Scenario: Delta with decline
- GIVEN current 0 and previous 425.25
- WHEN rendered
- THEN the delta reads "-100% vs. semana anterior" in the negative tone

#### Scenario: Delta with growth
- GIVEN current 150 and previous 100
- WHEN rendered
- THEN the delta reads "+50% vs. semana anterior"

#### Scenario: Previous period is zero
- GIVEN previous 0 and current > 0
- WHEN rendered
- THEN the delta reads "Sin ventas la semana anterior"; "N/D" and "+100%" never appear

#### Scenario: Both periods zero
- GIVEN current 0 and previous 0
- WHEN rendered
- THEN a neutral "Sin ventas" text is shown instead of a percentage

#### Scenario: Pure summary helper
- GIVEN a series with `current` values [10, 20] and `previous` [5, 5]
- WHEN `periodSummary(series)` runs
- THEN totals are 30 and 10 and delta is +200%

#### Scenario: Role scope
- GIVEN a seller
- WHEN the panel loads
- THEN figures come from the same RPC/queries (RLS-scoped) with no client-side tenant-wide data

### Requirement: Sales chart

The chart MUST be a recharts LineChart (lazy-loaded) with the current period as a solid line and the previous period as a dashed line aligned by day, a legend with period labels, and "Valores en USD". The Y axis MUST be in dollars. When the series has no data the chart MUST show an empty state.

#### Scenario: Two series styled
- GIVEN a 7-point series
- WHEN rendered (recharts mocked)
- THEN a solid "current" line and a dashed "previous" line are configured and "Valores en USD" is visible

#### Scenario: Empty series
- GIVEN the RPC returns an empty array
- WHEN rendered
- THEN the empty state shows and no chart is drawn

### Requirement: Vender primero

"Vender primero" MUST list the 4 lots with status active or incomplete (same rule as R4a's aged KPI), `available_quantity > 0` and the oldest `entry_date` (ascending), each with photo (placeholder when missing), name, "N cajas en stock" and a days-in-storage chip. The chip MUST be highlighted when days ≥ `AGED_LOT_DAYS` (24) and neutral below; lots with NULL `entry_date` MUST show no chip. A "Ver inventario completo" link goes to `/inventario?orden=mas-dias`. With no lots it MUST show "Sin lotes en bodega".

#### Scenario: Four oldest lots
- GIVEN 6 active/incomplete lots with stock
- WHEN rendered
- THEN the 4 oldest are shown, oldest first

#### Scenario: Highlight threshold
- GIVEN lots aged 26 and 10 days
- WHEN rendered
- THEN the 26-day chip is highlighted and the 10-day chip is not

#### Scenario: Exclusions
- GIVEN a lot with stock 0 and an `unavailable` lot
- WHEN rendered
- THEN neither appears

#### Scenario: Empty
- GIVEN no active/incomplete lots with stock
- WHEN rendered
- THEN "Sin lotes en bodega" shows and the link remains

### Requirement: Últimos pedidos

"Últimos pedidos" MUST list the 5 most recent orders (`created_at` desc) excluding Draft, including Cancelled, each with customer name, order number (mono) + short date, `StatusBadge` and total; a row opens the existing order detail. "Ver todos" goes to `/pedidos?tab=todos`. With none it MUST show an empty message.

#### Scenario: Five latest without drafts
- GIVEN 7 orders, the newest being a Draft
- WHEN rendered
- THEN 5 rows are shown, none Draft, newest first, each with its StatusBadge

#### Scenario: Navigation
- GIVEN the list rendered
- WHEN the user clicks a row / "Ver todos"
- THEN it navigates to that order's detail / Pedidos

#### Scenario: Empty
- GIVEN no non-draft orders
- WHEN rendered
- THEN the empty message shows

### Requirement: Top 5 removed

The home MUST NOT render "Top 5 productos" or "Top 5 clientes", the old "Pedidos Pendientes" KPI, nor `TrendIndicator`'s "N/D".

#### Scenario: Removed content
- GIVEN the page rendered with data
- WHEN the DOM is inspected
- THEN none of those texts exist

### Requirement: Role gating

One layout for all internal roles; each block MUST render only if the user can view its source: Por aprobar → `pedidos.can_approve`; Por preparar → `despacho.can_view`; Stock bajo and Vender primero → `inventario.can_view`; Ventas and Últimos pedidos → `pedidos.can_view`. Hidden blocks MUST NOT issue their queries. Sellers see only their own figures via RLS/RPC (no client-side filter claims). A user with no permitted block MUST see greeting plus a minimal welcome message.

#### Scenario: Despachador
- GIVEN a user with only `despacho`
- WHEN rendered
- THEN only "Por preparar" shows and no query for orders list, sales or inventory is made

#### Scenario: Seller
- GIVEN a vendedor with `pedidos.can_view` and without `can_approve`
- WHEN rendered
- THEN Ventas and Últimos pedidos appear from RLS-scoped queries and Por aprobar does not (it needs `pedidos.can_approve`)

#### Scenario: No permissions
- GIVEN a user with none of the permissions
- WHEN rendered
- THEN greeting and a welcome message show, no blocks

### Requirement: Mobile layout

Below the mobile breakpoint blocks MUST stack in one column in this order: Requiere atención, Ventas (KPIs 2×2, chart full width), Vender primero, Últimos pedidos. On desktop the PDF grid is used.

#### Scenario: Mobile order
- GIVEN a mobile viewport
- WHEN rendered
- THEN the blocks appear in the order above, in a single column

### Requirement: Loading and error states per block

Each block MUST load independently, show a `Skeleton` on first load, and on failure show an inline error with a retry action without affecting other blocks.

#### Scenario: One block fails
- GIVEN the Últimos pedidos service rejects and the others resolve
- WHEN rendered
- THEN Últimos pedidos shows error + retry and all other blocks show data

#### Scenario: Retry
- GIVEN a failed block
- WHEN the user clicks retry and the service now resolves
- THEN the block shows its data

#### Scenario: Initial skeleton
- GIVEN pending services
- WHEN first rendered
- THEN each block shows a Skeleton

#### Scenario: Failed refetch keeps data
- GIVEN a block with data and a polling refetch that fails
- WHEN the refetch rejects
- THEN the previous data stays visible

### Requirement: Internationalization

All new text MUST come from a new i18n namespace with real English values (not copies of Spanish, `[EN]` ratchet), with plural forms for counts. Dates and currency MUST be localized to the active language.

#### Scenario: English
- GIVEN language en
- WHEN rendered
- THEN greeting, labels and delta texts are English and no key is shown raw

### Requirement: SV date bounds and known timezone window

Pure helpers `svDayBounds(now, daysAgo)` and `periodWindow(now, days)` MUST return UTC instants for SV midnight boundaries (offset -06:00) with injected `now`, independent of the browser zone. Known limitation until R6b: `get_sales_trend` derives "today" from UTC `CURRENT_DATE`, so between 18:00 and 24:00 SV its window may shift +1 day relative to client counts; this MUST be documented in code and release notes and MUST NOT be worked around client-side.

#### Scenario: Day bounds
- GIVEN now = 2026-12-14 03:00 UTC (21:00 SV on 13 Dec)
- WHEN `svDayBounds(now, 0)` runs
- THEN start is 2026-12-13T06:00:00Z and end is 2026-12-14T06:00:00Z

#### Scenario: Period window
- GIVEN now = 2026-12-14 15:00 UTC and days = 7
- WHEN `periodWindow` runs
- THEN current starts at SV 8 Dec 00:00, previous covers 1-7 Dec, both end-exclusive

#### Scenario: Relative days
- GIVEN an order created 2026-12-07 20:00 SV and now on 14 Dec SV
- WHEN `relativeDays` runs
- THEN it returns 7
