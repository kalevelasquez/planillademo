## Exploration: rediseno-r2-pedidos (pantalla Pedidos, PDF pp. 3-4)

### Current State

**Rutas** (`src/AdminApp.tsx:272-276`): `/pedidos` -> `OrderListView`; `/pedidos/web` -> `WebOrdersInbox` (guard `pedidos.can_approve` via `useOrderApproval`); `/pedidos/:id` y `/despacho/:id` -> `OrderDetailView`. `viewTitle.ts` mapea `/pedidos/web` -> "Pedidos web". Badge del sidebar = `countByStatus(Pending)` (navBadgesStore).

**OrderListView (841 lineas)**: lista unica con filtro de estado por chips (Todos + enum SIN Pending: Pending se excluyo porque iba a la bandeja), busqueda debounce 300ms (folio O business_name; query extra a `customers` + `.or()` con el texto interpolado), rango de fechas colapsable, `customer_id` por query param, exportar Excel (rol admin/supervisor, `getAllOrders`), tamano de pagina 20/50/100/200 + `Pagination` (desktop) y `LoadMoreButton` (mobile = cards). Orden fijo `created_at DESC` en `orderService.getOrders`. Acciones por fila con `TableActions` (iconos): ver PDF, reenviar WhatsApp (modal cliente/bodega), finalizar borrador, duplicar, eliminar (solo Draft), cancelar (admin/supervisor, no Cancelled/Delivered). Web Pending = solo "ver" (regla D2.6 `isWebPending`). Chips: `WebChip` (origin==='web') + `ChannelChip` (channel==='whatsapp').

**WebOrdersInbox**: cards (no tabla) con items por lote, stock actual por item (`available_quantity`), aprobar/rechazar uno a uno via `useWebOrderDecision` (ConfirmModal; rechazo exige motivo; error WA002 con detalle de stock dentro del modal). Datos via RPC `list_pending_web_orders` (jsonb, LIMIT 200, solo `origin='web' AND status='Pending'`, orden ASC, gateado por `can_approve`).

**orderService**: `getOrders`, `getAllOrders`, `countByStatus` (HEAD count por estado, tenant+status), `getOrderItems`, `startPreparation(orderId,userId)` (UPDATE plano Approved->In Preparation, lo usa Despacho y OrderDetailView), `completeDelivery`, `cancelOrder` (UPDATE plano), `deleteOrder`, `approveWebOrder`/`rejectWebOrder`/`listPendingWebOrders` (RPCs), `resolveForDuplicate`, `updateOrder`. Hook `useOrderActions`: PDF (`handleViewOrder`), WhatsApp cliente/bodega, duplicar, cancelar, eliminar.

**Que del PDF ya existe**: acciones aprobar/rechazar/ver PDF/duplicar/enviar WhatsApp/cancelar/start preparation; chips de canal; busqueda folio+cliente; filtro fechas; export; paginacion; `PageHeader` con eyebrow+actions, `StatusBadge`, tonos (R1).
**Que es nuevo**: pestanas con conteos, orden por pestana, columnas Cliente y productos / Disponibilidad / Esperando, fila expandible (1 sola), seleccion multiple + barra masiva, menu "..." contextual por estado, filtros Canal y Vendedor, busqueda por telefono, paginacion fija 25 con "Mostrando a-b de n", asignar vendedor, editar cantidades, "Escribir por WhatsApp" (hoy solo hay `buildWhatsAppChatUrl(phone)` en `whatsappOrderMessage.ts`, util listo).

### Disponibilidad de datos (verificado en migraciones/codigo)

