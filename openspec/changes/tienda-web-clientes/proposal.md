# Proposal: Tienda web para clientes finales (landing + catálogo + pedidos)

## Intent

Abrir un canal de venta público en la misma SPA: landing, catálogo y pedidos de clientes registrados con pago contra entrega, que entran al flujo de Pedidos existente. Antes hay que cerrar la escalada de privilegios: hoy `get_auth_*` lee `user_metadata`, que el propio usuario puede editar.

## Scope (fases entregables por separado)

| Fase | Entrega |
|------|---------|
| **F0 Hardening auth (bloquea F2)** | `get_auth_tenant_id/get_auth_roles` leen `app_metadata`. Backfill desde `user_profiles`. `manage-users`/`invite-employee` escriben `app_metadata`. `handle_new_user` ignora roles/tenant del cliente y ramifica el signup de tienda a `customers`, sin fila en `user_profiles`. |
| **F1 Landing + catálogo** | `/` landing, `/tienda` catálogo (anon). Dashboard pasa a `/inicio`. `PublicApp` lazy, sin bootstrap admin. RPCs anon `store_list_products/store_get_product`, agrupadas por nombre+calibre+calidad, solo Disponible/Agotado. `products.image_url` + bucket público `product_images` + upload en Inventario. Ajustes PWA. |
| **F2 Cuentas + carrito + pedido** | `/cuenta` (registro con confirmación de email, login, mis pedidos). `customers.auth_user_id`. Carrito local. RPC `store_create_order`: deriva tenant/cliente de `auth.uid()`, recalcula `products.price`, toma el lote activo más antiguo, crea la orden `Pending` con `origin='web'`. |
| **F3 Aprobación + avisos** | Bandeja de pedidos web en Pedidos. RPC de aprobación. Trigger de stock extendido a `Pending→Approved`. Fan-out a `notificaciones` (tipo `pedido_web`). `NotificationBell` enruta según el tipo. |

### Out of Scope
Pago online, costo de envío, multi-tienda por slug, prefijo `/app`, facturación/CCF, reserva de stock en Pending, captcha (queda preparado, no se activa).

## Capabilities

### New Capabilities
- `auth-claims-hardening`: claims de autorización solo desde `app_metadata`; signup seguro.
- `public-storefront-routing`: shell público vs admin, `/inicio`, comportamiento de la PWA.
- `store-public-catalog`: RPCs anon, agrupación, disponibilidad, imágenes.
- `product-images`: columna, bucket y upload desde el admin.
- `store-customer-accounts`: registro, vínculo con `customers`, mis pedidos.
- `store-web-orders`: carrito y `store_create_order`.
- `web-order-approval`: bandeja, aprobación, stock y notificaciones.

### Modified Capabilities
Ninguna (`openspec/specs/` está vacío).

## Approach (decisiones propias, a confirmar)

- **seller_id**: se relaja a `NULL` y se agrega `orders.origin` ('interno'|'web'). Al aprobar, `seller_id` pasa a ser el aprobador. Descarto el "vendedor sistema": exigiría un auth user + `user_profiles` falso que ensucia Equipo, conteos y el kill-switch.
- **Tenant**: `VITE_STORE_TENANT_ID` más `tenants.store_enabled`. Las RPCs rechazan tenants que no estén habilitados. El signup resuelve el tenant en servidor, nunca desde la metadata.
- **PWA**: los chunks admin se nombran con prefijo (`manualChunks`). `globIgnores` los saca del precache y entran por runtime caching. El manifest pasa a `start_url:'/inicio'`. Se apaga `devOptions`.
- **Sesión**: cliente Supabase de tienda con `storageKey` propia, para que cliente y vendedor no se pisen la sesión en el mismo navegador.
- **Abuso**: confirmación de email, límites de ítems/cantidad en el RPC, columnas mínimas. Captcha de Supabase Auth como opción.
- **brand.ts**: sacar el email y teléfono personales de la landing y reemplazarlos por contacto comercial.

## Affected Areas (incluye migraciones y RLS multi-tenant)

