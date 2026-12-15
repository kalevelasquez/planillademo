## Exploration: rediseno-r3b-despacho-servidor (mitad servidor/BD del rediseno de Despacho)

### Current State

**Escritores de `orders.status` / `handled_by` / `shipped_at` / `delivered_at` en el front (todos UPDATE directo por PostgREST):**

| Escritor | Archivo:linea | Efecto | Usado por |
|---|---|---|---|
| `startPreparation(orderId, userId)` | src/services/orderService.ts:786-800 | Approved -> In Preparation, `handled_by = userId` (SIEMPRE sobrescribe al asignado), `shipped_at = now()` (reloj del cliente). 0 filas -> `DispatchStaleError` | useDispatchActions.ts:53 (tablero/panel), OrderDetailView.tsx:404 (via useDispatchActions), **OrderListView.tsx:169-171 (lista Pedidos, sin manejo de DispatchStaleError: muestra err.message)** |
| `completeDelivery(orderId)` | orderService.ts:803-816 | In Preparation -> Delivered, `delivered_at = now()` (cliente). 0 filas -> stale | useDispatchActions.ts:59, OrderDetailView.tsx:425 |
| `cancelOrder(orderId)` | orderService.ts:818-827 | status = Cancelled SIN guard de estado | useOrderActions.ts:273 (`handleCancelOrder` de Pedidos/Detalle: cualquier estado) |
| `cancelDispatchOrder(orderId)` | orderService.ts:834-846 | Cancelled solo si Approved/In Preparation; 0 filas -> stale | useDispatchActions.ts:65, OrderDetailView.tsx:523 |
| `upsertDraft` | orderService.ts:507-539 | INSERT Draft (`origin='interno'`) / UPDATE cabecera (no toca status) | wizard de pedido |
| `updateOrder` | orderService.ts:593-602 | UPDATE cabecera/montos (no status) | detalle |
| `deleteOrder` | orderService.ts:848-855 | DELETE | detalle/lista |
| `handled_by` | SOLO `startPreparation` escribe `handled_by`. La lectura: DISPATCH_SELECT (join `dispatcher:user_profiles!orders_handled_by_fkey`), filtro `applyOrderFilters` (orderSearch.ts:41-42). **No existe accion "asignar despachador"** |

**Escritores en servidor (DEFINER, ya blindados):** `approve_web_order` / `reject_web_order` (20261215090000, `seller_id = COALESCE(seller_id, v_uid)` desde 20261224090000), `assign_order_seller` (R2b), `confirm_order_atomic` (20260320150000 / lock 20260625000000: Draft -> Approved), `store_create_order` (INSERT web Pending). No hay RPC para Preparar / Entregar / Cancelar / asignar despachador.

**Esquema:** `orders.handled_by uuid REFERENCES user_profiles(id)`, `shipped_at`, `delivered_at` (20260305161843). `user_profiles.role` es `text[]` (usar `role && ARRAY[...]`, como `assign_order_seller`, `is_active` con `coalesce(is_active,true)`).

**Triggers sobre orders** (todos relevantes para una RPC de transicion):
- `aa_guard_pedido_web_orders` BEFORE INS/UPD/DEL (20261215100000): bloquea (WA005) cualquier UPDATE a un web Pending salvo funcion DEFINER (current_user no API) + `set_config('teknergy.web_order_op', id::text, true)`. Despacho solo opera Approved / In Preparation, asi que no choca, PERO `cancelOrder` generico sobre un web Pending ya falla hoy con WA005 (por diseno: se usa reject_web_order).
- `on_order_cancelled` AFTER UPDATE OF status (20260311030000, DEFINER): si NEW=Cancelled y OLD IN (Approved, In Preparation, Delivered) suma `order_items.quantity` a `products.available_quantity`. **La restitucion de stock YA existe y cubre las 3 transiciones de cancelacion de Despacho; una RPC NO debe tocar products.** Cancelled -> Cancelled no restituye dos veces (OLD no esta en la lista).
- `on_order_approved` (`deduct_inventory_on_approval`): Draft/web-Pending -> Approved descuenta; In Preparation / Delivered no mueven stock.
- `trg_orders_compute_total`, `tr_audit_orders` AFTER INS/UPD/DEL (`fn_capture_audit` -> `audit_log`, inmutable): cada UPDATE de status ya queda auditado automaticamente (quien = auth.uid() del JWT; dentro de DEFINER `auth.uid()` sigue siendo el caller porque lee el claim).
- `trg_notificar_pedido_web` solo AFTER INSERT web. No hay notificaciones en preparar/entregar.
- Realtime: `orders` en `supabase_realtime`, REPLICA IDENTITY FULL (20260320180000). Canal de Despacho (DispatcherDashboard.tsx:127-145) escucha SOLO `UPDATE status=eq.Cancelled`.
- CHECK `orders_seller_required_chk` (20261208090000:166-169): `seller_id IS NOT NULL OR (origin='web' AND status IN ('Pending','Cancelled'))`. **Despacho solo toca Approved/In Prep/Delivered, donde seller_id ya es NOT NULL; una RPC de cancelar desde Despacho no puede violarlo.** Peligro solo para FIXTURES (ver riesgos).

