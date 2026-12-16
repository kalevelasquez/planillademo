# Exploracion: rediseno-r5-perfil-cliente (R5 Perfil del cliente)

Fuente: PDF "Rediseno del sistema" pantalla **08/10 "Clientes · Perfil del cliente"** (p.9 del PDF). La **09/10 "Pedido recurrente"** (modal) esta FUERA de alcance. La 07/10 (lista Clientes) es R4b, aun no hecha.
Estado en produccion: R1 base, R2 Pedidos, R3a Despacho, R4a Productos, R6a Inicio. Modo: hybrid.

## 1. Descripcion del PDF (08/10)

Notas al margen del slide: "Datos y contacto en un solo lugar"; "Total comprado, cada cuanto compra y dias sin comprar"; "Historial de pedidos con 'Volver a pedir'"; "'Su pedido de siempre' listo para repetir". Pie: "Solo PED-20261124-0009 es real; el resto del historial es de ejemplo".

Layout (shell R1 identico: sidebar, breadcrumb `Teknergy / Clientes`, campana, avatar):

1. **Enlace "< Clientes"** (volver a la lista) arriba del contenido.
2. **Tarjeta de cabecera** (blanca, borde):
   - Avatar con iniciales (MT) en circulo verde claro.
   - Titulo serif grande: razon social ("Minisuper Dona Tere"), junto a dos chips: `Activo` (verde) y `Lista: Cliente` (verde claro).
   - Subtitulo: "Cliente desde octubre 2026 · compra cada semana, normalmente los lunes" (derivado del historial).
   - Acciones a la derecha: boton secundario `Pedido recurrente` (icono repetir), boton primario oscuro `+ Hacer pedido`, boton `...` (menu; contenido no mostrado en el PDF).
   - Fila de 4 datos con icono y etiqueta mayuscula: CONTACTO (Teresa de Jesus Alvarado), TELEFONO (+503 2293-1167 · enlace "WhatsApp"), DIRECCION DE ENTREGA (San Salvador), VENDEDOR (rojo "Sin asignar" cuando no hay).
3. **3 KPIs** (tarjetas): `Total comprado $2,392.25 · En 4 pedidos`; `Compra cada 7 dias · Normalmente los lunes`; `Sin comprar desde hace 20 dias · Su ultimo pedido fue el 24 nov`.
4. **Historial de pedidos** (columna izquierda ancha, "5 pedidos"): tabla PEDIDO (numero mono + fecha) / PRODUCTOS ("4 productos · 23 cajas" + nota en cursiva entre comillas) / ESTADO (chip: Aprobado, Entregado, Cancelado) / TOTAL / ACCIONES (`...`). Menu por fila: **Volver a pedir** (destacado), Registrar como recurrente (FUERA), Ver detalle, Ver PDF. Nota: cuenta 5 pedidos (incluye el Cancelado) pero "Total comprado" cuenta 4 (excluye Cancelado).
5. **Panel "Su pedido de siempre"** (columna derecha, borde verde): "Lo que mas se repite en sus ultimos pedidos. Si el cliente pide recibirlo cada semana, se registra como pedido recurrente." Lista de 4 productos con foto, nombre y "N cajas"; "Total con precios de hoy $521.00"; botones `Volver a pedir` (primario) y `Registrar pedido recurrente` (FUERA).
6. No se muestran: edicion de datos, notas internas, email, cuenta de tienda, planilla/descuento de empleado, saldo/credito, mobile, estados vacio/carga/error.

## 2. Estado actual del codigo

