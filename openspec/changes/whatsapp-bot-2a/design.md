# Design: whatsapp-bot-2a

## Technical Approach
Same shape as Etapa 1: one self-verifying migration (Section A catalog, Section B behavior under ZZ001, marker `set_config('wa2a.behavior','ran'|'skipped:<why>')`), pure TS modules in `supabase/functions/_shared/` with injected deps, thin `index.ts`. The DB stays inert while `whatsapp_accounts.enabled=false`: the trigger calls `whatsapp_enqueue_outbound`, which returns `disabled` and writes nothing.

## Architecture Decisions
| # | Decision | Choice | Rejected | Rationale |
|---|---|---|---|---|
| D1 | Consent model | Append-only `whatsapp_consents` + `whatsapp_consent_current()` (latest row by customer OR wa_id) | boolean column; denormalized state column | Auditable evidence (wamid/note/actor), per-category, opt-out without a matched customer |
| D2 | BAJA scope | opted_out for `marketing` AND `utility`; `SI` re-opts both | marketing only | Meta: respect every opt-out. Symmetric and simple to explain |
| D3 | Status notification producer | `AFTER UPDATE OF status` trigger, `WHEN (NEW.channel='whatsapp' AND NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN (...))`, DEFINER, body in `BEGIN…EXCEPTION WHEN OTHERS → RAISE WARNING` | app code; polling | Covers every RPC path atomically; copies `fn_notificar_pedido_web` (mig 20261215090000:340-383) |
| D4 | Trigger → enqueue privilege | Trigger fn is DEFINER (owner postgres) and calls `whatsapp_enqueue_outbound` directly; `REVOKE ALL` on the trigger fn from PUBLIC/anon/authenticated/service_role | separate wrapper | The owner already has EXECUTE; one fewer object to audit (`audit_definer_exec.sql`) |
| D5 | One utility template | Single event `order_status` (vars business_name, order_number, status_label) | one template per status | One Meta approval instead of four; shippable today |
| D6 | Window conversion | In the **sender**: claim returns `template` + sender builds it from `payload.vars` | convert at enqueue; always-template | Only the sender knows window state at send time; free text inside window keeps service pricing |
| D7 | Consent at send time | Claim computes `consent_ok`; sender finishes `cancelled` (`no_consent`) | separate RPC per row | One round-trip; atomic with claim |
| D8 | Inbound idempotency | `whatsapp_messages.bot_processed_at` + `whatsapp_bot_claim_inbound` (UPDATE … WHERE NULL RETURNING) | return ids from ingest | Ingest self-check forbids outbox mentions; claim is at-most-once (accepted) |
| D9 | Customer match | Inside the claim: link only when exactly 1 customer (any status) of the tenant has `normalize_sv_phone(phone)=wa_id` | pick most recent | User decision: never guess |
| D10 | Hook execution | `deps.defer?.(promise)` (index.ts passes `EdgeRuntime.waitUntil`), else awaited; errors swallowed+logged | always await | Keep Meta's 200 fast; tests stay deterministic |
| D11 | Template admin | Table without `authenticated` grants; DEFINER RPCs `list_/upsert_whatsapp_template` with admin check (same as `get/set_store_whatsapp`, mig 20261217090000) | RLS policies | Matches existing admin-config pattern |
| D12 | WA message language | Spanish literals in SQL/TS (tenant locale es-SV) | i18n | Messages go to customers, not UI; UI strings still use i18n |

