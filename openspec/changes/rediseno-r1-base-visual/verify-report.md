## Verification Report

**Change**: rediseno-r1-base-visual
**Mode**: Strict TDD

### Completeness
Tasks: all checked except 5.7 (manual browser QA, intentionally pending for the user -> PENDING, not a failure).

### Build & Tests Execution
- Typecheck `npx tsc --noEmit -p tsconfig.app.json`: PASSED (exit 0). No build run (project rule).
- Tests `npx vitest run`: 141/142 files, 1833/1834 tests passed. 1 failed = accepted `src/utils/excelUtils.test.ts` 'Manzana' (MANZANA vs Manzana), unrelated.
- Coverage: not available (no coverage script/config detected) -> skipped.

### TDD Compliance
TDD Cycle Evidence tables present in apply-progress for all batches (RED/GREEN/triangulation/safety net). Test files exist and pass on execution (GREEN confirmed by the full run). Batch 5 label change `common.visitStore` -> "Tienda en linea"/"Online store" applied post-apply; VisitStoreLink/MainLayout tests green with it.

### Test layers
Unit: orderStatusTone, navSections, viewTitle, orderService.count, navBadgesStore, shellI18n, pwaConfig. Integration (RTL): Badge, StatusBadge, Button, Card, PageHeader, usePanelTheme, useNavBadges, SidebarNav, Navbar, MainLayout, VisitStoreLink. No E2E (not in scope).

### Spec Compliance (by covering suite, all passing)
- admin-panel-theme: tokens/scoped override (Button.test CSS-via-fs, usePanelTheme.test, MainLayout.test: class on <html>, not container, removed on unmount, remount single) COMPLIANT; fonts/woff2/theme-color (pwaConfig.test) COMPLIANT; lime-not-text (SidebarNav source check + rg: only a CSS comment) COMPLIANT. Computed-font / portal-inherit scenarios are visual -> covered structurally + pending in 5.7 (c)(e)(i).
- admin-shell-navigation: buildNavSections (navSections.test 195 incl. coverage table, gating, purity, /equipo, DEV-only design-system) COMPLIANT; sidebar presentation, toggle-only, active expands (SidebarNav.test) COMPLIANT; i18n es+en (shellI18n.test) COMPLIANT; breadcrumb/resolver (viewTitle.test, Navbar.test) COMPLIANT; mobile parity (MainLayout.test drawer/bottom nav gating) COMPLIANT; badges (orderService.count, navBadgesStore, useNavBadges, SidebarNav badge 5/0/120) COMPLIANT.
- ui-primitives: status tone (orderStatusTone.test) , Badge/StatusBadge, Button (no raw palette: rg clean), Card, PageHeader all COMPLIANT.
Summary: all scenarios covered by passing tests; visual-only ones deferred to 5.7.

### Design/invariants check
- Only html.theme-panel overrides; no theme-panel reference in store/auth/features (rg). Class set only in usePanelTheme (MainLayout). OK.
- Route guards unchanged (/equipo menu-only). Primitives backward compatible. Badge query head-only + tenant_id + permission-gated + Promise.allSettled/Logger.warn silent. OK.

### Issues
**CRITICAL**: None.
**WARNING**:
1. navBadgesStore is module-level global and never reset: on logout/tenant switch within the same SPA session, the previous tenant's counts remain visible until the next refresh resolves (and permanently if the new refresh fails or the new user lacks permission, since values are only patched, never cleared). Potential cross-tenant display of a count (minor leak, UI only). Suggest reset on tenant/user change or key state by tenantId.
2. apply-progress.md is stale re label: says visit-store stays "Visitar tienda"; code/locales now "Tienda en linea"/"Online store" (matches PDF). Doc-only; update when archiving.
**SUGGESTION**:
1. Pre-existing ESLint errors (NotificationBell any/empty-block, UserMenu empty interface, orderService any) left untouched; fine, but track.
2. Coverage tooling absent; consider adding for strict-TDD changed-file coverage.
3. Add a test asserting stale badge is cleared on tenant change once WARNING 1 is addressed.

### Pending
- 5.7 manual QA (a)-(k): user to perform.

### Verdict
PASS WITH WARNINGS

## Post-verify fixes (orchestrator, 2026-12-14)

- WARNING 1 FIXED: navBadgesStore now tracks `tenantId`; clears counts on tenant change (before querying), on logout/no tenant, on no permissions, and per-badge when its permission is missing. 4 new tests in src/store/navBadgesStore.test.ts (RED confirmed, then GREEN). Layout+badges suites 301/301, tsc clean, eslint clean.
- WARNING 2: label is now "Tienda en línea" / "Online store" (common.visitStore); apply-progress note about "Visitar tienda" is superseded.