| Área | Impacto |
|------|---------|
| `supabase/migrations/` | Nuevas: claims, trigger, `customers.auth_user_id`, `orders.origin`/`seller_id`, `image_url`, bucket, RPCs, trigger de stock, policies de cliente |
| `supabase/functions/manage-users`, `invite-employee` | Modificadas |
| `src/App.tsx`, `src/main.tsx`, `ProtectedRoute`, `MainLayout`, `NotificationBell` | Split de shells, `/inicio` |
| `vite.config.ts`, `index.html`, `src/config/brand.ts` | PWA/SEO/contacto |
| `src/ui/features/store/*`, `storeService`, `cartStore`, `public/locales` | Nuevos |
| Inventario (form), Pedidos (bandeja) | Modificados |

## Risks

| Riesgo | Prob. | Mitigación |
|--------|-------|------------|
| F0 deja al admin sin datos (RLS) | Med | Fallback temporal a `user_metadata` solo si `app_metadata` está vacío, backfill previo, refresh forzado de JWT, pruebas por rol |
| Un error en `handle_new_user` bloquea todo signup | Med | Bloque `EXCEPTION` y tests de invitación + signup de tienda |
| Sobreventa (sin reserva) | Med | La aprobación valida stock con `FOR UPDATE` y rechaza si no alcanza |
| Vendedores con scope `own` no ven órdenes con seller `NULL` | Alta | Policy específica para `origin='web' AND status='Pending'` |
| Spam/abuso anon | Med | Límites en RPC, confirmación de email, captcha opcional |

## Rollback Plan

Cada fase trae su migración `down`. F0: restaurar las definiciones previas de `get_auth_*` y `handle_new_user` (se conserva `user_metadata`) y revertir las edge functions. F1–F3: revertir el deploy del frontend. Las migraciones son aditivas (columnas nullable, RPCs nuevas), así que se pueden dejar o hacer `DROP` sin pérdida. Si se revierte el `NOT NULL` de `seller_id`, antes se asignan los pendientes web.

## Dependencies
Acceso al dashboard de Supabase (signups, confirmación de email, deploy de edge functions).

## Success Criteria
- [ ] `updateUser({data:{roles:['admin']}})` no cambia los permisos
- [ ] Un visitante anon ve el catálogo sin stock exacto ni columnas internas
- [ ] Un cliente crea un pedido `Pending` con precio recalculado en servidor
- [ ] La aprobación descuenta stock y notifica al equipo
- [ ] Las rutas admin existentes siguen funcionando (e2e verde)

---

<!-- BATCH E: agregado 2026-12-02. Lo anterior (F0–F3, Batches A–D) está entregado y en producción; no se modifica. -->

# Batch E: pedidos por WhatsApp

Fuente: `explore-whatsapp.md` (hallazgos con archivo:línea). Decisiones del usuario del 2026-12-02, vinculantes.

## Intent (E)

Muchos clientes prefieren cerrar la compra por WhatsApp y no quieren crear una cuenta. El objetivo es sumar un botón "Pedir por WhatsApp" que haga dos cosas a la vez: abrir el chat del negocio con el pedido ya escrito y dejar un pedido `Pending` en la bandeja de aprobación que ya existe. Tiene que funcionar para clientes sin cuenta (invitados) y para clientes con sesión.

## Scope (E)

### In
- **A. Botón + mensaje**: "Pedir por WhatsApp" abre `wa.me/<número>` con un mensaje prellenado: ítems, cantidades, total marcado "estimado, sujeto a confirmación" y número `PED-` si el pedido se creó. Se usa `window.location.assign` después del `await` porque iOS bloquea popups. Si el mensaje es muy largo, se resume para no pasar el límite de la URL.
- **B. Pedido Pending**: la misma acción crea un pedido con `origin='web'` y `channel='whatsapp'` que entra a la bandeja D2.
  - **Invitado**: carga nombre, teléfono y dirección. El pedido pasa por la Edge Function con Turnstile.
  - **Logueado**: usa su cuenta con los datos precargados. Entra por `store_create_order` con el canal `whatsapp`.
