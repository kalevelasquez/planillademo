## Exploration: historial-y-repetir-pedidos (historial de pedidos completo + "Repetir pedido" en la tienda, y vinculacion cliente-cuenta)

### Current State

**Historial de la tienda**
- `store_list_my_orders()` (latest `20261215090000_aprobacion_pedidos_web.sql:390-447`): SECURITY DEFINER, rechaza personal interno (`user_profiles`, :406), resuelve el cliente por `customers.auth_user_id = auth.uid()` (:410) y filtra `o.origin = 'web'` (:440) => los pedidos de empleados NO aparecen. No devuelve `order id` ni `product_key`; items agrupados por `lower(name), caliber, quality` (:434). Devuelve `status` CRUDO + `rejection_reason` solo si Cancelled (:438). No excluye `Draft` (hoy no importa porque los Draft son origin 'interno').
- UI: `OrderStatusList.tsx` usa `KNOWN_STATUS = ['Pending','Approved','InPreparation','Delivered','Cancelled']`. **BUG existente**: la BD usa `'In Preparation'` (con espacio; CHECK en `20260311010000_sync_order_statuses.sql:19-20`), asi que un pedido en preparacion cae en `unknown` ("En proceso", `common.json:2731`) y nunca muestra "En preparacion". Hoy las claves i18n son Pending="Pendiente de confirmacion", Approved="Confirmado", InPreparation, Delivered, Cancelled (`public/locales/es/common.json:2725-2731`).
- `MyOrder`/`MyOrderItem` (`src/services/storeService.ts:323-341`, `listMyOrders` :385-397) y `useMyOrders.ts`, `MyOrdersPage.tsx` (container) existen y tienen tests.

**Carrito**
- `src/store/cartStore.ts`: persistido (`teknergy-cart-v1`), `CartItem{productKey,name,caliber,quality,price(estimado),imageUrl,qty}`, `add(StoreProduct, qty)` devuelve `'soldOut'` si `availability !== 'Disponible'` (:90), tope `MAX_ORDER_ITEMS=30`, `MAX_ORDER_QUANTITY=500`. El servidor recalcula todo: `store_create_order` solo recibe `product_key`+`quantity`. => el carrito YA habla product_key: repetir pedido = rellenar el carrito con `(productKey, qty)` y dejar que el checkout valide.

**Catalogo / disponibilidad**
- `store_catalog_groups` (`20261128100000_rpcs_catalogo_tienda.sql:48-106`): agrupa lotes `status='active'` por `md5(lower(name)||'|'||coalesce(caliber,'')||'|'||coalesce(quality,''))` (:65); `availability = 'Disponible' si sum(available_quantity)>0`, precio/imagen del lote representativo. Si un product_key no aparece en el grupo => todos sus lotes estan inactivos/borrados/renombrados. Expuesto via `store_list_products` / `store_get_product(p_tenant_id, p_product_key)` (anon). No existe RPC batch por lista de keys (`storeService.getProduct` es 1 llamada por key, :117-122).
- `store_place_order_internal` (`20261217100000_pedidos_whatsapp_rpcs.sql:54-198`): FIFO sobre lotes activos, SW002 (product_unavailable) / SW001 (stock insuficiente); crea Pending origin 'web', stock se descuenta al aprobar. `store_create_order` (:209-270) exige cliente activo, correo confirmado (**SW007, :247-250**), max 3 Pending web.

**Interaccion con la carga de inventario por Excel (la preocupacion del cliente)**
- Upsert por identidad de lote (name, caliber, brand, quality, shipment_number) en `productService.syncProducts` (~:370-374) + RPC `sync_inventory_catalog` (`20261129090000_blindar_rpcs_definer.sql:617-666`): lotes activos ausentes del Excel se BORRAN si no estan en `order_items` (:642-646) y pasan a `status='unavailable'` si tienen historial (:650-652). Consecuencias para el historial: (1) el historial NUNCA se rompe (los lotes referenciados se conservan, FK `order_items.product_id`); (2) "Repetir" por `product_key` sobrevive a recargas mientras `name/caliber/quality` no cambien, incluso si cambia el lote/embarque/precio/stock (la key es independiente de brand y shipment_number); (3) producto renombrado o con calibre/calidad editado en el Excel => key distinta => el item aparece "ya no disponible" (limitacion conocida, documentar). (4) normalizacion: la key usa `lower(name)` sin trim/unaccent; diferencias de espacios/tildes en el Excel generan keys nuevas (riesgo menor, mismo comportamiento que el catalogo hoy).
- Conclusion: SI es viable repetir pedidos; hay que resolver el item por product_key contra el catalogo ACTUAL, nunca por `product_id` de lote.

