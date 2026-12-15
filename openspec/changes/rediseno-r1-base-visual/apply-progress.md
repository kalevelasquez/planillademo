# Apply Progress: rediseno-r1-base-visual

## Batch 1 + 2 (completed)
Mode: Strict TDD. Tasks 1.1-1.8 and 2.1-2.9 done (checked in tasks.md).

### Batch 1
- pwa.config.ts: theme_color #0d3a2d, woff2 in globPatterns; index.html theme-color.
- `@fontsource/fraunces` installed; main.tsx imports Fraunces latin 600/700/900, DM Sans latin 400/500/600/700 (+ existing 700.css kept).
- index.css: new @theme tokens (sidebar, accent-lime/dark, surface-soft, text-tertiary, placeholder, status pairs) + `html.theme-panel` override block in @layer base.
- src/ui/layout/usePanelTheme.ts (+ .test.tsx, 4 tests).
- pwaConfig.test.ts +2 tests.

### Batch 2
- src/config/orderStatusTone.ts (+test, 21 tests); constants.ts ORDER_STATUS_CONFIG derived from it (same shape).
- Badge (new variants pending/approved/preparing/ok/alert/neutral/whatsapp/web), StatusBadge (single tone mapping), Button (tokens only; new soft/accent), Card (bg-surface-paper), PageHeader (icon optional, eyebrow, actions) + tests.

### Verification
- Full `npx vitest run`: 1546 passed, 1 failed (accepted excelUtils 'Manzana'). tsc clean. ESLint clean on touched files.
- Not built, not committed.

## Batch 3 + 4 (completed) — Strict TDD
Tasks 3.1-3.7 and 4.1-4.6 done (checked in tasks.md).

### Batch 3
- src/ui/layout/navSections.ts: NavItem/NavSection/NavIconKey types, buildNavSections (declarative specs; parent visible if own gate or any child; path dropped if own gate fails), flattenNavItems, resolveActiveNav (longest path, `end`), splitForMobile (primary = main/operacion mobilePrimary; drawer = rest, parity), formatBadgeCount.
- src/ui/layout/navIcons.ts: NAV_ICONS key->lucide map.
- viewTitle.ts: longest-prefix fallback (TitleLeaf gains optional `end`); signature kept.
- navSections.test.ts (195 tests incl. coverage matrix vs verbatim copy of legacy MainLayout gating: 6 role sets x 14 perm sets x dev on/off; plus "no new routes except /equipo"). viewTitle.test.ts +4.
- Gating reproduced: planilla routes (incl. permisos, asistente, calculo...) gated by canView('planilla_empleados'); config planilla = planilla && (admin|preparador|aprobador); go-live = planilla && admin; roles/monitoreo/reportes(BI) keep own canView; /equipo = canView('usuarios'); design-system = opts.dev.

### Batch 4
- orderService.countByStatus(tenantId,status) (+ orderService.count.test.ts, 4 tests); throws on error (service convention), null count -> 0.
- src/store/navBadgesStore.ts (zustand, module-level seq guard, Promise.allSettled so one failure keeps the other / previous value, Logger.warn) + test (8).
- src/hooks/useNavBadges.ts: signature `useNavBadges(perms)` — perms supplied by caller (MainLayout already loads them; avoids duplicate fetch). Refreshes on mount + pathname. + test (6).

### Verification
- Touched suites green (navSections 195, viewTitle 8, orderService.* 27, navBadgesStore 8, useNavBadges 6). tsc clean. ESLint clean on new files (2 pre-existing no-explicit-any in orderService.ts ~L700-703, not ours).


## Batch 5 (completed except 5.7 manual QA) — Strict TDD
Tasks 5.1-5.6 and 5.6b (extra: Button secondary) done (checked in tasks.md). 5.7 is the user's manual QA.

### TDD Cycle Evidence
| Task | Test file | RED | GREEN | Triangulation | Refactor |
|---|---|---|---|---|---|
| 5.1 i18n | src/ui/layout/shellI18n.test.ts (43) | 42 failed (keys missing) | 43 pass after adding `shell` to es+en | every key from buildNavSections(full, dev) + 6 static keys, es != en (allow-list: breadcrumbRoot, design-system) | n/a |
| 5.2 SidebarNav/BrandMark | SidebarNav.test.tsx (13) | suite failed to import | 13 pass first run | active at /planilla/vacaciones vs /pedidos, toggle-only, toggle beats auto-expand, path+children, `end` (/planilla/historial), badge 5/0/120, en language, onNavigate, lime-as-fill-only source check | n/a |
| 5.3 Navbar | Navbar.test.tsx (4) | 3 failed | 4 pass | two titles, empty title (root only), bell/user-menu retained | n/a |
| 5.4 VisitStoreLink variant (needed for dark sidebar) | VisitStoreLink.test.tsx (+2) | 1 failed | 5 pass | default vs sidebar | BASE/VARIANTS split to avoid rounded conflicts |
| 5.4/5.5 MainLayout | MainLayout.test.tsx (5) | 4 failed | 5 pass | theme-panel on html (not container) + unmount; sidebar/brand/badges/breadcrumb; breadcrumb follows route; drawer parity; no-permission item absent in sidebar/bottom nav/drawer | removed useMemo (react-compiler preserve-manual-memoization error) + simplified perms effect deps |
| 5.6b Button secondary | Button.test.tsx (+3 -> 22) | 3 failed | 22 pass | class tokens differ from primary; panel block overrides; default @theme unchanged | CSS read via fs (vitest empties .css even with ?raw) |

