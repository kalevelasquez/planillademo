# Delta for Web Order Approval

## MODIFIED Requirements

### Requirement: Visibilidad de Pending web

Los pedidos `origin='web'` y `status='Pending'` MUST ser visibles para el equipo del tenant con permiso de Pedidos, incluidos vendedores con scope `own`, en la pestaña Por aprobar de `/pedidos`. MUST NOT serlo para otros tenants. Tras aprobar, aplican las reglas normales de scope con `seller_id` = aprobador.
(Previously: visibility was described for the separate web-orders inbox.)

#### Scenario: Vendedor own ve Pending web
- GIVEN un vendedor con scope `own`
- WHEN abre la pestaña Por aprobar
- THEN ve las órdenes web Pending con seller NULL de su tenant

#### Scenario: Vendedor own no ve pedidos ajenos
- GIVEN una orden interna de otro vendedor
- WHEN el vendedor lista Pedidos
- THEN no la ve

#### Scenario: Cross-tenant
- GIVEN una orden web Pending del tenant B
- WHEN un vendedor del tenant A consulta
- THEN no la ve

### Requirement: Notificaciones al equipo

Al crearse una orden web, el sistema MUST insertar en `notificaciones` (tipo `pedido_web`) para los usuarios del tenant con permiso sobre Pedidos, y MUST NOT notificar a otros tenants. `NotificationBell` MUST enrutar el tipo `pedido_web` a `/pedidos` con la pestaña Por aprobar activa.
(Previously: routed to the web-orders inbox `/pedidos/web`.)

#### Scenario: Fan-out
- GIVEN 3 usuarios con permiso y 1 sin permiso en el tenant
- WHEN un cliente crea un pedido web
- THEN se crean 3 notificaciones `pedido_web`

#### Scenario: Aislamiento de tenant
- GIVEN usuarios en el tenant B
- WHEN se crea un pedido en el tenant A
- THEN B no recibe notificaciones

#### Scenario: Navegación de la campana
- GIVEN una notificación `pedido_web`
- WHEN el usuario la abre
- THEN navega a `/pedidos` con Por aprobar activa; otros tipos mantienen su ruta actual

## ADDED Requirements

### Requirement: Bandeja integrada en Pedidos

La bandeja separada MUST dejar de existir: aprobar y rechazar pedidos web (con `useWebOrderDecision`, motivo obligatorio al rechazar y detalle de error de stock) MUST ocurrir desde Por aprobar de `/pedidos`, gateado por `canApprove`. El pedido Pending interno legacy (`origin='interno'`) MUST NOT ser aprobable desde la UI.

#### Scenario: Aprobar desde la pestaña
- GIVEN un Pending web y canApprove
- WHEN se aprueba desde su menú
- THEN pasa a Approved y sale de Por aprobar

#### Scenario: Rechazo exige motivo
- GIVEN el flujo de rechazar
- WHEN el motivo está vacío
- THEN no se envía

#### Scenario: Pending interno
- GIVEN un Pending `origin='interno'`
- WHEN se abre su menú
- THEN Aprobar está deshabilitado con explicación y no se llama al RPC

### Requirement: Aprobación masiva

El equipo con `canApprove` MUST poder aprobar varios Pending web en secuencia, del más antiguo al más reciente, un RPC por pedido, con éxito parcial permitido y resumen por pedido (ver `admin-orders-list`). El servidor MUST seguir validando stock por pedido.

#### Scenario: Lote compartido
- GIVEN dos pedidos del mismo lote con stock para uno
- WHEN se aprueban en bloque
- THEN el más antiguo se aprueba, el otro falla y el stock no queda negativo