**Vinculo cliente <-> cuenta**
- `customers.auth_user_id` (unique index `uq_customers_auth_user_id`) y `customers.email` existen (`20261127100000_handle_new_user_ramificado.sql:43-50`). `handle_new_user` (:55-112) en rama tienda SIEMPRE inserta una fila nueva (`ON CONFLICT (auth_user_id) DO NOTHING`); no mira email/telefono existentes.
- **Timing (verificado)**: `on_auth_user_created` es `AFTER INSERT ON auth.users` (`20260504173000...sql:46-48`). Con confirmacion de correo activa (la tienda la exige: SW007, `EmailConfirmedPage`, `emailRedirectTo` en `storeAuthService.ts:103`), la fila se crea en el `signUp` con `email_confirmed_at = NULL`. => vincular por email dentro de `handle_new_user` permite que CUALQUIERA se registre con el correo de otro cliente (sin poder confirmarlo) y se quede con su historial. **Inseguro; descartado.** Ya existen triggers `AFTER UPDATE ON auth.users` en el proyecto (`on_user_confirmed_update_profile`, `20260228002319...sql:38-43`; `tr_sync_auth_user`), asi que el patron es viable en este Supabase.
- **El admin NO captura email**: el formulario de clientes (`CustomerListView.tsx` ~:643-784) no tiene campo email y `Customer`/`CreateCustomerDTO` (`customerService.ts:3-28`) no lo incluyen. Hoy los clientes de ImporFrut en `customers` tienen `email` NULL salvo los creados por la tienda => **el auto-vinculo por email no matchea nada hasta que se capture/cargue el correo**.
- Clientes invitados WhatsApp: `source='whatsapp'`, `auth_user_id NULL`, CHECK `customers_guest_no_account_chk` (`20261217090000...:208`).
- Permisos clientes: RLS `customers_update` = `check_access('clientes','edit',assigned_seller_id)` (`20260318000000...:154`); matriz: admin/supervisor `all`, vendedor `own`. Patron RPC interno: `assert_internal_user()` + `has_permission(...)` (ej. `approve_web_order`, `20261215090000...:127-131`).
- Unica FK a `customers(id)` hallada: `orders.customer_id` (`20260221000000_init_schema.sql:71`).

**Pedidos de staff**
- `create_direct_order_atomic` (`20261129090000...:113+`) inserta `Approved`, origin default 'interno'; borradores via `orderService.upsertDraft` ('Draft', origin 'interno'). Estados internos: Draft, Pending (web, o interno legacy), Approved, In Preparation, Delivered, Cancelled.

**Admin "Duplicar / Repetir ultimo pedido" (bug latente)**
- `orderStore.duplicateSpecificOrder` (`src/store/orderStore.ts:187-247`): toma `item.products.id` (id de LOTE), llama `productService.getProductsByIds` (`productService.ts:509-521`, SIN filtro de status/stock) y reinserta el lote tal cual, con `unitPrice: item.unit_price` historico (:208). Tras una recarga: puede re-agregar lotes `unavailable` (los conservados por tener historial) a precio viejo; y un producto que ahora vive en un lote nuevo se descarta en silencio (`if (!liveProduct) continue`, :203). Ademas hay contradiccion de comentarios: :196 dice "precios vigentes (CA4)" y :208 "preservar precio negociado": decision de producto pendiente. Usado desde `useOrderActions.ts:351` y `CatalogView.tsx:209`.