**Modelo de permisos (verificado en codigo):**
- `has_permission(resource, action)` (20260318000000:59-94): DEFINER, acciones validas `view|create|edit|delete|export|approve`, lee `permission_matrix` por `get_auth_tenant_id()` + `get_auth_roles()`. Hay tambien `get_permission_scope` / `check_access` (scope all/team/own).
- Seed del recurso `despacho` (20260319120000:310-343, repetido en 20260716120100): admin y supervisor = todo true/all; **despachador = view, create, edit, export, approve = true; delete = false**. Pero la semilla usa `ON CONFLICT DO NOTHING` en supervisor/despachador: filas existentes de tenants pueden diferir (no verificable sin acceso a la BD de prod).
- Resource `pedidos` para despachador: view all, edit/delete scope own, can_edit=false, can_approve=false. Admin/supervisor: todo true.
- **RLS de UPDATE sobre orders hoy (policies PERMISSIVE se suman con OR):** `orders_update_v5` (20260317085921:31-46; rol admin|supervisor|despachador **o** `seller_id = auth.uid()`; WITH CHECK igual; NO restringe columnas ni estados) + `orders_update` (20260318000000:139; `check_access('pedidos','edit', seller_id)`). 20260318 no dropea v5 (solo `orders_access_v3`), por lo tanto ambas conviven. Consecuencia: **cualquier despachador puede hoy hacer UPDATE de cualquier columna/estado de cualquier pedido del tenant, y un vendedor puede cambiar el status de SUS pedidos** (p. ej. marcar Delivered). El gating del front (`despacho.can_view` para iniciar/entregar; roles admin|supervisor para cancelar, DispatcherDashboard.tsx:97-98 y `useOrderApproval` -> useCanApproveOrders.ts:28) es solo UI.
- `despacho.can_view` como gate de escritura es debil (view != edit). `getUserRoles(profile).some(admin|supervisor)` para cancelar no mira `permission_matrix`.
- Candidatos a despachador en el front: `isDispatcherCandidate` (src/ui/features/dispatch/dispatcherCandidates.ts) = activo y roles ∩ {despachador, admin, supervisor}; `useDispatcherOptions(tenantId)` (usado en DispatcherDashboard.tsx:60). RLS de `user_profiles` select: `user_profiles_select_policy_v3` (20261127090000).

**Precedente R2b (`assign_order_seller`)** que hay que espejar: DEFINER, `SET search_path = public, pg_temp`, `#variable_conflict use_column`, `assert_internal_user()` + `has_permission(...)` (42501), 1..100 ids (22023), validacion del destino una vez (WA006), `FOR UPDATE ORDER BY id` antes de leer estado, sub-bloque `EXCEPTION WHEN OTHERS` por pedido, resultado `jsonb [{id, ok, code, order_number}]`, GRANT solo `authenticated` (REVOKE PUBLIC/anon/service_role), `lock_timeout 3s`, autoverificacion A (catalogo: regex sobre `prosrc`, privilegios via `aclexplode`) y B (fixtures con JWT simulados `request.jwt.claims` + `SET LOCAL ROLE`, centinela `ZZ001`, se omite con NOTICE solo si no se puede escribir en `auth.users`), rollback en `supabase/rollback/<ts>.down.sql`. Ultima migracion: `20261224090000_asignar_vendedor_pedidos.sql` -> la siguiente debe ser > 20261224090000 (p. ej. 20261225090000).

**Codigos ya en uso:** 42501, 22023, WA001 (estado invalido), WA002 (stock), WA004 (no existe/ajeno), WA005 (guard web Pending), WA006 (vendedor invalido). Para despachador invalido hay que reutilizar WA006 o crear uno nuevo (p. ej. WA007) y definir el mapeo `DispatchStaleError` <-> WA001.

