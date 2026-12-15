# Design: Rediseño R1 — Base visual del panel

## Technical Approach

Exploration Approach A. Token-driven theme scoped to the panel by a class on `<html>`. Logic moves into pure, unit-tested modules: nav builder, active-route resolver, breadcrumb title, status tone map, badge count service and store. JSX components stay thin and presentational. Store and auth screens keep today's tokens and fonts.

## Architecture Decisions

| # | Topic | Choice | Rejected | Rationale |
|---|---|---|---|---|
| D1 | Token placement | New names go in `@theme` (`--color-sidebar`, `-sidebar-fg`, `-accent-lime`, `-accent-dark`, `-surface-soft`, `-status-{pending,approved,preparing,ok,alert,whatsapp,web}-{bg,fg}`). Existing semantic vars are overridden only in `@layer base { html.theme-panel {…} }` | Global swap; `.theme-store` inversion | Utilities exist for new names. Overrides leave store and auth untouched. `html.theme-panel` (0,1,1) beats `:root` from `@layer theme` whatever the source order. |
| D2 | Overridden vars | `primary`→#0d3a2d, `primary-dark`→#0e2a20, `primary-light`→#e7eedc, `heading`→#0d3a2d, `text`→#0e2a20, `text-secondary`→#3e5146, `border`→#dfe6d6, `surface`→#f4f7ee, `surface-hover`→#e7eedc, `surface-paper`→#fefefa, `--font-sans`→DM Sans, `--font-display`→Fraunces | Overriding feedback colors | Feedback colors (success/error/warning/info) keep their meaning. Fonts are overridden only in the panel scope, so the global h1–h6 rule doesn't change store or auth. |
| D3 | Theme application | `usePanelTheme()` adds `theme-panel` to `document.documentElement` in an effect and removes it in cleanup. Called by MainLayout. | Class on the layout div | Portals (`createPortal(document.body)`, toasts, ConfirmModal) inherit the vars. No setState, so it passes ESLint. |
| D4 | Fonts | `@fontsource/fraunces` latin 600/700 (new dep) plus DM Sans latin 400/500/600/700, imported in `main.tsx`. Workbox `globPatterns` gains `woff2`. Inter stays for the store. | Google Fonts; variable fonts | Works offline and needs no third-party request. Latin-only CSS emits only latin woff2. |
| D5 | Nav model | Pure `buildNavSections(perms, roles, {dev})` returns `NavSection[]`. Icons are string keys mapped in `navIcons.ts`, which keeps the builder free of JSX. | JSX in the builder | Testable with plain data, and gating stays identical to today. |
| D6 | Parent items | A parent has an optional `path` plus `children`. It shows when its own gate passes or any child is visible. Its `path` is kept only when its own gate passes; otherwise it is toggle-only. | Separate group and leaf types | Covers "Historial", "Usuarios y roles" and "Configuración" (navigate and expand) and "Incidencias" (toggle-only). |
| D7 | Active and expanded state | `resolveActiveNav(sections, pathname)` returns the trail of the **longest** matching path (`end` = exact match, used for `/planilla`). Expanded state is derived: `manual.get(id) ?? trail.includes(id)`. A `Map` changes only in onClick. | Auto-expand effect (today it uses setState in an effect plus an eslint-disable) | Follows the ESLint rule. Longest match stops `/planilla` and `/planilla/historial` from both lighting up. |
| D8 | Mobile | `splitForMobile(sections)`: bottom nav = Inicio plus OPERACIÓN items flagged `mobilePrimary`. The drawer renders the other sections with the same `SidebarNav`. | Separate model | One model and one renderer, with today's `mainPaths` kept. |
| D9 | Breadcrumb | The Navbar renders `t('shell.breadcrumbRoot') / <title>`. `resolveViewTitle` keeps its signature and gains a longest-prefix fallback over all nav paths (`/equipo`, `/administrar/roles/:r`, `/planilla/configuracion/*`). | New breadcrumb tree | Smallest change, and the existing test still applies. |
| D10 | Badges | `orderService.countByStatus(tenantId, status)` runs `select('id',{count:'exact',head:true}).eq('tenant_id').eq('status')`. The zustand `navBadgesStore.refresh({tenantId, canPedidos, canDespacho})` fetches Pending and Approved in parallel and keeps a request-seq guard. Failures are logged and leave the previous value. The `useNavBadges` effect calls refresh on mount and on each `pathname` change. | Interval; new realtime channel; reusing the NotificationBell channel | 2 head-only queries per navigation cost little. The bell's channel is gated on approval access and filtered for approvals, so coupling to it would be fragile. The store also lets R3/R6 call `refresh()` after approve or dispatch. |
| D11 | Status colors | `src/config/orderStatusTone.ts` has `getOrderStatusTone(status)` (case-insensitive, unknown→`neutral`) and `STATUS_TONE_CLASSES[tone] = {bg, fg, border, dot}` as **literal** class strings. `ORDER_STATUS_CONFIG` is **derived** from it, keeping the same shape. | Deleting `ORDER_STATUS_CONFIG` | DispatcherDashboard is unchanged. Tailwind only generates literal classes, and the `dot` field makes the `chipText.replace('text-','bg-')` result exist. |
| D12 | Lime | `accent-lime` is used only as a fill (active nav bg, counter bg, brand mark), with `text-sidebar` (#0d3a2d) on top. Never `text-accent-lime` on light backgrounds. | — | WCAG AA. Documented in a token comment. |
| D13 | theme-color | `#0d3a2d` in `index.html` and `pwa.config.ts`. | Per-route meta | This is global by nature and a cheap change. |

## Data Flow (badges)

```
MainLayout ─pathname─▶ useNavBadges ─effect─▶ navBadgesStore.refresh(seq++)
                                                 │ (gated by canView)
                                                 ├─▶ countByStatus(t,'Pending')  ─┐ head-only,
                                                 └─▶ countByStatus(t,'Approved') ─┘ tenant filter
SidebarNav ◀─ {pendingOrders, toDispatch} ◀─ set() only if seq is latest; on error: Logger.warn, keep previous
```

## Interfaces

```ts
type NavBadgeKey = 'pendingOrders' | 'toDispatch';
interface NavItem { id: string; labelKey: string; icon: NavIconKey; path?: string; end?: boolean;
  badge?: NavBadgeKey; mobilePrimary?: boolean; children?: NavItem[] }
interface NavSection { id: 'main'|'operacion'|'planilla'|'administracion'; titleKey?: string; items: NavItem[] }
buildNavSections(perms: Pick<Permission,'resource'|'can_view'>[], roles: string[], o?: {dev?: boolean}): NavSection[]
resolveActiveNav(sections, pathname): string[]          // ids, outer→inner
splitForMobile(sections): { primary: NavItem[]; drawer: NavSection[] }
formatBadgeCount(n?: number): string | null              // 0/undefined→null, >99→'99+'
type StatusTone = 'pending'|'approved'|'preparing'|'ok'|'alert'|'neutral';
// Badge: BadgeVariant gains StatusTone | 'whatsapp' | 'web' (old variants kept)
// Button: adds 'soft' (paper+border, PDF secondary) and 'accent' (accent-dark); existing variants keep their meaning, hex/raw hovers → tokens
// PageHeader: icon?: ElementType; eyebrow?: string; actions?: ReactNode (default render unchanged when omitted)
// Card: bg-white → bg-surface-paper, radius lg; API unchanged
```

i18n: a new top-level `shell` key in `public/locales/{es,en}/common.json` (`shell.sections.*`, `shell.nav.*`, `shell.breadcrumbRoot`, `shell.more`, `shell.drawerTitle`).

## File Changes

| File | Action |
|---|---|
| `src/ui/styles/index.css` | Modify: D1, D2 |
| `src/main.tsx`, `package.json` | Modify: font imports, add `@fontsource/fraunces` |
| `index.html`, `pwa.config.ts`, `src/config/pwaConfig.test.ts` | Modify: theme-color, woff2 |
| `src/ui/layout/navSections.ts` (+`.test.ts`) | Create: builder, resolver, split, formatBadgeCount |
| `src/ui/layout/navIcons.ts` | Create: key→lucide map |
| `src/ui/layout/SidebarNav.tsx`, `BrandMark.tsx` | Create: presentational |
| `src/ui/layout/usePanelTheme.ts` (+test) | Create |
| `src/ui/layout/MainLayout.tsx` | Modify: container only, uses all of the above |
| `src/ui/layout/Navbar.tsx`, `UserMenu.tsx`, `viewTitle.ts` (+test) | Modify |
| `src/services/orderService.ts` (+`orderService.count.test.ts`) | Modify: `countByStatus` |
| `src/store/navBadgesStore.ts` (+test), `src/hooks/useNavBadges.ts` | Create |
| `src/config/orderStatusTone.ts` (+test), `src/config/constants.ts` | Create / modify (derive `ORDER_STATUS_CONFIG`) |
| `src/ui/components/{Badge,StatusBadge,Button,Card,PageHeader}.tsx` (+tests) | Modify |
| `public/locales/{es,en}/common.json` | Modify |

## Testing Strategy (Strict TDD)

| Layer | What | How |
|---|---|---|
| Unit | `buildNavSections` gating matrix: every route reachable from today's nav is still present for the same perms/roles; parent visibility and path-drop; DEV item; `/equipo` gated by `usuarios` | vitest table tests |
| Unit | `resolveActiveNav` longest match and `end`; `splitForMobile`; `formatBadgeCount`; `resolveViewTitle` prefix fallback; `getOrderStatusTone`; `ORDER_STATUS_CONFIG` derived shape | vitest |
| Unit | `countByStatus` calls `head:true`, `tenant_id` and status filters; `navBadgesStore` gating, stale-seq drop, silent error | mocked supabase chain (existing `orderService.*.test.ts` pattern) |
| Integration | `usePanelTheme` adds and removes the html class; StatusBadge/Badge variant classes; PageHeader eyebrow/actions/no-icon; Navbar breadcrumb | RTL |
| Config | theme_color `#0d3a2d`, `woff2` in globPatterns | pwaConfig.test.ts |
| Manual | store and auth look unchanged; portal modals themed | visual check |

## Migration / Rollout

No DB migration and no RLS change. The parts are independent commits: tokens+fonts, nav, badges, primitives. Rollback: remove the `usePanelTheme()` call to get the old look back. Risk: the precache grows by about 6 woff2 files (~150KB), well under the 5MB limit.

## Open Questions

- [ ] Fraunces 900 ("Black" in the PDF) vs 700: 600/700 is the default; add 900 only if visual QA asks for it.
- [ ] PageHeader keeps its bottom border by default (no break for its 15 callers); R2+ screens can opt out with `className`.