| Dato PDF | Fuente real | Estado |
|---|---|---|
| Canal Web/WhatsApp | `orders.origin` ('interno'\|'web') + `orders.channel` ('tienda'\|'whatsapp', NOT NULL DEFAULT 'tienda'; whatsapp solo con origin web). OJO: pedidos internos tambien tienen channel='tienda' -> "Web" = `origin='web' AND channel='tienda'`, "WhatsApp" = `channel='whatsapp'`. WhatsApp de verdad existe YA (flujo "Pedir por WhatsApp" de la tienda, E4.2); el bot futuro no cambia el modelo | OK (ya en `ORDER_LIST_SELECT`) |
| Recibido / Esperando | `orders.created_at` (esperando = now - created_at, calculo cliente; en el PDF rojo cuando >= 1 dia) | OK |
| Vendedor | `orders.seller_id` + embed `creator:user_profiles!orders_seller_id_fkey(full_name)`. Pedido web nace `seller_id NULL` ("Sin asignar"); CHECK `orders_seller_required_chk` solo permite NULL en web Pending/Cancelled. `approve_web_order` SOBRESCRIBE `seller_id = quien aprueba` | OK, pero ver riesgo asignar-vendedor |
| Telefono / Entrega | `customers.phone`, `customers.address/department/municipality`. NO hay direccion de entrega por pedido. `ORDER_LIST_SELECT` hoy no trae address/department/municipality (anadir) | Parcial |
| Pago | NO existe columna de pago en `orders`. La tienda es "pago contra entrega" fijo (doc de `storeService`/`store_create_order`) | **No existe**: hardcodear "Contra entrega" para origin web / ocultar el campo para internos, o columna nueva (fuera de alcance) |
| Items con calibre/calidad/lote | `order_items -> products(name, caliber, quality, shipment_number, available_quantity)`; precedente de embed en `fetchOrdersForDispatch` y `getOrderItems` | OK |
| Stock por lote ("Hay 90 cajas") | `products.available_quantity` (un `product` ES un lote; `order_items.product_id` apunta al lote) | OK |
| Notas | `orders.notes` | OK |

**Disponibilidad ("Todo disponible"/"Falta N producto")**: calculable en cliente con barato costo. Embeber `order_items(id, quantity, unit_price, total_price, products(..., available_quantity, status))` en la query de la pestana Por aprobar (<= 25 filas). Regla espejo de `approve_web_order`: agrupar por `product_id`, sumar cantidades, "falta" si `sum(qty) > available_quantity` o `products.status <> 'active'`. Solo tiene sentido para Pending (Aprobado ya descontado). Para "Todos" NO embeber items (solo notas). Tenant-safe: `.eq('tenant_id', profile.tenant_id)` en orders + RLS; los embeds heredan por FK (mismo patron de Despacho). No hace falta RPC. Alternativa: extender/crear RPC jsonb paginada (como `list_pending_web_orders`) -> mas control y un solo round-trip, pero migracion nueva + reescribir filtros/paginacion en SQL; no recomendada.

### Conteos por pestana

6 estados + Todos. Opciones:
1. Reusar `countByStatus` x6 + count de Todos (7 HEAD en `Promise.all`): cero migracion, ya testeado, 7 requests livianos (head-only). Se refrescan tras cada accion. Pending se comparte con el badge del sidebar (dedupe posible via navBadgesStore).
2. RPC/vista `count_orders_by_status` (GROUP BY, SECURITY INVOKER + `get_auth_tenant_id()`): 1 round-trip; requiere migracion auto-verificada + rollback.
Recomendacion: opcion 1 en R2 (extraer `countAllByStatus(tenantId)` que orquesta `countByStatus`); RPC solo si hay evidencia de latencia. Los conteos son globales (no dependen de busqueda/filtros), igual que el PDF.

### Aprobacion / asignacion masiva y permisos

