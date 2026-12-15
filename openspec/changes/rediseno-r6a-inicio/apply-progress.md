# Apply progress: rediseno-r6a-inicio

## Batch 0 + Batch 1 (done)

- [x] 0.1 Branch `feat/rediseno-r6a-inicio` from origin/main 0da7bbf (R4a + openspec folders already tracked; no copy needed).
- [x] 1.1 `src/ui/features/reports/DashboardView.characterization.test.tsx` (13 tests, green on current code; mocks recharts, reportService, authStore; no i18n mock needed because current components are plain Spanish).

### Mutation proof
Temporarily removed `strokeDasharray="8 5"` in SalesTrendChart and changed `previous_sales > 0` to `>= 0` in DashboardView: 3 tests failed (dashed/solid, N/D, +100%). Reverted via git checkout; tree clean of prod changes.

### Dropped by R6a (isolated in `describe('... DROPPED BY R6a: ...')`, delete in B3.6/B4.6)
Top 5 Productos/Clientes blocks; manual Refrescar + "Actualizado:"; "N/D" and invented +100% (shows "100.0%"); browser-local day bounds (view passes only tenant, user, roles).
KEPT/RESHAPED group: KPIs render, roles normalized, trend 1-decimal badge, period selector 7/30/90, solid vs dashed (`8 5`), empty state.

### Results
Full vitest: 2795 passed / 1 failed (accepted excelUtils 'Manzana'); 220 files passed + 1 failed. tsc clean. ESLint clean on the new file.

## Batch 2 (done): pure helpers, services, hooks. Strict TDD

- [x] 2.1 `home/homeTime.ts` (28 tests) - [x] 2.2 `home/periodSummary.ts` (8) - [x] 2.3 `home/homeLinks.ts` + `ORDER_SALE_STATUSES` (3)
- [x] 2.4 `orderService.getPendingSummary/countSalesOrders/getRecentOrders` (9) - [x] 2.5 `productService.getLowStockSummary/getOldestLots` (6)
- [x] 2.6 `reportService.getTodaySales` (3) - [x] 2.7 `useHomeClock` (8) - [x] 2.8 `useHomeQuery` (9) - [x] 2.9 `useHomeAccess` (8)

### TDD evidence
| Task | RED (observed) | GREEN | Triangulation | Refactor |
|---|---|---|---|---|
| 2.1-2.3 | 3 files failed to resolve `./homeTime`, `./periodSummary`, `./homeLinks` | 39 passed | edges 00:00/18:00/23:59 SV, 7/30/90, 3 delta kinds, year/month crossing | none needed |
| 2.4-2.6 | 18 tests failed `... is not a function` | 105 passed incl. existing service suites | args vary (tenant/limit/window), null count, error paths | none |
| 2.7-2.9 | 3 files failed to resolve hooks | 25 passed | hidden/visible, enabled toggle, seq guard, failed refetch, I1 matrix | `useHomeQuery`: `invalidate` callback to satisfy exhaustive-deps ref warning |

### Results
Full vitest: 2877 passed / 1 failed (accepted excelUtils 'Manzana'); 229 files passed + 1 failed (baseline 2795 + 82 new). tsc clean. ESLint clean on all new/changed-by-B2 lines (pre-existing 6 `any` errors in orderService/productService unchanged).

### Deviations / notes
- `periodWindow(now, days)` (spec order) instead of design's `(days, now)`; consistent with `svDayBounds(now, daysAgo)`.
- Day `end` = next midnight - 1 ms (tasks/design/RPC `BETWEEN`); spec scenario text "end is ...06:00:00Z" is exclusive-style, not followed.
- `formatSvDateLine` capitalizes first letter (design) while spec example is lowercase.
- `reportService` imports `svDayBounds` from `ui/features/reports/home/homeTime` (design-mandated location; services->ui import).
- `useHomeClock.updatedAt` = last tick time, not "last successful refresh" (B3 may refine).
- `useHomeQuery` keeps old data when `fetcher` identity changes (period switch); callers should handle labels/skeleton.
- Added tenant `eq` to `getPendingSummary`/`getRecentOrders` (design omitted; consistent with `countByStatus`).

