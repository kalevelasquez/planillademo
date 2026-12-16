# Proposal: Rediseño R6b — Inicio: Ventas por vendedor + zona horaria de get_sales_trend

## Intent

R6a shipped `/inicio` without the PDF's "Ventas por vendedor" panel, and `get_sales_trend` derives "today" from UTC `CURRENT_DATE`: between 18:00 and 24:00 SV the chart/period totals shift one day vs. the SV client counts (documented "known limitation"). R6b adds the panel with the D2 sale rule and fixes the server timezone so both agree.

## Scope

### In Scope
- **DB (one self-verifying migration `20261227090000_inicio_vendedores_y_zona.sql` + `supabase/rollback/…down.sql`)**:
  - New `get_home_sellers(p_tenant_id, p_start_date, p_end_date)`: SECURITY DEFINER, `assert_internal_user`, D2 statuses, admin/supervisor → all sellers, others → own row; no `reportes.view`; hides `is_active=false` sellers with no sales in the window; REVOKE PUBLIC/anon, GRANT authenticated.
  - `get_sales_trend` body fix (same signature/grants): today = `now()` in `America/El_Salvador`, buckets and window bounds in SV.
  - lock_timeout, catalog checks, ZZ001 sentinel fixtures.
- **Frontend**: `reportService.getHomeSellers`, `useHomeSellers` (on `useHomeQuery`, polling/visibility), `SellersPanel` (`lg:col-span-1` beside Últimos pedidos `lg:col-span-2`), proportional bars, empty + error/retry, subtitle "Mismo criterio que Ventas", i18n `home.sellers.*` (real English).
- Remove "known limitation" comments; delete dead `getDashboardStats` and `DashboardKPIs.top_*` types.

### Out of Scope
- `get_report_*` and Reportes UI (keep counting Pending, UTC ranges).
- `get_dashboard_metrics` (no tz bug; RPC keeps returning top_*).

## Capabilities

### New Capabilities
- None

### Modified Capabilities
- `admin-home-dashboard` (spec from `rediseno-r6a-inicio`, not yet archived): adds Ventas por vendedor panel + `get_home_sellers` contract + SV server-side trend; mobile order; removes the timezone known-limitation.

## Approach

Exploration Approach A: additive RPC + body-only fix in one migration, verified in-transaction with sentinel fixtures; frontend reuses R6a patterns (`HomeBlock`, `useHomeQuery`, `periodWindow`, same `days` selector as Ventas). **Design waits for the user's SQL verification output** (POSIX `'-06:00'` effect on lines :153/:167).

## Affected Areas

| Area | Impact | Description |
|------|--------|-------------|
| `supabase/migrations/20261227090000_inicio_vendedores_y_zona.sql` | New | RPC + trend fix + self-checks |
| `supabase/rollback/20261227090000_inicio_vendedores_y_zona.down.sql` | New | DROP RPC + restore prior trend body |
| `src/services/reportService.ts` | Modified | `getHomeSellers`; remove dead code |
| `src/ui/features/reports/DashboardView.tsx` | Modified | Grid slot, `lastRefresh` |
| `src/ui/features/reports/home/` | New/Modified | `SellersPanel`, `useHomeSellers`, tests |
| `public/locales/{es,en}/common.json` | Modified | `home.sellers.*` |
| Tests mocking `reportService` | Modified | add `getHomeSellers` |

**DB/RLS impact**: new DEFINER RPC (tenant via claims, 42501 on mismatch); `get_sales_trend` numbers change 18:00–24:00 SV (intended).

## Risks

| Risk | Likelihood | Mitigation |
|------|------------|------------|
| Push to main auto-applies to PROD; broken trend body hits all tenants | Med | In-tx fixtures + catalog checks; tested rollback |
| Timestamp order blocks R3b(25)/bot(26) | Med | Push strictly 25 → 26 → 27 |
| `'America/El_Salvador'` missing from tzdata | Low | Catalog check aborts migration |
| Missed `getHomeSellers` in test mocks | Med | Update all Inicio mocks |

## Rollback Plan

Apply the `.down.sql` as a forward migration: `DROP FUNCTION get_home_sellers`, restore the `20261216090000` `get_sales_trend` body; revert frontend commits (panel disappears, trend returns to known limitation).

## Dependencies

- User runs exploration's verification SQL before design.
- R3b (25) and bot (26) migrations pushed first.

## Success Criteria

- [ ] Σ seller totals = Ventas period total for the same SV window
- [ ] Trend "today" correct at 20:00 SV; 23:30/00:30 SV orders bucket correctly
- [ ] Seller sees only own row; cross-tenant call → 42501
- [ ] Migration self-checks pass; vitest + tsc green; `[EN]` ratchet passes
