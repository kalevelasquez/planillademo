# Web Order Approval Specification (F3)

## Purpose

Bandeja de pedidos web, aprobación con validación de stock, descuento y avisos al equipo.

## Requirements

### Requirement: Visibilidad de Pending web

Los pedidos `origin='web'` y `status='Pending'` MUST ser visibles para el equipo del tenant con permiso de Pedidos, incluidos vendedores con scope `own`. MUST NOT serlo para otros tenants. Tras aprobar, aplican las reglas normales de scope con `seller_id` = aprobador.

#### Scenario: Vendedor own ve Pending web
- GIVEN un vendedor con scope `own`
- WHEN abre la bandeja de pedidos web
- THEN ve las órdenes web Pending con seller NULL de su tenant

#### Scenario: Vendedor own no ve pedidos ajenos
- GIVEN una orden interna de otro vendedor
- WHEN el vendedor lista Pedidos
- THEN no la ve

#### Scenario: Cross-tenant
- GIVEN una orden web Pending del tenant B
- WHEN un vendedor del tenant A consulta
- THEN no la ve

### Requirement: Aprobación

El RPC de aprobación MUST exigir permiso de aprobar pedidos, bloquear stock con `FOR UPDATE`, verificar stock suficiente, pasar la orden a `Approved` y asignar `seller_id=auth.uid()`. MUST rechazar si no hay stock suficiente, sin cambios parciales.

#### Scenario: Aprobación exitosa
- GIVEN orden web Pending con stock suficiente
- WHEN un vendedor autorizado aprueba
- THEN status `Approved` y `seller_id` es el aprobador

#### Scenario: Stock insuficiente
- GIVEN stock menor a la cantidad pedida
- WHEN se intenta aprobar
- THEN error, la orden sigue `Pending` y el stock no cambia

#### Scenario: Aprobaciones concurrentes
- GIVEN dos aprobaciones simultáneas con stock para una sola
- WHEN ambas ejecutan
- THEN solo una tiene éxito y el stock nunca queda negativo

#### Scenario: Doble aprobación
- GIVEN una orden ya `Approved`
- WHEN se aprueba otra vez
- THEN se rechaza y no se descuenta de nuevo

#### Scenario: Sin permiso
- GIVEN un usuario sin permiso de aprobar o un cliente de tienda
- WHEN llama el RPC
- THEN se rechaza

### Requirement: Descuento de stock en Pending→Approved

El trigger de stock MUST descontar al pasar `Pending→Approved`, y no duplicar descuentos de otras transiciones existentes.

#### Scenario: Descuento al aprobar
- GIVEN stock 10 y orden de 3
- WHEN pasa a Approved
- THEN el stock queda en 7

#### Scenario: Transición existente sin cambios
- GIVEN un flujo interno existente de cambio de estado
- WHEN se ejecuta
- THEN el descuento se comporta igual que antes

### Requirement: Rechazo / cancelación de pedido web

El equipo MUST poder rechazar una orden web Pending sin tocar stock; el cliente SHOULD ver el estado actualizado.

#### Scenario: Rechazar
- GIVEN orden web Pending
- WHEN un usuario autorizado la rechaza
- THEN pasa a estado rechazado/cancelado y el stock no cambia

### Requirement: Notificaciones al equipo

Al crearse una orden web, el sistema MUST insertar en `notificaciones` (tipo `pedido_web`) para los usuarios del tenant con permiso sobre Pedidos, y MUST NOT notificar a otros tenants. `NotificationBell` MUST enrutar el tipo `pedido_web` a la bandeja de pedidos web.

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
- THEN navega a la bandeja de pedidos web; otros tipos mantienen su ruta actual

## Batch E: pedidos de WhatsApp en la bandeja (delta)

### Requirement: [WOA-E1] Chip de canal

La bandeja y la lista de pedidos MUST mostrar el chip "WhatsApp" en pedidos con `channel='whatsapp'`; los de `channel='tienda'` MUST mostrar el chip web existente. `list_pending_web_orders` MUST devolver `channel`.

#### Scenario: Chip WhatsApp
- GIVEN un Pending web con `channel='whatsapp'`
- WHEN el staff abre la bandeja o la lista
- THEN ve el chip "WhatsApp"

#### Scenario: Chip web
- GIVEN un Pending web con `channel='tienda'`
- WHEN lo ve
- THEN muestra el chip web actual

### Requirement: [WOA-E2] Aviso de confirmar con el cliente

En pedidos de WhatsApp de cliente invitado (cliente con `source='whatsapp'`), la UI de aprobación MUST mostrar "Confirmá con el cliente por WhatsApp antes de aprobar". El aviso es solo informativo y MUST NOT bloquear la aprobación.

#### Scenario: Aviso en invitado
- GIVEN un Pending de WhatsApp de un invitado
- WHEN el staff abre el detalle o el flujo de aprobar
- THEN ve el texto de confirmación

#### Scenario: Sin aviso en otros
- GIVEN un Pending de `channel='tienda'` o de WhatsApp con cuenta
- WHEN lo abre
- THEN no ve el aviso

#### Scenario: No bloquea
- GIVEN el aviso visible
- WHEN un autorizado aprueba
- THEN la aprobación procede con las reglas normales

### Requirement: [WOA-E3] Aprobar, rechazar y bloqueo idénticos a D1/D2

Los pedidos de WhatsApp MUST aprobarse, rechazarse y bloquearse exactamente como los demás web: mismo RPC, permisos, validación de stock con `FOR UPDATE`, descuento al pasar Pending→Approved, rechazo sin tocar stock, motivo de rechazo y guard de bloqueo de pedidos web Pending. Los guards, el trigger de stock, la policy y las autoverificaciones MUST seguir comparando `origin='web'` sin cambios.

#### Scenario: Aprobar WhatsApp
- GIVEN un Pending de WhatsApp con stock suficiente
- WHEN un autorizado aprueba
- THEN Approved, `seller_id` = aprobador y stock descontado

#### Scenario: Stock insuficiente al aprobar
- GIVEN stock insuficiente al momento de aprobar
- WHEN se aprueba
- THEN error y sigue Pending

#### Scenario: Rechazar WhatsApp
- GIVEN un Pending de WhatsApp
- WHEN se rechaza con motivo
- THEN estado rechazado, motivo guardado y stock sin cambios

#### Scenario: Edición bloqueada
- GIVEN un Pending web de WhatsApp
- WHEN se intenta editar o borrar por rol API
- THEN el guard lo rechaza como a cualquier Pending web

#### Scenario: Visibilidad own
- GIVEN un vendedor con scope `own`
- WHEN abre la bandeja
- THEN ve los Pending de WhatsApp con seller NULL de su tenant y no los de otro tenant