### Affected Areas
- `supabase/migrations/` (NUEVAS): helper `store_product_key(name,caliber,quality)` IMMUTABLE (evita drift de la expresion md5), nuevo `store_list_my_orders` (DROP+CREATE; cambia firma), RPC batch de disponibilidad por keys, funcion interna `link_customer_to_auth_user`, trigger en `auth.users` (UPDATE OF email_confirmed_at) + ajuste de `handle_new_user`, backfill de cuentas ya confirmadas, RPC admin `admin_link_customer_to_store_account` (+ unlink), AUTOVERIFICACION DO-block (patron del repo).
- `src/services/storeService.ts` (`MyOrder` + `id`, `customerStatus`, items con `productKey`; nuevo `getProductsByKeys`), `src/ui/features/store/components/OrderStatusList.tsx` (+ boton Repetir, estados nuevos, fix 'In Preparation'), `pages/MyOrdersPage.tsx`/`hooks/useMyOrders.ts`, `src/store/cartStore.ts` (accion `addMany`/`replaceWith` con tope 30 y sanitizado), `src/config/storePaths.ts` (ruta carrito).
- `public/locales/{es,en}/common.json` (estados, boton, mensajes de repetir, UI vincular).
- Admin: `CustomerListView.tsx` + `customerService.ts` + `useCustomerManagement.ts` (campo Email + boton/modal "Vincular con cuenta de la tienda"), `orderStore.ts` + `productService.ts` (fix duplicar).
- Specs a tocar (delta): `store-web-orders`, `store-customer-accounts`, `store-public-catalog`, `customers-guest-visibility`, `web-order-approval` (solo si cambia el significado de Pending/Approved para el cliente).

### Approaches

**(b) Historial: ampliar `store_list_my_orders`**
- Unico enfoque razonable: quitar `origin='web'`, excluir `Draft`, devolver `order_id`, `customer_status` ya mapeado en servidor, `product_key` por item. El mapeo vive en SQL (nunca se filtra el estado interno ni notas/vendedor; tambien arregla el mismatch 'In Preparation'). Mantener `LIMIT 100`. `rejection_reason` solo para `origin='web'` Cancelled (un cancelado interno no tiene motivo pensado para cliente).
- Mapeo propuesto a los 4 estados: Pending (web o legacy) -> **Recibido**; Approved -> **Recibido**; In Preparation -> **En preparacion**; Delivered -> **Entregado**; Cancelled -> **Cancelado**; Draft -> oculto. **Ambiguedad**: hoy el cliente ve "Pendiente de confirmacion" vs "Confirmado"; con 4 estados esa diferencia desaparece y el cliente web no sabe cuando ImporFrut acepto su pedido. Opcion recomendada: devolver ademas `awaiting_confirmation boolean` (origin='web' AND status='Pending') y mostrar "Recibido" + sub-etiqueta "Pendiente de confirmacion" solo ahi. Pregunta abierta para el usuario.
- Datos del staff pueden traer descuentos de linea/orden: mostrar `total_amount` y `total_price` historicos tal cual; nunca usarlos para repetir.

**(a) Repetir pedido por product_key**
1. **RPC batch publico `store_get_products_by_keys(p_tenant_id, p_keys text[])`** (envuelve `store_catalog_groups`, max 30 keys) + `store_list_my_orders` devuelve `product_key`. El cliente cruza (qty del pedido, precio/disponibilidad actual), agrega al carrito las `Disponible` y lista las "ya no disponibles" (key ausente o `Agotado`). Pros: 1 request, sin estado en servidor, reutilizable, datos 100% publicos (mismo contrato que el catalogo), logica del carrito intacta. Contras: confia en que el cliente mande las keys de SU pedido (inocuo: solo lee catalogo publico). Effort: Medio-bajo.
2. **RPC autenticado `store_reorder_preview(p_order_id)`**: valida propiedad del pedido y devuelve lineas con disponibilidad. Pros: un solo viaje desde el id; cantidades autoritativas. Contras: mas SQL (ownership, SECURITY DEFINER extra), duplica lo que 1 ya resuelve, acopla UI a la forma del pedido. Effort: Medio.
3. **Client-side con `getProduct(key)` x N (sin RPC nuevo)**: Pros: cero SQL. Contras: hasta 30 requests, cascada de errores parciales, lento en movil. Effort: Bajo, calidad baja.
- Semantica de carrito: **sumar** al carrito existente (clamp 500, tope 30 lineas; si excede, reportar cuantas no entraron) o **reemplazar** con confirmacion si el carrito no esta vacio (pregunta abierta). Cantidad: si hay stock parcial (`sum(q) < qty`) el catalogo solo dice Disponible/Agotado, asi que se agrega la cantidad original y el checkout responde SW001 (UX ya existente); alternativa: exponer stock en el RPC (rompe el criterio actual de no exponer cantidades).
- Resultado de UI: toast/aviso "Agregamos N productos; M ya no estan disponibles: <lista>", luego navegar al carrito. Precio mostrado = actual del catalogo (estimado; el servidor recalcula).

