# Exploracion Batch E: pedidos por WhatsApp (change tienda-web-clientes)

Fecha: 2026-12-02. Rama feat/tienda-web-clientes (HEAD 4a68665). Solo lectura de codigo + investigacion web.

## Decisiones de negocio (vinculantes)
- 1 numero de WhatsApp comercial por tenant (el real esta pendiente).
- Alcance A+B: (A) boton "Pedir por WhatsApp" -> wa.me con mensaje prellenado; (B) la misma accion crea un pedido Pending con origen nuevo que entra a la bandeja /pedidos/web. Debe funcionar para clientes NUEVOS sin cuenta (nombre, telefono, direccion) y para logueados.
- Bot: fuera de alcance (solo investigacion).

## Hallazgos de codigo

### 1. Checkout actual
- `src/ui/features/store/pages/CheckoutPage.tsx:20-48` llama `createStoreOrder(items.map({productKey, quantity}), notes)`; ruta tras `StoreAuthGuard` (`src/App.tsx:62-63`). Pantalla de exito: `:50-75`.
- `src/services/storeService.ts:193-211` `createStoreOrder` -> `storeSupabase.rpc('store_create_order', {p_items:[{product_key,quantity}], p_notes})`; mapa SQLSTATE->i18n `:153-162` (SW002..SW008, 42501); SW001 propaga solo nombre de producto (`:166-169`). Limites espejo `:127-128` (30 items, 500 qty).
- RPC `supabase/migrations/20261208100000_rpc_store_create_order.sql:58-235` (DEFINER, search_path fijo, EXECUTE solo `authenticated` `:234-235`):
  - identidad: `auth.uid()` (`:71,100`) -> rechaza personal con user_profiles (`:105`) -> `customers.auth_user_id = auth.uid()` + `tenants.store_enabled` + `is_active` + status activo (`:109-119`) -> email confirmado (`:121-124`). Tenant y cliente salen de la fila, no del payload.
  - max pendientes: `c_max_pending=3` (`:68`), `pg_advisory_xact_lock(hashtext('store_order:'||cust))` (`:127`), cuenta `origin='web' AND status='Pending'` (`:128-133`, SW006).
  - validacion items `:135-169`; reparto FIFO por lotes + precio del servidor `:171-212`; SW001 generico `:209-210`.
  - numero `PED-YYYYMMDD-NNNN` desde `order_number_seq` solo tras validar todo (`:215-216`).
  - INSERT `orders (... 'Pending','web' ...)` `:219-223`, order_items `:226-228`. No descuenta stock.
- Anti-abuso actual: confirmacion de email, limites items/qty, max 3 pending/cliente, rate limits de GoTrue. CAPTCHA: `src/ui/features/store/components/CaptchaSlot.tsx:16-19` es NO-OP; flag `VITE_STORE_CAPTCHA_ENABLED` (`src/config/env.ts:9`, `.env.example:18`); `signUpStoreCustomer`/`signIn` ya aceptan `captchaToken` (`src/services/storeAuthService.ts:55-66,90-111`). No hay proveedor configurado.
- Carrito: `src/store/cartStore.ts` key `teknergy-cart-v1` (`:13`), items {productKey,name,caliber,quality,price(estimado),qty}, `cartEstimatedTotal` (`:44`). Listo para armar el mensaje.
- Validacion front: `storeValidation.ts` solo required/email/password; NO hay validacion de telefono en tienda.

