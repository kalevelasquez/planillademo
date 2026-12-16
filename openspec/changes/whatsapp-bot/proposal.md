# Proposal: whatsapp-bot (core agnostico de proveedor)

## Intent

Base para el bot de WhatsApp (ack, aprobado/rechazado, pedido conversacional) sin depender de decisiones abiertas (coexistencia/BSP, pagos, contenido). Se valida con el numero de pruebas +503 7179-8555 detras de un flag por tenant; el numero es configuracion (fila `whatsapp_accounts` por `phone_number_id`), nunca hardcodeado.

## Scope

### In Scope
- Edge Function `whatsapp-webhook` (`verify_jwt=false`): GET handshake; POST con HMAC `X-Hub-Signature-256` sobre bytes crudos (tiempo constante, antes de parsear); 200 rapido; dedupe por `wamid`; estados solo avanzan (`failed` no se pisa); tenant por `metadata.phone_number_id`. Sin cuenta => 200 + log enmascarado; cuenta con flag off => guarda, nunca encola salida.
- Tablas `whatsapp_accounts` (flag `enabled` default false), `whatsapp_messages` (UNIQUE `wamid`), `whatsapp_conversations` (`last_inbound_at`), `whatsapp_outbox` (`dedupe_key` UNIQUE, attempts, `next_attempt_at`, lease). RLS: SELECT staff del tenant; escritura solo service_role. RPC claim `FOR UPDATE SKIP LOCKED` (solo service_role).
- Adaptador `WhatsAppProvider` (`parseInbound`, `send`, `classifyError`); impl Meta Cloud API.
- Edge Function `whatsapp-sender`: drena outbox, backoff exponencial, `dead` tras N intentos, guarda `wamid` saliente.
- Modulo puro ventana 24h: `free_text` vs `template_required`.
- Hook de eventos: `enqueueOutbound(event_type, dedupe_key, ...)` listo para Etapa 1/2.
- Script de simulacion que firma fixtures y hace POST a `supabase functions serve`.

### Out of Scope
- Contenido de ack (Etapa 1) y aprobado/rechazado (Etapa 2), triggers en `orders`; Etapa 3; onboarding de coexistencia; inbox UI; plantillas reales.

## Capabilities

### New Capabilities
- `whatsapp-webhook`: verificacion, firma, ruteo por tenant, idempotencia, estados, flag.
- `whatsapp-outbox`: encolado deduplicado, claim concurrente, reintentos, ventana 24h, adaptador de proveedor, sender.

### Modified Capabilities
- None (`store-whatsapp-ordering`, `store-whatsapp-settings`, `web-order-approval` intactos; Etapa 2 las tocara).

## Approach

Patron del repo: `index.ts` solo cableado; logica en `_shared/whatsapp*.ts` con deps inyectadas y Web Crypto (corre en Deno y vitest). Drenado recomendado: **pg_cron + pg_net** (Supabase Cron) invocando `whatsapp-sender` cada ~30-60 s, secreto en Vault; la migracion solo habilita extensiones y el job se crea a mano al activar (inerte en prod).

| Opcion | Pro | Contra |
|---|---|---|
| pg_cron + pg_net (recomendada) | Nativo, latencia baja, sin infra externa | Habilitar extensiones; secreto en Vault |
| Cron externo (GH Actions) | Sin extensiones | Minimo ~5 min, poco confiable |
| Drenar en el webhook | Cero infra | Solo drena con trafico entrante: aprobaciones quedan colgadas |

## Affected Areas

| Area | Impact | Descripcion |
|---|---|---|
| `supabase/functions/whatsapp-webhook/`, `whatsapp-sender/` | New | Cableado |
| `supabase/functions/_shared/whatsapp*.ts` (+ `.test.ts`, fixtures) | New | Firma, parseo, estados, ventana, provider, sender |
| `supabase/config.toml` | Modified | 2 funciones |
| `supabase/migrations/<ts>_whatsapp_core.sql` + `supabase/rollback/*.down.sql` | New | **DB + RLS multi-tenant**, autoverificable (A catalogo, B centinela) |
| `tools/whatsapp/simulate-webhook.ts` | New | Simulacion local |

## Risks

| Riesgo | Prob. | Mitigacion |
|---|---|---|
| Push a main aplica migracion en PROD | Alta | Inerte: flag off, sin triggers ni job cron |
| Choque con R4a | Media | Rama propia desde origin/main en worktree; timestamp > ultimo en main |
| Secretos filtrados | Baja | Solo `supabase secrets set`; tests con secretos ficticios |
| PII en mensajes | Media | RLS + `maskPhone` en logs; retencion por decidir |
| Costos (cobro desde 2026-10) | Media | Flag off; numero de prueba |

## Rollback Plan

Flag `enabled=false` y borrar job cron (inmediato). Total: `*.down.sql` (unschedule, drop tablas/RPC; extensiones se conservan) como migracion hacia adelante; retirar funciones y quitar webhook en Meta.

## Dependencies

- App Meta + numero de prueba; secretos `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN` cargados por el usuario.

## Success Criteria

- [ ] vitest verde: firma valida/invalida/alterada, duplicados, estados desordenados, ventana, backoff, claim.
- [ ] Migracion autoverificable pasa; sin flag no hay salida.
- [ ] Simulacion local: duplicado => 1 fila; firma mala => 401.
- [ ] E2E con numero de prueba: inbound guardado; texto encolado llega dentro de 24h.

## Batches (TDD estricto)

1. Modulos puros: firma, parseo, estados, ventana.
2. Migracion + rollback.
3. Webhook + config + simulacion.
4. Provider Meta + sender + claim/backoff.
5. Runbook cron/secretos + E2E manual.

## Decisiones abiertas y donde enchufan

| Decision | Enchufa en |
|---|---|
| Q1 ruta coexistencia / BSP | Nueva impl `WhatsAppProvider` + secreto de firma del BSP |
| Q2 metodo de pago / presupuesto | Activar flag en prod; topes por tenant |
| Q5/Q6 contenido Etapa 1/2 | Productores via `enqueueOutbound` + trigger en `orders` |
| Plantilla fuera de 24h | Rama `template_required` del sender |
| Resto (Q4, Q7-Q12: alcance de etapas, retencion, inbox, multi-numero) | Changes siguientes; el core no depende |