### Affected Areas
- `supabase/migrations/<nueva>_despacho_rpcs.sql` + `supabase/rollback/<nueva>.down.sql` — RPCs y autoverificacion.
- `src/services/orderService.ts` (786-846) — `startPreparation`, `completeDelivery`, `cancelDispatchOrder` pasan a `supabase.rpc(...)` mapeando WA001 -> `DispatchStaleError`; nuevo `assignDispatcher`. `cancelOrder` (818) se queda para Pedidos/Detalle.
- `src/ui/features/orders/OrderListView.tsx:169-171` — tercer llamador de `startPreparation`; hoy muestra `err.message` crudo: debe tratar stale/permiso igual que el tablero.
- `src/ui/features/orders/OrderDetailView.tsx:404,425,523` — consumen `useDispatchActions` (siguen igual si se conserva la API del servicio).
- `src/ui/features/dispatch/useDispatchActions.ts`, `DispatcherDashboard.tsx` (onStale, canCancel/canDispatch, realtime), `panel/*` (selector de despachador, usa `dispatcherOptions`/`dispatcherCandidates.ts`), `useDispatchSelectedOrder.ts` y `getDispatchOrder` (S2), `dispatchParams.ts`/toolbar (S4), `dispatchColumns.ts`.
- `openspec/specs/admin-dispatch-board/spec.md` — requisitos nuevos/modificados (asignar despachador, transiciones en servidor, codigos de error).
- `src/services/orderService.dispatch.test.ts` — tests existentes asumen `.update(...)`; hay que reescribirlos para `rpc`.
- `OrderDTO.handled_by` ya existe (orderService.ts:58) — sin cambios de tipo.

### Gap analysis (R3a diferido a R3b)
| # | Item | Naturaleza |
|---|---|---|
| 1 | RPC asignar/cambiar despachador desde el panel | **Servidor** + front (selector en panel) |
| 2 | Transiciones iniciar/entregar/cancelar en servidor (guard de estado, permiso, `shipped_at/delivered_at` con `now()` del servidor, `handled_by = COALESCE(handled_by, caller)`) | **Servidor** + front (rpc) |
| 3 | Endurecer UPDATE (cualquier despachador/vendedor puede cambiar status) | **Servidor** (opcional, riesgo medio) |
| 4 | S2 deep link `/despacho?pedido=` abre Draft/Pending | **Solo front**: `getDispatchOrder` agrega `.in('status', ['Approved','In Preparation','Delivered','Cancelled'])` (una linea) y test. No requiere BD |
| 5 | S3 handler realtime sin guard de tenant | **Solo front** (comparar `payload.new.tenant_id` con tenantId; el canal podria filtrar `tenant_id=eq.` ademas de status; Supabase solo permite UN filtro por suscripcion, asi que es guard en handler). RLS ya protege |
| 6 | S4 rango de fechas invertido (desde > hasta) | **Solo front** (validacion en toolbar/dispatchParams) |
| 7 | S5 mantener panel durante recarga al cambiar filtro | **Solo front** (`useDispatchSelectedOrder`) |
| 8 | `onStale` refetch para respuestas stale de otro usuario | **Front**; con RPC el stale llega como WA001 y hay que mapearlo en un solo lugar (hoy solo start/deliver lo hacen; cancel ya usa `DispatchStaleError` pero OrderDetailView no pasa `onStale`) |
| 9 | Realtime para estados distintos de Cancelled (D8) | **Front** (+ posible cambio de filtro de canal; ya hay REPLICA IDENTITY FULL). Puede quedar fuera |

### Approaches

1. **Solo RPCs (aditivo, sin endurecer RLS)** — `assign_order_dispatcher`, `start_order_preparation`, `confirm_order_delivery`, `cancel_dispatch_order` (DEFINER, espejo de R2b); el front deja de hacer UPDATE directo en Despacho. No se tocan policies ni triggers de orders.
   - Pros: cero riesgo de romper otras pantallas; reversible con un `.down.sql`; guard de estado + permiso + timestamps de servidor + atomicidad; mismo patron probado en R2b.
   - Cons: el UPDATE directo sigue disponible por API (un despachador/vendedor con la anon key + JWT puede saltarse la RPC y cambiar status); la "garantia" es solo para el camino de la UI.
   - Effort: Medium.

