# Proposal: Rediseño R6a — Inicio (dashboard)

## Intent

`/inicio` (PDF p. 2, "01/10") is the PWA start page, but `DashboardView` (273 lines + 233-line `SalesTrendChart`) has zero tests and zero i18n, shows "N/D" or an invented "+100%", mislabels Approved+In Preparation as "pendientes", and needs a manual Refrescar button. Redesign it as the PDF's operational home: what needs attention first, sales vs the previous period, lots to sell first, latest orders. Frontend only, no migrations.

## Scope

### In Scope
- Greeting: SV date + "Buenos días/tardes/noches, {first name}" (local hour) + "Actualizado a la h:mm · se actualiza solo"; no refresh button
- **Requiere atención** (clickable, deep-linked): Por aprobar (Pending count + age/origin of oldest) → Pedidos tab; Por preparar (Approved only; Despacho badge unchanged) → Despacho; Stock bajo (`0 < available < 40`, active/incomplete; count + first 2 names) → Productos low-stock sort. All zero → "Todo al día"
- **Ventas**: Semana/Mes/90 días selector (rolling 7/30/90); 4 `StatCard`s follow it with dynamic labels (Hoy · this period · previous period · orders this period); delta without N/D ("Sin ventas la semana anterior" when previous = 0); recharts LineChart restyle (solid current, dashed previous, "Valores en USD")
- **Vender primero**: 4 oldest active lots with stock > 0 (photo, stock, days chip highlighted from `AGED_LOT_DAYS`=24) + "Ver inventario completo"
- **Últimos pedidos**: 5 most recent excluding Draft (cliente, número, fecha corta, `StatusBadge`, total) + "Ver todos"
- One layout for all roles, each block gated by permission; sellers see only their own figures (RLS/RPC scope)
- Auto-refresh: 60 s polling + refetch on `visibilitychange` (paused while hidden); no realtime
- Mobile: stacked blocks, "Requiere atención" first
- New i18n namespace with real English ([EN] ratchet); remove Top 5 products/customers

### Out of Scope
- **R6b**: "Ventas por vendedor" panel (D2 rule Approved/In Preparation/Delivered) + `get_sales_trend` timezone fix (small migration)
- Calendar weeks; realtime; changes to Reportes or nav badges

## Capabilities

### New Capabilities
- `admin-home-dashboard`: greeting, attention cards, sales panel/period/delta, sell-first, recent orders, role gating, auto-refresh, mobile, empty/error states

### Modified Capabilities
- `ui-primitives`: `StatCard` gains an optional delta/hint tone slot (negative = red) if R4a's API can't express it

## Approach

Exploration approach C (R6a part). Branch from `main` **after R4a merges** (reuses `StatCard`, `stockUtils.isLowStock`, `daysInStorage`, `AGED_LOT_DAYS`, `LOW_STOCK_THRESHOLD`). Keep `src/ui/features/reports/DashboardView.tsx` as a thin container (pwaConfig depends on the path); presentational blocks under `reports/home/`; one data hook per block, independent Skeleton/error+retry.

Pure helpers (injected `now`, fixed UTC-6, no DST): `svDayBounds`, `periodWindow(days)`, `periodSummary(series)` (sums + delta kind), `greetingFor(hour)`, `relativeDays`.

| Block | Query | Cost |
|---|---|---|
| Hoy | `get_dashboard_metrics` with SV day bounds | 1 RPC |
| Chart + period/previous $ | `get_sales_trend(N)`, summed client-side | 1 RPC |
| Orders current/previous | `orders` head counts, status D2, SV window bounds | 2 head |
| Por aprobar | head count + oldest `limit 1` | 2 |
| Por preparar | `countByStatus(Approved)` | 1 head |
| Stock bajo | head count + `limit 2` by stock asc | 2 |
| Vender primero | `entry_date asc limit 4` | 1 |
| Últimos pedidos | `getOrders(..., limit 5)` excl. Draft | 1 |

~11 parallel light calls, no 1000-row scans, no `getInventorySummary`.

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `src/ui/features/reports/DashboardView.tsx` | Modified | Thin container |
| `src/ui/features/reports/home/` | New | Blocks, hooks, helpers, tests |
| `src/ui/features/reports/components/SalesTrendChart.tsx` | Modified/Replaced | LineChart restyle |
| `src/services/{orderService,productService,reportService}.ts` | Modified | Additive read methods; SV bounds |
| `src/ui/components/StatCard.tsx` | Modified (maybe) | Delta slot |
| `public/locales/{es,en}/*` | Modified | New namespace |

DB/RLS: **none**. Scope via existing RLS and RPC role logic.

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| `get_sales_trend` uses UTC `CURRENT_DATE`: 18:00–24:00 SV the window may shift +1 day vs client SV counts | Med | Document known window; $ and chart from same RPC; fix in R6b |
| Query fan-out (~11) × 60 s polling | Med | Head counts/limits, pause when hidden |
| Role gating leaks/misleading zeros | Med | Hide blocks without permission; tests per role |
| recharts in jsdom | High | Mock recharts; keep lazy import |
| No existing tests | High | Batch 1 characterization |
| R4a not merged | Med | Hard prerequisite |

## Rollback Plan

Revert R6a commits; no migrations, old dashboard returns intact.

## Batches

1. Characterization tests of current `DashboardView` (recharts mocked, services mocked)
2. Pure helpers + additive service methods + per-block hooks (polling/visibility)
3. Greeting + attention cards + sales panel/chart
4. Vender primero + Últimos pedidos + role gating + mobile + i18n + cleanup (remove Top 5)

## Success Criteria

- [ ] Layout matches PDF p. 2 except sellers panel
- [ ] No "N/D"/invented %; KPIs follow selector
- [ ] Blocks gated by permission; seller sees only own data
- [ ] Refreshes every 60 s and on tab focus
- [ ] No migrations; vitest + tsc green; [EN] ratchet passes
