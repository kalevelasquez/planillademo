# WhatsApp Webhook Specification

## Purpose

Recibir de forma autentica, idempotente y multi-tenant los eventos entrantes de WhatsApp (mensajes y estados) en la Edge Function `whatsapp-webhook` (`verify_jwt=false`), persistirlos y mantener la conversacion. No genera salida; eso es `whatsapp-outbox`. Valores numericos no fijados aqui: "as defined in design".

## Requirements

### Requirement: GET handshake de verificacion

The system MUST answer `GET` with `hub.mode=subscribe` and a `hub.verify_token` equal to the secret `WHATSAPP_VERIFY_TOKEN` with HTTP 200 and the `hub.challenge` as body. Otherwise it MUST answer 403 without echoing the challenge. The comparison SHOULD be constant-time.

#### Scenario: Token correcto
- GIVEN `WHATSAPP_VERIFY_TOKEN` is configured
- WHEN GET arrives with `hub.mode=subscribe`, the correct token and `hub.challenge=abc`
- THEN status is 200 and body is exactly `abc`

#### Scenario: Token incorrecto o modo distinto
- GIVEN `WHATSAPP_VERIFY_TOKEN` is configured
- WHEN GET arrives with a wrong token, a missing token, or `hub.mode` other than `subscribe`
- THEN status is 403 and the challenge is not returned

### Requirement: Firma sobre bytes crudos antes de parsear

The system MUST validate `X-Hub-Signature-256` (`sha256=<hex>`) as HMAC-SHA256 of the raw request bytes keyed with `WHATSAPP_APP_SECRET`, using constant-time comparison, BEFORE parsing JSON or touching the database. Invalid or missing signature MUST yield 401 with nothing stored.

#### Scenario: Firma valida
- GIVEN a body signed with the app secret
- WHEN POST arrives with the matching header
- THEN the request proceeds to parsing

#### Scenario: Firma invalida
- GIVEN a body and a header signed with a different secret
- WHEN POST arrives
- THEN status is 401, no JSON parse is attempted and no row is written

#### Scenario: Header ausente o malformado
- GIVEN a valid body
- WHEN POST arrives without the header, or with a value lacking the `sha256=` prefix or non-hex
- THEN status is 401 and nothing is stored

#### Scenario: Cuerpo alterado
- GIVEN a body signed correctly
- WHEN one byte (or whitespace re-serialization) of the body changes but the header stays
- THEN status is 401

### Requirement: Respuesta 200 rapida

The system MUST answer 200 for a signed POST once the work is persisted or deliberately ignored, MUST NOT call the provider synchronously, and MUST NOT return 5xx for unknown accounts, unsupported event types or duplicates (to avoid provider retry storms).

#### Scenario: Evento no soportado
- GIVEN a signed POST with an unsupported message type
- WHEN processed
- THEN status is 200 and the event is ignored without error

#### Scenario: Sin llamadas externas
- GIVEN a signed POST with an inbound message
- WHEN processed
- THEN no outbound HTTP call to the provider occurs in the request

### Requirement: Dedupe por wamid

The system MUST persist each inbound message at most once, keyed by `wamid` (unique). Retries and duplicates MUST be answered 200 without a second row or a second side effect.

#### Scenario: Reintento del mismo mensaje
- GIVEN a message with `wamid=X` already stored
- WHEN the same signed payload is POSTed again
- THEN status is 200 and `whatsapp_messages` still has exactly one row for `X`

#### Scenario: Lote con duplicados parciales
- GIVEN one POST carrying messages `X` (stored) and `Y` (new)
- WHEN processed
- THEN only `Y` is inserted

### Requirement: Estados solo avanzan; failed no se pisa

The system MUST apply status updates (`sent` < `delivered` < `read`) to an outbound message identified by `wamid` only if they advance it. `failed` MUST NOT be overwritten by any later status and a status MUST NOT regress.

#### Scenario: Orden normal
- GIVEN outbound `W` in `sent`
- WHEN `delivered` then `read` arrive
- THEN status ends `read`

#### Scenario: Desorden
- GIVEN outbound `W` in `read`
- WHEN a late `delivered` or `sent` arrives
- THEN status stays `read`

#### Scenario: failed terminal
- GIVEN outbound `W` in `failed` with an `error_code`
- WHEN `delivered` arrives
- THEN status stays `failed` and `error_code` is preserved

