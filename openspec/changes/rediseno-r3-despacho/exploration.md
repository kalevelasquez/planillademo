## Exploration: rediseno-r3-despacho (R3 Despacho, rediseno PedidosWA)

### PDF: que muestra (pantallas 04 y 05 de 10)

Pantalla 04 "Despacho" (tablero):
- Header: eyebrow "OPERACION", titulo "Despacho", subtitulo "Que hay que preparar, que va en camino y que ya se entrego."; boton "Imprimir hoja de ruta" (arriba a la derecha).
- Fila de controles: buscador grande ("Buscar por cliente o numero de pedido (ej. 0025)"), filtro "Despachador: todos", orden "Mas antiguos primero".
- 3 columnas (kanban, sin tabs): "Por preparar" (sub: "Aprobados, esperando bodega", contador 9, badge azul), "En preparacion" (sub: "Con despachador asignado", contador 2, badge violeta), "Entregados" (sub: "Ultimas entregas", contador 3, badge verde). Colores = tonos de estado de R1 (approved / preparing / ok).
- Tarjeta: nombre del cliente (negrita), folio con los ultimos 4 digitos resaltados (PED-20261203-**0025**), menu "..." arriba a la derecha.
  - Por preparar: "5 cajas - Aguacate Hass" (o "2 productos - Banano y limon"), fecha corta ("3 dic") y "Sin despachador" en rojo. Sin producto/cajas en las tarjetas sin foto de la pantalla (solo en la 1a y 2a).
  - En preparacion: "2 dic  Despacha: Claudia Guevara" (nombre en negrita).
  - Entregados: "24 nov  Despacha: Alexis Velasquez".
- "+ 5 mas" al pie de Por preparar: la columna muestra solo las primeras 4 (9 en total, ahi se ven 4 + "+5 mas"). Las otras columnas muestran todas (2 y 3).
- Menu "..." de una tarjeta Por preparar: Empezar a preparar (primero, resaltado), Ver detalle, Ver PDF, Cancelar pedido (rojo, al final). NO se muestra el menu de una tarjeta En preparacion (donde iria "Confirmar entrega": hueco del PDF).
- Badge de "Despacho" en el sidebar = 11 = 9 + 2 (Por preparar + En preparacion). Hoy el codigo cuenta solo Approved.
- Inicio (pantalla 01) tambien tiene "9 Por preparar - Aprobados, esperando bodega" (scope de otra R).

Pantalla 05 "Despacho - Pedido abierto" (panel lateral derecho, ~mitad ancha, con overlay gris sobre el tablero; la tarjeta abierta queda con borde destacado):
- Cabecera: badge de estado ("Aprobado") + "Recibido el 3 dic - 4:07 p. m."; boton X para cerrar; nombre del cliente grande; folio con ultimos 4 en negrita; linea "Vendedor: Alexis Velasquez - Total: $190.00 - contra entrega".
- Bloque "DIRECCION EXACTA": icono pin + direccion completa (colonia, canton, calle, poligono, casa) + enlace "Abrir en mapa".
- Bloque "CONTACTO": nombre + telefono (+503 7806-5536); botones "WhatsApp" (verde) y "Llamar".
- Bloque "NOTAS DEL PEDIDO": texto entre comillas.
- "Mercaderia a despachar" + "0 de 1 cargado": tabla PRODUCTO (checkbox + foto + nombre), LOTE Y CALIDAD (EMB-2611-05 / Monte Alto - 48S - Premium), CAJAS (cantidad grande). El checkbox marca "lo que ya se cargo".
- Bloque "DESPACHADOR": select "Sin asignar - elegir despachador" (texto rojo cuando no hay).
- Footer: boton primario "Empezar a preparar" (ancho) + boton "..." (menu secundario).
- Implicito: no hay drag & drop (no hay ninguna pista visual de arrastre); el avance es por boton/menu. No se muestran estados vacios, ni skeleton, ni filtros de fecha. Sin tabla de cancelados.

### Current State