## Data Flow
```
orders UPDATE status ──trigger(D3)──> whatsapp_enqueue_outbound(category utility, customer, vars)
                                        ├ disabled/no_account → no-op
                                        ├ utility opted_out → no_consent
                                        └ outbox row (text, dedupe order_status:<id>:<st>)
Meta ─> webhook ─> whatsapp_ingest ─200─> defer(onInbound{tenantId,wamids})
   onInbound: whatsapp_bot_claim_inbound → rows(+customer_id, state)
     per row: classifyKeyword(body)
       opt_out → whatsapp_record_consent ×2 → enqueue confirm (service) 
       opt_in_yes & prompt<24h & customer → record ×2 → enqueue confirm
       other & customer & no consents & not prompted 30d → enqueue prompt → whatsapp_bot_mark_prompted
     any enqueued → kickSender (best effort)
cron/kick ─> sender ─> claim(+event_type,category,template,consent_ok)
   !consent_ok → finish cancelled
   text & window closed → template? buildTemplatePayload → send : finish template_required
```

## DDL sketch (`20261229090000_whatsapp_bot_2a.sql`, `BEGIN; SET LOCAL lock_timeout='3s'`)
```sql
CREATE TABLE public.whatsapp_consents (
  id uuid PK DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  customer_id uuid REFERENCES customers ON DELETE CASCADE,
  wa_id text CHECK (wa_id ~ '^[0-9]{6,20}$'),
  category text NOT NULL CHECK (category IN ('marketing','utility')),
  status text NOT NULL CHECK (status IN ('opted_in','opted_out')),
  source text NOT NULL CHECK (source IN ('chat','staff')),
  evidence_wamid text CHECK (length(evidence_wamid) BETWEEN 1 AND 200),
  note text CHECK (length(note) BETWEEN 3 AND 500),
  actor uuid,                                  -- auth.uid() for staff
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (customer_id IS NOT NULL OR wa_id IS NOT NULL),
  CHECK (status = 'opted_out' OR customer_id IS NOT NULL),
  CHECK ((source='chat'  AND evidence_wamid IS NOT NULL) OR
         (source='staff' AND note IS NOT NULL AND actor IS NOT NULL)));
CREATE UNIQUE INDEX ux_wa_consents_evidence ON whatsapp_consents (tenant_id, evidence_wamid, category) WHERE evidence_wamid IS NOT NULL;
CREATE INDEX ix_wa_consents_cust ON whatsapp_consents (tenant_id, customer_id, category, created_at DESC);
CREATE INDEX ix_wa_consents_waid ON whatsapp_consents (tenant_id, wa_id, category, created_at DESC);
-- RLS: SELECT to authenticated USING (tenant_id=get_auth_tenant_id() AND has_permission('clientes','view'));
-- grants: authenticated SELECT; service_role SELECT, INSERT (no UPDATE/DELETE for anyone).

CREATE TABLE public.whatsapp_templates (
  id uuid PK, tenant_id uuid NOT NULL REFERENCES tenants ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('order_status','repurchase_reminder')),
  template_name text NOT NULL CHECK (template_name ~ '^[a-z0-9_]{1,512}$'),
  language_code text NOT NULL DEFAULT 'es' CHECK (language_code ~ '^[a-z]{2}(_[A-Z]{2})?$'),
  category text NOT NULL CHECK (category IN ('utility','marketing')),
  param_keys text[] NOT NULL CHECK (cardinality(param_keys) BETWEEN 1 AND 10),
  enabled boolean NOT NULL DEFAULT false, updated_by uuid,
  created_at/updated_at timestamptz, UNIQUE (tenant_id, event_type),
  CHECK ((event_type='order_status' AND category='utility'
          AND param_keys <@ ARRAY['business_name','order_number','status_label'])
      OR (event_type='repurchase_reminder' AND category='marketing'
          AND param_keys <@ ARRAY['customer_name','business_name'])));
-- RLS enabled, no policies; REVOKE ALL from anon/authenticated; service_role SELECT.

ALTER TABLE whatsapp_outbox ADD COLUMN customer_id uuid REFERENCES customers ON DELETE SET NULL,
  ADD COLUMN category text NOT NULL DEFAULT 'service' CHECK (category IN ('service','utility','marketing'));
ALTER TABLE whatsapp_messages ADD COLUMN bot_processed_at timestamptz;
CREATE INDEX ix_wa_msgs_bot_pending ON whatsapp_messages (tenant_id, wamid) WHERE direction='in' AND bot_processed_at IS NULL;
CREATE INDEX ix_customers_norm_phone ON customers (tenant_id, public.normalize_sv_phone(phone));  -- cuttable
```