- `approve_web_order(uuid)` y `reject_web_order(uuid, text)`: DEFINER, `assert_internal_user()` + `has_permission('pedidos','approve')`, FOR UPDATE de pedido y lotes (ORDER BY id), verifica stock, set_config `teknergy.web_order_op` (autoriza el UPDATE frente al guard WA005), trigger `deduct_inventory_on_approval` descuenta stock UNA vez, trigger notifica solo en INSERT. Solo funcionan para `origin='web' AND status='Pending'`; un Pending interno legacy da WA001 -> la UI debe deshabilitar Aprobar si `!isWebPending`.
- **Aprobar en bloque: NO hace falta RPC masivo.** Bucle secuencial en cliente (max 25 por pagina) con resultado por pedido (`approved[]`, `failed[{folio, kind, serverMessage}]`), toast resumen. Razon: la semantica deseada es exito parcial (un pedido sin stock no debe tumbar 6 buenos) y secuencial en orden ASC (mas antiguo primero) hace determinista quien se queda con el stock; reusa errores WA00x ya mapeados en `toWebOrderError`. Un RPC `approve_web_orders(uuid[])` solo se justificaria para atomicidad todo-o-nada (no deseada) o para latencia (25 RPC secuenciales ~ segundos; aceptable). Habria que tipar un `bulkApprove` en orderService con callback de progreso.
- Permiso aprobar/rechazar/bulk: `useOrderApproval().canApprove` (admin+supervisor por seed). El permiso de "Cancelar" hoy es por rol (admin/supervisor) y esta INCONSISTENTE: desktop usa `profile?.role === ROLES.ADMIN` (escalar) y mobile `userRoles.includes(...)` (multi-rol); R2 debe unificar con la version multi-rol. Exportar usa rol, no `can_export`.
- **Asignar vendedor requiere migracion nueva**: el guard WA005 (`aa_guard_pedido_web_orders`) bloquea CUALQUIER UPDATE de un web Pending salvo approve/reject (decision D1.5). Hace falta RPC DEFINER `assign_order_seller(p_order_id, p_seller_id)` (assert_internal_user + can_approve (o edit scope all), valida que el vendedor sea activo del mismo tenant, set_config de la marca, tenant filter) y decidir semantica con `approve_web_order` (que hoy pisa `seller_id`): cambiar a `COALESCE(seller_id, v_uid)` rompe el regex de autoverificacion de esa migracion -> migracion nueva que re-crea la funcion + rollback. Tambien afecta la policy `orders_select_web_pending` (requiere `seller_id IS NULL`): un pedido asignado sale de esa policy y lo ve quien tenga scope normal (admin/supervisor 'all' no se afectan; vendedor 'own' lo ve al ser suyo: comportamiento deseable). Para pedidos NO Pending el UPDATE plano de `seller_id` pasa por `orders_update_v4` (RLS), pero conviene que la RPC cubra todos los estados activos.
- Lista de vendedores para filtro y modal: `userService.getUsers(tenantId)` (no hay "listSellers" dedicado); filtrar por roles vendedor/supervisor/admin activos. El filtro Vendedor necesita opcion "Sin asignar" = `seller_id IS NULL`.
- **"Editar cantidades" en Pending CHOCA con una decision cerrada (D1.5, 2026-12-01: "un pedido web Pending NO se edita", forzado por trigger en servidor)**. Opciones: (a) sacarlo del menu en R2 (recomendado; el flujo real ante "Falta 1 producto" es rechazar con motivo o esperar stock), (b) RPC `adjust_web_order_items` que revierta parcialmente D1.5 (recalcula totales, valida stock, audit) -> es una feature aparte con spec propio. Requiere decision del usuario.
- "Enviar a preparacion": `orderService.startPreparation` (UPDATE plano, `.eq('status','Approved')`, requiere RLS de despachador/admin/supervisor). Gatear con `canView('despacho')`/rol y manejar 0 filas afectadas.

### Busqueda por telefono

Hoy: query previa `customers.ilike('business_name')` (limit 50) y luego `order_number.ilike OR customer_id.in.(...)`. Extender a `business_name.ilike OR contact_name.ilike OR phone.ilike` (misma query a customers, mismo `tenant_id`), con digitos normalizados para telefono (`phone` se guarda con `formatPhoneForDB`; comparar solo digitos o probar ambos formatos). Sin joins nuevos en el SELECT principal. Riesgo conocido preexistente: el texto de busqueda se interpola crudo en `.or()` (comas/parentesis rompen el filtro): sanitizar en R2. Compartir un helper `buildOrderSearch` entre `getOrders` y `getAllOrders` (hoy duplicado).

### Mobile

Hoy `lg:hidden` = cards con acciones en grid de botones, y `hidden lg:flex` = tabla; PDF solo define desktop. Propuesta: pestanas con scroll horizontal; en mobile mantener cards (cliente, folio+canal, disponibilidad, esperando, total) con expandible inline y menu "..." (bottom sheet o popover); barra masiva sticky abajo (cuidar `pb-24` por el bottom-nav). `LoadMoreButton` se puede reemplazar por la misma paginacion de 25.

### Menu "..." (componente nuevo)

