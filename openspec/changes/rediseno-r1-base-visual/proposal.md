# Proposal: Rediseño R1 — Base visual del panel

## Intent

Adopt the PDF visual language (Teknergy brand, dark-green shell, Fraunces + DM Sans, status color pairs) in the admin panel as the foundation for R2–R7, without touching the public store or auth screens.

## Scope

### In Scope
- Tokens: new `@theme` tokens (sidebar, accent lime, surfaces, borders, status pairs) + `.theme-panel` overrides on `<html>` (set/removed by MainLayout).
- Fonts: `@fontsource/fraunces` + DM Sans weights (latin); `woff2` in workbox precache; theme-color `#0d3a2d` (index.html, pwa.config).
- Shell: dark sidebar with fixed "T"/Teknergy brand, PDF sections, collapsible sub-items, Pedidos/Despacho badges, footer "Tienda en línea"; topbar breadcrumb "Teknergy / <Pantalla>" + NotificationBell + UserMenu; mobile bottom nav + drawer use the same model.
- Pure `buildNavSections(perms, roles)`; nav labels via i18n (es+en).
- `orderService.countByStatus` (head-only, tenant-filtered) + `useNavBadges`.
- Primitives: Button, Badge, StatusBadge, Card, PageHeader (`eyebrow?`, `actions?`, optional icon); single order-status color source replacing `ORDER_STATUS_CONFIG` duplication.

### Out of Scope
- Screen content redesigns (R2–R7), recurring orders, per-tenant branding, store/auth restyle, raw Tailwind palette cleanup, react-pdf templates.

## Validated nav mapping (vs `AdminApp.tsx`)

| Entry | Target | Sub-items |
|---|---|---|
| Incidencias | toggle only | horas-extras, viaticos, **incapacidades** (missing from brief, added), anticipos, descuentos, vacaciones, permisos-empleados, bonificaciones, otros-ingresos |
| Historial y reportes | /planilla/historial | /planilla (quincenas), calculo, exportaciones, reportes, /administrar/reportes (BI), asistente |
| Usuarios y roles | /administrar/usuarios | /equipo (no nav today; gate `usuarios`), /administrar/roles, /planilla/permisos |
| Configuración | /configuracion | /planilla/configuracion, go-live, /administrar/monitoreo, /design-system (DEV) |

Per-item gating unchanged (`canView` + planilla roles); a parent shows if any child is visible. Flow routes (/pedidos/web, details, /catalogo, /resumen-pedido, /perfil) stay reachable as today.

## Capabilities

### New Capabilities
- `admin-panel-theme`: scoped tokens, fonts, PWA font precache, theme-color.
- `admin-shell-navigation`: section model, gating, sub-items, badges, breadcrumb, mobile nav.
- `ui-primitives`: Button/Badge/StatusBadge/Card/PageHeader contracts + unified status colors.

### Modified Capabilities
- None

## Approach

Exploration Approach A: token-driven scoped override; logic extracted into pure, unit-tested functions (nav builder, breadcrumb resolver, status map, count service). Strict TDD.

## Affected Areas

| Area | Impact |
|---|---|
| `src/ui/styles/index.css`, `src/main.tsx`, `index.html`, `pwa.config.ts`, `src/config/pwaConfig.test.ts` | Modified |
| `src/ui/layout/MainLayout.tsx`, `Navbar.tsx`, `UserMenu`, `viewTitle.ts` | Modified |
| `src/ui/layout/navSections.ts`, `src/hooks/useNavBadges.ts` | New |
| `src/services/orderService.ts` | Modified (count, no migration, no RLS change) |
| `src/ui/components/{Button,Badge,StatusBadge,Card,PageHeader}.tsx`, `src/config/constants.ts` | Modified |
| `public/locales/{es,en}` | Modified |

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Portals lose theme | Med | Class on `<html>`, not layout div |
| Global h1–h6 font flips store/auth | Med | Override `--font-display` only inside `.theme-panel` |
| Route becomes unreachable | Med | Test: every nav-reachable route today remains in `buildNavSections` output |
| Lime contrast | Low | Lime only on dark/fills |
| Badge query load | Low | Head-only count, permission-gated |

## Rollback Plan

Remove `.theme-panel` class application (one line) to restore old look; revert commits per area (tokens, shell, primitives are independent). No DB changes.

## Dependencies

- `@fontsource/fraunces` (new npm dependency).

## Success Criteria

- [ ] Panel matches PDF shell (pp. 2–3); store and auth visually unchanged.
- [ ] No route previously reachable from nav is lost; gating tests pass.
- [ ] Badges show exact tenant counts of Pending / Approved.
- [ ] New tests green (nav builder, breadcrumb, status map, primitives, count service, pwa config).