### Next
Batch 3 (header, attention, sales).


## Batch 3 (done): header, attention, sales. Strict TDD

- [x] 3.1 `StatCard.hintTone` (neutral `text-text-secondary` | negative `text-status-alert-fg` | positive `text-success`; value tone untouched) - [x] 3.2 `home/HomeGreeting.tsx` - [x] 3.3 `home/useAttention.ts` + `AttentionCards.tsx` (+ `HomeBlock.tsx` shared wrapper: title, Skeleton, error + retry)
- [x] 3.4 `home/useSalesPanel.ts` + `SalesPanel.tsx` - [x] 3.5 `home/SalesChart.tsx` (lazy via `lazyWithRetry`) + `SalesChartImpl.tsx` (recharts `LineChart`, solid current, dashed `6 4` previous) + `chartLabels.ts` - [x] 3.6 `DashboardView.tsx` rewritten as thin container (path unchanged); characterization suite rewritten (DROPPED-BY-R6a describes deleted: Top 5, Refrescar, N/D and +100%, browser-local bounds)

### Orchestrator resolutions applied (D1-D7)
- D1 `periodWindow(now, days)` kept; design text fixed. D2 day end = next SV midnight - 1 ms (inclusive); spec "Day bounds" and "Period window" scenarios fixed. D3 date line "Lunes 14 de diciembre de 2026" (es, no comma; RED test then GREEN in `formatSvDateLine`), en "Monday, December 14, 2026"; spec examples fixed.
- D4 pure SV helpers moved to `src/utils/svTime.ts` (`SV_OFFSET_MS`, `DAY_MS`, `svShift`, `svParts`, `svMidnightMs`, `svDayBounds`, types) + tests moved to `src/utils/svTime.test.ts`; `home/homeTime.ts` re-exports them (+1 re-export test); `reportService` imports from `../utils/svTime` (no services->ui import left).
- D5 `useHomeQuery` gained `updatedAt` (RED: 2 tests; time of the last SUCCESSFUL fetch, kept on failed refetch). `useAttention.updatedAt` = max of its sources; container passes `max(attention, sales)` to the greeting. Tested in `DashboardView.refresh.test.tsx` (tick with all blocks failing does not advance the time; one block failing but another succeeding does).
- D6 `SalesPanelData.days` + `SalesPanel` shows values only when `data.days === selected`; else Skeleton (or error + retry if the new fetch failed). Mutation proof: replacing the guard with `state.data` fails 4 tests (3 SalesPanel + 1 container).
- D7 tenant filter in `getPendingSummary`/`getRecentOrders` accepted (no change).

### TDD evidence
| Task | RED (observed) | GREEN | Triangulation | Refactor |
|---|---|---|---|---|
| D3 | 2 failed: 'Lunes, 14...' vs 'Lunes 14...' | 68 passed (home + svTime + reportService) | two weekdays (lunes/sabado), es vs en | none |
| D4 | n/a (behavior-preserving move) | tests moved, same assertions green | re-export test | file split |
| D5 `updatedAt` | 2 failed (`undefined`) | 11 passed | null before load, success advances, failure keeps | none |
| 3.1 | 3 of 5 new StatCard tests failed (class missing) | StatCard 11 passed | neutral/explicit neutral/negative/positive/value tone unchanged | none |
| 3.2-3.6 | 7 files failed to resolve modules; characterization + refresh failed (`getDashboardStats` removed) | reports dir 133 passed | roles (admin/despachador/seller), 7/30/90, delta pct/no-previous/no-sales/neg/zero, empty chart, failures per block | `deltaHint` computed once; `rolesKey` in `useSalesPanel` (stable fetcher) |