### 2. Lugares con origin='web' hardcodeado (todos deben aceptar el nuevo origen, o se evita con un `channel`)
SQL:
- `20261208090000_pedidos_web_origen.sql:39` CHECK `orders_origin_check IN ('interno','web')`; `:47` CHECK `orders_seller_required_chk` (seller NULL solo si origin='web' y Pending/Cancelled); `:53-55` indice parcial `idx_orders_web_pending`.
- `20261208100000_rpc_store_create_order.sql:130` (conteo pending), `:222` (INSERT), `:319` (store_list_my_orders).
- `20261215090000_aprobacion_pedidos_web.sql`: `:98` trigger stock `deduct_inventory_on_approval` (Pending->Approved solo OLD.origin='web'); `:142` approve_web_order; `:182` UPDATE approve; `:234` reject_web_order; `:244` UPDATE reject; `:312` list_pending_web_orders; `:331` policy `orders_select_web_pending`; `:382` trigger `trg_notificar_pedido_web` WHEN (NEW.origin='web'); `:440` store_list_my_orders (version vigente); autoverificaciones `:552,:570` verifican el texto `origin = 'web'` en el source.
- `20261215100000_bloqueo_pedidos_web_pending.sql`: `:74` fn_pedido_web_bloqueado; `:97,:103,:110` guard INSERT/UPDATE/DELETE de orders (INSERT de web Pending desde rol API => WA005; solo DEFINER puede crear); tests `:351-383`.
- `20261216090000_dashboard_ventas_solo_confirmadas.sql`: solo datos de prueba ('web').
Front:
- `src/ui/features/orders/webOrderRules.ts:7-8` `isWebPending` (usado por OrderListView.tsx:495,667 y OrderDetailView.tsx:111).
- `OrderListView.tsx:510,683` chip `origin==='web'` (`orders.web.originWeb`); `orderService.ts:47` tipo `'interno'|'web'`; `:476` crea con 'interno'.
- Tests: orderService.web.test.ts, OrderListView.web.test.tsx, OrderDetailView.web.test.tsx, webOrderRules.test.ts.
Observacion de diseno: si el pedido WhatsApp mantiene `origin='web'` y se agrega una columna nueva `channel text NOT NULL DEFAULT 'tienda' CHECK IN ('tienda','whatsapp')`, NINGUN guard/approve/reject/list/policy/notificacion/trigger de stock cambia (D1/D2 intactos y ya autoverificados). Solo cambian: la nueva RPC, el chip/etiqueta de canal en UI y `list_pending_web_orders` (agregar `channel`). Con un origen nuevo 'whatsapp' hay que tocar ~15 sitios SQL + re-correr autoverificaciones + front. Recomendado: columna `channel` (alternativa B con origin nuevo: mas riesgo, mismo resultado funcional).

### 3. customers
- Tabla: `20260221000000_init_schema.sql:34-43` (id, tenant_id NOT NULL, business_name NOT NULL, contact_name, phone, price_list CHECK, deleted_at). Agregados: address, status('activo'), price_type, department, municipality, identification_number, internal_code, assigned_seller_id, auth_user_id (UNIQUE parcial `uq_customers_auth_user_id`), email (`20261127100000_handle_new_user_ramificado.sql:36-50`).
- NO hay unicidad por telefono ni indice por telefono. RLS: select/insert/update/delete por tenant + permiso 'clientes' (`20260318000000_robust_permission_system.sql:148-158`); un anon no ve ni escribe nada.
- Cliente de tienda: `handle_new_user` rama tienda (`:84-103`) copia metadata (phone left 20) al crear customers con auth_user_id. Hay A LO SUMO UN tenant con tienda (`uq_tenants_single_store_enabled`), y el front resuelve tenant por `VITE_STORE_TENANT_ID` (`src/services/storeService.ts:88-91`, `src/config/env.ts:7`).
- Normalizacion de telefono: `src/utils/phoneUtils.ts` (`formatPhoneForDB`: 8 digitos -> `503XXXXXXXX`; `formatPhone` display); `whatsappUtils.ts:108-114` limpia a digitos y antepone 503 si son 8. NO hay normalizador SQL: hay que escribirlo (solo digitos, 8 digitos con prefijo 503 opcional; formato canonico 503XXXXXXXX).
- Guest seguro: la RPC DEFINER NO debe reusar un customer existente por telefono para "heredar" nada sensible (suplantacion). Opciones: (a) siempre crear/reusar un customer "invitado" marcado (columna nueva `source text` o `is_guest boolean`, auth_user_id NULL) por (tenant, phone normalizado) y el pedido solo guarda ese cliente; el staff ve nombre/telefono/direccion en la bandeja (la bandeja ya muestra customer.name/phone/address: `WebOrdersInbox.tsx:78-85`); (b) no crear customer y guardar datos de contacto en el pedido (requiere columnas nuevas y cambiar list_pending_web_orders, join customers es INNER `:315`). (a) reutiliza todo el pipeline (incluida store_list_my_orders no aplica porque invitado no tiene login).
- Riesgo de (a) con reuso por telefono: un tercero que conozca un telefono puede crear pedidos asociados a ese customer (si es un cliente real con historial, se mezclan). Mitigacion: el reuso por telefono solo toca customers invitados (`auth_user_id IS NULL AND source='whatsapp'`); si el telefono pertenece a un cliente registrado/interno, se crea/reusa igualmente un invitado separado (staff puede unificar a mano) o se pide login. NUNCA actualizar datos de un customer existente desde el flujo anon.