No existe dropdown/popover reutilizable (solo `TableActions` de iconos). Hay que crear `RowActionsMenu` con `createPortal(document.body)` (gotcha de menus dentro de tablas con overflow), cierre por Escape/click fuera, teclado, ancho `w-[14rem]` literal (no `w-56`/`max-w-md`: `--spacing-md` rompe). Tambien un `Tabs` con conteos (no existe) y `Checkbox` consistente. Acciones por estado (siguiente paso primero):
- Pending: Aprobar, Ver detalle, [Editar cantidades?], Asignar vendedor, Escribir por WhatsApp, ---, Rechazar.
- Draft: Finalizar, Ver detalle/PDF, Duplicar?, ---, Eliminar.
- Approved: Enviar a preparacion, Enviar por WhatsApp, Ver PDF, Duplicar, ---, Cancelar.
- In Preparation: Marcar entregado (`completeDelivery`), Ver PDF, Enviar por WhatsApp, ---, Cancelar.
- Delivered: Ver PDF, Enviar por WhatsApp, Duplicar. Cancelled: Ver PDF, Duplicar.
(Estas dos ultimas listas son propuesta mia; el PDF solo muestra Pending y Approved.)

### Naming Pendiente vs Por aprobar

Hoy `STATUS_LABELS[PENDING]='Pendiente'` (constants.ts), i18n `status.pending`, `StatusBadge`, sidebar badge. PDF usa "Por aprobar" en la pestana y "Pendiente" en el badge (pantalla Todos). Recomendacion: UNA etiqueta de dominio, "Por aprobar", en pestana, badge y filtros (el estado "Pending" ya es accion pendiente del staff; "Pendiente" es ambiguo: pendiente de que). Cambiar `STATUS_LABELS` y la clave i18n `status.pending` (es+en) y revisar tests/snapshots que buscan 'Pendiente'. Alternativa conservadora: mantener "Pendiente" en badge y "Por aprobar" solo como titulo de pestana (como el PDF) -> dos nombres para el mismo estado, mas barato pero incoherente. El cliente de la tienda ve su propio texto (OrderStatusList), no cambia.

### Tests existentes que se tocan

- `OrderListView.web.test.tsx` (chip Web, enlace a bandeja, web Pending oculta acciones, regresion Approved, chip WhatsApp): se reescribe/adapta al nuevo layout (el enlace "Ir a bandeja" probablemente desaparece o se mantiene; decidir destino de `/pedidos/web`).
- `WebOrdersInbox.test.tsx` y `OrderDetailView.web.test.tsx`: se mantienen si no se elimina la bandeja ni el detalle. Si R2 deprecia `/pedidos/web`, mantener la ruta como redirect a `/pedidos` (NotificationBell navega a `/pedidos/web` en `pedido_web`; ahi cambiar a `/pedidos?tab=pending` + test `NotificationBell.test.tsx`).
- `orderService.web.test.ts` (select de channel), `orderService.count.test.ts`, `useNavBadges.test.tsx`, `navBadgesStore.test.ts`, `MainLayout.test.tsx`: afectados solo si cambia `countByStatus`/`ORDER_LIST_SELECT`/label Pendiente.
- `StatusBadge.test.tsx`, `orderStatusTone.test.ts`, `orderUtils.test.ts`: si cambia el label.
- Nuevos (strict TDD): reglas puras (`computeAvailability`, `formatWaiting`, `buildOrderSearch`, `bulkApprove`), `OrdersTabs`, `RowActionsMenu`, expand unica, paginacion 25, seleccion/barra masiva; SQL: `supabase/tests/sql/` para `assign_order_seller`.
- i18n: es+en para todas las cadenas nuevas (hay test `storeI18n.test.ts`/`shellI18n.test.ts` que validan paridad de claves).

### Approaches (alcance)

