# Tasks: Rediseño R6b — Inicio: Ventas por vendedor + zona horaria

STRICT TDD. Runner `npx vitest run`; typecheck `npx tsc --noEmit -p tsconfig.app.json`. Never build, never push.

## Batch 1: DB (author: OPUS agent, then a BLIND review by another agent that gets only spec + design + file)

- [x] 1.1 RED: in `supabase/migrations/20261227090000_inicio_vendedores_y_zona.sql`, write header + verify A (catalog) + verify B (ZZ001 fixtures) covering every DB scenario in the spec (see design Testing Strategy) — authored, NOT executed (no local Postgres); runs in 1.7 dry-run
- [x] 1.2 GREEN: implementation section: `BEGIN; SET LOCAL lock_timeout='3s'`; `sales_trend_series(p_tenant_id, p_seller_id, p_days, p_today)` (INVOKER, service_role only)
- [x] 1.3 GREEN: `CREATE OR REPLACE get_sales_trend` (same signature/grants) calling the helper with SV `now()` date
- [x] 1.4 GREEN: `get_home_sellers` (DEFINER, assert_internal_user, `has_permission('pedidos','view')`, scope, inactive rule, 22023 on bad bounds); REVOKE PUBLIC/anon, GRANT authenticated/service_role
- [x] 1.5 `supabase/rollback/20261227090000_inicio_vendedores_y_zona.down.sql`: restore the `20261216090000` wrapper verbatim, DROP the helper and `get_home_sellers` IF EXISTS, add a check query (body diffed: byte-identical to 20261216090000:130-194)
- [x] 1.6 Blind review (security, tz math, fixture determinism, rollback); fix findings — review done (0 CRITICAL); verify PASS WITH WARNINGS → GUC `r6b.behavior` ('ran' | 'skipped: …', set outside the ZZ001 sub-block) so the dry-run shows a one-row result; fixes applied: W1 sellers = active tenant sales-role profiles UNION every seller with D2 sales in the tenant (+ S12/S20), I2 explicit total_amount in fixtures, I3 lock_timeout comment, I4 NULL p_tenant_id documented; base fast-forwarded to origin/main 23d3ebd (R3b: no DDL, no impact). Dry-run copy: scratchpad r6b-dryrun.sql (only diff: header comment + ROLLBACK)
- [ ] 1.7 Hand to the user: dry-run in the SQL Editor with `COMMIT`→`ROLLBACK`; push only in order 25→26→27

## Batch 2: Service + pure helper + hook

- [x] 2.1 RED: `src/services/reportService.home.test.ts`: `getHomeSellers` calls `rpc('get_home_sellers', {p_tenant_id,p_start_date,p_end_date})`, returns `[]` on null, throws on error
- [x] 2.2 GREEN: add `getHomeSellers(tenantId, range)` to `src/services/reportService.ts`
- [x] 2.3 RED: `home/sellerBars.test.ts`: 300/150/0 → 100/50/0; all-zero → 0s; empty → []
- [x] 2.4 GREEN: `home/sellerBars.ts` (`sellerBarPercents`)
- [x] 2.5 RED: `home/useHomeSellers.test.tsx`: window = `periodWindow(now,days).current`; `data.days` tagged; disabled → no call; tick refetches
- [x] 2.6 GREEN: `home/useHomeSellers.ts` on `useHomeQuery`

## Batch 3: Panel, wiring, i18n

- [x] 3.1 RED: `home/SellersPanel.test.tsx`: rows sorted, bar widths, "N pedidos" plural, USD, empty, error+retry, Skeleton when `data.days !== days`, subtitle "Mismo criterio que Ventas"
- [x] 3.2 GREEN: `home/SellersPanel.tsx` (HomeBlock, Avatar, formatMoney)
- [x] 3.3 Add `home.sellers.*` to `public/locales/es/common.json` and `en/common.json` (real English); extend `homeI18n.test.ts`
- [x] 3.4 RED: `DashboardView.test.tsx`: panel only with `pedidos.can_view` (no call otherwise); RecentOrders `lg:col-span-2` + Sellers `lg:col-span-1`; mobile DOM order ends with Sellers; `lastRefresh` counts sellers; selector change refetches sellers
- [x] 3.5 GREEN: wire `useHomeSellers` + `SellersPanel` in `DashboardView.tsx`; add `getHomeSellers: vi.fn()` to mocks in `DashboardView.refresh.test.tsx`, `DashboardView.characterization.test.tsx`, `useSalesPanel.test.tsx`

## Batch 4: Cleanup + verification

- [x] 4.1 Delete `getDashboardStats` and `DashboardKPIs.top_*` in `reportService.ts`; drop `top_*` from the `reportService.home.test.ts` mock
- [x] 4.2 Remove the LIMITACION/NOTA R6b comments (`reportService.ts`, `DashboardView.tsx`); rewrite the layout comment
- [x] 4.3 Run `npx vitest run` (accepted failure: excelUtils 'Manzana'), `npx tsc --noEmit -p tsconfig.app.json`, `npm run lint`; `[EN]` ratchet green — vitest 3274/3275 (only excelUtils), tsc 0, eslint on touched files: only pre-existing `any` errors in untouched ReportExplorerView/useReportExplorer