**(c) Vinculo automatico por email**
- **C1 (descartado)**: link en `handle_new_user` (INSERT). Inseguro (ver Timing).
- **C2 (recomendado)**: funcion interna `link_customer_to_auth_user(p_auth_user_id)` invocada por (i) trigger `AFTER UPDATE OF email_confirmed_at ON auth.users WHEN (OLD IS NULL AND NEW IS NOT NULL)` y (ii) `handle_new_user` solo si `NEW.email_confirmed_at IS NOT NULL` en el INSERT (cubre autoconfirm/usuarios creados confirmados). Reglas: usuario sin fila en `user_profiles`; tenant = tienda habilitada; candidatos = `customers` con `lower(btrim(email)) = lower(btrim(auth.email))`, `auth_user_id IS NULL`, `deleted_at IS NULL`, `source IS DISTINCT FROM 'whatsapp'`, del tenant de la tienda; **exactamente 1 candidato** (0 o >1 => no vincula, queda para el boton manual). Efecto, en una transaccion y con `FOR UPDATE`: mover `orders` de la fila auto-creada S a la fila del staff X (normalmente 0 pedidos, ya que SW007 impide comprar sin confirmar; el backfill/manual si puede tenerlos), completar en X los campos de contacto vacios con los de S, `S.auth_user_id = NULL` + soft-delete (`deleted_at`) y `X.auth_user_id = U`. Todo envuelto en `EXCEPTION WHEN OTHERS -> RAISE WARNING` (como `handle_new_user`) para NUNCA bloquear la confirmacion. Backfill unico en la migracion para cuentas ya confirmadas. Pros: seguro (el correo esta verificado), atomico y previo a cualquier pedido. Contras: toca un trigger en `auth.users` (patron ya usado); requiere que X tenga email.
- **C3**: vinculo perezoso dentro de los RPC del cliente (`store_list_my_orders`/`store_create_order`/`store_get_my_account`). Pros: sin trigger nuevo en auth.users. Contras: debe ejecutarse en TODOS los RPC antes de crear un pedido (si no, un pedido nuevo cuelga de S), costo en cada llamada, mas superficie para errores. Util solo como red de seguridad idempotente (`store_link_my_account()` post-login) si se descubre que el proyecto Supabase tiene autoconfirm.
- Decision pendiente de datos: **capturar email en el admin** (campo en alta/edicion de clientes, normalizado a minusculas, validado) y/o carga masiva; sin eso C2 no vincula a nadie. Index recomendado: `lower(btrim(email))` parcial `WHERE deleted_at IS NULL AND auth_user_id IS NULL`.
- Merge de duplicados ya existentes (cliente staff X + fila tienda S de una cuenta confirmada ya creada): lo cubre el backfill (mismas reglas) y el boton manual.

**(d) Vinculo manual (admin)**
- RPC `admin_link_customer_to_store_account(p_customer_id uuid, p_email text)`: `assert_internal_user()` + rol **admin/supervisor** (via `get_auth_roles()`; `has_permission('clientes','edit')` por si solo permitiria vendedores 'own', pero vincular expone TODO el historial a un tercero, asi que mejor restringido). Valida: cliente del tenant, no invitado WhatsApp, `auth_user_id IS NULL`; cuenta destino existe en `auth.users` con `email_confirmed_at NOT NULL`, no es staff (`user_profiles`), y tiene su fila S en el tenant tienda; luego usa la MISMA funcion interna de merge que C2. Errores con SQLSTATE propios mapeados a i18n. Complemento: `admin_unlink_customer_store_account(p_customer_id)` (corrige un vinculo erroneo; deja `auth_user_id NULL`). Auditoria: no hay tabla de auditoria evidente; al menos `RAISE LOG`/campo `linked_at/linked_by` (decidir en spec).
- UI: boton "Vincular con cuenta de la tienda" en la fila del cliente (`CustomerListView.tsx`, junto a Editar/Historial) con modal: email de la cuenta, confirmacion mostrando nombre/cantidad de pedidos que pasaran a ser visibles, y estado "Vinculado" (badge) cuando `auth_user_id` no es NULL (hay que exponer `auth_user_id`/`email` en el tipo `Customer` o un booleano `has_store_account`).

