# Delta for Admin Shell Navigation

## MODIFIED Requirements

### Requirement: Nav coverage (no route lost)

Every route reachable from the navigation before this change MUST remain reachable from the nav model for the same users (same gating). Flow routes not in the nav today (`/pedidos/:id`, `/catalogo`, `/resumen-pedido`, `/perfil`) MUST remain reachable exactly as today. `/pedidos/web` is no longer a screen: it MUST redirect to `/pedidos`.
(Previously: `/pedidos/web` was listed as a flow route that remains reachable as its own screen.)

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

## ADDED Requirements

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