Ruta y pantalla actuales
- `src/AdminApp.tsx:275-277`: `/despacho` -> `DispatcherDashboard` (lazy); `/despacho/:id` -> `OrderDetailView isDispatchView`.
- `src/ui/features/dispatch/DispatcherDashboard.tsx` (758 lineas, pre-rediseno, NO usa primitivas R1 salvo PageHeader/StatusBadge/Button): tabla desktop (lg) + tarjetas moviles; filtros (chips de estado, desde/hasta), orden por columnas, paginacion de 20, fila expandible con direccion/contacto/notas/items (`ReadOnlyOrderItemsTable`), boton PDF (`useOrderActions` + `PDFPreviewModal`), confirmaciones con `ConfirmModal`, realtime `dispatch-updates` (toast cuando alguien CANCELA un pedido). Usa textos hardcoded mezclados con i18n (`dispatch.*`).
- `src/ui/features/dispatch/useDispatchActions.ts`: estado local (no store), `fetchOrdersForDispatch`, `handleStartPreparation(orderId, userId)`, `handleCompleteDelivery`, `handleCancelOrder`.
- `src/services/orderService.ts:691-806`: `fetchOrdersForDispatch` (select con `customers`, `creator:...seller_id_fkey`, `dispatcher:user_profiles!orders_handled_by_fkey(full_name)`, `order_items(... products(...))`; por defecto status in Approved/In Preparation/Delivered + Cancelled de las ultimas 24 h; busqueda por folio o business_name; orden configurable). `startPreparation` = `UPDATE orders SET status='In Preparation', handled_by=<usuario actual>, shipped_at=now() WHERE status='Approved'`; `completeDelivery` = `UPDATE ... status='Delivered', delivered_at=now() WHERE status='In Preparation'`; `cancelOrder` = `UPDATE status='Cancelled'` (sin guarda de estado). Todo por UPDATE directo, SIN RPC.
- Navegacion: `navSections.ts:86` `leaf('despacho','truck','/despacho', canView('despacho'), { badge:'toDispatch', mobilePrimary:true })` (R1: Despacho ya es primer nivel y primario en movil via `splitForMobile`). Badge: `navBadgesStore` cuenta solo `Approved` (`countByStatus`).
- Enlace de R2a: `OrderListView.tsx:176` `case 'viewDispatch': return navigate('/despacho')` SIN query params; solo se muestra para In Preparation con `canDispatch` (= `despacho.can_view`, `useOrderApproval`). Despacho hoy no lee ningun query param -> "Ver en Despacho" solo abre el tablero.
- `NotificationBell.tsx:~191`: el despachador es redirigido a la vista de despacho.

Datos / DB
- `orders`: `status` CHECK ('Draft','Pending','Approved','In Preparation','Delivered','Cancelled'), `handled_by uuid -> user_profiles(id)`, `shipped_at`, `delivered_at` (migracion 20260305161843). `handled_by` YA existe y es lo que la tarjeta "Despacha: X" necesita. Hoy se fija solo al empezar la preparacion (al usuario que pulsa el boton), sobrescribiendo cualquier valor previo; no existe "asignar despachador antes de empezar".
- Dos conceptos distintos de "despachador": (a) usuarios `user_profiles` con rol `despachador` (RLS/permisos, `handled_by`), y (b) tabla `dispatchers` (name, phone, soft delete; 20260311020000) = contactos de bodega para "Enviar por WhatsApp" (`dispatcherStore`, `SettingsView`, `WhatsAppShareModal`). El PDF ("Despacha: Claudia Guevara", la misma CG del Inicio) es (a).
- RLS orders (20260317075312): SELECT/UPDATE para `get_auth_roles() && {admin,supervisor,despachador}` o `seller_id = auth.uid()`. NO usa `has_permission('despacho', ...)` (solo roles). El recurso `despacho` existe en `permission_matrix` (admin/supervisor all, despachador can_view/create/edit/approve, no delete) -> solo se usa en frontend (`canView('despacho')`, badge, "Ver en Despacho").
- Triggers: `on_order_approved` (descuenta stock), `on_order_cancelled` (restaura stock si OLD.status in Approved/In Preparation/Delivered), guard `aa_guard_pedido_web_orders` (WA005; solo afecta web Pending). Mover Approved->In Preparation->Delivered no toca stock.
- RPC existentes del flujo: `approve_web_order`, `reject_web_order`, `assign_order_seller(uuid[], uuid)` (R2b: SECURITY DEFINER, `assert_internal_user()` + `has_permission('pedidos','approve')`, valida rol admin/supervisor/vendedor, solo estados Pending/Approved/In Preparation, SQLSTATE WA00x, autoverificacion en la migracion). No hay RPC para preparar/entregar/cancelar/asignar despachador.
- Cliente: `customers` tiene address, department, municipality, contact_name, phone. NO hay lat/lng (no hay geolocalizacion): "Abrir en mapa" solo puede ser un enlace de busqueda de Google Maps con el texto de la direccion. `products.image_url` existe (foto del producto en panel/tarjetas), `shipment_number` (lote), `caliber`, `quality`.
- No existe campo "cargado" por item, ni campo de metodo de pago en `OrderDTO` (el PDF dice "contra entrega"; en el PDF de Pedidos las notas dicen "Pago en efectivo al recibir"). No existe "hoja de ruta".

