# Delta for Web Order Approval

Written against the text produced by `rediseno-r2-pedidos` (archive R2 first). Only seller and approver-visibility behavior changes; Notificaciones and other R2 additions are untouched.

## MODIFIED Requirements

### Requirement: Visibilidad de Pending web

Los pedidos `origin='web'` y `status='Pending'` MUST ser visibles en Por aprobar de `/pedidos` para el equipo del tenant con permiso de Pedidos: con scope `own`, los de seller NULL o, si tienen permiso de aprobar, también los ya asignados a cualquier vendedor; un vendedor `own` sin permiso de aprobar solo ve seller NULL o los asignados a sí mismo. MUST NOT serlo para otros tenants. Tras aprobar, aplican las reglas normales de scope.
(Previously: only seller NULL web Pending were visible to `own` users.)

#### Scenario: Vendedor own ve Pending web
- GIVEN un vendedor `own` sin aprobar
- WHEN abre Por aprobar
- THEN ve los web Pending con seller NULL y los asignados a él

#### Scenario: Aprobador ve asignados
- GIVEN un web Pending asignado a otro vendedor y un usuario con permiso de aprobar
- WHEN abre Por aprobar
- THEN lo ve

#### Scenario: Otro vendedor no ve asignado ajeno
- GIVEN un web Pending asignado al vendedor A
- WHEN el vendedor `own` B (sin aprobar) lista
- THEN no lo ve

#### Scenario: Vendedor own no ve pedidos ajenos
- GIVEN una orden interna de otro vendedor
- WHEN el vendedor lista Pedidos
- THEN no la ve

#### Scenario: Cross-tenant
- GIVEN una orden web Pending del tenant B
- WHEN un usuario del tenant A consulta
- THEN no la ve

### Requirement: Aprobación

El RPC de aprobación MUST exigir permiso de aprobar pedidos, bloquear stock con `FOR UPDATE`, verificar stock suficiente, pasar la orden a `Approved` y fijar `seller_id = COALESCE(seller_id, auth.uid())`: conserva el vendedor asignado y, si es NULL, usa al aprobador. MUST descontar stock exactamente una vez y rechazar sin stock suficiente, sin cambios parciales.
(Previously: `seller_id` was always overwritten with `auth.uid()`.)

#### Scenario: Aprobación exitosa sin asignar
- GIVEN orden web Pending con seller NULL y stock suficiente
- WHEN un autorizado aprueba
- THEN Approved y `seller_id` es el aprobador

#### Scenario: Aprobación conserva vendedor
- GIVEN orden web Pending asignada al vendedor V
- WHEN otro autorizado aprueba
- THEN Approved, `seller_id` sigue siendo V y el stock se descuenta una sola vez

#### Scenario: Stock insuficiente
- GIVEN stock menor a la cantidad pedida
- WHEN se intenta aprobar
- THEN error, sigue `Pending`, stock y `seller_id` sin cambios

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