1. **R2 monolitico** (todo el PDF): + una entrega, - gran superficie (list + menu + masivo + migracion de asignar vendedor + decision editar cantidades), alto riesgo de revision. Effort: High.
2. **Split R2a / R2b (recomendado)**:
   - **R2a "lista"**: PageHeader, pestanas con conteos (7 HEAD), orden ASC en Por aprobar / DESC en Todos, busqueda folio/cliente/telefono, filtros Canal/Fechas/Vendedor (filtro, no asignacion), tablas Por aprobar y Todos, columnas disponibilidad/esperando, fila expandible unica, paginacion 25, menu "..." con acciones YA soportadas (aprobar y rechazar individual via `useWebOrderDecision`, ver detalle/PDF, WhatsApp, duplicar, cancelar, preparacion, escribir por WhatsApp), mobile cards, retirar o redirigir `/pedidos/web`. SIN migracion. Effort: Medium-High.
   - **R2b "masivo + asignar"**: checkbox + barra masiva, `bulkApprove` (cliente), `assign_order_seller` RPC (migracion + cambio de `approve_web_order` a COALESCE + rollback + tests SQL), modal Asignar vendedor (individual y masivo), y resolver "Editar cantidades" (probable: fuera). Effort: Medium (la mayor parte es SQL+seguridad).
   Pros: R2a no toca BD (auto-apply on push a main = riesgo cero), valor visible rapido; R2b aisla el riesgo de la migracion/permisos. Cons: R2a entrega una barra masiva/checkbox ausente (la pantalla "no esta completa" hasta R2b) y 2 PRs/revisiones.
3. **R2a + R2b-front sin asignar vendedor**: igual al 2 pero incluye checkbox + aprobar masivo en R2a (solo cliente, sin BD) y deja solo "Asignar vendedor" (individual+masivo, migracion) para R2b. Mejor balance: lo masivo de aprobacion no necesita BD. Effort: R2a High, R2b Low-Medium.

### Recommendation

Opcion 3: **R2a** = lista completa + aprobar/rechazar individual y masivo (cliente, secuencial) sin migraciones; **R2b** = Asignar vendedor (RPC + cambio COALESCE en `approve_web_order`, individual y masivo) + decision sobre Editar cantidades. Unificar etiqueta "Por aprobar" en R2a. Reutilizar `useWebOrderDecision` (generalizar a lote), `countByStatus`, `isWebPending`, `buildWhatsAppChatUrl`, `StatusBadge`/tonos de R1, `PageHeader` con actions; crear `Tabs`, `RowActionsMenu` (portal) y `Checkbox` como primitivas en `src/ui/components`. Extender `getOrders` con `{ ascending, channel, sellerId (incl. 'none'), embedItems }` y `ORDER_LIST_SELECT` con address/municipality/department. Mantener `OrderListView` como contenedor y partir presentacion en componentes (tabla Por aprobar, tabla Todos, fila expandible, barra masiva) para no crecer el archivo de 841 lineas.

### Risks

- "Editar cantidades" contradice D1.5/WA005 (servidor lo bloquea): requiere decision de producto; no implementar sin ella.
- Asignar vendedor toca `approve_web_order` (SECURITY DEFINER critico) y el guard WA005; migraciones auto-aplican al hacer push a main (autoverificacion + rollback obligatorios).
- Sin columna de pago ni direccion de entrega por pedido: los campos Pago/Entrega del PDF son derivados (cliente) o fijos; confirmar con el usuario.
- Canal "Web" mal filtrado si solo se usa `channel`: los internos tambien son 'tienda'.
- Aprobacion masiva secuencial: el stock se consume en orden; mostrar resultados parciales claros; un mismo lote compartido entre pedidos puede hacer fallar los siguientes (esperado).
- Pending internos legacy no se pueden aprobar con el RPC (WA001): deshabilitar accion.
- Busqueda interpolada en `.or()` (preexistente) y topes: `limit(50)` de clientes puede ocultar pedidos de clientes numerosos.
- Volumen: tab Por aprobar embebe items (25 filas); "Todos" sin items. Si el tenant crece, valorar RPC paginada.
- Inconsistencia de roles (desktop `profile.role` escalar vs mobile multi-rol) al unificar permisos de cancelar.
- Renombrar "Pendiente" -> "Por aprobar" toca constantes, i18n es/en y varios tests.
- `/pedidos/web` y `NotificationBell` (navega ahi) deben redirigirse; tests asociados.

### Ready for Proposal

Si, con 2 decisiones previas del usuario: (1) destino de "Editar cantidades" (recomendado: fuera de R2), (2) alcance R2a/R2b (recomendado opcion 3) y confirmar tratamiento de Pago/Entrega (derivados, sin columna nueva) y etiqueta "Por aprobar".
