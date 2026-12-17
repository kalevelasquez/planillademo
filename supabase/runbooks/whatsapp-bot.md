# Runbook: whatsapp-bot (núcleo, Etapa 1)

Estado al entregar: la migración `20261228090000_whatsapp_core.sql` es **inerte** (sin filas, sin triggers sobre `orders`, sin extensiones, sin cron). Nada envía ni recibe hasta que se sigue este runbook, paso a paso, a mano.

Redactado el 2026-12-15. Ningún valor secreto vive en el repo, en el chat, en fixtures ni en logs: se pegan solo en el Dashboard de Supabase / Meta.

## 0. Gate previo al push (orden de migraciones)

- R3b (`20261225090000`) ya está aplicada en producción (verificado por el usuario el 2026-12-15).
- **Nuevo gate:** la migración R6b `20261227090000_inicio_vendedores_y_zona` debe estar en `main` (aplicada) **antes** de empujar esta rama. La migración del bot es `20261228090000`; si se empuja antes que R6b, `db push` rechaza una migración más antigua sin aplicar (salvo `--include-all`).
- Recordatorio: **un push a `main` aplica `supabase/migrations` a PRODUCCIÓN automáticamente.** La migración trae Secciones A/B de autoverificación que abortan la transacción si algo falla; aun así es la primera ejecución real (no se pudo correr contra un Postgres local).

## 1. Versión de Graph API (task 4.1)

- Fijada el **2026-12-15** a **`v26.0`** (liberada 2026-07-29; expira "por determinar"). Fuente: https://developers.facebook.com/docs/graph-api/changelog/versions/ (última versión listada ese día; v25.0 expira 2028-07-29).
- Nota: algunos ejemplos de la documentación de WhatsApp ya usan `v27.0`; la página de versiones no la listaba aún. Subir de versión es solo cambiar el secreto (paso 2) tras revisar el changelog; el código la toma de `WHATSAPP_GRAPH_API_VERSION` y falla rápido (500, sin reclamar filas) si falta o no tiene forma `vN.N`.

## 2. Secretos (solo Dashboard / CLI de Supabase)

`Project Settings > Edge Functions > Secrets`, o `supabase secrets set NOMBRE=...` escribiendo el valor en tu terminal (nunca en chat ni en archivos versionados):

| Secreto | Qué es |
|---|---|
| `WHATSAPP_APP_SECRET` | App Secret de la app Meta (firma `X-Hub-Signature-256`) |
| `WHATSAPP_VERIFY_TOKEN` | cadena aleatoria que eliges para el handshake GET |
| `WHATSAPP_ACCESS_TOKEN` | token de usuario del sistema (permiso `whatsapp_business_messaging`) |
| `WHATSAPP_WORKER_SECRET` | cadena aleatoria; **el mismo valor** va a Vault (paso 7) |
| `WHATSAPP_GRAPH_API_VERSION` | `v26.0` (ver sección 1) |

Generar los aleatorios sin imprimirlos en pantalla compartida: `openssl rand -hex 32` y pegar directo en el gestor de contraseñas / campo del Dashboard.

## 3. Deploy de las dos funciones

`verify_jwt=false` ya está en `supabase/config.toml` para ambas.

```
supabase functions deploy whatsapp-webhook
supabase functions deploy whatsapp-sender
```

(`deno` no estaba instalado al implementar: `index.ts` de ambas funciones solo se type-checkean en el deploy.)

## 4. Número de prueba +503 7179-8555: pasar de WhatsApp Messenger a Cloud API (sin coexistencia)

Decisión del 2026-12-15: se **borra la cuenta de WhatsApp** del teléfono y el número se registra en Cloud API. Sin coexistencia, por lo tanto **NO** se suscribe `smb_message_echoes`. Consecuencias: se pierde el historial de chats y el número no podrá volver a usarse en la app de WhatsApp salvo que se des-registre de Cloud API.