- **Número configurable**: es uno solo por tienda y no va en el código. Lo edita el admin desde el panel. La tienda pública solo puede leer el del tenant con tienda habilitada. Si está vacío, el botón no aparece.
- **Anti-abuso v1**: Turnstile desde el inicio, un tope de 3 `Pending` por teléfono, honeypot, validación de teléfono SV y un techo de pedidos por tenant.
- **Panel**: chip "WhatsApp" en la bandeja y en la lista. En la aprobación de pedidos de invitado aparece el texto "Confirmá con el cliente por WhatsApp antes de aprobar". Los clientes invitados se marcan para que no ensucien el módulo Clientes.

### Out
- **Bot de WhatsApp (Cloud API)**: queda como trabajo futuro (ver abajo).
- **Librerías no oficiales** (whatsapp-web.js, Baileys): rechazadas. Violan los ToS de WhatsApp y hay riesgo de que baneen el número.
- **OTP del teléfono, multi-número y multi-tienda**: fuera de alcance.
- **Unificación automática**: no se une un invitado con un cliente registrado. Si hace falta, lo une el staff a mano.
- **Avisos al cliente** cuando se aprueba o rechaza su pedido: fuera de alcance.

## Approach (E)

- **Canal, no origen**: se mantiene `origin='web'` y se agrega `orders.channel text NOT NULL DEFAULT 'tienda' CHECK IN ('tienda','whatsapp')`. Así no cambian los guards, la aprobación, el rechazo, el trigger de stock, la policy, las notificaciones ni las autoverificaciones de D1/D2, que comparan el literal `origin = 'web'`. Solo se agrega `channel` a `list_pending_web_orders` y a los tipos del front.
- **Lógica FIFO compartida**: la validación de ítems, el reparto FIFO por lotes, el precio del servidor y el número `PED-` se extraen de `store_create_order` a una función interna DEFINER sin GRANT. La usan `store_create_order` (cuenta) y la nueva RPC de invitado. Se agrega una autoverificación de que ambas dan el mismo resultado. Al cliente siempre se le muestra un mensaje de stock genérico.
- **Cliente invitado**:
  - Se crea o reutiliza por `(tenant, teléfono normalizado)`. El formato canónico es `503XXXXXXXX`: 8 dígitos SV, con el prefijo 503 opcional en la entrada, y la normalización se hace en SQL y en el front.
  - Se marca con `auth_user_id IS NULL` y `customers.source='whatsapp'` (columna nueva).
  - El flujo anónimo nunca modifica un cliente con cuenta ni uno interno. Si el teléfono pertenece a uno de esos, se usa un invitado aparte.
  - Tope de 3 `Pending` por teléfono, protegido con un advisory lock.
- **Edge Function `store-guest-order`** (`verify_jwt=false`, igual que `invite-employee`):
  1. Verifica el token Turnstile contra `siteverify`.
  2. Revisa el honeypot.
  3. Llama a la RPC de invitado con service_role.

  La RPC no tiene GRANT a anon ni a authenticated. La RPC valida `store_enabled` y `is_active` y resuelve el tenant en el servidor.
- **Número en el panel**: va en una columna nueva `tenants.store_whatsapp`, normalizada y con CHECK. Se edita con una RPC solo para admin y se lee con una RPC anon que devuelve el número únicamente para el tenant con `store_enabled`. Como alternativa existe una tabla `store_settings`, pero hoy solo hay un ajuste y no se justifica. El número es público por naturaleza porque viaja en el link `wa.me`.
- **Manejo de fallas en el front**:
  - **Error técnico** (red, 5xx, Edge Function caída): se abre WhatsApp igual, sin número de pedido, para no perder la venta.
  - **Error de negocio** (stock, validación, tope o captcha): se muestra el mensaje y no se abre WhatsApp.
- **Clientes invitados en el panel**: Clientes los muestra con un badge "Invitado (WhatsApp)" y un filtro "Ocultar invitados" activo por defecto. Así no se ocultan del todo y el staff los puede encontrar al aprobar o al unificar.