- **No existe perfil/detalle de cliente.** Rutas en `src/AdminApp.tsx:268`: solo `/clientes` (`CustomerListView`). Navegacion: `navSections.ts:130` `canView('clientes')`.
- `src/ui/features/customers/CustomerListView.tsx` (845 lineas, NO migrado a primitivas R1-R4): tabla/cards con `window` de acciones por boton (Editar, Historial, `CustomerLinkControls`, Hacer pedido), modal de crear/editar embebido (3 secciones: identificacion, contacto/ubicacion, configuracion: price_type, status, vendedor, notas internas), select inline de vendedor (`canAssignSeller`).
- `components/CustomerHistoryModal.tsx` (183 lineas): **ya hace una mini-version del perfil**: `orderService.getCustomerStats(id)` (total_orders, total_amount, avg_ticket; excluye Draft/Cancelled) + `orderService.getOrders(tenantId, 1, '', {customerId}, 5)` + enlace `/pedidos?customer_id=` + detalle `/pedidos/:id`. Strings hardcodeados en espanol.
- `CustomerLinkControls`/`LinkStoreAccountModal`/`GuestBadge`/`LinkedBadge`: vinculo cliente<->cuenta de tienda (solo admin/supervisor, RPC `admin_*_customer_*`), invitados WhatsApp (`source='whatsapp'`).
- `hooks/useCustomerManagement.ts` (248): estado del modal crear/editar + `handleAssignSeller` + lista de vendedores.
- `store/customerStore.ts`: lista paginada (PAGE_SIZE 20), `filters.hideGuests=true` por defecto. NO tiene `getById`.
- `services/customerService.ts`: `getCustomers`, `createCustomer`, `updateCustomer` (cleanData con email), `updateCustomerSeller`, `previewLink/linkStoreAccount/unlinkStoreAccount`. **No hay `getCustomerById`.**
- Modelo `Customer` (customers): `id, tenant_id, assigned_seller_id, business_name, contact_name, phone, address, department, municipality, identification_number, internal_code, notes, status ('activo'|'inactivo'), price_type ('empleado'|'cliente'|'mayoreo'), source ('whatsapp'|null), email, auth_user_id, linked_at, created_at, deleted_at` + embed `seller:user_profiles!customers_assigned_seller_id_fkey(full_name)`. **No existen** columnas de saldo/credito/pagos/frecuencia/recurrencia ni vinculo con planilla/empleados (rg de `customer` en planilla = 0 resultados; "Compras se descuentan en planilla" es solo texto estatico por price_type).
- Pedidos por cliente: `OrderFilters.customerId` (`applyOrderFilters`), `getOrders` (select `ORDER_LIST_SELECT` con customers + vendedor; con `withItems` agrega `order_items` + `products`), `getLastOrderForCustomer`, `getCustomerStats`. `/pedidos?customer_id=` ya se lee en `orderListParams.ts:68`. Indice `idx_orders_tenant_customer` existe (20260320182000). Detalle `/pedidos/:id` existe.
- **"Volver a pedir" ya existe como "Duplicar pedido"**: `orderStore.duplicateSpecificOrder(order)` + RPC `resolve_order_for_duplicate(p_order_id)` (INVOKER, RLS del usuario, resuelve lote activo vigente por identidad nombre/calibre/calidad, precio actual, avisa omitidos) + `useOrderActions.handleDuplicateOrder(order, onDuplicated)` (ConfirmModal + toast `buildDuplicateNotice`) → deja borrador y luego `navigate('/resumen-pedido')`/`/catalogo`. `orderRowActions.ts` ya modela `duplicate`, `viewPdf`, `viewDetail`. Ver PDF: `handleViewOrder` (useOrderActions/DispatcherDashboard).
- "Hacer pedido": `useOrderStore.setCustomer(c)` + navigate `/catalogo` (ya en la lista).
- WhatsApp: `utils/whatsappUtils.openWhatsApp(phone)`; `utils/phoneUtils.formatPhoneForDisplay`.
- Permisos/RLS: `canView('clientes')` en nav; RLS `customers_select` = `check_access('clientes','view', assigned_seller_id)` (scope all/own/team): un vendedor con scope `own` solo ve sus clientes (y por tanto solo podria abrir su perfil); `orders_select` = `check_access('pedidos','view', seller_id)`: los pedidos visibles tambien dependen del scope. `canAssignSeller` = admin/supervisor. No hay ruta protegida por rol para `/clientes`.
- Primitivas reutilizables: `PageHeader`, `StatCard(label,value,hint,tone,hintTone)`, `FilterChips`, `Badge` (variantes success/primary/alert/neutral/whatsapp/web/pending/approved/...), `StatusBadge`, `RowActionsMenu(items,onSelect,triggerLabel,presentation popover|sheet,triggerContent)`, `SidePanel`, `Pagination`, `Tabs`, `Avatar`, `ConfirmModal`, `Skeleton`, `Banner`, `HomeBlock` (bloque con loading/error/retry, en `reports/home`), `useMediaQuery`, `svTime` (`svParts`, `svMidnightMs`, `svDayBounds`, `DAY_MS`, offset SV -6), `formatMoney/formatInt(n, lang)` (hoy en `products/list/format.ts`; candidato a mover a `utils`).
- Tests existentes de customers: `CustomerListView.test/email.test`, `useCustomerManagement.test/email.test`, `customerStore.test`, `customerService.test/link.test`, `CustomerLinkControls.test`, `LinkStoreAccountModal.test`.
- i18n: namespaces `customers`/`products` en deuda [EN] (ratchet: solo claves nuevas con ingles real).