1. (Opcional) Respaldar los chats desde la app.
2. En el teléfono: Ajustes > Cuenta > Eliminar cuenta. Los mensajes enviados mientras tanto quedan en cola.
3. Esperar a que el número se libere (la documentación indica hasta ~3 minutos).
4. Agregar el número a la WABA (App Dashboard > WhatsApp > API Setup, Meta Business Suite o WhatsApp Manager). Los números ya en uso con WhatsApp no se pueden registrar hasta borrarlos.
5. Verificar la propiedad por SMS o voz: `POST /{phone-number-id}/request_code` (`code_method=SMS|VOICE`, `language=es`) y `POST /{phone-number-id}/verify_code` (`code=<código recibido>`). Si ya está verificado, `request_code` devuelve 400 / código 136024 (revisar `code_verification_status`).
6. Definir un PIN de verificación en dos pasos de 6 dígitos (guardarlo en un gestor: hace falta para cambiarlo o borrar el número) y registrar: `POST /{phone-number-id}/register` con `{"messaging_product":"whatsapp","pin":"<PIN de 6 dígitos>"}`. Límite: 10 registros por ventana móvil de 72 h (error 133016 si se excede).
7. Anotar el `phone_number_id` (solo dígitos) y el `waba_id`: van a `whatsapp_accounts` (paso 6). No se hardcodean en código.

Fuentes (verificadas el 2026-12-15):
- Migrar un número existente / borrar cuenta de Messenger: https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/migrate-existing-whatsapp-number-to-a-business-account/
- Números de teléfono, requisitos, verificación y registro: https://developers.facebook.com/docs/whatsapp/phone-numbers
- `request_code` / `verify_code`: https://developers.facebook.com/docs/whatsapp/cloud-api/reference/phone-numbers
- `register` (parámetros `messaging_product` y `pin`, límite de 72 h): https://developers.facebook.com/docs/whatsapp/cloud-api/reference/registration

## 5. Meta App: webhook

1. App Dashboard > WhatsApp > Configuration: Callback URL `https://<ref>.supabase.co/functions/v1/whatsapp-webhook` y Verify token = `WHATSAPP_VERIFY_TOKEN`. "Verify and save" hace el GET de handshake (responde 200 con el challenge; 403 si el token no coincide).
2. Suscribir el campo **`messages`** (mensajes entrantes y estados de los enviados). **No** suscribir `smb_message_echoes` (no hay coexistencia). Doc: https://developers.facebook.com/docs/whatsapp/cloud-api/guides/set-up-webhooks
3. La app debe estar en modo Live para que algunos webhooks lleguen.

## 6. Cuenta del tenant (apagada) y prueba de entrada

En el SQL Editor (valores reales los pegas tú; `enabled=false`):

```sql
INSERT INTO public.whatsapp_accounts (tenant_id, phone_number_id, display_phone, enabled)
VALUES ('<tenant uuid>', '<phone_number_id>', '<display_phone solo dígitos>', false);
```

Envía un WhatsApp al número de prueba: debe aparecer UNA fila en `whatsapp_messages` (`direction='in'`) y `whatsapp_conversations.last_inbound_at` poblado, aunque `enabled=false` (la entrada siempre se guarda). Un reintento de Meta no crea segunda fila (dedupe por `wamid`).

## 7. Extensiones y cron (solo al activar el envío; design D9)

1. Dashboard > Database > Extensions: habilitar `pg_net` y `pg_cron`.
2. Secretos en Vault (reemplaza los placeholders en el editor SQL; el worker secret es el MISMO valor de `WHATSAPP_WORKER_SECRET`):

```sql
select vault.create_secret('<WHATSAPP_WORKER_SECRET>', 'whatsapp_worker_secret', 'worker secret del sender de WhatsApp');
select vault.create_secret('https://<ref>.supabase.co', 'whatsapp_project_url', 'URL base del proyecto');
```

3. Programar el drenado cada 30 s:

```sql
select cron.schedule('whatsapp-sender-drain', '30 seconds', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'whatsapp_project_url') || '/functions/v1/whatsapp-sender',
    headers := jsonb_build_object('x-whatsapp-worker-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'whatsapp_worker_secret')),
    timeout_milliseconds := 5000
  )
$$);
```

## 8. Encender

```sql
UPDATE public.whatsapp_accounts SET enabled = true WHERE tenant_id = '<tenant uuid>';
```

Con `enabled=true`, `whatsapp_enqueue_outbound` encola y el sender (cada ~30 s) envía. Texto libre solo dentro de la ventana de 24 h (con margen de 10 min); fuera: la fila queda `template_required` (terminal en v1).

## 9. Apagar