### Results
Full vitest: 2948 passed / 1 failed (accepted excelUtils 'Manzana'); 238 files passed + 1 failed (baseline 2877: +71 net, after deleting 11 dropped characterization tests). `npx tsc --noEmit -p tsconfig.app.json` clean. ESLint clean on all changed/new files (reports/home, DashboardView*, StatCard*, svTime*, reportService). Pre-existing `any` errors remain only in untouched `ReportExplorerView`, `SalesTrendChart`, `useReportExplorer`.

### Deviations / notes
- Added `home/HomeBlock.tsx` (shared title + Skeleton + error/retry) earlier than B4.4; used by Attention and Sales (B4 blocks should reuse it).
- i18n `home.*` es+en added now (greeting, updated, autoRefresh, error, attention, sales). `homeI18n.test.ts` (4.5) still pending.
- `updated` uses es plural by SV hour ("a la 1:05" / "a las 13:05"); time shown as 24h `H:mm` in SV.
- "Hoy" uses `getTodaySales`; `formatMoney/formatInt` reused from `products/list/format` (es => `$1.234,50`, en => `$1,234.50`).
- Container, while permissions load, shows two Skeletons; with no permitted block it shows only the greeting (HomeEmpty is 4.3). `SalesTrendChart.tsx` is now unused (deleted in 4.6).
- Attention error state is block-level: if any enabled source fails with no data the block shows error + retry (retries only the failed sources).

### Next
Batch 4: 4.1 SellFirstList, 4.2 RecentOrders, 4.3 HomeEmpty + role matrix, 4.4 mobile order + per-block states test, 4.5 homeI18n test, 4.6 cleanup (delete SalesTrendChart, stale imports, UTC CURRENT_DATE comment).

## Batch 4 (done): remaining blocks, gating, i18n, cleanup. Strict TDD

Tasks 4.1-4.6 [x]. Extra orchestrator fix (12-hour clock) done first.

### TDD evidence
| Task | RED (observed) | GREEN | Refactor |
|------|----------------|-------|----------|
| Extra: 12 h clock | homeTime/HomeGreeting/refresh tests: 9 failed | `formatSvClock12`, `svHour12` in homeTime.ts; HomeGreeting uses them; 35/35 | spec text updated; locale `autoRefresh` -> "se actualiza solo" / "auto-refreshes" |
| 4.1 | useSellFirst + SellFirstList: unresolved import | 4 + 7 tests | reuses R4a `DaysChip` (highlight from AGED_LOT_DAYS) |
| 4.2 | useRecentOrders + RecentOrders: unresolved import | 2 + 7 tests | `shortSvDate` uses SV day |
| 4.3/4.4 | DashboardView.test.tsx: 10 failed / 2 passed | 12/12 (role matrix, order, grid classes, per-block error/retry/skeleton) | HomeEmpty + HomeEmpty.test |
| 4.5 | homeI18n.test.ts: 2 failed (missing sellFirst/recent/empty keys) | 11/11 with enLocalePlaceholders | removed duplicated NoName expansion in the test |
| 4.6 | n/a (deletion) | `rg` shows SalesTrendChart only referenced by itself; file + empty `components/` dir deleted | UTC comment in DashboardView + reportService.getSalesTrend |

### Results
Full `npx vitest run`: 246 files, 2991 tests: 2990 passed / 1 failed (accepted excelUtils 'Manzana'). `tsc -p tsconfig.app.json` clean. ESLint clean on all changed/new files (wider scope shows only pre-existing errors in untouched files).

### Deviations / notes
- Old characterization/refresh tests needed their service mocks extended (`getOldestLots`, `getRecentOrders`); no assertions weakened.
- Spec "no chip when entry_date NULL" followed (no "N/D").
- Layout: attention row full width; grid `lg:grid-cols-3`: Sales `lg:col-span-2` + Vender primero `lg:col-span-1` (Sales/Vender primero take span-3 if the other is hidden); Ultimos pedidos `lg:col-span-3`. R6b slot not rendered (comment in DashboardView).
- `HomeEmpty` shown when the user has no block at all (also when permissions fail to load).
- DOM order = mobile order; jsdom cannot evaluate breakpoints so mobile is asserted by DOM order + `grid-cols-1`.

