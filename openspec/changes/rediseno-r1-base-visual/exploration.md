# Exploration: rediseno-r1-base-visual

Scope: R1 = tokens + fonts + app shell (sidebar/topbar/badges) + shared primitives. No screen-specific features.

## 1. Tokens (src/ui/styles/index.css)

- `@theme` is flat: brand (primary #172C6B navy, secondary #1976D2, accents), feedback (success/error/warning/info + light/dark), neutrals (heading, text, border, surface #F5F5F5, surface-paper #FFF), fonts (`--font-sans` Inter, `--font-display` DM Sans, `--font-mono` JetBrains), radii, shadows, `--spacing-xs..xl`. Tailwind utilities reference `var(--color-*)` (no `@theme inline`), so overriding variables in a scope works at runtime.
- Blast radius: semantic token classes (`bg-primary`, `text-heading`, `bg-surface`, ...) ~4,300 occurrences in admin UI, 171 in store, 154 in auth views. Raw Tailwind palette classes (bg-amber-50, text-purple-600...) 469 occurrences in 65 files (mostly amber "warning" chips) - semantically OK, leave for later releases. Hardcoded hex: `ORDER_STATUS_CONFIG` in src/config/constants.ts (6 status chips, used by DispatcherDashboard only), Badge `delivered` (#02B446), Button hover #122255, WhatsApp green #25D366 (brand, keep), SalesTrendChart/useReportExplorer (charts), PDF templates (print, leave).
- Conclusion: swapping the palette via token values touches ~1 file (index.css) + 3-4 primitives; touching components would be 65+ files. Token swap is the only sane path.
- New tokens needed (not present): sidebar bg (#0d3a2d), accent/brand-lime (#7ac84f), accent-dark (#4e8f41), surface-soft (#e7eedc), app bg (#f4f7ee), card (#fefefa), border (#dfe6d6), text-muted (#3e5146), status pairs (pending/approved/prep/ok/alert/whatsapp/web bg+fg).
- Gotcha confirmed: `--spacing-md` etc. collide with max-w-*; use `max-w-[Nrem]`.
- theme-color meta (index.html) and manifest theme_color (pwa.config.ts, asserted by src/config/pwaConfig.test.ts) are #122255; should become #0d3a2d (update test).

## 2. Fonts

Current: main.tsx imports @fontsource dm-sans **700 only**, inter 400/600, jetbrains-mono 400/600/700. `@fontsource/fraunces` is NOT installed. DM Sans already installed (files 400/500/600/700 latin available). No CSP anywhere (vercel.json only has SPA rewrite; no headers). PWA precache globPatterns `**/*.{js,css,html,ico,png,svg}` EXCLUDES woff/woff2.

| Option | Pros | Cons |
|---|---|---|
| A. @fontsource (fraunces + dm-sans weights) self-hosted via Vite | Offline-safe, no 3rd-party request, no CSP issue, consistent with repo | Must add `woff2` to workbox globPatterns (else fonts not precached; runtime-cache alternative), +bundle weight (~20-30KB per weight; use latin subset only, 2 Fraunces weights e.g. 600/700 (+900 only if PDF "Black" needed), DM Sans 400/500/600/700) |
| B. Google Fonts `<link>` | Zero bundle weight | Offline PWA breaks fonts, third-party request/privacy, future CSP friction |
| C. Variable fonts (@fontsource-variable/*) | One file per family, all weights | Bigger single file (Fraunces variable is large), new dependency family |

Recommendation: A. Import latin-subset weight files, set `--font-display: "Fraunces"`, `--font-sans: "DM Sans"`, keep JetBrains Mono for folios. Add `woff2` to `globPatterns` (check against precache size and pwaConfig.test.ts assertions). Drop Inter imports once the panel no longer uses it, but note the store uses `font-sans` too (see §7).
Note: `h1-h6` global rule uses `--font-display` at weight 700, so switching the token flips ALL headings (store and auth too) to Fraunces.

## 3. App shell (MainLayout.tsx, 381 lines)

- Desktop: fixed `w-64` white sidebar, logo PNG header, NavLink with `border-l-4` active style, groups (Pedidos, Planilla) collapsible via local `expandedGroups`. Mobile: bottom nav (mainPaths: /inicio,/pedidos,/clientes,/inventario,/despacho) + right drawer "Administración" with `secondaryEntries`. Labels are HARDCODED Spanish (no i18n) except VisitStoreLink (`common.visitStore`). Nav items icon+label+path, role filtering via `permissionService.getMyPermissions` -> `canView(resource)`; some planilla leaves additionally gated by `roles` (isAdmin/preparador/aprobador). DEV adds "UI Kit".
- Current grouping: Inicio; Pedidos(group: Pedidos, Clientes, Productos, Despacho); Planilla(group, 17 leaves); Usuarios; Roles y Permisos; Auditoría; Estado del Sistema; Reportes BI; Configuraciones; UI Kit(dev).
- PDF grouping mapping (resource key -> route):
  - Inicio -> /inicio (EXISTS: DashboardView, ROUTES.ADMIN_HOME) - note: R6 redesigns its content.
  - OPERACIÓN: Pedidos /pedidos (res 'pedidos'; also /pedidos/web inbox, /pedidos/:id), Despacho /despacho ('despacho'), Productos /inventario ('inventario'), Clientes /clientes ('clientes').
  - PLANILLA: Empleados /planilla/empleados; **Incidencias** has NO route (candidates: group of incapacidades/permisos/vacaciones/anticipos/descuentos... needs decision; or point to /planilla); **Historial y reportes** -> /planilla/historial and/or /planilla/reportes (two routes, one item: decide target, e.g. historial, with reportes reachable from there).
  - ADMINISTRACIÓN: Usuarios y roles -> /administrar/usuarios + /administrar/roles (two routes, one item: decide target; roles reachable from users view or keep both as sub-items); Auditoría /administrar/auditoria; Configuración -> /configuracion (SettingsView) AND /planilla/configuracion (planilla config) - ambiguity.
  - Footer: "Tienda en línea" = existing `VisitStoreLink`.
- Routes with NO place in the PDF grouping (must be kept reachable, decide placement): Quincenas /planilla (PlanillaHomeView), Horas Extra, Viáticos, Incapacidades, Anticipos, Descuentos, Vacaciones, Permisos, Bonificaciones, Otros Ingresos, Cálculo de Planilla, Exportaciones, Reportes de Planilla, Config. de Planilla, Go-Live Checklist, Matriz de Permisos, Asistente de IA, Estado del Sistema /administrar/monitoreo, Reportes BI /administrar/reportes, /equipo (TeamView, not in nav today), /perfil (user menu), /catalogo and /resumen-pedido (order wizard, reached via flows), /design-system (dev).
- Recommendation: R1 renders PDF structure but keeps the existing sub-pages reachable via a collapsible "Planilla" detail (keep current planilla children as an expandable block under PLANILLA, and keep monitoreo/reportes BI/roles under ADMINISTRACIÓN) rather than dropping routes. The product owner should confirm the mapping (open question).
- Structure change needed: nav model goes from NavEntry(leaf|group) to sections `{ title?: string, items: NavLeaf[] }`; role/permission filtering logic (`canView`) stays unchanged; extract nav model into a pure function (`buildNavSections(perms, roles)`) to unit-test (strict TDD) instead of testing JSX.
- Mobile: keep bottom nav + drawer pattern; restyle only (PDF shows desktop). Drawer must also use new sections.

## 4. Badges (counts)

- Existing: `orderService.listPendingWebOrders()` RPC `list_pending_web_orders` (requires `pedidos.can_approve`) returns FULL rows (heavy for a badge); `getOrders(tenantId,...)` uses `select(..., {count:'exact'})` with `.eq('tenant_id')` (tenant-safe, but full-row select); `fetchOrdersForDispatch` same pattern. No existing count-only helper. Realtime exists in NotificationBell for `orders` (tenant filter) and DispatcherDashboard.
- "Por aprobar" semantics: ORDER_STATUS.PENDING ('Pending'). Despacho badge: ORDER_STATUS.APPROVED ('Approved', waiting to be prepared).
- Options: (a) new `orderService.countByStatus(tenantId, status)` using `.select('id', {count:'exact', head:true}).eq('tenant_id').eq('status')` - cheap, RLS+explicit tenant; no migration. (b) RPC - needs migration, overkill. Recommend (a) + a small zustand store/hook `useNavBadges` with fetch on mount + refresh on route change/interval or reuse the existing realtime channel; hide badge when 0 or when user lacks canView. Pending scope question: does "Pedidos por aprobar" count all Pending orders or only web (list_pending_web_orders)? Recommend Pending status overall (matches PDF "por aprobar").

## 5. Topbar (Navbar.tsx)

- Current: white sticky h-16, logo (mobile only), `title` (hidden below sm) from `resolveViewTitle`, `NotificationBell` (EXISTS, full-featured dropdown w/ realtime + persisted notifications; uses bg-error badge), `UserMenu` (avatar initials, bg-heading, dropdown with Mi Perfil / Cerrar sesión).
- Gaps: breadcrumb "Teknergy / <Pantalla>" (just format title into breadcrumb; viewTitle.ts already resolves titles; `/pedidos/:id` -> "Detalle de Pedido", `/perfil`, etc. Many routes return '' (planilla subroutes nested under /planilla child paths resolved via leaves; config subroutes, /equipo, /administrar/roles/:roleName return ''): extend resolver with fallback prefix matching). Avatar: restyle only (initials already implemented; there is also a separate `Avatar` component with a different initials impl - consolidate later, not R1).
- Strings in Navbar/UserMenu/Bell are hardcoded Spanish; project convention requires es+en locale keys for new strings (add keys for new strings: breadcrumb root, section titles, nav labels if touched).

## 6. Shared primitives to restyle in R1

- Button.tsx: 13 variants; `secondary` = bg-heading (becomes dark green with token swap), has hex hover #122255 and raw `hover:bg-blue-700/red-700/amber-500` -> replace with tokens (`primary-dark`, `error-dark`, ...). Add per-PDF look (rounded ~10px, secondary w/ border).
- Badge.tsx: `bg-X/10 text-X` alpha pattern. PDF needs solid pairs (bg #fef0d5 / fg #8a5200 etc.) -> add variants (`pending`, `approved`, `preparing`, `ok`, `alert`, `whatsapp`, `web`, `neutral`) backed by new status tokens; keep existing variants for backwards compat.
- StatusBadge.tsx: maps status string -> Badge; today pending & in-preparation both `warning`, approved `success`, delivered `delivered`. PDF mapping: Pending=amber pair, Approved=blue (#e1e7f5/#263f79), In Preparation=purple (#ece6fa/#5a3eb4), Delivered/Available=green (#dcf2e3/#1d6a39), Cancelled/alert=orange-red (#fce6d9/#9a3412), Draft=neutral. ORDER_STATUS_CONFIG in constants.ts duplicates this (consumed by DispatcherDashboard) - unify to a single source (R3 will touch Despacho, but the mapping object should be fixed now).
- Card.tsx: bg-white rounded-lg shadow-sm border -> bg card token, radius 12px, softer border.
- PageHeader.tsx: today IconBox + title + description, no eyebrow/actions slot. R1 should add `eyebrow?` and `actions?` props (backwards-compatible; `icon` becomes optional) since all R2-R7 screens use that header. Callers: many views use it - keep default render compatible.
- Body: `body` bg `--color-surface` and heading font in base layer; `font-display` used in 46 files.
- Others to watch: InputField/SelectField/FilterBar/Pagination/TableActions inherit via tokens; no R1 changes needed beyond token effects, but verify focus ring (`focus:ring-primary/30`).

## 7. Isolation (store + auth share tokens)

- The public store (src/ui/features/store: 171 token usages, storeStyles.ts uses bg-primary, font-display, focus outline secondary) and auth views (LoginView, Reset/Setup/Force password: 154 usages) consume the SAME `--color-*` variables and global h1-h6 font. A global token swap restyles all of them. The store is the customer-facing brand surface; PDF doesn't cover it.
- Options:
  1. Global swap (store + auth adopt new palette/fonts). Pros: one brand, trivial. Cons: store look changes unintentionally; PDF has no store design (risk of ugly/inaccessible combos, e.g. lime accent on white).
  2. Scoped override: keep `@theme` as is for store/auth; add a `.theme-panel` (or `[data-theme="panel"]`) selector that re-declares `--color-*` and `--font-*` for the panel; apply it on `<html>`/`<body>` from MainLayout via useEffect (NOT on the layout root div) because modals/portals (createPortal to document.body, ConfirmModal, toasts) render outside the layout subtree and would lose the theme. Pros: zero impact on store/auth, incremental, reversible. Cons: tokens defined twice; auth screens (rendered by AdminApp, no MainLayout) stay old palette (arguably desirable; could also opt in).
  3. Invert: new palette global, `.theme-store` restoring old values on PublicApp root. Cons: portals again; legacy values live forever.
- Recommendation: Option 2, applied on `document.documentElement` by MainLayout (add on mount, remove on unmount), token overrides defined in index.css under `.theme-panel`; new non-colliding token names (sidebar, status, accent) go in `@theme` itself so utilities exist. Fonts: load globally (cheap) but only override `--font-display/--font-sans` inside `.theme-panel`. PDF templates (react-pdf) are independent of CSS.
- Caveat: body background/font rules live in `@layer base` on `body`; scoped class on html works since vars inherit. Sub-caveat: Tailwind v4 may statically resolve some `color-mix` opacity utilities (`bg-primary/10`) - these use `color-mix(in oklab, var(--color-primary) 10%, transparent)` so still follow the variable; verify in tests/visual check.

## 8. Existing tests affected

- No test asserts layout classnames. `src/AdminApp.test.tsx` mocks MainLayout entirely (unaffected). `viewTitle.test.ts` (will need updates if resolver gains breadcrumb/prefix fallbacks), `NotificationBell.test.tsx` (behavioral; restyling safe), `VisitStoreLink.test.tsx` (check class/role assertions if restyled), `src/config/pwaConfig.test.ts` (asserts manifest/theme_color + workbox globPatterns/globIgnores - will need updating for theme_color and woff2). No tests for Button/Badge/StatusBadge/PageHeader/Card/Avatar (new tests needed under strict TDD: StatusBadge mapping, Badge variants, PageHeader eyebrow/actions, nav model builder, breadcrumb resolver, badge counts service).
- `ORDER_STATUS_CONFIG` has no tests; DispatcherDashboard consumes it.

## Approaches (overall)

| Approach | Description | Pros | Cons | Effort |
|---|---|---|---|---|
| A (recommended) | Scoped `.theme-panel` token override on `<html>` + new tokens in @theme + restyle shell/primitives + @fontsource fonts | Isolates store/auth, token-driven (65+ files untouched), incremental for R2-R7 | Duplicate token declarations; portal scoping needs html-level class | Medium |
| B | Global token swap | Simplest, smallest diff | Changes store + auth look/fonts unreviewed; hard to revert | Low |
| C | Per-component restyle with new classes | Max control | Touches 65+ files, conflicts with R2-R7 | High |

## Recommendation

Approach A. R1 deliverables: (1) tokens + `.theme-panel`, (2) fonts via @fontsource + workbox woff2 + theme-color, (3) sidebar/topbar/mobile drawer restyle with sections model + pure `buildNavSections`, (4) nav badges via head-count queries, (5) breadcrumb topbar, (6) Button/Badge/StatusBadge/Card/PageHeader restyle + single order-status color mapping, (7) tests per strict TDD, es/en locale keys.

## Risks / Open questions

- Nav mapping ambiguities (Incidencias, Historial y reportes, Usuarios y roles, Configuración x2) need product confirmation; many existing planilla routes have no home in the PDF grouping and must not become unreachable.
- Portals/modals escape a root-div scoped theme: class must live on html/body.
- Heading global rule (h1-h6 -> Fraunces) affects every view in the panel at once (weights 600/700 needed); check Fraunces weights actually loaded (font-black 5 uses, font-extrabold 5).
- PWA: fonts not in precache unless woff2 added; precache size limit 5MB; admin chunk split regex (`isAdminModule`) unaffected.
- Badge counts: extra Supabase queries on every shell mount; mitigate with head-only count + role/permission gating; realtime refresh optional.
- Contrast: lime #7ac84f on white/light backgrounds fails WCAG AA for text; use only on dark sidebar and as fills.
- Hardcoded Spanish strings in the shell vs i18n convention (es+en); decide whether R1 migrates nav labels to i18n (recommended for new strings only).
- DashboardView at /inicio is redesigned in R6; R1 should only restyle via tokens.