## Affected Areas (E)

| Área | Impacto |
|------|---------|
| `supabase/migrations/` (nuevas) | `orders.channel`, `customers.source` + índice parcial `(tenant_id, phone)` para invitados, normalizador de teléfono SQL, `tenants.store_whatsapp` + RPCs de lectura (anon) y escritura (admin), función interna FIFO compartida, refactor de `store_create_order` (canal), RPC de invitado (solo service_role), `channel` en `list_pending_web_orders`, autoverificaciones |
| `supabase/functions/store-guest-order` (nueva) | Turnstile + honeypot + llamada a la RPC con service_role; `config.toml` `verify_jwt=false` |
| Tienda (`CartPage`/`CheckoutPage`, `storeService`, `CaptchaSlot`, util puro del mensaje, validación de teléfono, `public/locales`) | Botón, formulario de invitado o precarga, Turnstile real en `CaptchaSlot`, builder del mensaje y redirección |
| Panel: configuración | Campo "WhatsApp de la tienda" editable solo por admin |
| Pedidos (`WebOrdersInbox`, `OrderListView`, `OrderDetailView`, `orderService`) | Chip "WhatsApp" y el texto de confirmar antes de aprobar en pedidos de invitado |
| Clientes | Badge y filtro de invitados |
| `src/config/brand.ts` | `CONTACT.SALES_WHATSAPP` deja de usarse para pedidos; el número sale de la BD |

## Risks (E)

| Riesgo | Prob. | Mitigación |
|--------|-------|------------|
| Spam o pedidos falsos: es la primera escritura de negocio desde un usuario anónimo | Med | Turnstile verificado en el servidor, RPC sin GRANT anon, tope por teléfono y por tenant, honeypot, sin reserva de stock y confirmación por WhatsApp antes de aprobar |
| Alguien usa un teléfono ajeno, porque no hay OTP | Med | El invitado nunca toca clientes con cuenta. El chat entrante en WhatsApp sirve de prueba de que el teléfono es del cliente. El staff confirma antes de aprobar |
| El refactor FIFO rompe `store_create_order`, que ya está en producción | Med | Tests SQL RED/GREEN antes del refactor, autoverificación de equivalencia y los tests C1/D1 deben seguir en verde |
| Turnstile falla en los previews de Vercel por el hostname | Alta | Agregar los hostnames de preview al widget o usar la sitekey de prueba de Cloudflare fuera de producción |
| iOS bloquea abrir WhatsApp después del `await`, o la URL queda demasiado larga | Med | `location.assign` y resumir el mensaje por encima de un umbral, con tests del builder |
| Invitados duplicados por distinto formato de teléfono | Med | Normalizador único en SQL y en el front, e índice por teléfono normalizado |
| Si se publica la Edge Function sin los secretos, todos los pedidos de invitado fallan | Med | La función responde con un error técnico, y en ese caso el front abre WhatsApp sin número. Queda en la checklist de deploy |
| Número mal cargado en el panel | Baja | CHECK y normalización al guardar, más una vista previa del link `wa.me` en el panel |

## Rollback Plan (E)

- **Front**: se revierte el deploy. También alcanza con vaciar el número en el panel, y el botón desaparece sin deploy.
- **Edge Function**: se elimina o se deja de desplegar. Los invitados quedan sin acceso y los clientes con cuenta no se ven afectados.
- **SQL**:
  - Las migraciones son aditivas: columnas con default, RPCs nuevas y una función interna.
  - La migración `down` restaura la definición previa de `store_create_order` y elimina la RPC de invitado y la función interna.
  - Las columnas `channel`, `source` y `store_whatsapp` se pueden dejar sin impacto.
  - Antes de borrar `channel`, se rechazan o se reasignan los `Pending` de WhatsApp.

## Success Criteria (E)

