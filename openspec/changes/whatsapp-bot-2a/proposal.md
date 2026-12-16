# Proposal: whatsapp-bot-2a (consentimientos + notificaciones de estado + plantillas)

## Intent
Etapa 1 dejó un webhook, un outbox y un sender sin lógica de negocio. 2a agrega la base que necesitan 2b (pedido por chat) y 2c (recompra): consentimiento auditable, avisos de estado de pedidos `channel='whatsapp'`, plantillas configurables por tenant y un hook inbound idempotente. Todo queda inerte mientras `whatsapp_accounts.enabled=false`.

## Scope
**In**
| # | Item |
|---|---|
| 1 | Tabla append-only `whatsapp_consents` (marketing\|utility, opted_in\|opted_out, chat\|staff, evidencia wamid o nota, actor, ts) + función de estado vigente. Opt-out también por `wa_id` (protege a contactos sin cliente casado) |
| 2 | Opt-in por chat: el bot pregunta una vez, el cliente responde `SI` → opted_in con wamid. Staff registra alta/baja desde el perfil con nota obligatoria |
| 3 | `BAJA\|STOP\|PARAR\|CANCELAR` → opted_out inmediato (ambas categorías) + respuesta de confirmación |
| 4 | Consentimiento chequeado al encolar (`whatsapp_enqueue_outbound`) y en el sender (vía claim) |
| 5 | Hook inbound TS `onInbound` tras ingest; claim idempotente `bot_processed_at` por RPC service_role; match de cliente `normalize_sv_phone(phone)=wa_id` (exactamente 1 → llena `whatsapp_conversations.customer_id`; 0/>1/BSUID → sin casar) |
| 6 | Trigger `AFTER UPDATE OF status ON orders` (solo `channel='whatsapp'`; Approved, In Preparation, Delivered, Cancelled), `EXCEPTION` total, dedupe `order_status:<id>:<status>` |
| 7 | Texto libre dentro de 24 h; fuera → el sender convierte a plantilla UTILITY si hay mapeo habilitado (si no, `template_required` como hoy) |
| 8 | Tabla `whatsapp_templates` por tenant (nombre, idioma, categoría, mapeo de parámetros, enabled), editable por admin vía RPC |
| 9 | UI: sección "Plantillas de WhatsApp" en Ajustes + bloque "Consentimiento WhatsApp" en perfil del cliente (R5a) |
| 10 | Kick best-effort del sender tras encolar respuestas del bot (opcional) |

**Out**: pedido por chat (2b), job de recompra (2c), botones/listas interactive, motivo de rechazo en el mensaje (PII libre), ack al crear Pending (2b), webhook `message_template_status_update`.

## Plantillas a enviar HOY en WhatsApp Manager (tarea del usuario)
| Nombre | Categoría | Idioma | Cuerpo | Ejemplos |
|---|---|---|---|---|
| `estado_pedido` | UTILITY | `es` | `Hola, te escribimos de {{1}}. Tu pedido {{2}} cambió a estado: {{3}}. Si tenés alguna consulta, respondé a este mensaje.` | `ImporFrut`, `PED-20261215-0001`, `Aprobado` |
| `recordatorio_recompra` (para 2c) | MARKETING | `es` | `Hola {{1}}, ya pasaron unos días desde tu último pedido en {{2}}. ¿Te preparamos el próximo? Respondé a este mensaje y te ayudamos.` Pie: `Respondé BAJA para no recibir más recordatorios.` | `María`, `ImporFrut` |

Reglas de redacción: `estado_pedido` sin lenguaje promocional (si no, Meta la recategoriza a MARKETING); variables nunca al inicio/fin del cuerpo; cada `{{n}}` con ejemplo; el idioma con que se apruebe (`es`) es el que se configura en la app.

**Negocio Meta NO verificado** (confirmar en WhatsApp Manager, no verificado por mí): límite bajo de destinatarios únicos iniciados por el negocio por 24 h (tier inicial ~250), menos plantillas permitidas, display name sujeto a revisión, posible rechazo de MARKETING. Aprobación de plantilla: hasta 24 h. Hace falta método de pago en la WABA.

**Costos**: utility dentro de ventana se cobra desde 2026-10-01; servicio tras 1.000 gratis/mes. Marketing ~US$0.08 (Rest of LatAm) **NO verificado** → confirmar en el rate card del Business Manager.

## Approach
SQL: 1 migración `20261229090000_whatsapp_bot_2a.sql` (patrón autoverificable A/B + ZZ001 + `set_config('wa2a.behavior',…)`) + rollback que restaura las RPC de Etapa 1. TS: módulos puros en `supabase/functions/_shared/` con deps inyectadas (patrón Etapa 1). UI: servicios + 2 componentes con i18n es/en.

## Affected
`supabase/migrations/20261229090000_whatsapp_bot_2a.sql` (+ rollback), `_shared/whatsapp{Sender,Outbox,Webhook}.ts`, nuevos `_shared/whatsapp{Bot,Keywords,Templates}.ts`, `whatsapp-{webhook,sender}/index.ts`, `src/services/whatsapp{Template,Consent}Service.ts`, `src/ui/features/settings/components/WhatsappTemplatesSection.tsx`, `src/ui/features/customers/profile/ProfileWhatsappConsent.tsx`, `public/locales/{es,en}`, runbook.

## Risks
| Riesgo | Mitigación |
|---|---|
| Trigger nuevo sobre `orders` (tabla caliente, prod) | `WHEN` filtra `channel='whatsapp'`; cuerpo en `BEGIN…EXCEPTION WHEN OTHERS → WARNING`; enqueue no-op si cuenta deshabilitada |
| Cambiar firmas de RPC Etapa 1 (claim/finish/enqueue) | DROP+CREATE en la misma tx, Section A verifica firmas/grants; rollback restaura las originales |
| `CANCELAR` choca con el "cancelar carrito" de 2b | 2a lo trata como baja (decisión del usuario); 2b debe desambiguar dentro del flujo de pedido |
| Respuestas del bot at-most-once (claim antes de procesar) | Aceptado: un crash tras el claim pierde la respuesta, nunca duplica; Meta reintenta solo el webhook |
| Plantillas sin aprobar | Sin mapeo habilitado el sender cae a `template_required` (comportamiento actual) |

## Cortes sugeridos para shippear hoy
1. Kick del sender (cron de 30 s alcanza para estados). 2. Editor de mapeo de parámetros (mapeo fijo por event_type, UI solo nombre/idioma/enabled). 3. Prompt automático de opt-in (dejar alta solo por staff + BAJA). Orden de corte: 1 → 2 → 3.

## Rollback
Rollback manual `supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql`; apagado operativo inmediato: `whatsapp_accounts.enabled=false` o deshabilitar plantillas.

## Success Criteria
- Cambiar a Aprobado un pedido `channel='whatsapp'` encola 1 fila `order_status:<id>:Approved`; un fallo en el encolado no aborta el UPDATE.
- Fuera de ventana con plantilla habilitada se envía `estado_pedido`; sin plantilla → `template_required`.
- `BAJA` → filas opted_out + confirmación; luego ningún aviso utility/marketing sale (ni encolado ni en sender).
- Staff registra alta/baja con nota desde el perfil; historial visible.
- Reintento de Meta del mismo webhook no genera segunda respuesta del bot.