#### Scenario: Status de wamid desconocido
- GIVEN no message with that `wamid`
- WHEN a status event arrives for a known account
- THEN status is 200 and a placeholder `whatsapp_messages` row (`kind='status_only'`) carrying the status is stored; the sender later upgrades it when the outbound message is recorded (design D11). For an unknown account nothing is stored

### Requirement: Ruteo de tenant por phone_number_id

The system MUST resolve the tenant exclusively from `metadata.phone_number_id` via `whatsapp_accounts`, never from payload content supplied by the customer.

#### Scenario: Cuenta conocida
- GIVEN an account with `phone_number_id=P` for tenant T
- WHEN a signed inbound for `P` arrives
- THEN the message is stored with `tenant_id=T`

#### Scenario: Cuenta desconocida
- GIVEN no account for `P`
- WHEN a signed inbound for `P` arrives
- THEN status is 200, nothing is stored, and one log line is emitted with masked phones

### Requirement: Feature flag por tenant

The system MUST store inbound messages even when `whatsapp_accounts.enabled=false` (default) and MUST NOT enqueue any outbound item in that case.

#### Scenario: Flag apagado
- GIVEN account with `enabled=false`
- WHEN an inbound message arrives
- THEN the message and conversation are stored and `whatsapp_outbox` has no new row

#### Scenario: Flag encendido
- GIVEN account with `enabled=true`
- WHEN an inbound message arrives
- THEN it is stored and outbound enqueueing is allowed (content defined in later stages)

### Requirement: Conversacion y ventana

The system MUST upsert `whatsapp_conversations` by (tenant, `wa_id`) and set `last_inbound_at` to the inbound message timestamp when it is later than the stored value.

#### Scenario: Primer mensaje
- GIVEN no conversation for `wa_id`
- WHEN an inbound arrives at time t
- THEN a conversation exists with `last_inbound_at = t`

#### Scenario: Mensaje fuera de orden
- GIVEN `last_inbound_at = t2`
- WHEN a duplicate-free inbound with timestamp `t1 < t2` arrives
- THEN `last_inbound_at` remains `t2`

### Requirement: RLS de tablas whatsapp_*

On `whatsapp_accounts`, `whatsapp_messages`, `whatsapp_conversations` and `whatsapp_outbox`, RLS MUST be enabled; SELECT MUST be allowed only to authenticated staff of the same tenant (`get_auth_tenant_id()`); INSERT/UPDATE/DELETE MUST be allowed only to `service_role`.

#### Scenario: Staff del tenant lee
- GIVEN staff of tenant A
- WHEN selecting messages
- THEN only tenant A rows are returned

#### Scenario: Otro tenant denegado
- GIVEN staff of tenant B
- WHEN selecting tenant A rows
- THEN zero rows are returned

#### Scenario: Anonimo denegado
- GIVEN an anon client
- WHEN selecting or writing any of the four tables
- THEN access is denied

#### Scenario: Escritura de staff denegada
- GIVEN authenticated staff
- WHEN inserting/updating/deleting in any of the four tables
- THEN it is rejected; the same operation as `service_role` succeeds

### Requirement: Migracion inerte en produccion

The migration MUST be self-verifying with a rollback script, MUST NOT create triggers on `orders`, MUST NOT create any cron job, MUST NOT enable `pg_cron`/`pg_net` (runbook, design D9), and MUST leave `enabled=false` for every account.

#### Scenario: Catalogo tras migrar
- GIVEN the migration is applied
- WHEN querying catalogs
- THEN no trigger on `orders` references whatsapp objects and no `cron.job` for whatsapp exists

#### Scenario: Rollback
- GIVEN the migration is applied
- WHEN the `.down.sql` runs
- THEN the four tables and the four `whatsapp_*` RPCs no longer exist (extensions are kept)

### Requirement: Logs y secretos

The system MUST mask phone numbers in every log (`maskPhone`), MUST read `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN` from the environment on each request (not at module load), and MUST NOT log secrets, signatures or message bodies.

#### Scenario: Telefono enmascarado
- GIVEN an inbound from `50370000000`
- WHEN any log line is emitted
- THEN the full number never appears

#### Scenario: Secreto por request
- GIVEN the env secret changes between two requests
- WHEN the second request is validated
- THEN the new value is used with no restart

#### Scenario: Secreto no en logs
- GIVEN a 401 caused by a bad signature
- WHEN the log is inspected
- THEN neither the secret nor the received signature is present
