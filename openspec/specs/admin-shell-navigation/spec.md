# Admin Shell Navigation Specification

Sidebar, topbar, breadcrumb, mobile navigation and badges for the admin panel (MainLayout, Navbar, UserMenu).

## Requirements

### Requirement: Pure nav model `buildNavSections(perms, roles)`

The system MUST expose a pure function `buildNavSections(perms, roles)` (src/ui/layout/navSections.ts) returning ordered sections `{ titleKey?, items[] }`. Items carry route, i18n label key, icon, optional `badgeKey` and optional `children`. Desktop sidebar, mobile bottom nav and mobile drawer MUST all derive from this single model. Existing per-item gating (`canView(resource)` and planilla role checks) MUST be preserved unchanged.

Structure (validated against AdminApp):
- Top (no title): Inicio `/inicio`.
- OPERACIÓN: Pedidos `/pedidos`, Despacho `/despacho`, Productos `/inventario`, Clientes `/clientes`.
- PLANILLA: Empleados `/planilla/empleados`; Incidencias (toggle only, no route) with children horas-extras, viaticos, incapacidades, anticipos, descuentos, vacaciones, permisos-empleados, bonificaciones, otros-ingresos; Historial y reportes `/planilla/historial` with children `/planilla` (quincenas), calculo, exportaciones, reportes, `/administrar/reportes` (BI), asistente.
- ADMINISTRACIÓN: Usuarios y roles `/administrar/usuarios` with children `/equipo`, `/administrar/roles`, `/planilla/permisos`; Auditoría `/administrar/auditoria`; Configuración `/configuracion` with children `/planilla/configuracion`, go-live, `/administrar/monitoreo`, `/design-system` (DEV builds only).

#### Scenario: Full-permission user sees all sections in order

- GIVEN a user with every permission and planilla role
- WHEN `buildNavSections` runs
- THEN sections are Inicio, OPERACIÓN, PLANILLA, ADMINISTRACIÓN in that order with the items above

#### Scenario: Item hidden without permission

- GIVEN a user lacking `canView('despacho')`
- WHEN `buildNavSections` runs
- THEN no item targeting `/despacho` is present

#### Scenario: Parent shown if any child visible

- GIVEN a user who can view only `/administrar/monitoreo` among Configuración's children and not `/configuracion`
- WHEN `buildNavSections` runs
- THEN Configuración appears (toggle) containing only the visible children

#### Scenario: Parent hidden when no child visible

- GIVEN a user with no access to any Incidencias child
- WHEN `buildNavSections` runs
- THEN Incidencias is absent

#### Scenario: Empty section omitted

- GIVEN a user with no visible items in a section
- WHEN `buildNavSections` runs
- THEN that section (and its title) is absent

#### Scenario: Pure function

- GIVEN identical `perms` and `roles` inputs
- WHEN `buildNavSections` is called twice
- THEN results are deeply equal and inputs are not mutated

### Requirement: Nav coverage (no route lost)

Every route reachable from the navigation before this change MUST remain reachable from the nav model for the same users (same gating). Flow routes not in the nav today (`/pedidos/:id`, `/catalogo`, `/resumen-pedido`, `/perfil`) MUST remain reachable exactly as today. `/pedidos/web` is no longer a screen: it MUST redirect to `/pedidos`.

#### Scenario: Previously reachable routes still reachable

- GIVEN the list of nav-reachable routes before the change (Inicio, Pedidos, Clientes, Productos, Despacho, Empleados, Quincenas, all incidence routes, Cálculo, Exportaciones, Reportes planilla, Historial, Asistente, Config. de planilla, Go-Live, Matriz de permisos, Usuarios, Roles, Auditoría, Estado del sistema, Reportes BI, Configuración, UI Kit in DEV)
- WHEN `buildNavSections` runs for a user permitted for each
- THEN each route appears as an item or child in the output

#### Scenario: Incapacidades included

- GIVEN a user permitted to view incapacidades
- WHEN `buildNavSections` runs
- THEN `/planilla/incapacidades` appears under Incidencias

#### Scenario: Design-system only in DEV

- GIVEN a production build
- WHEN `buildNavSections` runs
- THEN `/design-system` is absent

### Requirement: `/equipo` menu entry only

`/equipo` MUST appear as a child of Usuarios y roles for users who can view `usuarios`. R1 MUST NOT add or change any route guard; direct URL access to `/equipo` behaves exactly as before this change.

#### Scenario: Shown to users who can view usuarios

- GIVEN a user with `canView('usuarios')`
- WHEN `buildNavSections` runs
- THEN `/equipo` is a child of Usuarios y roles

#### Scenario: Hidden otherwise

- GIVEN a user without `canView('usuarios')`
- WHEN `buildNavSections` runs
- THEN `/equipo` is absent from the nav output

#### Scenario: Route guard unchanged

- GIVEN any user navigating directly to `/equipo`
- WHEN the router resolves it
- THEN behavior is identical to before this change

### Requirement: Sidebar presentation

The desktop sidebar MUST use the sidebar dark-green background, show a fixed brand ("T" mark on lime square + "Teknergy" in Fraunces), uppercase small section titles, lime active-item indicator, collapsible sub-items (a child route being active MUST expand its parent), and a footer link "Tienda en línea" (existing VisitStoreLink behavior).

#### Scenario: Active child expands parent

- GIVEN the current route is `/planilla/vacaciones`
- WHEN the sidebar renders
- THEN Incidencias is expanded and Vacaciones is marked active