```sql
UPDATE public.whatsapp_accounts SET enabled = false WHERE tenant_id = '<tenant uuid>';
select cron.unschedule('whatsapp-sender-drain');
```

Con `enabled=false` el claim no devuelve filas de esa cuenta y el encolado no crea nada.

## 10. Re-encolar filas `dead`

Tras corregir la causa (p. ej. token rotado):

```sql
UPDATE public.whatsapp_outbox
   SET status = 'pending', attempts = 0, next_attempt_at = now(), last_error_code = NULL, last_error = NULL
 WHERE status = 'dead' AND tenant_id = '<tenant uuid>' /* AND event_type = ... / created_at > ... */;
```

Las filas `template_required` **no** se re-encolan: seguirán fuera de ventana (con la Etapa 2a, los avisos nuevos fuera de ventana usan la plantilla habilitada; ver sección 14).

## 11. Rollback completo

`supabase/rollback/20261228090000_whatsapp_core.down.sql` (manual, nunca automático): des-programa el cron, borra los secretos de Vault, elimina las 4 funciones y las 4 tablas, y termina con un chequeo que aborta si queda algo. Las extensiones se conservan.

## 12. Entrega y logs

- Entrega **at-least-once**: un timeout tras enviar puede duplicar el mensaje (Meta no ofrece idempotency key).
- Logs: teléfonos enmascarados, nunca cuerpos, firmas ni secretos. Si aparece uno, es un bug.
- Costos: WhatsApp factura por mensaje (modelo de cobro vigente desde 2026-10); revisar la tarifa por categoría antes de activar a más tenants.

## 13. Pendientes / siguiente cambio

- **Retención** de mensajes (`whatsapp_accounts.retention_days`, `whatsapp_messages.redacted_at`): columnas listas, valor y job de purga sin decidir.
- **Etapa 2 (siguiente cambio, fuera de este):** alcance B elegido el 2026-12-15 = **recordatorio de recompra** con plantilla de categoría MARKETING (~US$0.08/mensaje), con **opt-in explícito registrado** y plantilla fuera de la ventana de 24 h. Incluye conversión de `template_required` a plantillas aprobadas.
- Versión de Graph fijada (sección 1); revisar el changelog antes de subirla.
- Prueba E2E manual (task 5.5) con el número de prueba: la ejecuta una persona tras los pasos 1 a 8.

## 14. Etapa 2a: bot de entrada, plantillas y consentimiento

Migración `20261229090000_whatsapp_bot_2a.sql` (se aplica inerte: nada se envía mientras `whatsapp_accounts.enabled=false`). Rollback: `supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql`; **debe correr ANTES** que el de la Etapa 1.

### 14.1 Plantillas en WhatsApp Manager (antes de habilitar)
- `estado_pedido` (UTILITY, es): cuerpo con 3 variables en este orden por defecto: negocio, número de pedido, estado.
- `recordatorio_recompra` (MARKETING, es): 2 variables (nombre del cliente, negocio). Solo se usa en 2b; el envío de marketing exige `opted_in`.
- Esperar estado APPROVED. Confirmar la tarifa por categoría para "Rest of Latin America" y el tier de mensajería del negocio no verificado.

### 14.2 Configurar y habilitar (Ajustes > Plantillas de WhatsApp, solo admin)
1. Escribir el **nombre exacto** de la plantilla aprobada, idioma y orden de variables.
2. Marcar "Plantilla habilitada" solo cuando Meta la apruebe. Sin plantilla habilitada, un aviso fuera de la ventana de 24 h queda `template_required` (code `window_closed`); con variables faltantes, `template_params_missing`.

### 14.3 Despliegue
- Redeploy `whatsapp-webhook` (dispara el bot tras el ingest; responde 200 antes) y `whatsapp-sender`. Sin secretos nuevos: el "kick" best-effort al sender usa `SUPABASE_URL` + `WHATSAPP_WORKER_SECRET`.
- Palabras clave: `BAJA`, `STOP`, `PARAR`, `CANCELAR` (coincidencia exacta, sin acentos ni puntuación) = baja de marketing **y** utilidad + confirmación. `SI` solo vale dentro de las 24 h posteriores a la pregunta del bot y con cliente enlazado.
- El bot solo pregunta una vez por cliente sin ningún registro de consentimiento (re-pregunta tras 30 días sin respuesta). El cliente se enlaza solo si exactamente UN cliente del tenant tiene ese teléfono.

