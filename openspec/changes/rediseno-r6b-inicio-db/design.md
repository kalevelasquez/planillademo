# Design: Rediseño R6b — Inicio: Ventas por vendedor + zona horaria de get_sales_trend

## Technical Approach

One additive, self-verifying migration (`20261227090000_inicio_vendedores_y_zona.sql`) plus frontend wiring that reuses R6a patterns (`useHomeQuery`, `HomeBlock`, `periodWindow`, the `days` state in `DashboardView`). This covers the three ADDED and two MODIFIED requirements in the delta spec.

## Evidence (verification SQL, PRODUCTION, 2026-12-15 23:18 UTC, session_tz=UTC)

| Probe | Result | Meaning |
|---|---|---|
| `now() AT TIME ZONE '-06:00'` | 05:18 on the 16th | Text offset is POSIX (+6h): **confirmed** |
| `INTERVAL '-06:00'` / `'America/El_Salvador'` | 17:18 on the 15th | Correct SV |
| `l153_serie` (CURRENT_DATE=16th) | 2026-12-16 | **Wrong**: the series includes a "tomorrow" |
| `l167_filtros` | 2026-12-15 | Right only by double inversion |
| bucket 05:30/06:30/23:30 UTC | 14, 15, 15 = SV | Correct by accident |

Between 18:00 and 24:00 SV the series (:153) and the filters (:167/:173/:179) disagree by one day. Engram: `discovery/get-sales-trend-timezone`.

## Architecture Decisions

| Decision | Choice | Alternatives | Rationale |
|---|---|---|---|
| Testable "today" | Internal helper `public.sales_trend_series(p_tenant_id uuid, p_seller_id uuid, p_days int, p_today date)`, SECURITY INVOKER, STABLE, pinned `search_path`, EXECUTE only `service_role`. Wrapper `get_sales_trend` (same signature, DEFINER) runs `assert_internal_user` + role scope and passes `(now() AT TIME ZONE 'America/El_Salvador')::date` | Fake `now()`; keep logic inline | `now()` can't be faked inside the migration; a `p_today` argument makes the 23:30/00:30/20:00 edge cases deterministic with ZZ001 fixtures. The helper has no auth, so it is never exposed to clients |
| Zone | IANA `'America/El_Salvador'` everywhere; bounds are `timestamptz` (`(d)::timestamp AT TIME ZONE tz`) with an added upper bound `< (p_today+1)` | `INTERVAL '-06:00'` | Readable, no POSIX trap, works whatever the session TZ is |
| Sellers RPC | New `get_home_sellers(p_tenant_id uuid, p_start_date timestamptz, p_end_date timestamptz) RETURNS jsonb`, DEFINER, `assert_internal_user` + `has_permission('pedidos','view')` (42501) | Reuse `get_report_sellers` | Reportes stays untouched; vendedores lack `reportes.view` |
| Scope | admin/supervisor (`get_auth_roles()`) → all rows; else `up.id = auth.uid()` | Client filter | Same pattern as `get_sales_trend` |
| Row set | `user_profiles` LEFT JOIN `orders` (same tenant, D2, `created_at` BETWEEN bounds); HAVING `count>0 OR (role && {admin,supervisor,vendedor} AND coalesce(is_active,true))`; ORDER `total_sales DESC, seller_name ASC` | Mirror Reportes exactly | User decision: hide inactive sellers with $0 |
| Bad bounds | NULL or start>end → 22023 | Return `[]` | Fail loudly on contract misuse |
| Rollback | `.down.sql`: restore the `20261216090000` wrapper body verbatim, then DROP the helper and `get_home_sellers` | — | Repo convention (manual, idempotent, in a transaction) |

## Data Flow

```
DashboardView(days, tick, now)
  └─ useHomeSellers ─ periodWindow(now,days).current ─→ reportService.getHomeSellers
        │                                               └→ rpc get_home_sellers ─→ assert_internal_user
        │                                                                         ├→ has_permission(pedidos,view)
        │                                                                         └→ jsonb rows (scoped)
        └─ SellersPanel(state, days) → HomeBlock → rows + sellerBarPercents
get_sales_trend(t,u,r,N) ─→ v_today := now() in SV ─→ sales_trend_series(t, seller|NULL, N, v_today)
```