### 4. Tenant y contacto en la tienda publica
- Tenant anon: `VITE_STORE_TENANT_ID` (env de Vercel) y RPCs anon reciben `p_tenant_id` (`20261128100000_rpcs_catalogo_tienda.sql:113-171`, GRANT a anon). La RPC de pedido anon DEBE validar `tenants.store_enabled AND is_active` y que `p_tenant_id` coincida (hay un solo tenant con tienda: se puede incluso ignorar el parametro y resolverlo en servidor como hace handle_new_user).
- Numero de WhatsApp: NO esta en la BD (tenants no tiene columna de contacto). Esta hardcodeado en `src/config/brand.ts:48-59` `CONTACT.SALES_WHATSAPP='50300000000'` (PLACEHOLDER, `IS_PLACEHOLDER:true`), mostrado en `ContactSection.tsx:47-57` con `https://wa.me/${CONTACT.SALES_WHATSAPP}`. Numero DEMO real: `BRAND.PHONE_BODEGA='50377772397'` (`brand.ts:28`, uso interno "Enviar a Bodega"; `brand.test.ts:24` prohibe exponerlo en el shell publico). Tabla `dispatchers` tiene telefonos de despachadores (20260311020000) — no son comerciales.
- Reuso: `CONFIG.WHATSAPP_BASE_URL='https://wa.me/'` (`src/config/index.ts:10`); `whatsappUtils.ts` (builders `buildWhatsAppMessage/buildBodegaMessage`, normalizacion 503, ST-03 sin comillas dobles, `encodeURIComponent`, `window.location.assign`); `WhatsAppShareModal.tsx`; `formatPrice` (`storeFormat.ts`). Falta un builder del mensaje de cliente->negocio (nuevo, en un util puro testeable).
- Decision pendiente: mantener `CONTACT.SALES_WHATSAPP` en codigo (1 deploy por cambio de numero) vs columna `tenants.store_whatsapp` expuesta por RPC anon (cambiar numero sin deploy; tenants hoy tiene RLS FORCE y no hay RPC publica de config). Recomendado v1: constante en codigo (el tenant de tienda es unico), columna si se quiere multi-tenant.

### 5. Superficie anon y anti-spam
- RPCs anon existentes: `store_list_products`, `store_get_product` (solo lectura), `log_tech_error` (`20260324123345_add_tech_telemetry.sql:67`, anon+authenticated), `fn_pedido_web_bloqueado` (booleano, `20261215100000...:79`). Ninguna escribe pedidos. Esta seria la PRIMERA RPC anon que escribe datos de negocio => requiere diseno de abuso explicito.
- Supabase: no hay `[auth.captcha]` en `supabase/config.toml` (solo functions); CAPTCHA no configurado.
- Opciones (todas sin servicio pago):
  1. Captcha Cloudflare Turnstile (gratis) o hCaptcha: verificacion server-side requiere una Edge Function (fetch a siteverify) que luego llame al RPC con service_role, O usar Supabase Auth con captcha + signInAnonymously (el token de captcha lo valida GoTrue). Pro: bloquea bots. Contra: widget en front, secret en edge function, previews de Vercel no coinciden con hostname de Turnstile.
  2. Anonymous sign-in de Supabase (`signInAnonymously`, JWT con is_anonymous) + RPC authenticated: da `auth.uid()` estable por dispositivo, rate limit de GoTrue (default 30/h por IP, configurable) y soporta captcha; permite reusar el patron de store_create_order (customer atado a auth_user_id, advisory lock, max 3 pending). Contra: hay que habilitar anonymous sign-ins (superficie de abuso: filas en auth.users), y la RPC debe tratar `is_anonymous` distinto a email confirmado (hoy exige SW007).
  3. Rate limit en Postgres (sin IP): contar pendientes por telefono normalizado y por tenant (ej. max 3 pending por telefono; max N pedidos invitados por hora por tenant). Viable en la RPC con advisory lock; NO hay IP confiable dentro de una RPC (PostgREST expone `request.headers`/`x-forwarded-for` via `current_setting('request.headers')`, spoofeable parcialmente; Supabase pone el IP real en `x-real-ip`/cf-connecting-ip; usable como senal secundaria, no como control unico).
  4. Telefono: validar 8 digitos SV (inician 2,6,7) y normalizar a 503XXXXXXXX tanto en front como en SQL.
  5. Honeypot (campo oculto) + tiempo minimo de llenado: gratis, filtra bots simples, no a humanos.
  6. Tope global por tenant/dia como freno de emergencia (ej. 50 pedidos invitados Pending abiertos; si se excede, el boton solo abre wa.me sin crear pedido o muestra mensaje generico).