## Functions
| Function | Security | EXECUTE | Notes |
|---|---|---|---|
| `whatsapp_consent_current(p_tenant uuid, p_customer uuid, p_wa_id text, p_category text) → text` | INVOKER, STABLE | service_role | latest row where customer_id=p_customer OR wa_id=p_wa_id |
| `whatsapp_record_consent(p_tenant, p_customer, p_wa_id, p_category, p_status, p_wamid) → boolean` | INVOKER | service_role | source chat; `ON CONFLICT (evidence) DO NOTHING` |
| `set_customer_whatsapp_consent(p_customer uuid, p_category text, p_status text, p_note text) → jsonb` | DEFINER, search_path | authenticated | `assert_internal_user()` + `has_permission('clientes','edit')` (**confirm verb in apply**), tenant check, actor=auth.uid() |
| `list_whatsapp_templates() → SETOF jsonb` / `upsert_whatsapp_template(p_event_type, p_name, p_language, p_param_keys text[], p_enabled) → jsonb` | DEFINER | authenticated | admin check; category derived from event_type |
| `whatsapp_bot_claim_inbound(p_tenant uuid, p_wamids text[]) → TABLE(message_id, wamid, wa_id, body, conversation_id, customer_id, conversation_state jsonb, has_consent_rows boolean)` | INVOKER | service_role | links customer (D9) then `UPDATE … SET bot_processed_at=now() WHERE … IS NULL RETURNING`; caps 50 wamids |
| `whatsapp_bot_mark_prompted(p_conversation uuid) → void` | INVOKER | service_role | `state = state || {consent_prompt_at: now()}` |
| `whatsapp_enqueue_outbound(…, p_order_id, p_to_user_id, p_customer_id uuid DEFAULT NULL, p_category text DEFAULT 'service')` | INVOKER | service_role | DROP old 8-arg + CREATE 10-arg; consent check (spec) |
| `whatsapp_outbox_claim(p_limit, p_lease_seconds)` | INVOKER | service_role | DROP+CREATE (return type changes): +event_type, category, template, consent_ok |
| `whatsapp_outbox_finish(...)` | INVOKER | service_role | same signature; allow `cancelled` |
| `fn_whatsapp_order_status() → trigger` | DEFINER | none | D3/D4; `tenants.name` as business_name (**confirm column**) |

Status labels (SQL CASE): Approved→Aprobado, In Preparation→En preparación, Delivered→Entregado, Cancelled→Cancelado. Body: `Hola, te escribimos de <negocio>. Tu pedido <PED-…> cambió a estado: <label>.`

**Section A**: tables/columns/CHECKs/indexes, RLS + exact policies, ACLs (no UPDATE/DELETE grants on consents), every function signature/prosecdef/search_path/EXECUTE, trigger exists with the WHEN clause, trigger fn body contains `EXCEPTION`.
**Section B** (fixtures, ZZ001): consent current (latest wins, wa_id opt-out), CHECK 23514 cases, UPDATE consents → 42501; enqueue `no_consent` for marketing/utility; claim returns template/consent_ok and flips after opt-out; finish `cancelled`; trigger: whatsapp order approve → 1 row, tienda → 0, replay → 1, disabled account → 0, forced enqueue failure → UPDATE still commits; claim_inbound: second call 0 rows, unique match links, duplicate phone stays NULL; staff RPC tenant isolation + non-admin template upsert denied (RLS block skipped on 42501 as Etapa 1).
**Rollback** `supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql`: drop trigger + fn; drop new RPCs; re-create Etapa 1 `enqueue` (8-arg), `claim`, `finish` verbatim from `20261228090000` with original grants; `cancelled` rows stay (Etapa 1 CHECK already allows that status); drop columns/indexes; drop tables; check query.

