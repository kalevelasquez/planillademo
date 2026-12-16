# Verification Report: rediseno-r6b-inicio-db

**Mode**: Strict TDD | **Store**: hybrid | **Base**: HEAD f6d53f4 + worktree changes

## Completeness
Tasks: 1.1-1.5, 2.x, 3.x, 4.x done. Open: 1.6 (review done, 0 CRITICAL, fixes applied; checkbox not ticked, tasks.md:12) and 1.7 (user dry-run, tasks.md:13). Both are process items, not code.

## Execution
- `npx vitest run`: 3274 passed / 1 failed (269 files; 268 passed). Only failure: `src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row...` ('Manzana', accepted pre-existing). No flaky failures, no rerun needed. `[EN]` ratchet green.
- `npx tsc --noEmit -p tsconfig.app.json`: exit 0.
- `npx eslint` on changed + home/ dir (reportService*, DashboardView*, home/*): exit 0, no errors.
- SQL: NOT executable here. Static review only; the user dry-run (COMMIT -> ROLLBACK) is the real evidence.

## Spec compliance (frontend, runtime evidence = passing vitest)
| Requirement / Scenario | Test | Result |
|---|---|---|
| Panel: proportional bars 300/150/0 | SellersPanel.test > barras proporcionales; sellerBars.test | COMPLIANT |
| Panel: empty | SellersPanel.test > lista vacia | COMPLIANT |
| Panel: error + retry (only sellers) | SellersPanel.test > error sin datos; DashboardView.test > Ventas por vendedor falla | COMPLIANT |
| Panel: selector change (30d window, no stale values) | DashboardView.test > sigue al selector; SellersPanel.test > datos de OTRO periodo; useHomeSellers.test > cambiar de periodo | COMPLIANT |
| Panel: no permission, never called | DashboardView.test:137,169 (not.toHaveBeenCalled) | COMPLIANT |
| Skeleton / keep data on failed refetch / polling | SellersPanel.test; useHomeSellers.test; DashboardView.refresh.test (sellers in lastRefresh) | COMPLIANT |
| Mobile order ends with Sellers | DashboardView.test:66 | COMPLIANT |
| Desktop col-span 2/1 | DashboardView.test:79 | COMPLIANT |
| i18n home.sellers.* real English | homeI18n.test + ratchet | COMPLIANT |
| SV bounds (Day bounds, Period window, Relative days, Evening consistency) | svTime.test, homeTime.test (R6a, unchanged), DashboardView tests | COMPLIANT (pre-existing) |
| Sellers contract D2 / sum=Ventas / self-only / inactive / isolation / SV edges | ZZ001 block B in migration (S1-S20, G3) | STATIC ONLY (not executed) |
| Sales trend: evening SV / day edges / window start | ZZ001 block B (H1-H9, G1) | STATIC ONLY (not executed) |

## SQL static check
- Signatures/grants: helper (INVOKER, STABLE, service_role only), wrapper (same signature/DEFINER/search_path, authenticated+service_role, REVOKE PUBLIC/anon), get_home_sellers (DEFINER, assert_internal_user + has_permission('pedidos','view') 42501, 22023 on bad bounds, REVOKE PUBLIC/anon). Match spec/design.
- IANA zone everywhere, no CURRENT_DATE / '-06:00' in new bodies; upper bound `< (p_today+1)` present.
- Hand-computed all fixture expectations (H2-H9, S1-S12, S20, G2-G4): consistent (e.g. W 3100/5, sum 3165, previous 28800, tenant B 120000).
- Rollback body is byte-equivalent to 20261216090000:130-194 (diffed by eye, incl. v_timezone '-06:00'); wrapper restored before DROP helper; DOWN verify consistent.
- Frontend contract: rpc `get_home_sellers`, params `p_tenant_id/p_start_date/p_end_date` (reportService.ts:139-143) match; returned keys {seller_id, seller_name, orders_count, total_sales, avg_ticket} = `SellerReportItem` (reportService.ts:19-25). `get_sales_trend` signature unchanged (getSalesTrend untouched); wrapper still returns [{fullDate,label,current,previous}].
- Sum(sellers)=Sum(trend) relies on D2 orders always having seller_id NOT NULL (CHECK in 20261208090000:47) and on sellers query filtering `seller_id IS NOT NULL` (harmless).

## Design coherence
All decisions followed (helper+wrapper, IANA zone, DEFINER RPC, scope, row set with UNION extension of sales-by-anyone per blind-review W1, 22023, rollback). Deviation: `HomeBlock.tsx` got a `subtitle` prop (not listed in design File Changes) — valid, minimal.

## Other checks
- SellersPanel never divides by zero: `sellerBarPercents` returns 0s when max <= 0 (sellerBars.ts:6); empty list -> `[]`. OK.
- No regression: other Inicio blocks' tests (attention, sales, sell-first, recent) all pass; characterization/refresh mocks updated.
- Dead code removed (`getDashboardStats`, `top_*`), LIMITACION/NOTA R6b comments removed.

## Issues
**CRITICAL**: None.

**WARNING**
1. All DB scenarios (spec "Sellers data contract", "Sales trend in SV time") are verified only statically; no runtime evidence until the user's dry-run (migration.sql:397-786 block B; tasks.md:13). A push to main auto-applies to PRODUCTION: do not push before a clean dry-run.
2. Block B is skipped with only a NOTICE if the migration role lacks write access to auth.users (migration.sql:534-537, 777-780); the migration would then COMMIT with catalog checks only. Confirm the NOTICE "OMITIDO" does not appear in the dry-run output.

**SUGGESTION**
1. `sellerBars.ts:7`: `Math.round` makes a tiny positive total (<0.5% of max) render as a 0% (empty) bar although total > 0; consider `Math.max(1, ...)` for positive totals if desired (spec only requires max=100%, $0 -> empty).
2. `tasks.md:12`: tick 1.6 (review done, fixes applied) to keep the checklist truthful.
3. `HomeBlock.tsx:11`: add the subtitle prop to design File Changes at archive time.
4. `migration.sql:221`: `seller_id IS NOT NULL` is redundant given the D2/CHECK invariant; keep as defensive, no action.

## Verdict
**PASS WITH WARNINGS** — frontend fully compliant and green (vitest 3274/3275 with only the accepted excelUtils failure, tsc 0, eslint 0); SQL statically consistent with spec/design/frontend contract, pending the user's dry-run before any push.
