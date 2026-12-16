# Tasks: whatsapp-bot-2a

Strict TDD: every task = RED (failing test) → GREEN (min code) → refactor. Test: `npx vitest run <path>`; typecheck `npx tsc --noEmit -p tsconfig.app.json`. No build, no commit, no SQL execution.

## Batch 0 — User (outside code, TODAY)
- [ ] 0.1 Create `estado_pedido` (UTILITY, es) and `recordatorio_recompra` (MARKETING, es) in WhatsApp Manager with the bodies/examples in proposal.md.
- [ ] 0.2 Confirm marketing/utility rate for "Rest of Latin America" and the unverified-business messaging tier in Business Manager.

## Batch 1 — Migration (author) `supabase/migrations/20261229090000_whatsapp_bot_2a.sql` + rollback
- [x] 1.1 RED: write Section A (catalog asserts) + Section B (ZZ001 behavior blocks per design.md) BEFORE the DDL; marker `wa2a.behavior`.
- [x] 1.2 GREEN: DDL tables/columns/indexes + RLS/grants (consents, templates, outbox cols, messages col).
- [x] 1.3 GREEN: consent fns (`whatsapp_consent_current`, `whatsapp_record_consent`, `set_customer_whatsapp_consent`), template RPCs.
- [x] 1.4 GREEN: DROP+CREATE `whatsapp_enqueue_outbound` (10 args, consent), `whatsapp_outbox_claim` (+fields), REPLACE `whatsapp_outbox_finish` (cancelled); re-grant service_role only.
- [x] 1.5 GREEN: `whatsapp_bot_claim_inbound`, `whatsapp_bot_mark_prompted`.
- [x] 1.6 GREEN: `fn_whatsapp_order_status` + trigger (WHEN clause, EXCEPTION, REVOKE ALL).
- [x] 1.7 Rollback `supabase/rollback/20261229090000_whatsapp_bot_2a.down.sql` restoring Etapa 1 RPCs verbatim + check query.
- [x] 1.8 Confirm open questions inline (clientes permission verb, `tenants` name column) via rg before finalizing.

## Batch 1R — Blind review of migration (judgment-day, 2 judges, no author context)
- [x] 1R.1 Review vs spec: grants/ACLs, DEFINER search_path, trigger never aborts, rollback fidelity, timestamp > 20261228090000, no secrets. Fix → re-judge.

## Batch 2 — Pure TS (`supabase/functions/_shared/`)
- [x] 2.1 `whatsappKeywords.test.ts` → `whatsappKeywords.ts` (normalize + classify; accents, punctuation, case, non-exact phrases).
- [x] 2.2 `whatsappTemplates.test.ts` → `whatsappTemplates.ts` (`TEMPLATE_EVENTS`, `buildTemplatePayload` order + missing keys + language code).

## Batch 3 — Outbox + Sender
- [x] 3.1 `whatsappOutbox.test.ts`: RED for `customerId`/`category` args and `no_consent` reason → GREEN.
- [x] 3.2 `whatsappSender.test.ts`: RED consent_ok=false → finish `cancelled`, no provider call, summary.cancelled → GREEN.
- [x] 3.3 RED out-of-window + template → template send; missing vars → `template_required`/`template_params_missing`; in-window unchanged → GREEN. Existing sender + integration tests stay green.

## Batch 4 — Webhook hook
- [x] 4.1 `whatsappWebhook.test.ts`: RED onInbound called with text wamids only when found+enabled; not called otherwise; throw → 200 + masked WARN; `defer` receives the promise → GREEN.

## Batch 5 — Bot dispatcher
- [x] 5.1 `whatsappBot.test.ts` → `whatsappBot.ts`: RED claim empty → no-op; BAJA matched/unmatched → 2 record_consent + 1 confirm enqueue (dedupe `consent_optout:<wamid>`); SI with prompt <24 h → opted_in ×2 + confirm; SI without prompt → nothing; other + no consents + not prompted 30 d → prompt + mark_prompted; already prompted → nothing → GREEN.
- [x] 5.2 RED kickSender called only when ≥1 enqueued, failure swallowed+logged → GREEN. **(cut candidate #1)**
- [x] 5.3 Wire `whatsapp-webhook/index.ts` (`onInbound` → `handleInbound`, `defer` → `EdgeRuntime.waitUntil`) and `whatsapp-sender/index.ts` unchanged API; kick uses `SUPABASE_URL` + `WHATSAPP_WORKER_SECRET` (no new secrets).

## Batch 6 — UI services + pure state
- [x] 6.1 `src/services/whatsappTemplateService.test.ts` → service (rpc args, admin/validation error mapping).
- [x] 6.2 `src/services/whatsappConsentService.test.ts` → service (select order/limit, set RPC args, errors).
- [x] 6.3 `profile/consentState.test.ts` → `deriveCurrentConsent`.

## Batch 7 — UI components
- [x] 7.1 `ProfileWhatsappConsent.test.tsx` → component (states, history, note required, hidden actions without permission); mount in `CustomerProfileView.tsx` (+ its test).
- [x] 7.2 `WhatsappTemplatesSection.test.tsx` → component (admin only, save, enable toggle, invalid name error); mount in `SettingsView.tsx`. **(param-mapping editor = cut candidate #2: NOT cut, shipped as ordered selects)**
- [x] 7.3 i18n keys es/en (real English) + parity tests green; `npx tsc --noEmit -p tsconfig.app.json`.

## Batch 8 — Docs / verify
- [x] 8.1 Update `supabase/runbooks/whatsapp-bot.md`: template setup, enabling, kill switches, consent SQL audit query.
- [ ] 8.2 Full `npx vitest run`; manual E2E with test number (approve inside window, BAJA, staff consent).

## Cut order if 2a must ship today
1. Task 5.2 (sender kick). 2. Param-mapping editor in 7.2. 3. Auto opt-in prompt in 5.1 (keep BAJA + staff opt-in; SI handling stays dormant).