- Sin OTP no se prueba propiedad del telefono: impacto = pedidos falsos quedan Pending, el staff los rechaza (sin reserva de stock, sin descuento), ruido en bandeja y notificaciones; ademas un tercero podria registrar pedidos a nombre de un telefono ajeno (el staff contacta ese numero y descubre el fraude). El mensaje wa.me DESDE el telefono real del cliente es de hecho una prueba debil de propiedad: el staff ve el chat entrante con el numero del remitente y el numero de pedido; recomendacion: la UI de aprobacion muestre "confirmar por WhatsApp antes de aprobar" (texto, sin logica).
- Recomendacion: (1) + (3) + (4) + (5) + (6). Turnstile en un Edge Function `store-guest-order` (verify_jwt=false como `invite-employee`) que valida el token y llama la RPC DEFINER con service_role; la RPC NO se concede a anon. Si no se quiere captcha en v1: (3)+(4)+(5)+(6) con max 3 pending por telefono y tope por tenant, y activar Turnstile al primer abuso (CaptchaSlot ya existe).

### 6. Invitado vs registro rapido
| | Invitado (RPC/edge sin cuenta) | Registro rapido (signup/anonymous) |
|---|---|---|
| Friccion | minima (3 campos) | email+password+confirmacion de email: mata la conversion del flujo WhatsApp |
| Anti-abuso | debe construirse (captcha/limites) | GoTrue ya trae rate limit/captcha/email confirmado |
| Reuso del codigo | RPC nueva (reusa FIFO/limites; extraer helper) | store_create_order tal cual |
| Identidad | customer invitado por telefono | customer atado a auth_user_id |
| Riesgo | suplantacion de telefono (mitigable) | menor |
Recomendacion: invitado para el flujo WhatsApp (el cliente nuevo no tiene cuenta: es el requisito), y el logueado reutiliza `store_create_order` (ya existe; solo se le agrega parametro de canal) para que quede asociado a su cuenta. Resultado: dos entradas, mismo pipeline de aprobacion.

## Diseno sugerido para Batch E (resumen)
- Migracion: `orders.channel` (o origin nuevo), `customers.source/is_guest`, normalizador de telefono SQL, RPC `store_create_whatsapp_order(p_tenant_id?, p_name, p_phone, p_address, p_items, p_notes)` (DEFINER, search_path fijo, REVOKE ALL; EXECUTE a service_role si va tras Edge Function) que extrae la logica FIFO/limites de store_create_order a una funcion interna compartida (evitar duplicar ~100 lineas), numero PED- compartido, notas con prefijo [WhatsApp]; mantener errores genericos de stock y SW006 (max 3 pending, por telefono para invitado).
- Front: boton "Pedir por WhatsApp" en CartPage/CheckoutPage; modal/form (nombre, telefono, direccion, municipio/departamento opcional) para invitado, precargado si hay cuenta; flujo: validar -> crear pedido -> con numero PED- construir mensaje -> `window.location.assign(wa.me)`. Importante: abrir wa.me DESPUES del await puede ser bloqueado por popup blockers en iOS; `location.assign` (como whatsappUtils.ts:122-124) evita el bloqueo. Si el pedido falla, NO abrir WhatsApp (o abrir sin numero de pedido? decision abierta).
- Mensaje: items con cantidad, total ESTIMADO (precio de catalogo, advertir "sujeto a confirmacion"), numero de pedido, nombre, direccion. Limite de URL: wa.me soporta ~2000 caracteres utiles; con 30 items de nombre largo puede truncar => resumir.
- UI interna: chip de canal "WhatsApp" en bandeja/lista/detalle; i18n es/en (`orders.web.*`, `store.*`). `store_list_my_orders` ya filtra `origin='web'` (los de invitado no se ven: sin login).