#### Scenario: Toggle-only parent

- GIVEN the Incidencias item
- WHEN the user clicks it
- THEN it expands/collapses and no navigation occurs

#### Scenario: Footer link present

- GIVEN the sidebar renders
- WHEN inspected
- THEN a "Tienda en línea" link to the store is shown at the bottom

### Requirement: i18n labels

All nav labels, section titles and new shell strings MUST come from i18n keys with both `es` and `en` entries in `public/locales`.

#### Scenario: Keys present in both locales

- GIVEN every `labelKey`/`titleKey` emitted by `buildNavSections` plus the breadcrumb root key
- WHEN resolved against es and en locale files
- THEN none is missing

#### Scenario: Language switch

- GIVEN the language is set to `en`
- WHEN the sidebar renders
- THEN labels are shown in English

### Requirement: Topbar breadcrumb

The topbar MUST show a breadcrumb `Teknergy / <Pantalla>` (root label from i18n) with NotificationBell and UserMenu retained. A pure resolver MUST derive `<Pantalla>` from the pathname, extending `resolveViewTitle` with prefix fallbacks so routes currently resolving to `''` (planilla subroutes, config subroutes, `/equipo`, `/administrar/roles/:roleName`) get a title. `/pedidos/:id` resolves to the order-detail title; `/perfil` to its title.

#### Scenario: Known route

- GIVEN pathname `/despacho`
- WHEN the resolver runs
- THEN it returns the Despacho title

#### Scenario: Nested route via prefix fallback

- GIVEN pathname `/administrar/roles/Admin`
- WHEN the resolver runs
- THEN it returns the roles title (non-empty)

#### Scenario: Previously empty titles resolved

- GIVEN `/equipo` and `/planilla/vacaciones`
- WHEN the resolver runs
- THEN each returns a non-empty title

#### Scenario: Unknown route

- GIVEN an unmatched pathname
- WHEN the resolver runs
- THEN the breadcrumb shows only the root "Teknergy" without a crash

#### Scenario: Existing viewTitle expectations

- GIVEN the existing `viewTitle.test.ts` cases
- WHEN they run
- THEN previously valid results are unchanged

### Requirement: Mobile navigation uses the same model

The mobile bottom nav and drawer MUST be restyled and built from `buildNavSections`; the bottom-nav + drawer pattern is retained.

#### Scenario: Drawer parity

- GIVEN a user on mobile
- WHEN the drawer opens
- THEN it lists the same visible sections/items as the desktop sidebar

#### Scenario: Gating parity

- GIVEN a user lacking permission for an item
- WHEN bottom nav or drawer render
- THEN the item is absent in both

### Requirement: Nav badges

`orderService.countByStatus(tenantId, status)` MUST perform a head-only exact count (`select('id', { count: 'exact', head: true })`) filtered by `tenant_id` and `status`, returning a number. `useNavBadges` MUST provide: Pedidos badge = count of `ORDER_STATUS.PENDING`; Despacho badge = count of `ORDER_STATUS.APPROVED` plus count of `ORDER_STATUS.IN_PREPARATION`; each fetched only if the user can view that resource. A zero count MUST render no badge. Any error MUST degrade silently (no badge, no thrown error, no UI crash). Badges render in the lime accent on the dark sidebar.

#### Scenario: Count service filters

- GIVEN `countByStatus('t1', 'Pending')`
- WHEN executed against a mocked client
- THEN it queries `orders` with head-only exact count, `eq('tenant_id','t1')` and `eq('status','Pending')` and returns the count

#### Scenario: Tenant isolation

- GIVEN two tenants with different pending counts
- WHEN each tenant's user loads the shell
- THEN each sees only their tenant's count

#### Scenario: Pedidos badge

- GIVEN 5 Pending orders and the user can view `pedidos`
- WHEN the sidebar renders
- THEN Pedidos shows badge `5`

#### Scenario: Despacho badge

- GIVEN 9 Approved and 2 In Preparation orders and the user can view `despacho`
- WHEN the sidebar renders
- THEN Despacho shows badge `11`

#### Scenario: Only one status present

- GIVEN 0 Approved and 3 In Preparation orders
- WHEN the sidebar renders
- THEN Despacho shows badge `3`

#### Scenario: Zero hides badge

- GIVEN count is 0
- WHEN the sidebar renders
- THEN no badge is displayed

#### Scenario: No permission, no query

- GIVEN a user who cannot view `despacho`
- WHEN `useNavBadges` runs
- THEN no Approved or In Preparation count query is issued and no Despacho badge exists

#### Scenario: Failure degrades silently

- GIVEN `countByStatus` rejects or returns `{ error }`
- WHEN `useNavBadges` runs
- THEN no badge is shown, no error propagates, and the sidebar renders normally

### Requirement: Legacy `/pedidos/web` redirect

Navigating to `/pedidos/web` MUST redirect to `/pedidos` with the Por aprobar tab active. Breadcrumb for `/pedidos` MUST be "Teknergy / Pedidos"; no "Pedidos web" title MUST remain.

#### Scenario: Old bookmark

- GIVEN a user opens `/pedidos/web`
- WHEN the router resolves
- THEN they land on `/pedidos` with Por aprobar active

#### Scenario: Breadcrumb

- GIVEN pathname `/pedidos`
- WHEN the resolver runs
- THEN it returns the Pedidos title
