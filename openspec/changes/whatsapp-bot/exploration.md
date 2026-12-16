# Exploration: whatsapp-bot (bot de WhatsApp sobre Cloud API)

Fecha: 2026-12-15. Solo investigacion (sin cambios de codigo). Rama de trabajo: feat/rediseno-r4-productos-clientes.
Contexto previo: engram roadmap/whatsapp-bot (2026-12-03) y openspec/changes/archive/2026-12-03-tienda-web-clientes/explore-whatsapp.md.

## 1. Re-validacion web (estado a dic-2026)

| Tema | Hallazgo actual | vs plan previo |
|---|---|---|
| Modelo de precios | Por mensaje entregado desde 2025-07-01; categoria (marketing/utility/authentication/service) x pais. Mensajes del usuario al negocio no se cobran. | Igual |
| Ventana de servicio 24h | Se abre/renueva con cada mensaje del cliente; solo ahi se pueden enviar mensajes no-plantilla. | Igual |
| **Service messages gratis** | **CAMBIO**: desde 2026-10-01 se cobran por mensaje (tarifa = utility/authentication del mercado, sin tiers). Cada numero tiene **1,000 mensajes de servicio gratis/mes** (sin acumulacion). Sin metodo de pago, los service messages se detienen al agotar el tier. | Plan decia "gratis dentro de 24h": ya NO es cierto mas alla de 1,000/mes |
| **Utility en ventana** | **CAMBIO**: utility enviado dentro de ventana abierta se cobra desde 2026-10-01 (antes gratis desde 2025-07-01). Utility dentro de "free entry point window" (anuncios Click-to-WhatsApp, hasta 7 dias) sigue gratis. | Plan decia "aprobado/rechazado gratis el mismo dia": ahora cuenta como utility o como service message |
| El Salvador | +503 cae en region "Rest of Latin America" (15 mercados, una tarifa compartida). Cifras no estan en la pagina; terceros (SleekFlow, vigente 2026-10-01): utility/auth ~US$0.0130, marketing ~US$0.0851. GoHighLevel (jul-2026): utility 0.0119, marketing 0.0777. **No verificado contra el rate card oficial (CSV/PDF)**. | Antes sin cifras |
| Meta Business Agent | Se cobra por tokens (US$2/M tokens, ~4-5 centavos/mensaje) desde 2026-08-01, requiere metodo de pago. | Igual (NO usar) |
| Politica IA | Terms con vigencia 2026-01-15 prohiben asistentes de IA de proposito general distribuidos por la plataforma; bots de ventas/soporte/notificaciones siguen permitidos (fuentes secundarias; no se leyo el texto primario). Un flujo guiado por menu/reglas es seguro. | Igual |
| Coexistencia | Requiere app WhatsApp Business >= 2.24.17, numero ya activo en la app (no dado de baja). Throughput fijo 20 msg/s. Sin grupos, llamadas, listas de difusion, canales, mensajes que desaparecen. Historial hasta 180 dias sincronizable (ventana de 24h para iniciar el sync). Mensajes enviados desde la app llegan como webhook `smb_message_echoes`, NO abren ventana y siguen gratis. App y API **no comparten ventana ni facturacion**. **Si el telefono principal no se usa ~14 dias la cuenta se desconecta (PRIMARY_INACTIVITY)**; companion ~30 dias. Onboarding desvincula dispositivos companion. Si el cliente escribio justo antes del onboarding, solo plantillas hasta que escriba de nuevo. Negocios con cuenta app recien creada pueden no ser elegibles. | Igual, pero **nuevo**: inactividad 14 dias y elegibilidad por antiguedad |
| **Via de onboarding de coexistencia** | La doc oficial exige Embedded Signup con `featureType=whatsapp_business_app_onboarding` y dice que quien lo hace debe ser **Solution Partner o Tech Provider**. Docs antiguas: usar un numero de la app con Cloud API requiere borrar la cuenta o un partner que soporte onboarding de numeros de la app. **No encontre un camino self-serve oficial sin partner para coexistencia.** | **CAMBIO/RIESGO**: el plan asumia que el cliente "conecta en modo coexistencia" solo. Hay que resolver con BSP o convertirnos en Tech Provider |
| Webhook: firma | Header `X-Hub-Signature-256: sha256=<hex>`; HMAC-SHA256 del cuerpo con el App Secret. Hashear los **bytes crudos** recibidos. GET de verificacion: `hub.mode=subscribe`, `hub.verify_token`, `hub.challenge` -> responder 200 con el challenge. mTLS opcional. TLS valido obligatorio (sin autofirmado). | Igual |
| Webhook: reintentos | Reintenta inmediato y varias veces durante **7 dias** si no hay 200; descarta tras 7 dias; puede haber duplicados y desorden. Hasta 1,000 updates por POST. Estados sent->delivered->read: conservar el mas avanzado; `failed` no se pisa. Dedupe por `wamid` (message id). No documenta timeout exacto -> responder 200 rapido y procesar liviano. | Igual |
| Plantillas | Categorias marketing/utility/authentication. Revision automatica (minutos), a veces humana (hasta 48 h). Meta puede **recategorizar utility a marketing** (se cobra como marketing); hay apelacion (24-48 h). Rechazos tipicos: variable al inicio/fin del texto, tono promocional en utility. | Igual; ojo con redactar utility sin tono promocional |
| Limites de mensajeria | Fuera de ventana: tiers por portfolio (250 inicial, luego 2k/10k/100k); no aplica a respuestas dentro de ventana. | Igual |