Reutilizable de R1/R2
- Primitivas: `Button`, `Badge`, `StatusBadge`, `Card`, `PageHeader`, `Tabs`, `Checkbox`, `RowActionsMenu` (popover o `presentation='sheet'` en movil), `Avatar`, `IconBox`, `Banner`, `Skeleton`, `FilterBar`, `InputField(isSearch)`, `SelectField`, `ConfirmModal`.
- `config/orderStatusTone.ts` (`getOrderStatusTone`, `STATUS_TONE_CLASSES`: approved/preparing/ok) para colores de columnas y contadores.
- `src/ui/features/orders/list/*`: `orderWaiting.formatWaiting`, `computeAvailability`, `fmtMoney/fmtDate/getDeliveryAddress` (`ordersTableHelpers`), `orderRowActions.getOrderRowActions` (patron de menu por estado, ya incluye viewDispatch/startPreparation), `useSellerOptions` (lista de usuarios activos; `isAssignableSeller` = admin/supervisor/vendedor), `AssignSellerModal`/`useAssignSeller`/`assignSeller.ts`, `OrderCard`, `OrdersToolbar`. Deteccion de canal: Web = `origin==='web' && channel==='tienda'`; WhatsApp = `channel==='whatsapp'` (ver helpers de lista).
- Utilidades: `utils/whatsappUtils.openWhatsApp`, `utils/phoneUtils` (formato SV), `PDFPreviewModal` + `useOrderActions.handleViewOrder` (Ver PDF).
- Movil: R1 ya hace Despacho primario en la barra inferior; el tablero de 3 columnas hay que resolverlo para movil (el PDF solo muestra desktop). `RowActionsMenu` ya trae modo sheet.
- No existe componente de panel lateral/slide-over ni de tablero kanban: hay que crearlos (primitiva nueva `SidePanel`/`Sheet` o componente local del feature). Los 'drawer' encontrados son solo el drawer de navegacion.

### Gap analysis (PDF vs datos)

Solo frontend (sin DB):
- Tablero 3 columnas, buscador, orden asc/desc, contadores, "+N mas", tarjetas (cliente, ultimos 4 del folio, cajas/productos, fecha, despachador), colores por tono, panel lateral con direccion/contacto/notas/lista de mercaderia con foto/lote/calidad/cajas, "Abrir en mapa" (URL de busqueda), WhatsApp y Llamar (`wa.me`/`tel:`), menu "..." (Empezar a preparar, Ver detalle, Ver PDF, Cancelar), badge del sidebar = Approved + In Preparation, `?pedido=<id>` para que "Ver en Despacho" abra el panel (R2a deja `navigate('/despacho')` sin params -> cambio de 1 linea + test).
- Cajas = suma de `order_items.quantity` (unidad = caja segun el PDF; verificar que la unidad de `quantity` es siempre caja).
- Filtro "Despachador: todos" sobre `handled_by` (+ opcion "Sin despachador").
- Empezar a preparar / Confirmar entrega / Cancelar con los UPDATE directos actuales (funcionan hoy por RLS).