### 14.4 Interruptores de apagado
- Todo el canal: `UPDATE public.whatsapp_accounts SET enabled = false WHERE tenant_id = '<tenant uuid>';`
- Solo una plantilla: desmarcar "Plantilla habilitada" en Ajustes (o `UPDATE public.whatsapp_templates SET enabled = false WHERE tenant_id = '<tenant uuid>' AND event_type = 'order_status';`).
- Las filas ya encoladas de un cliente que se da de baja se cancelan al reclamarse (`cancelled` / `no_consent`).

### 14.5 Auditoría de consentimiento (solo lectura)
```sql
SELECT created_at, category, status, source, evidence_wamid, note, actor
  FROM public.whatsapp_consents
 WHERE tenant_id = '<tenant uuid>' AND customer_id = '<customer uuid>'
 ORDER BY created_at DESC, id DESC;

-- Estado vigente por categoría (gana la fila más reciente):
SELECT DISTINCT ON (category) category, status, source, created_at
  FROM public.whatsapp_consents
 WHERE tenant_id = '<tenant uuid>' AND customer_id = '<customer uuid>'
 ORDER BY category, created_at DESC, id DESC;
```
La tabla es append-only (nadie tiene UPDATE/DELETE). Desde la ficha del cliente, el equipo con permiso de edición registra aceptación/baja con nota obligatoria.

### 14.6 E2E manual (número de prueba)
1. Aprobar un pedido de WhatsApp dentro de la ventana: llega texto libre. 2. Fuera de la ventana con plantilla aprobada y habilitada: llega la plantilla. 3. Escribir `BAJA`: llega la confirmación y el siguiente aviso queda `cancelled`. 4. Registrar consentimiento por staff en la ficha del cliente y verificarlo con 14.5.

## 15. 2b — pedidos por chat

Migración `20261230090000_whatsapp_bot_2b.sql`. Rollback: `supabase/rollback/20261230090000_whatsapp_bot_2b.down.sql` (manual, nunca automático).

### 15.1 Qué agrega 2b
- **Pedido por chat** (escenarios E1/E2/E3): búsqueda de producto con hasta 5 opciones, cantidad por unidad de venta, chequeo de stock, resumen con precios aproximados y las opciones `CONFIRMAR` / `REINICIAR` / `SALIR`; luego nombre y dirección, y la confirmación final.
- **Consentimiento al final del pedido:** `SI` = todos los avisos; `NO` = `minimal` (solo En preparación y Cancelado).
- **Pedidos de la tienda enviados por WhatsApp:** se enlazan por número de pedido.
- **`orders.delivery_address`:** nueva columna con la dirección de entrega.
- **Unidades de venta:** la unidad por defecto del tenant más una unidad por producto.

### 15.2 Orden de despliegue
1. La migración se aplica al hacer merge a `main` y altera `orders`, `products` y `tenants`: empujar en horario de **poco tráfico**.
2. Inmediatamente después, redeploy de las funciones: `supabase functions deploy whatsapp-webhook` y `supabase functions deploy whatsapp-sender`.

### 15.3 Gotchas
- La WABA debe estar suscrita a nuestra app: `POST {WABA_ID}/subscribed_apps` (desde Graph API Explorer). Sin eso los mensajes reales entrantes **nunca llegan**; solo llegan las pruebas del panel.
- Si 2 o más clientes no borrados del mismo tenant comparten teléfono, el bot se queda en silencio (SW008).
- Una app de Meta sin publicar solo recibe las pruebas del panel.
- El nombre del negocio en los mensajes sale de `tenants.name`.
- El cron `whatsapp-sender-drain` debe estar corriendo (sección 7).

- Matriz de consentimiento: sin fila de consentimiento = `minimal`. Para arreglar el silencio por teléfono duplicado, fusionar o borrar el cliente duplicado.
- La migración es aditiva e inerte para el código viejo **salvo** el cambio de matriz (sin fila = `minimal`): por eso el redeploy de las funciones va inmediatamente después.

### 15.4 Rollback
`supabase/rollback/20261230090000_whatsapp_bot_2b.down.sql`. Corre **antes** que el de 2a y el de la Etapa 1. Consecuencia: las filas con consentimiento NULL vuelven al comportamiento de 2a (todos los avisos).
