# Delta for admin-home-dashboard

Base: `openspec/changes/rediseno-r6a-inicio/specs/admin-home-dashboard/spec.md` (archive R6a first). Definitions (SV, D2 sale, rolling period) unchanged.

## ADDED Requirements

### Requirement: Ventas por vendedor panel

The Inicio MUST show "Ventas por vendedor" (subtitle "Mismo criterio que Ventas") for users with `pedidos.can_view`, following the Ventas selector (7/30/90) over the SV `periodWindow(now, days).current`. Each row: avatar initials, name, "N pedidos", USD total, and a bar proportional to the max total (max = 100%; $0 or max 0 → empty bar, no division by zero). Rows sorted by total desc. It MUST use `useHomeQuery` (60 s polling, visibility, keep data on failed refetch), show Skeleton → data, an empty state when the list is empty, and error + retry without affecting other blocks. It MUST NOT show another period's values under the new selection. Desktop: `lg:col-span-1` beside Últimos pedidos `lg:col-span-2`. Texts under `home.sellers.*` with real English.

| Gate | Query issued |
|------|--------------|
| `pedidos.can_view` | `get_home_sellers` |
| otherwise | none, panel not mounted |

#### Scenario: Proportional bars
- GIVEN rows totals 300, 150, 0
- WHEN rendered
- THEN bars are 100%, 50%, 0% and order is 300, 150, 0

#### Scenario: Empty
- GIVEN the RPC returns `[]`
- WHEN rendered
- THEN the empty message shows and no bar is drawn

#### Scenario: Error and retry
- GIVEN the sellers call rejects and other blocks resolve
- WHEN the user clicks retry and it resolves
- THEN only the sellers block went from error to data

#### Scenario: Selector change
- GIVEN Semana data shown
- WHEN "Mes" is selected
- THEN `get_home_sellers` is called with the 30-day SV window and 7-day values are not shown meanwhile

#### Scenario: No permission
- GIVEN a user without `pedidos.can_view`
- WHEN rendered
- THEN the panel is absent and `get_home_sellers` is never called

### Requirement: Sellers data contract

`get_home_sellers(p_tenant_id, p_start_date, p_end_date)` MUST be SECURITY DEFINER, call `assert_internal_user(p_tenant_id)`, NOT require `reportes.view`, and be executable only by `authenticated`/`service_role` (not PUBLIC/anon). It MUST count only D2 statuses with `created_at` within the inclusive bounds, return `{seller_id, seller_name, orders_count, total_sales, avg_ticket}`, include admin/supervisor/vendedor profiles with $0, and hide `is_active=false` profiles with no sales in the window. Admin/supervisor see all tenant sellers; any other role only their own row.

#### Scenario: D2 only
- GIVEN orders of seller S: Approved 10, In Preparation 20, Delivered 30, Pending 40, Cancelled 50, Draft 60
- WHEN called by an admin
- THEN S has total 60 and 3 orders

#### Scenario: Sum equals Ventas
- GIVEN an admin and the same N-day SV window
- WHEN Σ `total_sales` is compared with Σ `get_sales_trend(N).current`
- THEN they are equal

#### Scenario: Seller sees only self
- GIVEN vendedor V and another seller W, both with sales
- WHEN V calls it
- THEN exactly one row, V's, is returned

#### Scenario: Inactive sellers
- GIVEN inactive I1 with $0 and inactive I2 with one sale in the window
- WHEN an admin calls it
- THEN I1 is absent and I2 is present

#### Scenario: Tenant isolation
- GIVEN a user of tenant A
- WHEN it calls with tenant B's id
- THEN error 42501 is raised and no B data is returned
- AND anon cannot execute the function

#### Scenario: SV window edges
- GIVEN a 7-day window ending 15 Dec SV, orders at 23:30 SV on 15 Dec, 00:30 SV on 9 Dec, and 23:30 SV on 8 Dec
- WHEN called with `periodWindow(now, 7).current`
- THEN the first two count and the 8 Dec order does not

### Requirement: Sales trend in SV time

`get_sales_trend` MUST derive today from `now()` in `America/El_Salvador`, bucket orders by `created_at` in that zone, and bound current/previous windows at SV midnights, keeping signature, grants and role scope.

#### Scenario: Evening SV (18:00–24:00)
- GIVEN now = 2026-12-16 02:00 UTC (20:00 SV, 15 Dec) and an order at 19:00 SV on 15 Dec
- WHEN `get_sales_trend(7)` runs
- THEN the last `fullDate` is 2026-12-15, it contains that order, and no 16 Dec point exists

#### Scenario: Day edges
- GIVEN orders at 23:30 SV 14 Dec (05:30 UTC 15 Dec) and 00:30 SV 15 Dec (06:30 UTC)
- WHEN the series is built
- THEN they fall in 14 Dec and 15 Dec respectively

#### Scenario: Window start
- GIVEN N = 7 ending 15 Dec SV and an order at 23:30 SV on 8 Dec
- WHEN the series is built
- THEN it counts in `previous`, not `current`

## MODIFIED Requirements

### Requirement: Mobile layout

Below the mobile breakpoint blocks MUST stack in one column in this order: Requiere atención, Ventas (KPIs 2×2, chart full width), Vender primero, Últimos pedidos, Ventas por vendedor. On desktop the PDF grid is used.
(Previously: order ended at Últimos pedidos; no sellers panel.)

#### Scenario: Mobile order
- GIVEN a mobile viewport
- WHEN rendered
- THEN the blocks appear in the order above, in a single column

### Requirement: SV date bounds and known timezone window

Pure helpers `svDayBounds(now, daysAgo)` (in `src/utils/svTime.ts`) and `periodWindow(now, days)` (in `home/homeTime.ts`) MUST return UTC instants for SV midnight boundaries (offset -06:00) with injected `now`, independent of the browser zone. Client counts, sellers and `get_sales_trend` MUST describe the same SV window at any hour; no "known limitation" note remains in code.
(Previously: documented an 18:00–24:00 SV +1 day shift in `get_sales_trend` until R6b.)

#### Scenario: Day bounds
- GIVEN now = 2026-12-14 03:00 UTC (21:00 SV on 13 Dec)
- WHEN `svDayBounds(now, 0)` runs
- THEN start is 2026-12-13T06:00:00.000Z and end is 2026-12-14T05:59:59.999Z (next SV midnight minus 1 ms, inclusive like the RPC `BETWEEN`)

#### Scenario: Period window
- GIVEN now = 2026-12-14 15:00 UTC and days = 7
- WHEN `periodWindow` runs
- THEN current starts at SV 8 Dec 00:00, previous covers 1-7 Dec, both end-inclusive (next SV midnight minus 1 ms)

#### Scenario: Relative days
- GIVEN an order created 2026-12-07 20:00 SV and now on 14 Dec SV
- WHEN `relativeDays` runs
- THEN it returns 7

#### Scenario: Evening consistency
- GIVEN now = 20:00 SV and Ventas set to Semana
- WHEN the panel loads
- THEN the trend's last day equals the SV "Hoy" day used by the counts