Requiere decision o DB:
1. Asignar despachador desde el panel ANTES de empezar (Por preparar con "Sin despachador"): `handled_by` existe, asi que tecnicamente se puede con UPDATE directo (RLS lo permite a admin/supervisor/despachador). Pero (a) hoy `startPreparation` pisa `handled_by` con el usuario actual (habria que cambiarlo a `COALESCE(handled_by, usuario)` o exigir asignado), (b) no hay validacion de que el asignado sea un usuario activo del tenant con rol despachador, ni chequeo `has_permission('despacho','edit')`, ni bloqueo/atomicidad. Recomendado: RPC `assign_order_dispatcher` (+ opcionalmente `start_order_preparation`, `complete_order_delivery`) al estilo R2b = R3b (migracion con autoverificacion).
2. "Cargado" por producto ("0 de 1 cargado"): no hay columna. Opciones: estado local efimero (sin DB, se pierde al cerrar), persistido por item (`order_items.loaded_at/loaded_by` o tabla) con RPC. Decision de negocio: ¿debe bloquear "Empezar a preparar"/"Confirmar entrega" si faltan items? ¿lo ven otros usuarios?
3. "Imprimir hoja de ruta": no existe. Falta definir contenido (¿lista de pedidos En preparacion de un despachador? ¿orden de paradas? ¿PDF o impresion del navegador?). No hay campo de orden de ruta/zona de reparto (customers tiene `zone` y `department/municipality`).
4. "contra entrega" en la cabecera del panel: no hay campo de metodo de pago en `OrderDTO`. ¿se omite, se lee de notas, o se agrega columna (`payment_method`)?
5. Accion "Confirmar entrega" para tarjetas En preparacion: el PDF no la muestra (solo muestra el menu de Por preparar). Hay que decidir su lugar (boton primario del panel + primera opcion del menu).
6. Columna Entregados "Ultimas entregas": definir ventana (ultimos N / ultimos X dias, ordenado por `delivered_at` desc). Contador "3" = ¿entregados totales o de la ventana?
7. Cancelados: el tablero no tiene columna; hoy se muestran 24 h y hay un toast realtime. Decidir si el toast realtime se conserva y si los cancelados desaparecen del tablero.
8. Quien puede ver/accionar: `despacho.can_view` (nav) vs roles RLS. Un despachador solo deberia mover pedidos; Cancelar solo admin/supervisor (hoy asi en la UI via roles, no via permiso).
9. Scope de Despachador a asignar: ¿solo rol `despachador` o tambien admin/supervisor (el PDF muestra a Claudia Guevara, admin, como despachadora)? Define el filtro y la validacion del RPC.
10. Paginacion/volumen: el tablero necesita contadores reales por estado (`countByStatus` x3) y consultas por columna con limite; hoy es una sola query paginada de 20 mezclando estados.

### Affected Areas
- `src/ui/features/dispatch/DispatcherDashboard.tsx` — reescritura completa (tabla -> tablero + panel).
- `src/ui/features/dispatch/useDispatchActions.ts` — pasa a datos por columna, filtros, seleccion, acciones; probablemente nuevo hook por columna + conteos.
- `src/ui/features/dispatch/` (nuevos) — `DispatchBoard`, `DispatchColumn`, `DispatchCard`, `DispatchPanel`, helpers (`shortFolio`, `boxCount`, `mapsUrl`), `useDispatcherOptions`.
- `src/services/orderService.ts` — consultas por estado con limite/conteo, filtro por `handled_by`, (R3b) `assignDispatcher`/RPCs.
- `src/store/navBadgesStore.ts` + `useNavBadges.ts` (+ tests) — badge = Approved + In Preparation.
- `src/ui/features/orders/OrderListView.tsx` (+ test) — `viewDispatch` -> `/despacho?pedido=<id>`.
- `src/ui/features/orders/list/useSellerOptions.ts` / nuevo hook — opciones de despachadores.
- `src/ui/components/` — nueva primitiva `SidePanel` (con overlay, foco, Esc) si se decide como primitiva.
- `public/locales/{es,en}/translation.json` — claves `dispatch.*` nuevas (hay `filter_all_dispatchers`, `unassigned` ya existentes).
- `src/ui/layout/navSections.ts` — sin cambios (ya R1).
- `supabase/migrations/` (solo R3b) — `assign_order_dispatcher`, y opcional `start_order_preparation`/`complete_order_delivery`/columna de "cargado".
- `openspec/specs/` — nueva capability `admin-dispatch-board` (+ delta en `admin-orders-list` por el link y en `admin-shell-navigation` por el badge).