## Investigacion: bot de WhatsApp (fuentes oficiales, consultadas 2026-12-02)
Fuentes: developers.facebook.com/docs/whatsapp/pricing; business.whatsapp.com/products/platform-pricing (redirige a whatsappbusiness.com/es-la/products/platform-pricing/); developers.facebook.com/docs/whatsapp/cloud-api/overview; developers.facebook.com/docs/whatsapp/messaging-limits; developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users (coexistencia); supabase.com/docs/guides/functions/limits; supabase.com/docs/guides/auth/auth-captcha; supabase.com/docs/guides/auth/auth-anonymous.
- Precios (per-message desde 2025-07-01): Meta no cobra los mensajes del usuario al negocio; se paga por mensaje entregado de negocio a usuario segun categoria y pais. Mensajes de servicio (respuesta no-plantilla dentro de la ventana de 24h tras el mensaje del cliente) eran gratis (desde 2024-11-01); DESDE 2026-10-01 (ya vigente) cada numero tiene 1,000 mensajes de servicio gratis por mes (sin acumulacion) y se cobra desde el 1,001; las plantillas utility enviadas dentro de ventana dejan de ser gratis desde 2026-10-01. Click-to-WhatsApp ads: 7 dias (pagina de desarrolladores) / 72h (pagina de marketing; discrepancia entre paginas) de mensajes gratis. El Salvador cae en "Rest of Latin America" (15 mercados); las tarifas USD estan en CSV/PDF enlazados, NO pude leer las cifras (verificar el rate card antes de presupuestar). Marketing templates son los caros; un bot que SOLO responde a clientes que escribieron primero cae casi todo en el tier gratis de 1,000/mes.
- "Meta Business Agent" (IA de Meta) se cobra por tokens (US$2.00/millon, ~4-5 centavos por mensaje, sin gratis): NO usar. Un bot propio con reglas/menus es "service message".
- Requisitos: Meta Business portfolio, WhatsApp Business Account, app tipo business, token de acceso, numero de telefono (real o virtual) con display name aprobado, webhook HTTPS (TLS) que reciba JSON de mensajes/estados. Limites de mensajeria (mensajes fuera de ventana a usuarios unicos/24h) por portfolio: 250 al inicio, escalan a 2,000/10,000/100,000; la fuente oficial no aclara si la verificacion de negocio por si sola sube a 2,000 (terceros discrepan). Para un bot que solo responde dentro de la ventana el limite de 250 casi no aplica (aplica a conversaciones iniciadas por el negocio).
- Coexistencia (mismo numero en la app WhatsApp Business y la Cloud API): solo para numeros que YA estan en la app Business (v2.24.17+), se onboardea con Embedded Signup via opcion coexistence, no se debe dar de baja el numero de la app; limite 20 msg/s; app y API no comparten ventana ni facturacion; un numero ya registrado en API no se convierte. Implicacion: si el negocio ya usa su numero comercial en WhatsApp Business app, puede mantenerlo y sumar bot sin perder el chat manual. Un numero ya registrado como API-only no admite la app.
- Politica de IA: los Business Solution Terms vigentes desde 2026-01-15 prohiben distribuir asistentes de IA de proposito general por la plataforma; bots de ventas/soporte de negocio siguen permitidos segun fuentes secundarias (no pude leer el texto primario de Meta). Un bot de pedidos con flujo guiado esta del lado seguro.
- Hosting del webhook: Supabase Edge Functions plan Free: 500,000 invocaciones/mes, 150 s wall-clock, 2 s CPU por request (fuente: docs limits/pricing; hay una inconsistencia sobre el numero de funciones). Alcanza para un negocio pequeno. verify_jwt=false (patron ya usado por invite-employee) + validacion de firma X-Hub-Signature-256 y token de verificacion GET.
- Librerias no oficiales (whatsapp-web.js, Baileys): violan los Terms of Service de WhatsApp, riesgo real de baneo del numero comercial. No recomendar.
- Veredicto: un bot minimo (menu + armar pedido que llame a la misma RPC de pedido invitado + avisos) es tecnicamente factible a costo cero de infraestructura (Edge Functions Free + Cloud API sin cuota mensual de plataforma) y costo de mensajes ~0 mientras los clientes escriban primero y no se superen 1,000 mensajes de servicio/mes por numero. Esfuerzo: ~2-3 semanas (webhook, maquina de estados de conversacion, plantillas, pruebas, soporte de sesion por telefono). Lo que cuesta dinero: plantillas marketing/utility fuera de ventana (p. ej. avisar "tu pedido fue aprobado" 24h despues), numero adicional si no se usa coexistencia, y tiempo de mantenimiento.
- Prerrequisitos para empezar YA (gratis): (1) crear el Meta Business portfolio a nombre de la empresa y iniciar verificacion de negocio (documentos legales de El Salvador, tarda dias/semanas); (2) decidir el numero comercial definitivo y si ya vive en la app WhatsApp Business (para coexistencia) — no migrarlo a API-only; (3) definir display name que coincida con la marca/sitio web; (4) tener una pagina web publica con el dominio (la tienda sirve); (5) metodo de pago en Meta solo si se superan 1,000 servicios o se usan plantillas. Con el numero en la app Business y la verificacion lista, el bot se enchufa despues sin cambiar el boton A+B (el mismo RPC sirve a ambos).