## TS Interfaces
```ts
// _shared/whatsappKeywords.ts
export type Intent = 'opt_out' | 'opt_in_yes' | 'other';
export function normalizeKeyword(body: string): string;      // trim, NFD strip accents, uppercase, drop punctuation
export function classifyKeyword(body: string | null): Intent;  // exact: BAJA|STOP|PARAR|CANCELAR ; SI
// _shared/whatsappTemplates.ts
export const TEMPLATE_EVENTS = { order_status: ['business_name','order_number','status_label'],
                                 repurchase_reminder: ['customer_name','business_name'] } as const;
export interface TemplateConfig { name: string; language: string; param_keys: string[] }
export function buildTemplatePayload(t: TemplateConfig, vars: Record<string, unknown>):
  { ok: true; payload: unknown } | { ok: false; missing: string[] };
// _shared/whatsappBot.ts
export interface WhatsAppBotDeps { rpc; now; log; kickSender?: () => Promise<void> }
export async function handleInbound(deps: WhatsAppBotDeps, a: { tenantId: string; wamids: string[] }): Promise<{ claimed: number; enqueued: number }>;
// whatsappWebhook.ts: WhatsAppWebhookDeps += onInbound?, defer?
// whatsappSender.ts: ClaimedOutboxRow += event_type, category, template, consent_ok; SenderSummary += cancelled
// whatsappOutbox.ts: EnqueueArgs += customerId?, category?; EnqueueReason += 'no_consent'
```
Bot texts (constants in `whatsappBot.ts`): prompt `¿Querés recibir avisos de tus pedidos y recordatorios de compra por WhatsApp? Respondé SI para aceptar. Podés darte de baja cuando quieras escribiendo BAJA.`; opt-out confirm `Listo, no te enviaremos más avisos ni recordatorios por WhatsApp. Si cambiás de opinión, avisanos por aquí.` (re-alta: staff, or SI after the next prompt; a customer with any consent row is not auto-prompted again); opt-in confirm `¡Gracias! Te avisaremos por aquí. Escribí BAJA cuando quieras dejar de recibirlos.` Dedupe keys: `consent_prompt:<wamid>`, `consent_optout:<wamid>`, `consent_optin:<wamid>` (wamid is not phone-shaped → passes `buildDedupeKey`).

## UI
| File | Content |
|---|---|
| `src/services/whatsappTemplateService.ts` | `listWhatsappTemplates()`, `upsertWhatsappTemplate(input)`; error mapping like `storeConfigService.ts` |
| `src/services/whatsappConsentService.ts` | `listCustomerConsents(customerId)` (table SELECT via RLS, desc, limit 20), `setCustomerConsent(...)` |
| `src/ui/features/customers/profile/consentState.ts` | pure `deriveCurrentConsent(rows) → {marketing, utility}` |
| `.../profile/ProfileWhatsappConsent.tsx` | per-category badge (Aceptó / Dio de baja / Sin registro), source+date, last 5 history, modal with required note; actions hidden without edit permission; mounted in `CustomerProfileView.tsx` |
| `src/ui/features/settings/components/WhatsappTemplatesSection.tsx` | admin only, rows per event type: name, language, enabled, ordered param selects from `TEMPLATE_EVENTS` (mirror constant in `src/config`); mounted in `SettingsView.tsx` next to `StoreWhatsappSection` |
| `public/locales/{es,en}/*.json` | new keys, real English; parity tests |
Reuse existing primitives (Button/Modal/Badge — confirm names in apply).