2. **RPCs + trigger guard de columnas de despacho (recomendado como opcion fuerte)** — igual que (1) mas un `BEFORE UPDATE OF status, handled_by, shipped_at, delivered_at` que, cuando el actor es un rol API (`current_user IN anon/authenticated/service_role/authenticator`, mismo criterio que `fn_guard_pedido_web_pending`), rechace cambios en esas columnas salvo marca transaccional `teknergy.dispatch_op = id` fijada por las RPC DEFINER. No toca policies. Se debe incluir una allowlist de transiciones que el resto del sistema SI hace por UPDATE directo: `cancelOrder` generico (Draft/Pending-interno/Approved/In Prep/Delivered -> Cancelled, useOrderActions.ts:273) y, si no se migra, `confirm` (DEFINER, no lo afecta).
   - Pros: cierra el bypass sin reescribir RLS; mismo mecanismo que WA005 (ya entendido y probado); policies `orders_update_v5`/`orders_update` quedan intactas.
   - Cons: mas superficie (trigger sobre una tabla caliente, orden alfabetico `aa_*`/`ab_*` vs `aa_guard_pedido_web_orders`), hay que enumerar bien las transiciones legitimas del front (cancelOrder generico, upsertDraft con INSERT de Draft) o se rompe Pedidos; autoverificacion mas larga; si un tenant tiene datos raros el trigger no los toca (solo actua en UPDATE).
   - Effort: High.

3. **RPCs + endurecer policy UPDATE (cambiar `orders_update_v5`)** — restringir por rol/estado en RLS.
   - Pros: sin trigger nuevo.
   - Cons: RLS no puede limitar columnas, solo filas; hoy el UPDATE legitimo de `updateOrder`/`upsertDraft`/`cancelOrder` por vendedor/admin pasa por esas mismas policies, asi que cualquier restriccion de status rompe esas pantallas; dos policies PERMISSIVE conviven (v5 + `orders_update`), hay que dropear/recrear ambas; riesgo alto en prod. **No recomendado.**
   - Effort: High, riesgo alto.

### Recommendation
Hacer **(1) en R3b** (RPCs; 4 funciones, o 3 + asignar), con los items solo-front (S2/S3/S4/S5/onStale) como tareas frontend del mismo cambio, y **dejar el trigger guard (2) como decision explicita del usuario** (ver P4): si no se hace, documentar que el bypass directo por API sigue abierto (ya es asi hoy y para el resto del sistema). Mantener `cancelOrder` generico sin tocar. Gates propuestos en servidor: iniciar/entregar = `has_permission('despacho','edit')`; asignar despachador = `has_permission('despacho','approve')` (R2b usa `pedidos.approve`; para despacho el seed da approve=true tambien al despachador, ver P2); cancelar = `has_permission('despacho','delete')` (true solo admin/supervisor en el seed, coincide con el gate de UI). Mapear: no autorizado 42501, estado no valido WA001 (-> `DispatchStaleError`), pedido ajeno/inexistente WA004, despachador invalido WA006 reutilizado (o nuevo codigo).

Diseno de cada RPC (propuesta):
- `start_order_preparation(p_order_id uuid) RETURNS jsonb|text`: tenant por `assert_internal_user()`, `FOR UPDATE`, exige Approved, `handled_by = COALESCE(handled_by, auth.uid())` (corrige el pisado del asignado), `shipped_at = now()`.
- `confirm_order_delivery(p_order_id)`: exige In Preparation, `delivered_at = now()`.
- `cancel_dispatch_order(p_order_id)`: exige Approved|In Preparation; el trigger existente restituye stock (no tocar products; autoverificar con stock antes/despues).
- `assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid)`: lote 1..100 como R2b (o un solo id: ver P3); destino activo, mismo tenant, `role && ARRAY['despachador','admin','supervisor']`; p_dispatcher_id NULL = quitar asignacion?; estados asignables: Approved, In Preparation (no Delivered/Cancelled/Pending/Draft); idempotente si igual.
- Ninguna de las 4 funciones toca web Pending, asi que **no necesitan** la marca `web_order_op` (los pedidos Approved no estan bloqueados por WA005). Verificar con ataque en la autoverificacion.