### Files changed (Batch 5)
- public/locales/{es,en}/common.json: new top-level `shell` (sections, nav.*, breadcrumbRoot, more, drawerTitle, openMenu, closeMenu, navLabel). Real English.
- src/ui/layout/SidebarNav.tsx, BrandMark.tsx (new). MainLayout.tsx rewritten as container (usePanelTheme, useNavBadges(perms), buildNavSections, splitForMobile, bottom nav `data-testid="bottom-nav"`, drawer `role="dialog"`). Navbar.tsx (header + breadcrumb "Teknergy / <Pantalla>", i18n root, bell+user menu kept; mobile keeps logo png). UserMenu.tsx (tokens only: bg-surface-paper, ring). VisitStoreLink.tsx (`variant?: 'default'|'sidebar'`). viewTitle unchanged.
- src/ui/styles/index.css: `--color-btn-secondary*` tokens (default + html.theme-panel override). Button.tsx secondary variant.
- Tests: shellI18n.test.ts, SidebarNav.test.tsx, Navbar.test.tsx, MainLayout.test.tsx (new); VisitStoreLink.test.tsx, Button.test.tsx extended.

### Decisions / gotchas
- Visit-store label stays the existing i18n `common.visitStore` ("Visitar tienda") — existing tests assert it; brief said "Tienda en linea" (not changed).
- Old setState-in-effect auto-expand + eslint-disable removed; SidebarNav expansion = `manual.get(id) ?? trail.includes(id)` (no effects). Active highlight = last id of resolveActiveNav trail (lime fill + text-sidebar); ancestors in trail only get white text.
- Dynamic i18n keys: `String(t(key as never))` (typed resources). Titles resolved via flattenNavItems with translated labels.
- vitest replaces `.css` imports (even `?raw`) with empty string -> read index.css with fs in tests.
- MainLayout perms effect now keyed on userId/tenantId/rolesKey (joined roles); useMemo removed (react-compiler lint).
- ESLint remaining errors in src/ui/layout are PRE-EXISTING (NotificationBell.tsx/.test.tsx any/empty-block, UserMenu empty interface); none in new/changed code.

### Final verification (5.6)
- Full `npx vitest run`: 141 files passed, 1 failed (accepted src/utils/excelUtils.test.ts 'Manzana'); 1833 tests passed, 1 failed. tsc --noEmit -p tsconfig.app.json clean. ESLint clean on all new/changed files (pre-existing errors only as noted). rg: no blue-700|red-700|amber-500 in Button; `text-accent-lime` appears only in a CSS comment. Not built, not committed.

### 5.7 Manual QA checklist (for the user; do not build)
(a) Store routes + auth screens unchanged: no `theme-panel` on `<html>`, Inter fonts, blue palette, Button secondary still blue/white.
(b) Auth/session/zustand stores unchanged: login, logout, tenant switch work; no store/auth diff beyond listed files.
(c) Portaled ConfirmModal/toasts/dropdowns (UserMenu, NotificationBell) render themed (DM Sans, green) while panel mounted.
(d) Mobile viewport: bottom nav (Inicio, Pedidos, Despacho, Productos, Clientes + Más) and drawer match desktop gating; "Más" opens drawer; links close it; dark drawer with BrandMark + "Visitar tienda".
(e) Offline: after first load, DevTools offline reload still shows Fraunces/DM Sans (woff2 precached, ~6+ in precache manifest).
(f) Badges: Pedidos = Pending count, Despacho = Approved count; zero hides; >99 shows 99+; offline/error shows none; refresh on navigation.
(g) Every previously reachable route opens from the nav (Planilla: Empleados, Incidencias group, Historial y reportes group; Admin: Usuarios, Roles, Permisos, Auditoria, Configuracion group incl. planilla config/go-live/monitoreo; UI Kit in dev); `/equipo` entry only with `usuarios` view, direct URL behaves as before.
(h) PWA theme-color dark green (#0d3a2d).
(i) Fraunces heading weight vs PDF (900 loaded); breadcrumb "Teknergy / <Pantalla>" uses Fraunces.
(j) Panel: sidebar #0d3a2d, section titles small caps, active item lime fill with dark text, collapsible groups (Incidencias, Historial y reportes), "Visitar tienda" footer; Button primary (dark green) vs secondary (white + soft border + dark text, subtle hover) visibly different (e.g. "Nuevo pedido" vs "Exportar").
(k) Language switch es/en: nav labels, section titles, breadcrumb root, "Más"/"More" all translate.

> Superseded: the visit-store label is now "Tienda en línea" / "Online store" (orchestrator, post-apply). Badge store tenant isolation fixed post-verify.