## Testing Strategy
| Layer | What |
|---|---|
| SQL | Section A/B (above), authored first as the spec, then blind review |
| Pure TS | keywords (accents, punctuation, "cancelar mi pedido"), template builder (order, missing keys), consentState |
| Sender | consent_ok false → cancelled w/o provider call; text in window → text; out of window + template → template body; missing var → template_required code `template_params_missing`; existing tests stay green |
| Outbox TS | passes p_customer_id/p_category; maps `no_consent` |
| Webhook | onInbound called with text wamids only on enabled+found; throw → 200 + masked WARN; defer used when present |
| Bot | opt_out (matched/unmatched), SI with/without prompt, prompt once, claim empty on retry, kick only when enqueued, kick failure swallowed |
| UI | services (rpc args/errors), components (render states, permission gating, note required), i18n parity |

## Rollout
1. User submits both templates in WhatsApp Manager today. 2. Merge → migration applies to PROD (inert). 3. Deploy webhook + sender. 4. Admin saves `estado_pedido` in Ajustes, enables after APPROVED. 5. Smoke: whatsapp order approve inside window → text; staff consent; BAJA. Kill switch: `enabled=false` on account or template.

## Open Questions
- [x] `has_permission` verb for editing customers → `edit` (whitelist in `has_permission`, mig 20261124090000; customers UPDATE policy uses `check_access('clientes','edit', assigned_seller_id)`, mig 20260318000000).
- [x] `tenants.name` for `business_name` → confirmed (Etapa 1 fixtures insert `tenants(id, name)`); fallback `'tu tienda'` if blank.
- [ ] 2b must redefine `CANCELAR` inside an active order flow.

## Deviations (apply, Batch 1)
Final SQL signatures (TS batches 3/5/6 MUST use these names; updated by the Batch 1R review fixes below):
- `whatsapp_consent_current(p_tenant_id uuid, p_customer_id uuid, p_wa_id text, p_category text, p_user_id text DEFAULT NULL) → text`
- `whatsapp_record_consent(p_tenant_id uuid, p_customer_id uuid, p_wa_id text, p_category text, p_status text, p_wamid text, p_user_id text DEFAULT NULL) → boolean`
- `whatsapp_bot_claim_inbound(p_tenant_id uuid, p_wamids text[]) → TABLE(message_id, wamid, wa_id, user_id text, body, conversation_id, customer_id, conversation_state, has_consent_rows)` / `whatsapp_bot_mark_prompted(p_conversation_id uuid) → void`. The bot MUST pass the claimed `user_id` to `whatsapp_record_consent(..., p_user_id)` so BSUID-only contacts can opt out.
- `set_customer_whatsapp_consent(p_customer_id uuid, p_category text, p_status text, p_note text) → jsonb`
- `upsert_whatsapp_template(p_event_type, p_name, p_language, p_param_keys text[], p_enabled) → jsonb`; `list_whatsapp_templates() → SETOF jsonb`
- Claim `template` jsonb shape: `{name, language, param_keys}` (NULL when no enabled template).

Changes vs design:
1. Param names use `p_tenant_id` / `p_customer_id` / `p_conversation_id` (spec + Etapa 1 convention) instead of `p_tenant` / `p_customer` / `p_conversation`.
2. `whatsapp_consents.created_at DEFAULT clock_timestamp()` (not `now()`): two changes in one transaction would tie and "latest wins" would be random. Tie-break `id DESC`.
3. Admin checks use `coalesce('admin' = ANY(get_auth_roles()), false)`: with NULL roles the existing `IF NOT ('admin' = ANY(...))` pattern (`get/set_store_whatsapp`, mig 20261217090000) evaluates NULL and lets the call through. Latent in those two RPCs (assert_internal_user still requires an active internal profile); not fixed here, flag for a follow-up.
4. `set_customer_whatsapp_consent` also enforces `check_access('clientes','edit', assigned_seller_id)` (a vendedor with scope `own` only edits own customers, same as the customers UPDATE policy) and ignores soft-deleted customers. Errors: `42501 forbidden`, `22023 invalid_consent|invalid_note`, `P0002 customer_not_found` (foreign tenant indistinguishable from missing). Staff rows store `wa_id NULL`.
5. Customer match (D9) excludes `deleted_at IS NOT NULL` customers (status activo/inactivo still both count).
6. `whatsapp_enqueue_outbound` validates `p_category` and that `p_customer_id` belongs to the tenant (`22023`). `invalid_category` is checked before account lookup.
7. Trigger: if the most recent conversation of the customer is BSUID-only, it enqueues with `p_to_user_id`; conversation order = `last_inbound_at DESC NULLS LAST, updated_at DESC`. Trigger fn `RETURN NULL` (AFTER).
8. Extra index `ix_wa_outbox_customer` (FK from customers ON DELETE SET NULL).
9. Section B T6 forces the enqueue failure with a temporary `NOT VALID` CHECK on `whatsapp_outbox` (rolled back by ZZ001). Section B marker `wa2a.behavior` is `ran` only if service_role, anon/authenticated AND auth.users fixtures were available.
10. Rollback order: 2a down MUST run before Etapa 1 down (Etapa 1 guard aborts while 2a functions reference `whatsapp_*`).