## 3. Tabla de brechas (elemento del PDF -> datos / costo / DB)

| Elemento PDF | Dato existe | Costo de consulta | Migracion/RPC |
|---|---|---|---|
| Ruta `/clientes/:id`, enlace "< Clientes", breadcrumb | NO (ruta nueva) | — | no |
| Cargar cliente por id | `customers` + embed seller (RLS) | 1 query por id | no (agregar `customerService.getCustomerById`) |
| Avatar iniciales, razon social | SI | — | no |
| Chip `Activo` / `Lista: Cliente` | SI (`status`, `price_type`) | — | no (mapeo i18n: Cliente/Mayoreo/Empleado; "Inactivo" tambien) |
| "Cliente desde octubre 2026" | PARCIAL: `created_at` de la ficha (no el primer pedido) | — | no; ojo: fichas importadas/vinculadas pueden tener fecha de alta != primera compra |
| "compra cada semana, normalmente los lunes" | DERIVABLE de fechas de pedidos | 1 query ligera (created_at de pedidos de venta) | no (calculo cliente-side con `svParts`) |
| Contacto / Telefono / WhatsApp | SI (`contact_name`, `phone`) | — | no |
| Direccion de entrega | PARCIAL: `address`, `municipality`, `department`; el PDF muestra solo "San Salvador" | — | no (definir: municipality fallback department, address en tooltip/segunda linea) |
| Vendedor ("Sin asignar" en rojo) | SI (`assigned_seller_id` + embed) | — | no |
| `Pedido recurrente` (header, menu fila, panel) | NO | — | FUERA de alcance (R7 recurrentes) |
| `Hacer pedido` | SI (`setCustomer` + `/catalogo`) | — | no |
| Menu `...` del header | PARCIAL: acciones existen (Editar -> modal actual, Asignar vendedor, Desactivar via status, Vincular cuenta) | — | no |
| KPI Total comprado + "En N pedidos" | SI (`getCustomerStats` suma `total_amount` != Draft/Cancelled) | trae TODAS las filas del cliente (cientos max/cliente; aceptable) | no; pero regla de "venta" debe alinearse con D2 (`ORDER_SALE_STATUSES`: Approved/In Preparation/Delivered) — hoy incluye Pending |
| KPI Compra cada N dias (+ dia habitual) | DERIVABLE | misma query de fechas (promedio o mediana de intervalos; moda del dia de semana en hora SV) | no; definir con <2 pedidos ("Sin datos") y regla (mediana recomendada) |
| KPI Sin comprar desde hace N dias + fecha ultimo pedido | DERIVABLE (max created_at de ventas; `svMidnightMs`) | misma query | no; alerta/tono cuando N > 2x frecuencia? (no esta en el PDF) |
| Historial de pedidos: numero, fecha, nota | SI (`order_number`, `created_at`, `notes`) | `getOrders` con `customerId`, paginado | no |
| Historial: "4 productos · 23 cajas" | NO en select de lista: requiere `order_items` (count lineas, sum quantity) | con `withItems`/embed `order_items(quantity)` agrega ~N filas por pedido; para 20 pedidos/pagina es barato | no (embed) — RPC solo si se quiere agrupar por identidad (producto distinto = key nombre/calibre/calidad, no por lote) |
| Historial: estado chip | SI (`StatusBadge`/Badge por estado) | — | no |
| Historial: total | SI | — | no |
| "5 pedidos" contador | SI (`count:'exact'`) | head-count | no (incluye Cancelled; el KPI no: documentar) |
| Menu fila: Volver a pedir | SI (`duplicateSpecificOrder` + `resolve_order_for_duplicate`) | 1 RPC + `getProductsByIds` | no |
| Menu fila: Ver detalle / Ver PDF | SI (`/pedidos/:id`, `handleViewOrder`) | — | no (el PDF depende del acoplamiento de `useOrderActions`: verificar) |
| Menu fila: Registrar como recurrente | NO | — | FUERA |
| Panel "Su pedido de siempre": productos + cajas | DERIVABLE: agregar items de los ultimos N pedidos de venta por identidad (nombre/calibre/calidad) y tomar los mas repetidos / cantidad tipica | N pedidos x `order_items(quantity, products(name,caliber,quality,image_url))` (N=5) | no si cliente-side; RPC si se quiere precio vigente por conjunto |
| Panel: foto del producto | PARCIAL: `products.image_url` del lote del pedido; si el lote ya no esta activo la foto puede faltar | embed | no (fallback a lote vigente via resolver) |
| Panel: "Total con precios de hoy $521.00" | NO directo: `resolve_order_for_duplicate` resuelve por `order_id`, no por un set sintetico | requiere resolver identidades -> lote activo + precio | RPC nueva `resolve_items_for_reorder(keys[])` (o reutilizar sobre el ultimo pedido) |
| Panel: Volver a pedir (del conjunto sintetico) | NO (solo duplica un pedido real) | — | idem RPC; alternativa: duplicar el ultimo pedido |
| Notas internas, email, cuenta de tienda vinculada, invitado WhatsApp, notas | SI, pero NO aparecen en el PDF | — | no; DECIDIR donde viven (preservar) |
| Responsive/mobile, estados vacio/carga/error, cliente inexistente/sin acceso | NO en PDF | — | definir (reusar `HomeBlock`, `Skeleton`, `Banner`) |