## File Changes

| File | Action | Description |
|---|---|---|
| `supabase/migrations/20261227090000_inicio_vendedores_y_zona.sql` | Create | Header, `BEGIN; SET LOCAL lock_timeout='3s'`; helper → wrapper → `get_home_sellers`; REVOKE/GRANT; verify A (catalog) + B (ZZ001 fixtures); COMMIT |
| `supabase/rollback/20261227090000_inicio_vendedores_y_zona.down.sql` | Create | Restore + DROPs + check query |
| `src/services/reportService.ts` | Modify | `getHomeSellers(tenantId, range: TimeRange)`; delete `getDashboardStats` and `DashboardKPIs.top_*`; drop the LIMITACION comment |
| `src/ui/features/reports/home/sellerBars.ts` (+test) | Create | Pure `sellerBarPercents(rows)` (max=100, 0-safe) |
| `src/ui/features/reports/home/useHomeSellers.ts` (+test) | Create | `{days, rows}` via `useHomeQuery`, `nowRef` like `useSalesPanel` |
| `src/ui/features/reports/home/SellersPanel.tsx` (+test) | Create | HomeBlock, Avatar, `formatMoney`, bars, empty state; Skeleton when `data.days !== days` |
| `src/ui/features/reports/DashboardView.tsx` | Modify | RecentOrders `lg:col-span-2` + SellersPanel `lg:col-span-1` (both need `access.orders`); `lastRefresh` includes sellers; rewrite layout comment, remove NOTA R6b |
| `public/locales/{es,en}/common.json` | Modify | `home.sellers.{title,subtitle,orders_one,orders_other,empty,aria}` |
| `DashboardView*.test.tsx`, `useSalesPanel.test.tsx`, `reportService.home.test.ts` | Modify | Add `getHomeSellers` to mocks; drop `top_*` |

## Interfaces / Contracts

```ts
getHomeSellers(tenantId: string, range: TimeRange): Promise<SellerReportItem[]>
// rpc('get_home_sellers', { p_tenant_id, p_start_date: range.start, p_end_date: range.end })
interface HomeSellersData { days: SalesPeriod; rows: SellerReportItem[] }
```

## Testing Strategy

| Layer | What | How |
|---|---|---|
| DB catalog (A) | signatures, prosecdef, search_path, EXECUTE (anon/PUBLIC no; helper not for authenticated), prosrc has `America/El_Salvador` and no `CURRENT_DATE`/`'-06:00'`, tz present in `pg_timezone_names` | DO block, RAISE |
| DB behavior (B, ZZ001) | helper edges with `p_today=2026-12-15` (23:30/00:30 SV, 19:00 SV on the last day, no 16th point, window start goes to previous); D2 exclusions; wrapper last `fullDate` = SV today; sellers D2 60/3, Σ sellers = Σ helper current, vendedor self, inactive I1/I2, $0 vendedor, cross-tenant 42501, no `pedidos.view` 42501, window edges | Fixture tenants (seeded by `tr_seed_new_tenant`; the no-perm role gets `can_view=false` in the fixture tenant), JWT claims + `SET LOCAL ROLE authenticated`; `orders.subtotal` as in D2 |
| Unit | `sellerBarPercents`, `getHomeSellers` args | vitest |
| Integration | hook stale-period guard; panel states; gating, layout, mobile order, `lastRefresh`, i18n en | Testing Library, `waitFor`, i18nMock |

## Migration / Rollout

Push order: 25 (R3b) → 26 (bot) → 27. Before pushing, dry-run the file in the SQL Editor with the final `COMMIT` replaced by `ROLLBACK`. Any verify failure rolls the whole migration back. Values change only for 18:00–24:00 SV (expected).

## Open Questions

- None blocking.