### Approaches
1. **R3 frontend-only en una sola entrega** — tablero + panel usando `handled_by` y UPDATE directos; asignar despachador por UPDATE directo; "cargado" local; sin hoja de ruta.
   - Pros: rapido, sin migracion, sin riesgo de prod.
   - Cons: asignar despachador sin validacion de servidor (cualquiera con rol despachador/admin/supervisor puede poner cualquier uuid; `startPreparation` sigue pisando `handled_by`); inconsistente con el criterio de seguridad de R2b; "cargado" se pierde al cerrar.
   - Effort: Medium

2. **R3a frontend + R3b DB (igual que R2)** — R3a: tablero, panel, busqueda, filtros, badge, deep link, acciones existentes y "cargado" local; R3b: RPC `assign_order_dispatcher` (+ opcionalmente endurecer `start_order_preparation` con `COALESCE(handled_by, auth.uid())` y `complete_order_delivery`) con permisos `has_permission('despacho','edit')`, estados validos, lock FOR UPDATE, autoverificacion; y, si se decide, persistencia de "cargado".
   - Pros: entrega visible primero; la parte sensible (asignar despachador y transiciones) queda server-side y verificada; mismo patron que R2a/R2b que ya funciono; R3a puede lanzar el selector de despachador deshabilitado/oculto hasta R3b o usar UPDATE temporal.
   - Cons: dos ciclos SDD; en R3a el panel mostrara "Despachador" como solo lectura (o se acepta UPDATE directo provisional).
   - Effort: Medium + Medium

3. **R3 completo con DB desde el inicio** — tablero + RPCs + columna `loaded` por item + hoja de ruta.
   - Pros: cierra todos los huecos del PDF de una vez.
   - Cons: mucha superficie sin definicion de negocio (hoja de ruta, "cargado", pago), alto riesgo de rehacer; un solo cambio enorme dificil de verificar.
   - Effort: High

### Recommendation
Approach 2: partir en **R3a (frontend)** y **R3b (DB: asignar despachador y transiciones server-side)**, igual que R2. R3a entrega el tablero + panel + deep link + badge y mantiene las acciones actuales (Empezar/Confirmar/Cancelar por el servicio existente); el selector "Despachador" del panel queda en R3b (en R3a se muestra el valor actual, o se habilita con UPDATE directo si el usuario prefiere no esperar). Dejar "Imprimir hoja de ruta" y el "cargado" persistente como R3c/futuro hasta que el negocio defina su contenido; en R3a "cargado" puede ser estado local de sesion claramente marcado (o sin checkbox funcional). Reutilizar `orderStatusTone`, `RowActionsMenu`, `Badge`, `Button`, `Avatar`, `formatWaiting`/helpers y crear solo dos piezas nuevas: tablero (columnas) y `SidePanel`.