### Risks
- **Migracion auto-aplicada a PROD al pushear a main.** Si la autoverificacion falla (o hace lock >3 s) el deploy de migraciones falla. Usar `lock_timeout 3s`, un unico `CREATE OR REPLACE` por funcion (sin DROP/ALTER sobre orders en el approach 1, asi el lock sobre la tabla es minimo), y rollback `.down.sql`.
- **No limpiar datos demo**: las fixtures de la autoverificacion deben crearse dentro del sub-bloque con centinela ZZ001 (todo se revierte) y con `UPDATE public.tenants SET store_enabled=false` dentro del sub-bloque como R2b; no hacer DELETE/UPDATE masivos sobre datos reales. Las migraciones S3/S4/S5 (20261221/22/23090000) tienen fixtures que violaban `orders_seller_required_chk` y cuyas suites de comportamiento se omitieron en prod (por privilegio de `auth.users` o fallo capturado): **no copiar sus fixtures**. Los fixtures de pedidos Approved/In Prep DEBEN llevar `seller_id` NOT NULL; para web Pending usar `origin='web'` (como R2b: oW1 con seller NULL y origin 'web').
- Posible omision silenciosa de la prueba de comportamiento en prod (sin privilegio en `auth.users` => solo NOTICE): el catalogo (A) debe ser lo bastante estricto; la logica real queda cubierta solo en entornos con privilegio. Considerar un test de integracion local aparte.
- Cambio de comportamiento visible: `handled_by` deja de sobrescribirse al iniciar preparacion si ya hay asignado (hoy se pisa con quien inicia). Requiere confirmar con el usuario (P1).
- `startPreparation` tiene 3 llamadores; si se cambia la firma (`userId` ya no hace falta) hay que actualizar los 3 y sus tests; OrderListView hoy no maneja stale.
- Permisos de tenants existentes pueden diferir del seed (`ON CONFLICT DO NOTHING`); un gate nuevo con `despacho.edit/approve/delete` podria dejar sin acceso a un despachador de un tenant personalizado. Mitigar con la verificacion previa de la matriz o fallback documentado.
- Approach 2: orden de triggers (`aa_*` alfabetico) y carga sobre `orders`; allowlist incompleta rompe `cancelOrder` generico/Detalle.
- Test legacy `orderService.dispatch.test.ts` y mocks de supabase asumen `.update().select()`; migrar a `rpc` (strict TDD).
- Baseline conocido: `src/utils/excelUtils.test.ts` "Manzana" falla antes y despues; 87 errores ESLint legacy.

### Ready for Proposal
Si, con las preguntas de abajo respondidas (P1-P4 cambian el alcance; el resto tiene default razonable).

### Preguntas / decisiones para el usuario
1. **Asignado vs quien inicia**: al iniciar preparacion, `handled_by` = `COALESCE(handled_by, quien inicia)` (respeta el despachador asignado). Hoy se pisa siempre. Recomendado: COALESCE. (Alternativa: seguir pisando.)
2. **Quien puede asignar despachador**: opciones (a) `despacho.approve` (en el seed lo tienen admin, supervisor y despachador: un despachador podria reasignar), (b) `pedidos.approve` como R2b (solo admin/supervisor), (c) `despacho.edit`. Recomendado (b) para coherencia con R2b y evitar que un despachador reasigne; confirmar.
3. **Asignar en lote o uno solo**: el panel asigna un pedido; las tarjetas/tablero no tienen multiseleccion. Recomendado: aceptar `uuid[]` (1..100) igual que R2b por reutilizar patron y tests, aunque R3b solo use 1. (Alternativa: un solo id, mas simple.)
4. **Alcance de seguridad**: (1) solo RPCs, (2) RPCs + trigger guard de columnas de despacho, (3) tocar policies UPDATE. Recomendado (1) ahora y (2) en un cambio posterior si se quiere cerrar el bypass; (3) descartado.
5. **Permisos de las transiciones**: iniciar/entregar con `despacho.edit`; cancelar con `despacho.delete` (solo admin/supervisor en el seed). Recomendado asi; alternativa mantener el gate actual (`despacho.view` y roles por nombre).
6. **Quitar asignacion**: ¿se permite `p_dispatcher_id = NULL` (volver a "Sin despachador") o solo asignar? Recomendado: permitir NULL en Approved (no en In Preparation), con test.
7. **Estados asignables**: Approved y In Preparation (no Delivered/Cancelled ni Pending/Draft). Recomendado.
8. **Timestamps**: `shipped_at`/`delivered_at` con `now()` del servidor (hoy reloj del cliente). Recomendado.
9. **`cancelOrder` generico** (Pedidos/Detalle, cualquier estado) se deja fuera de R3b; solo se migra `cancelDispatchOrder`. Recomendado; ¿incluirlo? (implicaria RPC generica y cambio en OrderDetailView/useOrderActions).
10. **Items solo-front** (S2 deep link sin Draft/Pending, S3 guard de tenant en realtime, S4 rango invertido, S5 panel durante reload, `onStale` en cancel de OrderDetailView, `OrderListView` startPreparation con manejo de stale): ¿entran todos en R3b o solo S2/onStale? Recomendado: S2, onStale/OrderListView y S4 dentro; S3 y S5 si hay tiempo; realtime de otros estados (D8) fuera.
11. **Codigo de error para despachador invalido**: reutilizar WA006 (mismo significado "usuario destino invalido") o crear uno nuevo. Recomendado reutilizar WA006.
12. **Verificacion de prod**: ¿hay forma de revisar la `permission_matrix` real de los tenants (despacho/pedidos) antes del push, o aceptamos el seed por defecto como supuesto? Recomendado verificar con una consulta de solo lectura.
