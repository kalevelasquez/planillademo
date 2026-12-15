# Design: Rediseño R6a — Inicio (dashboard)

## Technical Approach

`DashboardView.tsx` stays at `src/ui/features/reports/DashboardView.tsx` (lazy import `AdminApp.tsx:19`, `pwaConfig.test.ts:11`, mock `AdminApp.test.tsx:35`) as a **thin container**: access, one polling clock, period state. Blocks live in `src/ui/features/reports/home/`. Each block has its own data hook (seq guard, like `useInventorySummary.ts:121-163`), Skeleton, and error + retry. Time rules are pure and take `now`, with a fixed UTC-6 offset. Services only gain read methods. No migrations.

## Architecture Decisions

| Decision | Choice | Rejected | Rationale |
|---|---|---|---|
| Time | `utils/svTime.ts` (pure SV helpers shared by services and UI, re-exported from `home/homeTime.ts`): `SV_OFFSET_MS = -6h`; `svParts(now)` (shift + `getUTC*`); `svDayBounds(now, daysAgo)` → `{start,end}` ISO (end = next SV midnight −1 ms, matches RPC `BETWEEN`, `…confirmadas.sql:69`); `periodWindow(now, days)` in `homeTime.ts` (arg order matches `svDayBounds(now, daysAgo)`) → current `[svStart(today−(d−1)), svEnd(today)]`, previous = the `d` days before | browser midnight (`reportService.ts:67-74`); `Intl` tz `America/El_Salvador` | Same in every test environment; SV has no DST |
| Greeting/date | `greetingFor(svHour)`: 5–11 morning, 12–18 afternoon, otherwise night. Date line is `Intl.DateTimeFormat(lang,{weekday,day,month,year,timeZone:'UTC'})` over the shifted date, first letter in caps; es has no comma after the weekday ("Lunes 14 de diciembre de 2026", as the PDF), en keeps it ("Monday, December 14, 2026"). The name is the first token of `profile.full_name` (`authService.ts:10`); with no name, greeting only | device local hour | SV hour for every block (small change to the proposal's "local hour") |
| `relativeDays(iso, now)` | Whole SV calendar days: 0 → today, 1 → yesterday, n → "n days ago" | ms/24h | "Llegó … hace 7 días" |
| Period sums | `periodSummary(points)` → `{current: Σcurrent, previous: Σprevious, delta}`. `delta` is `{kind:'pct', value}` when previous > 0 (1 decimal), `'no-previous'` when previous = 0 and current > 0, `'no-sales'` when both are 0 | RPC `sales_trend` (makes up 100%, `:115-118`) | `get_sales_trend(N)` already returns N points of current plus the aligned mirror window (`:151-190`) for 7/30/90 |
| Hoy | New `reportService.getTodaySales(tenant,user,roles,now)` → `get_dashboard_metrics` with `svDayBounds(now,0/1)`; uses only `today.{total_sales,orders_count}` | trend's last point | Proposal. The unused Top 5 data is still computed server-side (cheap) |
| Orders per window | New `orderService.countSalesOrders(tenant, fromISO, toISO)`: head count `.in('status', SALE_STATUSES).gte/lte('created_at')` | RPC | RLS `orders_access_v5` (`multi_role_support.sql:142-150`) gives the same seller scope as the RPC (`seller_id = auth.uid()`); `orders_select_web_pending` only adds Pending, which is not a sale |
| Fewer calls | `count:'exact'` **with** `limit` rows: one request returns both the count and the rows | head + limit pair (proposal) | Por aprobar: 2→1, Stock bajo: 2→1 |
| Polling | `useHomeClock(60_000)` in the container returns `{tick, updatedAt}`. One `setInterval`, cleared while `document.hidden`; on `visibilitychange→visible` it bumps right away and restarts. State is set only in timer/event callbacks, and `updatedAt` uses a lazy `useState(() => new Date())` | interval per block; realtime | One clock for all blocks. Lint-safe (no set-state-in-effect body) |
| Last refresh | "Actualizado a la h:mm" = SV time of the latest SUCCESSFUL fetch across the enabled blocks (`useHomeQuery.updatedAt`, max over blocks), not the clock tick; a failed refetch keeps the previous time | clock `updatedAt` | A tick where every block fails must not claim freshness |
| Period switch | `useSalesPanel` data carries `days`; `SalesPanel` shows values only when `data.days === selected` (Skeleton/error otherwise) | showing old values under new labels | Labels and values never mismatch |
| Block loader | Generic `useHomeQuery(fetcher, {enabled, tick})` → `{data, error, isLoading, retry}`: seq guard, previous data kept while refetching (no flash to 0), `enabled=false` ⇒ no request | one combined loader | Each block fails on its own |
| Period state | `useState<'7'\|'30'\|'90'>` in the container | URL `?periodo` | PWA start page, deep links add little |
| Chart | New `home/SalesChart.tsx` = `React.lazy(() => import('./SalesChartImpl'))` (static `recharts` import, LineChart: solid `var(--color-primary)` current, dashed `strokeDasharray="6 4"` `var(--color-text-tertiary)` previous, no fill). X labels come from `fullDate` through `Intl` (last one = "Hoy"), ticks 7→all, 30→every 5, 90→every 15 (`SalesTrendChart.tsx:180`) | restyle `SalesTrendChart` (owns fetch + period + hardcoded `#02B446`) | Presentational. Lazy chunk kept. RPC `to_char('DD Mon')` ignores the language |
| StatCard delta | Additive `hintTone?: 'neutral'\|'negative'\|'positive'` (literal classes `text-text-secondary` / `text-status-alert-fg` / `text-success`) | `tone='alert'` (colors the **value**, `StatCard.tsx:17-20`); new primitive | R4a callers and tests unchanged → `ui-primitives` delta |
| Money | Reuse `formatMoney/formatInt(n, lang)` (`products/list/format.ts`) | new formatter | One formatting rule |

## Component Tree

```
DashboardView (container: useHomeAccess, useHomeClock, period)
├─ HomeGreeting (date · greeting · "Actualizado a la h:mm · se actualiza solo")
├─ AttentionCards ← useAttention (HomeBlock: title · Skeleton · error + retry)         [Por aprobar | Por preparar | Stock bajo] | "Todo al día"
├─ SalesPanel ← useSalesPanel(period)    PeriodSelector(Tabs) · StatCard×4 · SalesChart(lazy)
├─ SellFirstList ← useSellFirst          ProductImage · stock · DaysChip (≥ AGED_LOT_DAYS highlighted)
├─ RecentOrders ← useRecentOrders        row → /pedidos/:id · StatusBadge · total
└─ HomeEmpty (no permitted block)
```
Desktop uses a 12-column grid, mobile one column, with Attention first.

## Queries (per tick)

| Block | Call | Requests |
|---|---|---|
| Por aprobar | `orderService.getPendingSummary(t)`: `select('id,created_at,origin,channel',{count:'exact'}).eq('status','Pending').order('created_at',asc).limit(1)` | 1 |
| Por preparar | `countByStatus(t, APPROVED)` (`orderService.ts:271`) | 1 |
| Stock bajo | `productService.getLowStockSummary(2)`: `select('id,name',{count:'exact'}).in('status',['active','incomplete']).gt('available_quantity',0).lt(…,LOW_STOCK_THRESHOLD).order('available_quantity').order('id').limit(2)` | 1 |
| Ventas | `getSalesTrend(N)` + `getTodaySales` + `countSalesOrders`×2 | 4 |
| Vender primero | `productService.getOldestLots(4)`: in-force statuses, `gt(qty,0)`, `entry_date asc nullsLast, created_at, id`, `limit 4`, columns `id,name,caliber,quality,image_url,available_quantity,entry_date` | 1 |
| Últimos pedidos | `orderService.getRecentOrders(t,5)`: `select('id,order_number,created_at,status,total_amount,customers(business_name)').neq('status','Draft').order('created_at',desc).limit(5)` | 1 |

At most **9** light requests. Nothing scans 1000 rows.

## Role Gating (`useHomeAccess`: one `getMyPermissions`, `permissionService.ts:117`)

| Block | Gate | Link |
|---|---|---|
| Por aprobar | `pedidos.can_approve` (same as default tab, `OrderListView.tsx:73`) | `/pedidos?tab=por-aprobar` |
| Por preparar | `despacho.can_view` (nav, `navSections.ts:29`) | `/despacho` (default tab `por-preparar`) |
| Stock bajo | `inventario.can_view` | `/inventario` (default `orden=menos-stock`, `productListParams.ts:30`) |
| Ventas, Últimos pedidos | `pedidos.can_view` | "Ver todos" → `/pedidos?tab=todos` |
| Vender primero | `inventario.can_view` | `/inventario?orden=mas-dias` |

Blocks without permission are not mounted, so they fire no request. Sellers get their own figures through RPC and RLS scope.

## File Changes

| File | Action |
|---|---|
| `reports/DashboardView.tsx` | Rewrite as container |
| `reports/home/{homeTime,periodSummary,homeLinks}.ts` (+tests) | Create, pure |
| `reports/home/{useHomeClock,useHomeAccess,useHomeQuery,useAttention,useSalesPanel,useSellFirst,useRecentOrders}.ts` (+tests) | Create |
| `reports/home/{HomeGreeting,AttentionCards,SalesPanel,SalesChart,SalesChartImpl,SellFirstList,RecentOrders,HomeEmpty}.tsx` (+tests) | Create |
| `reports/home/homeI18n.test.ts` | Create (`home.*` exists in es+en, no `[EN]`) |
| `reports/components/SalesTrendChart.tsx` | **Delete** (only consumer is `DashboardView.tsx:10`) |
| Top 5 + `KPICard`/`TrendIndicator` (inline in `DashboardView.tsx:13-103,202-270`) | Removed in the rewrite |
| `services/{orderService,productService,reportService}.ts` | Read methods only (see Queries) |
| `config/constants.ts` | `ORDER_SALE_STATUSES` |
| `ui/components/StatCard.tsx` (+test) | `hintTone` |
| `public/locales/{es,en}/common.json` | New top-level `home` (single `common` ns, `i18n.ts:26`) |

## Testing Strategy (Strict TDD)

| Batch | What |
|---|---|
| 1 | `DashboardView.characterization.test.tsx`: services and `recharts` mocked. Pins the current contract (KPIs render from `getDashboardStats`, chart period buttons call `getSalesTrend(7/30/90)`, Top 5 lists). Removed or rewritten when behavior changes in batches 3–4 |
| 2 | Pure: bounds around 00:00/18:00/23:59 SV, period windows 7/30/90, delta kinds, greeting edges, relativeDays. Services: query builder chain asserted on a mocked `supabase`. Hooks: fake timers, `visibilityState` toggles, seq guard, `enabled=false` ⇒ no call |
| 3–4 | Blocks with RTL and mocked `react-i18next` (keys). Role matrix per block. "Todo al día". Error + retry isolation. `vi.mock('recharts')` stubs expose `strokeDasharray` |

## Migration / Rollout

No migration. Prerequisite: R4a merged. Revert commits to roll back.

## Risks

- `get_sales_trend` derives "today" from `CURRENT_DATE` (UTC, `:153,167,173`). It may also read `AT TIME ZONE '-06:00'` as POSIX (= UTC+6). **Unverified.** $ figures and the chart come from the same RPC, so they agree with each other, but the order counts (client bounds) may be off. Fix in R6b.
- Stock bajo leaves out 0 stock, but `/inventario` sorted by `menos-stock` lists 0-stock lots first, so the count does not match the landing list.
- About 9 requests every 60 s per open tab. Polling pauses while the tab is hidden.

## Open Questions

- [ ] Should "Vender primero" include `incomplete` lots? The design picks in-force statuses, the same as R4a's aged KPI.
- [ ] Should Stock bajo get a dedicated `/inventario` filter? Not in R6a.
