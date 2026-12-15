# Tasks: Rediseño R6a — Inicio (dashboard)

Strict TDD: RED test first, then GREEN, then refactor. Test: `npx vitest run <path>`. Typecheck: `npx tsc --noEmit -p tsconfig.app.json`. Accepted failure: `src/utils/excelUtils.test.ts` 'Manzana'. No build, commit, migrations. `home/` = `src/ui/features/reports/home/`. Specs: AHD = admin-home-dashboard, UI = ui-primitives.

## Conflicts resolved (design wins; spec edited)

- I1 Gating: Por aprobar = `pedidos.can_approve`; Por preparar = `despacho.can_view`; Stock bajo/Vender primero = `inventario.can_view`; Ventas/Últimos pedidos = `pedidos.can_view`. Seller scenario updated.
- I2 Links: `/pedidos?tab=por-aprobar`, `/despacho`, `/inventario` (default menos-stock), `/inventario?orden=mas-dias`, `/pedidos?tab=todos`, `/pedidos/:id`. Stock bajo count (excludes 0) differs from the inventory list (accepted, documented); no new inventory filter.
- I3 Greeting/date use SV hour, not device hour.
- I4 Vender primero = active + incomplete with stock>0 (same as R4a aged KPI).
- I5 `StatCard.hintTone` is an additive UI delta.
- I6 `reports/components/SalesTrendChart.tsx` deleted (only consumer is DashboardView).

## Batch 0: Setup (gate)

- [x] 0.1 Start only after R4a is merged to main. Create `feat/rediseno-r6a-inicio` from `origin/main`; copy untracked `openspec/changes/rediseno-r6a-inicio/` and `rediseno-r6-inicio/` in. (DONE by orchestrator from origin/main 0da7bbf, which already contains R4a and both openspec folders; copying unnecessary.)

## Batch 1: Characterization (green on current code)

- [x] 1.1 Create `reports/DashboardView.characterization.test.tsx` (mock `recharts`, `reportService`, `authStore`, `i18nMock`): KPIs render from `getDashboardStats`; period buttons call `getSalesTrend(7/30/90)`; Top 5 lists render. Header: removed/rewritten in B3-B4.

## Batch 2: Pure helpers, services, hooks

- [x] 2.1 RED/GREEN `home/homeTime.ts` (+test): `svParts`, `svDayBounds` (00:00/18:00/23:59 SV edges, end = next midnight -1 ms), `periodWindow` 7/30/90, `greetingFor` (4/5/11/12/18/19), `relativeDays`, date line es/en. AHD Day bounds, Period window, Relative days, Hour uses SV.
- [x] 2.2 RED/GREEN `home/periodSummary.ts` (+test): sums + delta `pct`/`no-previous`/`no-sales` (1 decimal). AHD Pure summary, Delta cases.
- [x] 2.3 RED/GREEN `home/homeLinks.ts` (+test) with I2 routes; `ORDER_SALE_STATUSES` in `src/config/constants.ts`.
- [x] 2.4 RED/GREEN `orderService`: `getPendingSummary`, `countSalesOrders`, `getRecentOrders` (+`orderService.home.test.ts`, mocked chain: `count:'exact'`+`limit`, `neq Draft`, `in` D2, `gte/lte`). AHD Attention, Últimos pedidos.
- [x] 2.5 RED/GREEN `productService.getLowStockSummary(2)`, `getOldestLots(4)` (+test: statuses, `gt`, `lt`, order nullsLast, tie-breakers). AHD Stock bajo rule, Four oldest.
- [x] 2.6 RED/GREEN `reportService.getTodaySales(...)` with `svDayBounds` (+test).
- [x] 2.7 RED/GREEN `home/useHomeClock.ts` (+test, fake timers): 60 s tick, no tick while hidden, immediate bump on `visibilitychange`, cleanup. AHD Auto-refresh.
- [x] 2.8 RED/GREEN `home/useHomeQuery.ts` (+test): seq guard, keeps data while refetching/on failed refetch, `enabled=false` no call, `retry`. AHD Failed refetch keeps data.
- [x] 2.9 RED/GREEN `home/useHomeAccess.ts` (+test): one `getMyPermissions`, I1 matrix.

## Batch 3: Header, attention, sales

- [x] 3.1 RED/GREEN `ui/components/StatCard.tsx` `hintTone` (+extend test): negative/positive/default unchanged, value tone untouched. UI Negative, Default, Positive.
- [x] 3.2 RED/GREEN `home/HomeGreeting.tsx` (+test): SV date, "Buenos días, Claudia", no name, no Refrescar button, "se actualiza solo". AHD Header.
- [x] 3.3 RED/GREEN `home/useAttention.ts` + `AttentionCards.tsx` (+tests): ages ("hoy"/N días), zero hidden, "Todo al día", links. AHD Attention scenarios.
- [x] 3.4 RED/GREEN `home/useSalesPanel.ts` + `SalesPanel.tsx` (+tests): selector 7/30/90 refetch + labels, 4 StatCards, delta texts, no "N/D"/"+100%".
- [x] 3.5 RED/GREEN `home/SalesChart.tsx` (lazy) + `SalesChartImpl.tsx` (+test, `vi.mock('recharts')` exposes `strokeDasharray`): solid vs dashed, "Valores en USD", empty state. AHD Sales chart.
- [x] 3.6 Rewrite `reports/DashboardView.tsx` as container (access, clock, period); drop characterization assertions superseded.

## Batch 4: Remaining blocks, gating, i18n, cleanup

- [x] 4.1 RED/GREEN `home/useSellFirst.ts` + `SellFirstList.tsx` (+tests): chip ≥24 highlighted, null date no chip, empty. AHD Vender primero.
- [x] 4.2 RED/GREEN `home/useRecentOrders.ts` + `RecentOrders.tsx` (+tests): 5 rows, `StatusBadge`, navigation, empty.
- [x] 4.3 RED/GREEN `home/HomeEmpty.tsx` + role matrix in `DashboardView.test.tsx`: despachador, seller, no permissions, no queries for hidden blocks. AHD Role gating.
- [x] 4.4 RED/GREEN mobile order and per-block error + retry + initial Skeleton (`DashboardView.test.tsx`). AHD Mobile, Loading/error.
- [x] 4.5 RED/GREEN i18n `home.*` in `public/locales/{es,en}/common.json` (real EN, plurals) + `home/homeI18n.test.ts`; run `src/config/enLocalePlaceholders.test.ts`. AHD i18n.
- [x] 4.6 Cleanup: delete `reports/components/SalesTrendChart.tsx`; confirm no Top 5/`KPICard`/`TrendIndicator` (test: Top 5 absent, AHD Top 5 removed); `rg` stale imports; document the UTC `CURRENT_DATE` 18:00–24:00 SV window in code comment.

## Batch 5: Verification

- [ ] 5.1 `npx vitest run` full (accepted failure only 'Manzana').
- [ ] 5.2 `npx tsc --noEmit -p tsconfig.app.json` clean.
- [ ] 5.3 `npx eslint` on changed files (`src/ui/features/reports src/ui/components src/services src/config`).
- [ ] 5.4 Manual QA (humano): saludo y fecha; actualiza a los 60 s y al volver a la pestaña (pausa oculta); tarjetas de atención y enlaces; selector Semana/Mes/90 días con deltas; gráfico sólido/punteado; Vender primero; Últimos pedidos; roles (vendedor, despachador); móvil 390px; es/en; entre 18:00 y 24:00 hora SV revisar que conteos y gráfico no se desfasen (limitación conocida R6b).