- [ ] Con el número vacío, el botón no aparece. Con número, abre `wa.me/<número>` con ítems, cantidades, total "estimado, sujeto a confirmación" y `PED-`
- [ ] Un invitado sin cuenta crea un pedido `Pending` con `channel='whatsapp'`, precio del servidor y cliente marcado `source='whatsapp'`
- [ ] Un logueado crea el pedido asociado a su cuenta, con los datos precargados y canal `whatsapp`
- [ ] Sin token Turnstile válido no se crea el pedido. La RPC de invitado no se puede ejecutar como anon ni como authenticated
- [ ] El 4.º `Pending` del mismo teléfono se rechaza. Un invitado nunca modifica un cliente con cuenta
- [ ] La bandeja muestra el chip "WhatsApp" y el aviso de confirmar. La aprobación, el stock y las notificaciones de D1/D2 funcionan sin cambios
- [ ] Clientes distingue o filtra a los invitados
- [ ] Ante un error técnico se abre WhatsApp sin número. Ante stock, validación o tope, se muestra el mensaje y no se abre
- [ ] Los tests C1/D1/D2 existentes siguen en verde

## Prerrequisitos manuales (E)

1. Crear una cuenta gratuita de Cloudflare y un widget Turnstile con los hostnames de producción y de preview.
2. Cargar la **site key** en las variables de entorno de Vercel y el **secret** como secreto de Supabase (`supabase secrets set`). Se hace a mano y nunca se comparte por chat.
3. Desplegar la Edge Function `store-guest-order`.
4. Un admin carga el número comercial en el panel. Hoy hay solo un número de prueba en WhatsApp común, y `wa.me` funciona con él.

## Batches propuestos (E)

| Batch | Entrega |
|-------|---------|
| **E1 SQL** | `orders.channel`, `customers.source`, normalizador de teléfono, `tenants.store_whatsapp` + RPCs de leer y escribir, extracción de la función FIFO compartida con `store_create_order` refactorizada (canal), RPC de invitado (service_role, tope por teléfono y por tenant), `channel` en `list_pending_web_orders`. Tests SQL RED/GREEN y autoverificación |
| **E2 Edge Function** | `store-guest-order`: Turnstile `siteverify`, honeypot, mapeo de errores (negocio vs técnico) y llamada con service_role. Tests de la función |
| **E3 Tienda** | Util puro del mensaje (resumen por longitud), validación y normalización de teléfono, `CaptchaSlot` con Turnstile, botón y formulario de invitado o precarga del logueado, flujo con manejo de fallas y `location.assign`, i18n es/en |
| **E4 Panel** | Ajuste "WhatsApp de la tienda" (solo admin), chip "WhatsApp" en bandeja y lista, aviso de confirmar al aprobar, badge y filtro de invitados en Clientes |
| **E5 QA** | Prerrequisitos manuales, e2e invitado y logueado en iOS y Android, pruebas de abuso (sin token, 4.º pendiente, honeypot) y regresión D1/D2 |

## Trabajo futuro: bot de WhatsApp (fuera de alcance, sin presupuesto)

**Veredicto**: un bot mínimo es factible con costo de infraestructura cero. Haría un menú, armaría el pedido llamando a la misma RPC de invitado y mandaría avisos. Funcionaría con la Cloud API oficial y Supabase Edge Functions en el plan Free (500k invocaciones al mes). Los mensajes de servicio, es decir las respuestas dentro de las 24 h después de que escribe el cliente, son gratis hasta 1.000 por mes por número. Lo que sí cuesta son las plantillas fuera de esa ventana. El esfuerzo estimado es de 2 a 3 semanas. Las tarifas de El Salvador no están verificadas: hay que revisar el rate card de Meta antes de presupuestar. No hay que usar el "Meta Business Agent", porque se cobra por tokens.

**Prerrequisitos gratuitos para empezar ya**:
1. Crear el Meta Business portfolio a nombre de la empresa e iniciar la verificación de negocio, que tarda de días a semanas.
2. Definir el número comercial definitivo y mantenerlo en la app **WhatsApp Business**. Eso permite la coexistencia con la API sin perder el chat manual. No hay que migrarlo a API-only.
3. Definir un display name que coincida con la marca y la web. La tienda pública sirve como sitio.

El botón A+B no cambia cuando llegue el bot.