**Veredicto DB**: el perfil completo (cabecera + 3 KPIs + historial + "Volver a pedir" de una fila) es **100% frontend** con datos existentes. El unico elemento que de verdad pide DB nueva es el total "con precios de hoy" y el "Volver a pedir" del conjunto sintetico del panel "Su pedido de siempre" (y a la larga recurrentes, fuera de alcance). Nada requiere columnas nuevas.

## 4. Enfoques

| # | Enfoque | Pros | Contras | Esfuerzo |
|---|---|---|---|---|
| A | **Frontend-only completo**: `/clientes/:id`, `useCustomerProfile` (cliente + stats + historial), KPIs calculados de UNA query de fechas/totales del cliente, historial paginado con embed de lineas, "Volver a pedir" via `duplicateSpecificOrder` existente, panel "Su pedido de siempre" calculado cliente-side de los ultimos 5 pedidos, total aproximado con precio del ultimo lote conocido | cero migracion/riesgo prod; reusa duplicar; rapido | "total con precios de hoy" aproximado o sin precio vigente real; el "Volver a pedir" del panel seria "duplicar el ultimo pedido" (no el conjunto agregado); stats calculadas en cliente leen todas las filas | Medium |
| B | **A sin el panel "Su pedido de siempre"** (R5a) y panel + RPC en un cambio siguiente (R5b junto a recurrentes) | R5a pequeno y 100% seguro; el panel solo cobra sentido con "pedido recurrente" (que esta fuera) | el PDF queda incompleto (falta la mitad derecha) | Low-Medium |
| C | **A + RPC de agregados** (`get_customer_profile_stats(p_customer_id)` -> total, #pedidos, intervalo, dia habitual, ultimo pedido; y `resolve_items_for_reorder`) | numeros correctos y baratos a escala; precio de hoy exacto; una sola ida | migracion + rollback + RLS INVOKER + autoverificacion SQL (el repo exige el patron); push a main aplica a PRODUCCION; mas superficie | High |
| D | **Reemplazar `CustomerHistoryModal`** por el perfil y retirar el modal | un solo lugar | rompe tests/flujo de la lista R4b hasta que exista; mejor dejar el modal hasta R4b o redirigir "Historial de pedidos" del menu de la lista al perfil | Low |

## 5. Recomendacion

**Enfoque B ahora (R5a frontend-only, sin panel "Su pedido de siempre"), y panel + RPC como R5b** junto con el diseno de pedidos recurrentes (R7), porque:
1. El panel depende conceptualmente del pedido recurrente (CTA "Registrar pedido recurrente") y de precios vigentes (RPC nueva); no aporta sin eso.
2. R5a cubre "Datos y contacto en un solo lugar", "Total comprado, cada cuanto compra y dias sin comprar" y "Historial con Volver a pedir" (3 de las 4 notas del slide), todo con codigo existente.
3. Si el usuario prefiere ver la pantalla completa: Enfoque A (panel de solo lectura con "Volver a pedir" = duplicar el pedido mas reciente y total omitido o etiquetado "estimado"), sin RPC.

Detalles recomendados de R5a:
- Ruta `/clientes/:id` en `AdminApp` (lazy, sin ProtectedRoute por rol; el acceso lo da RLS: cliente invisible -> estado "No encontrado o sin acceso"), `ROUTES` constante.
- Hook `useCustomerProfile(id)` con tres bloques independientes (cliente / KPIs / historial) cada uno con `HomeBlock`-like loading/error/retry (patron R6a).
- KPIs: UNA consulta `orders` del cliente (`created_at,total_amount,status`, estados de venta D2) + funciones puras testeables (`buildCustomerKpis(orders, now)`) usando `svParts`/`svMidnightMs` (TZ El Salvador). Mediana de intervalos para "compra cada"; moda de dia de la semana; "sin comprar" desde el ultimo.
- Historial: `getOrders(..., {customerId}, 10)` + embed `order_items(quantity)` para "N productos · M cajas"; paginacion `Pagination` 10/pagina; menu fila con `RowActionsMenu` (Volver a pedir, Ver detalle, Ver PDF).
- "Volver a pedir": reutilizar `handleDuplicateOrder` (ConfirmModal + aviso de omitidos) y navegar a `/resumen-pedido`.
- Menu `...` del header: Editar cliente (abre el modal actual extraido a componente reutilizable), Asignar vendedor (si `canAssignSeller`), Vincular cuenta de tienda (si aplica), Desactivar/Reactivar.
- `CustomerHistoryModal` se conserva hasta que R4b lo reemplace por el enlace al perfil.

**Split y dependencia con R4b**: R5a no depende de R4b (la ruta y la pantalla se construyen solas, accesibles escribiendo la URL y desde el modal actual). Orden sugerido: **R5a perfil -> R4b lista** (R4b entonces enlaza el nombre y "Historial de pedidos" del menu a `/clientes/:id`, resolviendo Q18 de R4 con enlace real). Alternativa R4b primero: la lista queda con texto sin enlace temporalmente (decision ya tomada en Q18). Ambos extraen el modal de edicion: coordinar para extraerlo UNA vez (idealmente en R5a, R4b lo reutiliza).

## 6. Riesgos

- **Definicion de "venta"/"Total comprado"**: `getCustomerStats` incluye Pending (todo != Draft/Cancelled); R6a/D2 define venta = Approved|In Preparation|Delivered. Si el perfil usa D2, difiere del modal historico y de la expectativa del PDF (4 de 5 pedidos: excluye Cancelado; un Pending recien entrado? ). Decidir una sola regla y compartir constante.
- **Escala**: stats y KPIs leen todas las filas de pedidos del cliente. Aceptable para cientos; con miles conviene RPC. Limite de 1000 filas por defecto de PostgREST: paginar o fijar `.limit` explicito (riesgo de totales truncados silenciosamente).
- **RLS/alcance**: vendedor `own` solo ve sus clientes/pedidos; el perfil debe manejar "no encontrado/sin acceso" sin filtrar existencia. `duplicateSpecificOrder` exige el join `customers` (ya manejado con error legible).
- **Timezone**: dia habitual y dias sin comprar deben usar hora SV (`svParts`), no `getDay()` local ni UTC.
- **Datos de ejemplo del PDF**: solo PED-20261124-0009 es real; "compra cada 7 dias" con 4 pedidos es poca muestra: definir umbral minimo (>=3 pedidos?) y textos de "sin datos suficientes".
- **Funciones fuera del PDF que hay que preservar**: edicion completa, email, notas internas, vinculo de cuenta de tienda, badge invitado, estado inactivo, vendedor asignable. Si el perfil no las muestra, se pierden accesos.
- **`CustomerListView` sin primitivas y con tests**: extraer el modal de edicion toca `useCustomerManagement` y los tests `CustomerListView*.test` (riesgo de regresion); hacer extraccion con tests de caracterizacion primero (Strict TDD).
- **"Ver PDF"**: la generacion vive en `useOrderActions`/`handleViewOrder`, acoplada a vistas de pedidos; verificar que se pueda invocar desde otra pantalla sin arrastrar estado.
- **Fotos**: `image_url` por lote; el lote del pedido puede estar agotado/inactivo -> placeholder.
- **Push a main aplica migraciones a PRODUCCION**: por eso R5a recomienda 0 migraciones; un RPC (R5b) exige rollback + autoverificacion + revisar RLS.
- **i18n**: `customers` en deuda [EN]; claves nuevas bajo un namespace nuevo (`customerProfile`) con ingles real; strings hardcodeados del modal historico no se reusan.
- **Mobile**: no esta en el PDF; las dos columnas (historial + panel) deben apilarse; menu de fila en `presentation="sheet"`.
- **Tailwind v4**: usar clases literales/tokens existentes (`status-*`, `surface-paper`); el borde verde del panel y chips verde claro pueden no tener token.

## 7. Preguntas para el usuario (con recomendacion)

1. **Alcance/split**: ¿R5a = perfil sin panel "Su pedido de siempre" (panel + RPC en R5b junto a recurrentes)? Rec: SI, porque el panel solo cobra sentido con recurrentes y precios vigentes.
2. **Orden con R4b**: ¿R5 (perfil) antes que R4b (lista) para que R4b enlace el nombre a `/clientes/:id`? Rec: SI, R5a primero; R4b enlaza nombre y "Historial de pedidos" al perfil.
3. **Pedido recurrente**: confirmar que los botones "Pedido recurrente", "Registrar como recurrente" y "Registrar pedido recurrente" NO se renderizan (ni deshabilitados). Rec: omitirlos; sin placeholders.
4. **Regla de "Total comprado" y "En N pedidos"**: ¿estados de venta D2 (Aprobado/En preparacion/Entregado) o los de hoy (todo menos Borrador/Cancelado, incluye Por aprobar)? Rec: D2 via `ORDER_SALE_STATUSES`; el contador del historial ("5 pedidos") sigue incluyendo Cancelados sin Borradores.
5. **"Compra cada N dias"**: ¿mediana de intervalos entre pedidos de venta, minimo 3 pedidos, y "dia habitual" = moda del dia de semana en hora SV? Con menos datos, "Sin datos suficientes". Rec: SI.
6. **"Sin comprar desde hace N dias"**: ¿solo informativo o con tono de alerta (p. ej. N > 2x la frecuencia, `hintTone="negative"`)? Rec: solo informativo en R5a; alerta cuando haya definicion de negocio.
7. **"Cliente desde"**: ¿`created_at` de la ficha o fecha del primer pedido? Rec: `created_at` de la ficha (mes y ano, localizado).
8. **Direccion de entrega**: ¿mostrar `municipality` (fallback `department`) y la direccion completa en segunda linea/tooltip? Rec: SI.
9. **Menu `...` del encabezado** (no definido en el PDF): ¿Editar cliente, Asignar vendedor (admin/supervisor), Vincular cuenta de tienda, Desactivar/Reactivar? Rec: SI, mismas reglas de permiso que la lista actual.
10. **Edicion**: ¿"Editar cliente" abre el modal actual (extraido a componente compartido con la lista) o edicion inline en el perfil? Rec: modal extraido, reutilizado por R4b.
11. **Datos fuera del PDF** (email, notas internas, cuenta vinculada, badge invitado): ¿los mostramos en la tarjeta de datos (fila extra colapsable) o solo en el modal de edicion? Rec: badges (invitado/vinculado) junto a los chips y notas/email en el modal de edicion; nada nuevo en la cabecera.
12. **Historial**: ¿10 pedidos/pagina con `Pagination`, orden mas reciente primero, "4 productos" = lineas por identidad (nombre/calibre/calidad) y "23 cajas" = suma de cantidades? Rec: SI (lineas distintas por `product_key`; si es costoso, contar lineas crudas).
13. **Fila del historial**: ¿clic en la fila abre `/pedidos/:id`? Rec: SI, ademas del menu.
14. **"Volver a pedir"**: ¿reusar tal cual "Duplicar pedido" (ConfirmModal, precios vigentes, aviso de omitidos, borrador -> `/resumen-pedido`)? Rec: SI, sin cambios de comportamiento.
15. **Quien ve el perfil**: ¿misma visibilidad que Clientes (`canView('clientes')` + RLS por alcance)? Cliente fuera de alcance -> "No encontrado o sin acceso". Rec: SI.
16. **`CustomerHistoryModal`**: ¿se conserva hasta R4b y luego se elimina (el menu "Historial de pedidos" de la lista pasa a navegar al perfil)? Rec: SI, conservar ahora.
17. **Mobile**: ¿una columna apilada (cabecera -> KPIs en 1 columna -> historial como cards) con menu de fila en sheet? Rec: SI.
18. **i18n**: ¿namespace nuevo `customerProfile` con ingles real (sin tocar la deuda de `customers`)? Rec: SI.
19. **Si se pide el panel completo ya (Enfoque A)**: ¿aceptas "Volver a pedir" = duplicar el pedido mas reciente y el total mostrado como "estimado"/omitido en vez de crear una RPC? Rec: preferible diferir (pregunta 1); si no, omitir el total.
20. **Mover `formatMoney`** de `products/list/format.ts` a `src/utils` para compartirlo (Inicio, Productos, Perfil). Rec: SI, refactor minimo dentro de R5a.

## Listo para propuesta

Si, tras responder principalmente 1, 2, 4 y 9-11. Proponer `rediseno-r5a-perfil-cliente` (frontend-only, 0 migraciones).
