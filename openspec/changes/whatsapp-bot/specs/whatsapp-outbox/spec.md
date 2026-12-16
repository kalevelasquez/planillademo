# WhatsApp Outbox Specification

## Purpose

Encolar, reclamar y enviar mensajes salientes de forma deduplicada, concurrente-segura y con reintentos, decidiendo texto libre o plantilla segun la ventana de 24h, detras de un adaptador de proveedor. Valores numericos (lease, max intentos N, backoff base/tope, intervalo de drenado) are "as defined in design".

## Requirements

### Requirement: Encolado deduplicado

`enqueueOutbound(event_type, dedupe_key, ...)` MUST insert at most one outbox row per `dedupe_key` (unique), initial status `pending`, attempts 0. It MUST NOT enqueue when the tenant account has `enabled=false`.

#### Scenario: Primer encolado
- GIVEN an enabled account
- WHEN `enqueueOutbound` runs with a new key
- THEN one `pending` row exists with `attempts=0`

#### Scenario: Mismo dedupe_key
- GIVEN a row with key K
- WHEN `enqueueOutbound` runs again with K
- THEN no second row is created and no error is raised

#### Scenario: Flag apagado
- GIVEN `enabled=false`
- WHEN `enqueueOutbound` runs
- THEN no row is created

### Requirement: Claim concurrente con lease

The claim RPC MUST select due rows (`status = 'pending'` and `next_attempt_at <= now()`, or `status = 'sending'` with an expired lease) of enabled accounts only, using `FOR UPDATE SKIP LOCKED`, mark them `sending` with a lease, and be executable only by `service_role`.

#### Scenario: Dos workers concurrentes
- GIVEN 10 due rows and two simultaneous claims
- WHEN both run
- THEN no row is returned to both

#### Scenario: Lease vencido
- GIVEN a `sending` row whose lease expired
- WHEN a claim runs
- THEN the row is claimable again

#### Scenario: Fila no vencida
- GIVEN a row with `next_attempt_at` in the future
- WHEN a claim runs
- THEN it is not returned

#### Scenario: Permisos
- GIVEN an authenticated or anon caller
- WHEN calling the claim RPC
- THEN it is denied

### Requirement: Backoff y estado dead

On a retryable failure the system MUST increment `attempts`, set `next_attempt_at` with exponential backoff, and store `last_error`. After N attempts it MUST set `dead` and stop retrying.

#### Scenario: Fallo reintentable
- GIVEN a claimed row at attempt k < N
- WHEN the provider fails retryably
- THEN `attempts=k+1`, `next_attempt_at` grows exponentially with k, status returns to `pending` (retry is represented as `pending` plus a future `next_attempt_at`; there is no `retry` status)

#### Scenario: Agotamiento
- GIVEN a row at attempt N-1
- WHEN it fails retryably
- THEN status is `dead` and it is never claimed again (also applies to expired-lease rows with `attempts >= max_attempts`, which the claim moves to `dead`)

### Requirement: Clasificacion de errores

`classifyError` MUST map HTTP 429 and 5xx and network errors to `retryable`; permanent 4xx to `permanent` (no retry, outbox status `dead`); and code 131047 (outside window) to `template_required` (outbox status `template_required`, terminal in v1). Exact code tables are as defined in design (D6).

#### Scenario: 429 o 5xx
- GIVEN the provider answers 429 or 503
- WHEN classified
- THEN result is `retryable`

#### Scenario: Error permanente
- GIVEN the provider answers 400 with an invalid-recipient code
- WHEN classified
- THEN result is `permanent` and the row becomes `dead` immediately without further attempts

#### Scenario: 131047
- GIVEN the provider answers error 131047
- WHEN classified
- THEN result is `template_required` and the sender marks the row `template_required` (terminal in v1) instead of backoff

### Requirement: Ventana de 24h (modulo puro)

The window module (`decideSendMode(lastInboundAt, now)`) MUST return `free_text` when `now < last_inbound_at + 24h - 10 min` (safety margin, design D12) and `template_required` otherwise or when there is no inbound. It MUST be pure (injected clock).

#### Scenario: Dentro de ventana
- GIVEN `last_inbound_at` 23h ago
- WHEN evaluated
- THEN `free_text`

#### Scenario: Limite del margen
- GIVEN `last_inbound_at` exactly 23h50m before `now` (24h minus the 10 min margin)
- WHEN evaluated
- THEN `template_required` (and 23h49m59s ago gives `free_text`)

#### Scenario: Limite de 24h
- GIVEN `last_inbound_at` exactly 24h or more before `now`
- WHEN evaluated
- THEN `template_required`

#### Scenario: Sin inbound previo
- GIVEN no conversation
- WHEN evaluated
- THEN `template_required`

### Requirement: Contrato del adaptador WhatsAppProvider

Every provider implementation MUST expose `parseInbound(rawBody) -> events`, `send(message) -> {wamid} | error` and `classifyError(error) -> retryable | permanent | template_required`. The Meta Cloud API implementation MUST satisfy the same contract tests as any other.

#### Scenario: parseInbound
- GIVEN a Meta fixture with a text message and a status
- WHEN parsed
- THEN normalized inbound and status events are returned with `wamid`, `wa_id`, `phone_number_id`, timestamp

#### Scenario: send exitoso
- GIVEN a valid outbound item
- WHEN `send` succeeds
- THEN the outbound `wamid` is returned for storage

#### Scenario: Proveedor sustituible
- GIVEN a fake provider implementing the contract
- WHEN injected into the sender
- THEN the sender works unchanged

### Requirement: Sender

The `whatsapp-sender` MUST drain claimed rows, decide free text vs template through the window module, call the provider, persist the outbound `wamid` in `whatsapp_messages` on success and mark the row `sent`. It MUST be inert when the account flag is off.

#### Scenario: Envio dentro de ventana
- GIVEN a claimed row and an open window
- WHEN processed
- THEN a free-text message is sent, row `sent`, outbound message stored with its `wamid`

#### Scenario: Fuera de ventana
- GIVEN a claimed row and a closed window
- WHEN processed
- THEN the row is marked `template_required` (terminal in v1, no provider call; no template is configured until Etapa 2)

#### Scenario: Flag apagado en el sender
- GIVEN rows pending whose account has `enabled=false`
- WHEN the sender runs
- THEN no provider call is made (the claim only returns rows of enabled accounts)

#### Scenario: Secretos
- GIVEN `WHATSAPP_ACCESS_TOKEN` is read per run
- WHEN logs are emitted
- THEN token and full phone numbers never appear

### Requirement: Outbox inerte y solo service_role

The migration MUST NOT create a cron job nor enable `pg_cron`/`pg_net` (extensions and the job are enabled/created manually from the runbook on activation, design D9) and outbox writes MUST be reserved to `service_role` (RLS per `whatsapp-webhook`).

#### Scenario: Sin job tras migrar
- GIVEN the migration is applied
- WHEN querying `cron.job`
- THEN no whatsapp job exists