**(e) Duplicar pedido en admin**
- **E1 (recomendado)**: resolver por IDENTIDAD de producto: por cada item, tomar (name, caliber, quality) del lote original, buscar el lote `active` vigente con stock (FIFO, `entry_date` asc) de esa misma key, usar su precio actual (o el negociado, decision de producto) y devolver `skipped[]` para avisar "N productos ya no disponibles". Corrige tambien el descarte silencioso cuando el producto cambio de lote. Effort: Medio.
- **E2**: solo filtrar `getProductsByIds` por `status='active'` (y stock>0). Pros: 3 lineas. Contras: sigue perdiendo productos cuyo lote fue reemplazado por uno nuevo. Effort: Bajo.

### Recommendation
- (b) ampliar `store_list_my_orders` con mapeo de estado en servidor (+ `awaiting_confirmation` si el usuario lo acepta) y arreglar el bug 'In Preparation'.
- (a) opcion 1: `store_get_products_by_keys` + `product_key` en el historial + `cartStore.addMany`; resultado con lista de no disponibles.
- (c) C2: link al CONFIRMAR el correo (trigger UPDATE OF email_confirmed_at + INSERT-si-confirmado), 1 candidato exacto, merge transaccional, backfill; mas campo Email en el admin.
- (d) RPC admin/supervisor + modal, reutilizando la misma funcion de merge; incluir "desvincular".
- (e) E1 en el mismo cambio.
- Orden de entrega sugerido (cada paso desplegable solo): 1) migracion helpers+historial ampliado+estados; 2) repetir pedido; 3) email en admin + vinculo auto/backfill; 4) vinculo manual; 5) fix duplicar admin.
- Fuera de alcance: inventario por bodega (5 bodegas), cambio de email de la cuenta, vinculo por telefono (jamas automatico), notificaciones por cambio de estado, paginacion del historial (>100).

### Risks
- Seguridad/privacidad: un email mal tipeado por el staff expone el historial completo del cliente a un tercero que confirme ese correo; mitigar con confirmacion explicita + desvincular + mostrar al admin que se vera.
- Un trigger con error en `auth.users` bloquearia confirmaciones: obligatorio `EXCEPTION WHEN OTHERS` y autoverificacion; migracion auto-aplica al hacer push a main (probar con DO-block de autoverificacion como las anteriores).
- Verificar en el dashboard si "Confirm email" esta activo (no verificable desde el repo; `supabase/config.toml` no declara `[auth]`). Si hay autoconfirm, el trigger UPDATE no dispara y solo funciona el camino INSERT-confirmado (+ posible RPC perezoso de respaldo).
- Cambio de firma de `store_list_my_orders` (DROP+CREATE): coordinar front y migracion (el front desplegado antes que la migracion o viceversa rompe el historial); el front debe tolerar ambos formatos o desplegar juntos.
- Clientes staff con email NULL (estado actual) => el automatico no vincula; el valor real llega con captura/carga de emails.
- Cliente staff `inactivo` vinculado: `store_create_order` falla con SW008; el historial si se ve. Aclarar si es deseado.
- Renombres/ediciones de calibre/calidad en el Excel invalidan product_key (limitacion; se muestra "ya no disponible").
- Estado mostrado: perder "Confirmado" vs "Pendiente" (ver ambiguedad de mapeo).
- Pedidos de staff con descuentos: el total historico puede no coincidir con cantidad x precio actual; no se usa para repetir.
- Soft-delete de la fila S: confirmar que ninguna otra tabla/vista (dashboards, reportes) cuenta clientes con `deleted_at IS NULL` de forma que duplique o deje huecos.

### Open Questions
1. Mapeo de estados: Pending y Approved ambos "Recibido"? (recomendado: si, mas `awaiting_confirmation` para web Pending) o mantener "Pendiente de confirmacion"/"Confirmado" para web?
2. Repetir: sumar al carrito vs reemplazar (con confirmacion)?
3. Admin duplicar: precio vigente o negociado original?
4. Quien puede vincular manualmente: solo admin/supervisor (recomendado) o tambien vendedor sobre sus clientes?
5. Como se cargaran los emails de los clientes existentes de ImporFrut (captura manual en el formulario, importacion Excel de clientes)?
6. Confirmar que "Confirm email" esta ACTIVO en el proyecto Supabase.
7. Al vincular, se muestra el historial completo de la fila del staff (sin limite de antiguedad)?

### Ready for Proposal
Si. Decisiones del usuario recogidas (auto por email confirmado + boton manual; 4 estados; bodegas fuera de alcance). Resolver las preguntas 1-3 y 5 en la propuesta/specs; el resto son detalles de diseno.
