# Verify report: whatsapp-bot-2a

Verdict: PASS WITH WARNINGS (strict TDD; SQL not executed, by design)

## Evidence
- vitest full: 318/319 files, 3920/3921 tests pass. Only failure: `excelUtils.test.ts` 'Manzana' (accepted, pre-existing).
- tsc (tsconfig.app.json): clean.
- eslint on changed TS/TSX (functions/ excluded): only `SettingsView.tsx` 45/77/94 (no-explicit-any, 2x unused `error`). Verified pre-existing: same lines exist at 344733e~2; this change only added the import + `{isAdmin && <WhatsappTemplatesSection />}`.

## TS<->SQL contract (final signatures in migration): OK
- whatsapp_enqueue_outbound: 10 args (tenant, event_type, dedupe_key, to_wa_id, kind, payload, order_id, to_user_id, customer_id, category) match whatsappOutbox.ts:81-91; return {enqueued,id,reason} matches.
- whatsapp_record_consent(p_tenant_id,p_customer_id,p_wa_id,p_category,p_status,p_wamid,p_user_id): whatsappBot.ts:60-69 passes `p_user_id: row.user_id` (claimed row), tested (whatsappBot.test.ts:82-86).
- whatsapp_bot_claim_inbound(p_tenant_id,p_wamids) returns message_id,wamid,wa_id,user_id,body,conversation_id,customer_id,conversation_state,has_consent_rows = ClaimedInboundRow. whatsapp_bot_mark_prompted(p_conversation_id) OK.
- whatsapp_outbox_claim returns template{name,language,param_keys}, consent_ok, category, event_type = ClaimedOutboxRow/TemplateConfig. whatsapp_outbox_finish 7 args OK, 'cancelled' handled.
- Sender: consent_ok===false -> cancelled/no_consent before window/template (whatsappSender.ts:111); template path only kind=text outside window (117-133).
- list_whatsapp_templates keys (template_name, language_code, category, param_keys, enabled) and upsert 5 args match whatsappTemplateService.ts. set_customer_whatsapp_consent 4 args; error codes 42501/P0002/22023 'invalid_note' mapped.

## Spec -> test mapping
TS-layer scenarios, all PASS: sender guard (whatsappSender.test 333/343/350); out-of-window template / inside window / no template (362-397); hook throws, disabled account (whatsappWebhook.test 354-417); SI without prompt, BAJA unmatched, BSUID-only, not-exact-keyword (whatsappBot/Keywords tests); prompt/cooldown/kick; template UI validation and consent UI gating.
DB-layer scenarios (append-only, evidence CHECKs, latest-wins, wa_id-only opt-out, enqueue no_consent, claim opt-out-while-queued, finish cancelled, order notification approve/replay/store/optout/enqueue-failure, claim idempotency/ambiguous phone, templates invalid name/non-admin, staff consent other tenant): covered ONLY by the migration's in-file ZZ001 self-test (hand-traced, never executed) -> MANUAL/UNTESTED until the migration is applied on a DB.

## Security
- Logs: whatsappLog sanitizer masks wa_id/to/from and drops body/token/secret/payload keys; bot logs `wa_id: row.wa_id` goes through it (masked); error logs carry errorName/sqlstate only; log-leak tests exist for bot, sender, webhook. No console.* in new code.
- Templates UI: mounted under `isAdmin` in SettingsView.tsx:110; RPCs admin-gated server-side (get_auth_roles). Consent edit: UI `usePermission('clientes').can_edit`, server `has_permission('clientes','edit')` + `check_access` scope.
- Kick uses existing WHATSAPP_WORKER_SECRET; not logged.

## i18n
No `[EN]` in the 83 added lines of en/common.json; real English; es/en both +83 lines (parity). The ~2093 pre-existing `[EN]` entries are out of scope.

## Findings
- CRITICAL: none.
- WARNING 1: DB-layer scenarios unexecuted (migration self-test never run). Apply on staging and confirm marker `wa2a.behavior = ran` before relying on it.
- WARNING 2: Manual E2E (task 8.2) and Batch 0 (Meta templates created/approved) pending.
- SUGGESTION 1: `WhatsappTemplatesSection` itself has no role check or non-admin render test; the gate lives only in SettingsView.tsx:110 (server enforces regardless).
- SUGGESTION 2: pre-existing SettingsView.tsx lint errors (45, 77, 94) merit a separate cleanup.
- SUGGESTION 3: whatsappTemplateService "network exception" test was dropped (apply-progress); branch covered via XX000 generic case.