## Verify fixes (batch 6, done): W1-W5, S1, S2. Strict TDD
Safety net before editing: `npx vitest run src/ui/features/reports` green (all home/ suites).

### TDD evidence
| Fix | Test files | RED observed | GREEN | Triangulation | Refactor |
|---|---|---|---|---|---|
| W2 error cleared on new fetch | `useHomeQuery.test.tsx`, `SalesPanel.test.tsx`, `SellFirstList.test.tsx` | 3 hook tests failed; stale-note tests failed | 14/14 hook; panels green | retry, fetcher change, tick-after-failure; with and without data | "adjust state during render" instead of setState in effect (ESLint clean) |
| W5 fetcher without `now` | `useSalesPanel.test.tsx` | 2 failed (now-only change refetched; tick after now) | 10/10 | now-only, now then tick, period switch (4 calls each) | `nowRef` updated in an effect declared before `useHomeQuery`'s |
| W4 access settles/retry | `useHomeAccess.test.tsx`, `DashboardView.test.tsx` | 3 hook tests failed; container error test failed | 10/10 hook; container green | no tenant, no roles, failure+retry, container without roles | `retry` via `attempt` counter in the key |
| W1 per-source attention | `useAttention.test.tsx`, `AttentionCards.test.tsx`, `DashboardView.test.tsx` | 20 failed across the 3 files (with W3) | 63/63 (+i18n, orderService.home) | 1 failed, all failed, 1 enabled failed, failed+zeros, 2 failed, retry(source) | `sources` table drives enabled/failed/retry |
| W3 origin/channel | same as W1 | included above | `it.each` of 5 real origin/channel pairs | web+tienda, web+whatsapp, interno+null, interno+whatsapp, web+null | `pendingSource()` pure helper |
| S1 ticks | `chartLabels.test.ts`, `SalesChart.test.tsx` | 14 failed | 18/18 | 7/30/90 exact indices, off-length series, 0/1/2 points | removed `chartTickInterval`; formatter compares by value (index would be the tick index) |
| S2 a11y | `SalesChart.test.tsx`, `SellFirstList.test.tsx` | failed | green | img name + alt "" | none |

### Files changed (this batch)
`useHomeQuery.ts`, `useSalesPanel.ts`, `useHomeAccess.ts`, `useAttention.ts`, `AttentionCards.tsx`, `HomeBlock.tsx` (staleError), `SalesPanel.tsx`, `SellFirstList.tsx`, `RecentOrders.tsx`, `SalesChartImpl.tsx`, `chartLabels.ts`, `DashboardView.tsx` (access error + retry), locales es/en (`home.attention.pendingWhatsapp*`, `home.attention.sourceError`, `home.error.stale`, `home.sales.chart.aria`), spec + verify-report; tests updated/added in the matching `*.test.*` files and `orderService.home.test.ts` (real origin/channel fixtures).

### Results
Full `npx vitest run`: 246 files, 3027 tests: 3026 passed / 1 failed (the accepted `excelUtils.test.ts` 'Manzana'); baseline was 2990 / 1. `tsc --noEmit -p tsconfig.app.json` exit 0. ESLint on `src/ui/features/reports` + changed test: 0 issues in this change (only pre-existing `ReportExplorerView.tsx` / `useReportExplorer.tsx`).

### Deviations / notes
- Supersedes the note "HomeEmpty shown also when permissions fail to load": now an error + retry (W4).
- Attention block shows its Skeleton while any enabled source is unsettled, including a retry in flight (retry gives loading feedback; loaded cards are hidden meanwhile).
- `useHomeAccess` with empty tenant/roles settles via derived state (no effect/setState); ProtectedRoute guarantees a profile, so no HomeEmpty flash before login data.
- `AttentionData.pending.fromStore: boolean` replaced by `source: 'store' | 'whatsapp' | 'internal'`.