Fuentes (consultadas 2026-12-15):
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/non-template-messages/
- https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview
- https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/create-webhook-endpoint
- https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-review/ (solo listado; detalles via Twilio https://www.twilio.com/docs/whatsapp/tutorial/message-template-approvals-statuses)
- Politica IA (secundarias): https://techcrunch.com/2025/10/18/whatssapp-changes-its-terms-to-bar-general-purpose-chatbots-from-its-platform/ , https://respond.io/blog/whatsapp-chatbot-policy-2026
- Coexistencia de terceros: https://developers.telnyx.com/docs/messaging/whatsapp/coexistence , https://docs.360dialog.com/partner/onboarding/whatsapp-coexistence , https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/migrate-existing-whatsapp-number-to-a-business-account/
- Tarifas de terceros: https://help.sleekflow.io/en_US/whatsapp/pricing , https://ideas.gohighlevel.com/changelog/updated-whatsapp-per-message-pricing-effective-july-2026

Sin verificar: tarifas oficiales de El Salvador; texto primario de la politica IA; camino directo (sin partner) para coexistencia; lista de paises no soportados en coexistencia (terceros mencionan Nigeria y Sudafrica; El Salvador no aparece).

## 2. Estado actual del codigo

- Flujo de pedido por WhatsApp (change tienda-web-clientes, archivado): el cliente llena el form (nombre, telefono, direccion), el front llama la Edge Function `supabase/functions/store-guest-order` (verify_jwt=false, Turnstile) que invoca la RPC `store_create_guest_order` (solo service_role) -> crea `orders` Pending con `origin='web'`, `channel='whatsapp'`, numero `PED-YYYYMMDD-NNNN`, y luego el front abre `wa.me/<numero>?text=...` (`src/ui/features/store/whatsappOrderFlow.ts`, `src/utils/whatsappOrderMessage.ts`). El cliente SIEMPRE escribe primero -> abre ventana 24h.
- Numero del negocio: `tenants.store_whatsapp` (CHECK `^503[267][0-9]{7}$`), RPC anon `store_get_public_config`, admin lo edita en Ajustes (`StoreWhatsappSection.tsx`, `useStoreWhatsapp.ts`). Ya es por tenant (1 numero por tenant). Hay a lo sumo 1 tenant con tienda (`uq_tenants_single_store_enabled`).
- Telefonos: `normalize_sv_phone(text)` SQL IMMUTABLE (503XXXXXXXX) en `20261217090000_pedidos_whatsapp_modelo.sql`; los invitados se identifican por indice unico `uq_customers_guest_phone (tenant_id, normalize_sv_phone(phone)) WHERE source='whatsapp'`. El `wa_id` de Meta (sin +) para SV coincide con 503XXXXXXXX: se puede hacer match directo.
- Aprobacion: `approve_web_order` / `reject_web_order` (SECURITY DEFINER; ultima version en `20261224090000_asignar_vendedor_pedidos.sql`), guard `WA005` (`fn_guard_pedido_web_pending`, bloquea editar web Pending). Trigger `trg_notificar_pedido_web` (AFTER INSERT, origin='web') -> `fn_notificar_pedido_web` -> `fn_crear_notificacion` -> tabla `notificaciones` (campana in-app, RLS por usuario). **Es el patron para eventos**: un trigger AFTER UPDATE de status en orders puede encolar un evento de salida.
- `notificaciones` es solo in-app para staff (usuario_id = auth.users). NO sirve para clientes de WhatsApp; hace falta un outbox separado.
- `dispatchers` (name, phone, tenant_id, soft delete): contactos de bodega para "Enviar a Bodega" por wa.me; no son clientes ni se tocan para el bot.
- Edge Functions existentes: `store-guest-order`, `notificar-email-quincena` (patron de notificacion saliente por email via `_shared/resend.ts`), `invite-employee`, etc. Patron del repo: `index.ts` solo cableado + logica pura en `_shared/*.ts` testeada con vitest (`guestOrder.ts` + `guestOrder.test.ts`), deps inyectadas, secretos via `Deno.env.get` leidos por request. `supabase/config.toml` declara cada funcion (`verify_jwt=false` para la publica).
- No existe `pg_net`/`pg_cron` en las migraciones (rg sin resultados): el despacho del outbox necesita o bien una Edge Function invocada por cron externo/Supabase Cron, o un Database Webhook; hay que habilitar la extension.
- Backlog asignado al bot: "Editar cantidades" de pedidos web en Por aprobar (hoy bloqueado por WA005; requiere notificar/confirmar con el cliente) y pedidos recurrentes (PDF pantalla 09, "todavia no").

## 3. Multi-tenant y secretos

- Hoy 1 tenant con tienda. Para el bot, la clave de ruteo del webhook es `metadata.phone_number_id` -> tenant. Propuesta: tabla `whatsapp_accounts (tenant_id, phone_number_id UNIQUE, waba_id, display_phone, status, features)`; el webhook resuelve tenant desde ahi, nunca desde el payload del cliente.
- Un numero por tenant (consistente con `tenants.store_whatsapp`). Demo: el numero de pruebas de Meta sirve para 1 tenant demo; no se comparte entre tenants.
- Secretos (solo `supabase secrets set`, nunca en repo ni .env versionado): `WHATSAPP_APP_SECRET` (firma), `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN` (system user token permanente; si es multi-tenant, por tenant cifrado en tabla con Vault/pgsodium o un secreto por tenant). Para v1 mono-tenant: secretos de funcion. El modelo con BSP cambia: token y firma del BSP.

## 4. Enfoques de arquitectura

| | A. Cloud API directo + coexistencia via Tech Provider propio | B. BSP (360dialog / Twilio / Infobip...) con coexistencia | C. Cloud API directo, numero dedicado API-only (sin coexistencia) |
|---|---|---|---|
| Descripcion | TEKNERGY se registra como Tech Provider, implementa Embedded Signup (app review, business verification propia) | El BSP hace el onboarding de coexistencia; nuestro webhook recibe del BSP (formato Meta o propio) | Numero nuevo solo-API; el cliente da su numero actual de la app como "linea humana" por wa.me |
| Pros | Sin intermediario ni markup; control total; reutilizable para otros tenants | Camino realista a coexistencia sin ser Tech Provider; soporte; onboarding probado | Lo mas simple; todo verificable ya con el numero de prueba; sin dependencia de coexistencia |
| Contras | Mucho trabajo de cumplimiento Meta (app review, Embedded Signup UI) para 1 cliente; riesgo de rechazo | Costo mensual BSP + markup posible; lock-in; el modelo de precios debe revisarse | Pierde el numero que el cliente ya publica; duplica numeros; el equipo ya no ve el chat en su telefono si el numero es API-only (necesitaria inbox propio) |
| Esfuerzo | Alto | Medio | Bajo |
| Riesgo | Alto | Medio | Medio (adopcion) |

Recomendacion: la capa de aplicacion (webhook + outbox + modelo de datos) es la misma en los tres: disenar un adaptador de proveedor delgado (`parseInbound`, `sendMessage`) y decidir A/B/C al conocer el numero real. Para el bot de Etapa 1-2, **B o C segun respuesta del cliente**; A solo si hay mas de 2-3 tenants.

## 5. Plan por fases

Etapa 0 (usuario, YA, sin numero final):
1. Crear/validar Meta Business Portfolio a nombre de la empresa e iniciar verificacion de negocio (documentos legales SV; lo mas lento).
2. Decidir numero final y si ya vive en WhatsApp Business app; confirmar version >= 2.24.17 y que el numero tenga actividad/antiguedad.
3. Crear app en developers.facebook.com con producto WhatsApp; usar el numero de prueba y la WABA de prueba para desarrollar.
4. Definir display name acorde a marca y sitio web publico; metodo de pago en Meta (necesario tras 1,000 service messages/mes o para plantillas).
5. Decidir ruta de coexistencia (ver pregunta 2).

Etapa 1 - ack automatico: cliente envia texto con `PED-...` -> webhook responde "Recibimos tu pedido PED-X, lo estamos revisando" (service message). Idempotente por wamid.
Etapa 2 - notificar aprobado/rechazado: outbox disparado por trigger en `orders`; dentro de ventana -> texto libre (service); fuera -> plantilla utility.
Etapa 3 - pedido conversacional (maquina de estados): llama la misma `store_create_guest_order`; despues. Incluye "Editar cantidades" con confirmacion del cliente.

## 6. Modelo de datos (boceto)

- `whatsapp_accounts(id, tenant_id, phone_number_id UNIQUE, waba_id, display_phone, provider, status, created_at)` RLS por tenant, escritura solo admin/service_role.
- `whatsapp_messages(id, tenant_id, account_id, wamid UNIQUE, direction in/out, wa_id, customer_id NULL, order_id NULL, kind, body, payload jsonb (sin datos sensibles extra), status (sent/delivered/read/failed), error_code, created_at, status_at)`; indice `(tenant_id, wa_id, created_at)`. RLS: SELECT por tenant + permiso pedidos; escritura solo service_role. Dedupe: `INSERT ... ON CONFLICT (wamid) DO NOTHING`.
- `whatsapp_outbox(id, tenant_id, order_id, event_type ('order_ack','order_approved','order_rejected'), to_wa_id, template_name NULL, params jsonb, dedupe_key UNIQUE (order_id||event), status pending/sending/sent/failed/dead, attempts, next_attempt_at, last_error, created_at)`; `FOR UPDATE SKIP LOCKED` en el worker. Trigger AFTER UPDATE OF status ON orders WHEN origin='web' AND channel='whatsapp' encola (como `trg_notificar_pedido_web`, con EXCEPTION para no abortar el pedido).
- `whatsapp_conversations(tenant_id, wa_id, customer_id, last_inbound_at, state jsonb)`; `last_inbound_at + 24h` decide texto libre vs plantilla. Se puede derivar de messages en Etapa 1-2 y materializar en Etapa 3.
- Nota 24h: la ventana se computa con el ultimo mensaje ENTRANTE por Cloud API (los echoes de la app no la abren).

## 7. Seguridad

- Edge Function `whatsapp-webhook` con `verify_jwt=false` (config.toml); autenticidad = HMAC-SHA256 sobre bytes crudos (`req.arrayBuffer()`), comparacion en tiempo constante, rechazar antes de parsear; GET handshake con verify token.
- Idempotencia: `wamid` UNIQUE; estados con "solo avanza".
- Responder 200 rapido; encolar trabajo (no llamar a Meta en linea). Tope por `wa_id` (p.ej. N mensajes/min) y por tenant; ignorar tipos no soportados.
- Vinculo mensaje->pedido: regex `PED-\d{8}-\d{4}` Y el `wa_id` debe coincidir con el telefono normalizado del cliente del pedido (anti-suplantacion). Un cliente no puede consultar pedidos de otro.
- Enviar salida solo desde service_role en worker; nunca exponer el token al front; logs con `maskPhone` (ya existe en `_shared/guestOrder.ts`).
- RLS multi-tenant en las 4 tablas; migraciones autoverificables y con rollback segun convencion del repo.

## 8. Estrategia de testing

- Logica pura en `supabase/functions/_shared/whatsapp*.ts` (verificacion de firma, parseo de payloads, maquina de estados, decision ventana/plantilla) testeada con vitest como `guestOrder.test.ts` (TDD estricto activo).
- Fixtures de payloads reales de Meta (message, status, smb_message_echoes); casos de firma valida/invalida/body alterado, duplicados, desorden de estados.
- Migraciones autoverificables (RLS, UNIQUE, trigger de outbox, dedupe_key).
- Simulacion local: script que firma un payload con un secreto de prueba y hace POST a `supabase functions serve whatsapp-webhook`; y prueba end-to-end con el numero de prueba de Meta + tunel (el numero de prueba solo envia a destinatarios registrados).

## 9. Costos estimados (por 1,000 clientes activos/mes; tarifas de terceros sin verificar)

- Infra: Supabase Edge Functions y Cloud API sin cuota de plataforma: ~US$0 adicional en el plan actual.
- Etapa 1 (ack): 1 service msg por pedido. Con <=1,000 msgs de servicio/mes por numero: US$0. Exceso: ~US$0.013/msg (~US$13 por cada 1,000 extra).
- Etapa 2 (aprobado/rechazado): 1 service msg (si dentro de 24h) o 1 plantilla utility (~US$0.013). Sumado a Etapa 1: ~2 msgs/pedido; cruza el tier gratis alrededor de 500 pedidos/mes por numero -> ~US$13 por cada 1,000 pedidos adicionales.
- Etapa 3: mas mensajes por pedido (3-8 service msgs): costo ~US$0.04-0.10 por pedido tras el tier gratis. Marketing (recordatorios/promos): ~US$0.08 por mensaje, no se planea.
- BSP (enfoque B): suscripcion mensual y/o markup, a cotizar.
- Obligatorio tener metodo de pago en Meta cuando se agote el tier, o el bot deja de responder.

## 10. Bloqueado por el numero real vs construible ahora

Bloqueado: onboarding por coexistencia, display name/verificacion definitiva, plantillas aprobadas en la WABA real, pruebas con clientes reales, medicion real de ventana (smb echoes), decision A/B/C.
Construible ahora (con numero de prueba de Meta y feature flag `whatsapp_bot_enabled` por tenant): Edge Function `whatsapp-webhook` (firma + dedupe + guardado), tablas `whatsapp_*`, outbox + trigger de eventos, worker de envio con adaptador de proveedor, borradores de texto de plantillas (utility: "pedido aprobado/rechazado" sin tono promocional), logica de ventana 24h, maquina de estados de Etapa 3 en modo simulacion, vista de conversaciones en la bandeja (opcional), tests y script de simulacion.

## 11. Riesgos

- Coexistencia sin partner no confirmada: puede forzar BSP o Tech Provider (costo/tiempo).
- Cambio de precios 2026-10-01: el costo ya no es ~0; requiere metodo de pago y monitoreo del consumo.
- Inactividad de 14 dias en la app desconecta el numero (afecta demos/clientes poco activos).
- Recategorizacion utility->marketing de plantillas encarece y puede bloquear flujos.
- Verificacion de negocio lenta y dependiente de documentos del cliente.
- Politica IA: mantener el bot task-specific (pedidos/estado), sin LLM generalista.
- Numero de pruebas de Meta: temporal; datos de prueba mezclados con produccion si no se separa por tenant/flag.
- No hay `pg_net`/cron hoy: el despacho del outbox requiere habilitarlos o un scheduler externo.

## Ready for Proposal
Si, con las respuestas a las preguntas 1-3 (ruta de coexistencia, presupuesto de mensajes, alcance de Etapa 1).