## Deviations (Batch 1R review fixes)
11. (C1) Order fixtures respect `orders_seller_required_chk`: real `auth.users` + `user_profiles` fixtures (uAdm, uNo, uAdB, uVen) are created BEFORE customers/orders; every non-Pending order carries `seller_id`; T1 approves with `SET status='Approved', seller_id=uAdm` under `teknergy.web_order_op` (same as `approve_web_order`). If `auth.users` is not writable (only `insufficient_privilege` is tolerated), the T (orders), U (staff) and R10 (vendedor) blocks are skipped with a NOTICE and the marker becomes `skipped: ... users=false`. Other orders/customers constraints were rescanned (status/origin/channel CHECKs, channel⇒web, Draft uniqueness, NOT NULL columns, WA005 guard on Pending web only, inventory triggers no-op without items).
12. (W1) No `DROP TRIGGER IF EXISTS ... ON public.orders` (the trigger is new; avoids an extra ACCESS EXCLUSIVE until COMMIT).
13. (W2) `fn_whatsapp_order_status` has `SET lock_timeout = '2s'`: a lock wait raises 55P03 inside its `WHEN OTHERS` → WARNING, the order update proceeds. Section A asserts it in `proconfig`.
14. (W3) `whatsapp_consents.user_id text` (BSUID) + partial index `ix_wa_consents_uid`; a consent subject is customer_id OR wa_id OR user_id. `consent_current` / `record_consent` take `p_user_id`; enqueue passes `p_to_user_id`, claim passes the outbox `to_user_id`; `claim_inbound` returns `user_id` and `has_consent_rows` also matches by user_id.
15. (W4) Consents SELECT policy: `tenant AND has_permission('clientes','view') AND check_access('clientes','view', (SELECT assigned_seller_id FROM customers WHERE id = customer_id))`. Scope `own` sees only its customers' rows; rows without a customer (owner NULL) are visible only with scope `all` (that is how `check_access` treats a NULL owner). The subquery runs under the caller's customers RLS, which is consistent.
16. (W5) Rollback header documents what stays behind: `whatsapp_conversations.customer_id` links made by claim_inbound and `state.consent_prompt_at` (with the cleanup UPDATE).
17. (S2) `whatsapp_templates_param_keys_distinct_chk`: at most 3 keys (the union of allowed keys per event is ≤ 3) and pairwise distinct.
18. (S3) `whatsapp_consents.customer_id` FK is `ON DELETE SET NULL` (evidence survives; the tenant FK still cascades). Because a SET NULL would violate them, the "some subject" and "opted_in needs customer" rules moved from CHECKs to the BEFORE INSERT trigger `trg_whatsapp_consents_guard` → `fn_whatsapp_consents_guard()` (INVOKER, fixed search_path, no EXECUTE for anyone, raises 23514 with the old constraint names in the message). The evidence CHECK stays a CHECK. Rollback drops the guard function after the table.