## Preguntas abiertas para el usuario
1. Numero comercial: constante en codigo (brand.ts) o columna en tenants? (v1 recomendado: constante hasta que se defina; mientras tanto el flag IS_PLACEHOLDER debe ocultar/deshabilitar el boton para no mandar clientes a 50300000000).
2. Captcha en v1 (Turnstile gratis, requiere edge function) o solo limites en BD y captcha al primer abuso?
3. Si el pedido falla (stock/limite/red), abrir igual wa.me con el mensaje (sin numero de pedido) o bloquear?
4. Invitado repetido (mismo telefono): reusar el customer invitado o crear uno nuevo por pedido? Maximo de pendientes por telefono (3 como hoy?).
5. Origen: columna `channel` (recomendado) vs `origin='whatsapp'`.
6. El logueado: mismo boton con datos precargados, o el boton solo para invitados?
7. Total en el mensaje: confirmar texto "estimado, sujeto a confirmacion de stock".
8. El numero ya usa WhatsApp Business app (coexistencia) o es una SIM nueva?

## Riesgos
- Primera RPC anon con escritura: spam/pedidos falsos; sin OTP no hay prueba de telefono. Mitigacion: limites + captcha + confirmacion manual por WhatsApp antes de aprobar.
- Ramificar origen rompe autoverificaciones D1/D2 que comprueban literal `origin = 'web'` (aprobacion_pedidos_web.sql:552,570): preferir `channel`.
- Numero placeholder (brand.ts) enviaria clientes a un numero invalido; el demo 50377772397 es de bodega y no debe exponerse.
- Customers invitados contaminan el modulo Clientes (filtro/etiqueta `source`), suplantacion de telefono, y duplicados por formato (normalizar).
- Duplicar logica FIFO entre dos RPCs: extraer funcion interna compartida con autoverificacion.
- wa.me: popup blockers tras await, limite de longitud de URL, WhatsApp no instalado (usar wa.me que cae a web).
- Tarifas de El Salvador no verificadas (cifras no accesibles); politica de IA de Meta solo por fuentes secundarias.

## next_recommended
sdd-propose (actualizar proposal con Batch E: alcance A+B, `channel`, RPC invitado + edge opcional, anti-abuso), luego sdd-spec/design (extraccion de logica FIFO compartida, normalizacion de telefono, contrato del mensaje), tasks (Batch E: E1 SQL RED/GREEN autoverificable, E2 util+servicio front, E3 UI boton/form/chip, E4 manual: numero real y verificacion Meta).