### Risks
- Reescribir `DispatcherDashboard` borra funciones hoy disponibles: filtro por fechas, orden por columna, paginacion, fila expandible, realtime de cancelaciones, confirmaciones. Hay que decidir explicitamente cuales se pierden (el PDF no las muestra).
- Tablero con volumen: 9/2/3 en el mockup, pero en produccion "Por preparar" puede ser grande; requiere limite por columna ("+N mas") y conteos reales por estado (hoy la query mezcla estados y pagina de a 20).
- Escrituras directas por UPDATE (sin RPC): `cancelOrder` no valida estado; `startPreparation` pisa `handled_by`; permiso solo por rol en RLS, no por `has_permission`. Riesgo de inconsistencia si se agrega asignacion previa de despachador sin RPC.
- Confusion de dominio: `dispatchers` (contactos WhatsApp) vs usuarios con rol despachador (`handled_by`). El selector del panel debe usar usuarios, no la tabla `dispatchers`.
- `shipped_at` se fija al empezar a preparar; si se asigna despachador antes, no debe tocar `shipped_at`.
- Direccion "exacta con mapa": sin coordenadas, "Abrir en mapa" es una busqueda por texto (puede ser imprecisa); no prometer mapa incrustado.
- Panel lateral en movil: el PDF solo muestra desktop; en movil debe ser pantalla completa/bottom sheet y el tablero 3 columnas debe pasar a tabs/columnas apilables (decidir). El chrome movil de R1 ya tiene Despacho como primario.
- Badge de Despacho: cambiar a Approved+In Preparation afecta tests y la Inicio (otra R) que muestra "Por preparar = Approved".
- Tailwind v4: `max-w-md` colapsa por `--spacing-md`; usar `max-w-[Nrem]` para el ancho del panel; literales completos para clases de tono.
- Strict TDD: nuevas piezas (tablero, panel, helpers, hooks) necesitan tests primero; `DispatcherDashboard` no tiene tests hoy.

### Preguntas para el usuario (con recomendacion)
Ver la lista numerada en el reporte de retorno (copia en este archivo abajo).

1. Partimos en R3a frontend / R3b DB como R2? Recomendado: si.
2. ¿Quien puede ser "Despachador" asignable? Recomendado: usuarios activos con rol despachador, admin o supervisor (el PDF muestra a una admin como despachadora).
3. ¿Asignar despachador debe ser obligatorio antes de "Empezar a preparar"? Recomendado: no; si no hay asignado, queda el usuario que empieza (COALESCE), como hoy.
4. ¿El tablero conserva el realtime/toast de cancelaciones? Recomendado: si (alerta de seguridad operativa), y el pedido cancelado sale del tablero.
5. ¿Donde va "Confirmar entrega" (el PDF no lo muestra)? Recomendado: boton primario del panel para En preparacion + primera opcion del menu "...", con ConfirmModal.
6. ¿"Cargado" por producto debe persistirse y bloquear algo? Recomendado: R3a lo muestra como ayuda local sin bloquear; persistir en R3b/R3c solo si el negocio lo pide.
7. ¿Que es "Imprimir hoja de ruta" y entra en R3? Recomendado: fuera de R3a; definir contenido (¿pedidos En preparacion por despachador, impresion del navegador?) y hacerlo despues.
8. Columna Entregados: ¿ultimos 10 / ultimos 7 dias? ¿el contador es del total o de la ventana? Recomendado: ultimos 7 dias, orden por `delivered_at` desc, contador de la ventana.
9. "contra entrega" en el panel: ¿existe el dato (metodo de pago)? Recomendado: omitirlo en R3a (no existe campo; no inventar) y definir si se agrega columna.
10. Se pierden filtros por fecha, orden por columna, paginacion y fila expandible del Despacho actual: ¿ok? Recomendado: si, el PDF solo trae busqueda, despachador y orden por antiguedad.
11. Badge del sidebar de Despacho = Approved + In Preparation (como el PDF 11 = 9+2): ¿confirmas? Recomendado: si.
12. Deep link: "Ver en Despacho" abre el panel del pedido (`/despacho?pedido=<id>`)? Recomendado: si.
13. Movil: ¿tablero en tabs por estado (Por preparar / En preparacion / Entregados) y panel a pantalla completa? Recomendado: si, tabs con `Tabs` y panel como bottom/fullscreen sheet.
14. ¿Quien puede Cancelar desde Despacho? Recomendado: solo admin/supervisor (como hoy).
15. ¿"Abrir en mapa" como enlace a Google Maps con la direccion (sin coordenadas)? Recomendado: si.

### Ready for Proposal
Si, para R3a (frontend). Antes de proponer R3b (RPCs) conviene resolver preguntas 2, 3, 5 y 6; la hoja de ruta (7) y "contra entrega" (9) requieren definicion de negocio y quedan fuera hasta tenerla.
