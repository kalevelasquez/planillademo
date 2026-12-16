# Apply progress: whatsapp-bot (hybrid) - Batch 0 + Batch 1 + Batch 2

Mode: Strict TDD. Worktree: planilla-whatsapp, branch feat/whatsapp-bot (no commits made).

## Completed
- [x] 0.1, 0.2 (done by orchestrator), 0.3 (npm ci ok; smoke guestOrder.test.ts 68/68; no deno/supabase/psql installed)
- [x] 1.1 fixtures (13 JSON, `_shared/__fixtures__/whatsapp/`), 1.2 whatsappSignature, 1.3 whatsappInbound,
  1.4 whatsappWindow, 1.5 whatsappRetry, 1.6 whatsappProvider (+ whatsappProviderContract.ts helper),
  1.7 whatsappLog (needed by batches 3-4), 1.8 gate.
- [x] 2.1 Sections A/B written first (RED), 2.2 DDL + 4 RPCs (GREEN), 2.3 rollback, 2.4 blind opus review,
  2.5 fix pass. Files: `supabase/migrations/20261228090000_whatsapp_core.sql` (~1800 lines),
  `supabase/rollback/20261228090000_whatsapp_core.down.sql`.

## TDD Cycle Evidence
| Task | Test file | Layer | Safety net | RED | GREEN | TRIANGULATE | REFACTOR |
|---|---|---|---|---|---|---|---|
| 1.1 | (consumed by inbound/retry/provider tests) | Fixtures | N/A (new) | n/a | JSON.parse ok x13 | n/a | n/a |
| 1.2 | whatsappSignature.test.ts (18) | Unit | N/A (new) | Written, failed: module missing | 17/18 then fixed test bug (empty-key HMAC unsupported by WebCrypto) -> 18/18 | 12+ cases (valid, other secret, tampered, whitespace, 7 header forms, uppercase, empty secret, RFC4231 vector) | none needed |
| 1.3 | whatsappInbound.test.ts (35) | Unit | N/A (new) | Written, failed: module missing | 35/35 | all fixtures, 1000-status collapse, invalid inputs | none needed |
| 1.4 | whatsappWindow.test.ts (9) | Unit | N/A (new) | Written, failed | 9/9 | boundaries 23h/23h49m59s/23h50m/24h/future/invalid/null/purity | none needed |
| 1.5 | whatsappRetry.test.ts (44) | Unit | N/A (new) | Written, failed | 44/44 | every D6 row, backoff 1..8 x rand 0/1, cap, floor, clamps | none needed |
| 1.6 | whatsappProvider.test.ts (+contract x2 providers) | Unit/contract | N/A (new) | Written, failed | green | request shape, 4 error fixtures, timeout (fake timers), network, malformed 200, token redaction | none needed |
| 1.7 | whatsappLog.test.ts (5) | Unit | N/A (new) | Written, failed | green | mask, drop, nested, phone_number_id preserved | none needed |
| 2.1-2.2 | migration Section A (catalog) + Section B (ZZ001 behavior suite) | SQL self-verification | N/A (new objects) | Sections A/B written first with an empty IMPLEMENTACION block (fail on missing tables; NOT executed: no Postgres) | DDL + RPCs added after; NOT executed - first execution = `db push` (aborts on any failure) | ~110 assertions: ingest I1-I10, BSUID U1-U9, statuses S1-S8, echoes X1-X3, enqueue E1-E8, claim C0-C6, finish F1-F14, clamp L1-L3, BSUID outbox B1-B4, CHECK/FK K1-K10, RLS R0-R12 | 2.5 fix pass |
| 2.3 | rollback final DO-block check | SQL | N/A | written with the check | n/a (manual) | dependents guard + cron/vault + by-name drops | 2.5 hardening |
| 2.4-2.5 | blind opus review | Review | n/a | 0 CRITICAL / 7 WARNING | all 7 fixed + most suggestions | new assertions per fixed warning | n/a |

Batch totals: 6 whatsapp test files, 138 tests passing.

## Gate (task 1.8 / 5.2-5.4 partial)
- Full `npx vitest run`: 203 files (202 passed, 1 failed), 2591 tests (2590 passed, 1 failed = accepted excelUtils 'Manzana'). Output: scratchpad wa-b1.txt
- `npx tsc --noEmit -p tsconfig.app.json`: exit 0
- `npx eslint supabase/functions/_shared/whatsapp*.ts`: exit 0, no output
- No import from src/. No build, commit, SQL.

## Deviations / notes
- Fixture shapes written from knowledge of Meta Cloud API docs; NOT re-verified online in this batch (task 1.1 asks to verify before freezing) -> pending human/next-batch check.
- Added `whatsappProviderContract.ts` (non-test helper, name avoids vitest glob) and `whatsappLog.ts` (task 1.7 conditional: needed by webhook and sender).
- createMetaCloudProvider throws secret-free Error if apiVersion/accessToken empty (early slice of task 4.1 fail-fast).
- Parser dedupes messages/echoes by wamid within a phone_number_id group; events lacking id/from/valid timestamp are dropped; unknown status names (deleted, etc.) ignored.
- Edge cases: unknown error shape -> retryable (documented default); WebCrypto rejects zero-length HMAC key, so verifyMetaSignature returns false for empty secret.

## Fixture verification (2026-12-15)

Sources consulted 2026-12-15 (developers.facebook.com):
- https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components
- .../documentation/business-messaging/whatsapp/webhooks/reference/messages/status.md
- .../webhooks/reference/messages/unsupported.md and .../messages/errors.md
- .../webhooks/reference/smb_message_echoes.md
- .../whatsapp/messages/send-messages.md (send response; example URL uses v27.0)
- .../whatsapp/support/error-codes.md (error shape + codes)
- https://developers.facebook.com/docs/graph-api/changelog/versions/ (v26.0 listed 2026-07-29; Marketing API changelog banner says latest v27.0, 2026-11-04). v20 removed 2026-09-24, v21 removed 2027-01-21. Version NOT pinned (task 4.1).

Differences found and fixed (fixtures only; parser/classifier needed no change):
- inbound-unsupported: lacked a real `type:"unsupported"` message (errors[131051] + `unsupported.type`). Added (RED test first, then fixture).
- inbound-text/unsupported: added `contacts[].user_id` and `messages[].from_user_id` (BSUID).
- status-sent: added `recipient_user_id`; no conversation/pricing (v24+ omits them on sent).
- status-delivered/read: added `recipient_user_id`, `conversation{id,origin.type}`, `pricing{billable,pricing_model,category}`.
- status-failed: added `errors[].href`.
- smb-message-echo: added `message_echoes[].to_user_id` and `contacts[]` (profile.username, wa_id, user_id).
- send-error-100/130429/131047: `error.message` now "(#code) title" format.
- send-error-190: realistic OAuth message, `error_subcode` 463, no `error_data`.
- send-ok unchanged (matches doc for phone recipient: input + wa_id).

Open risks (not changed, need decision):
- `to` (echo) and `recipient_id` (status) can be omitted when only a BSUID is available; the parser drops such events (requires wa_id). Needs a BSUID fallback decision.
- Docs list echo types text/image/video/document/revoke/edit; parser only extracts body for `text`.
- error 131030/131056 not detailed in the fetched docs; classifier mapping unverified against docs text.
- Tests: shared 231 passed; full 2591 passed / 1 failed (accepted excelUtils); eslint clean.

## Batch 2 gate (2026-12-15)
- Full `npx vitest run` in the worktree: 203 files (202 passed, 1 failed), 2592 tests (2591 passed, 1 failed = accepted excelUtils 'Manzana'). Output: scratchpad wa-b2.txt.
- SQL NOT executed (no Postgres/supabase/psql; podman not used). Verification = Sections A/B at `db push` (abort on failure) + blind opus review (0 CRITICAL / 7 WARNING, all fixed). No build, commit, push or secrets.

## D-BSUID (deviation, Batch 2, orchestrator request mid-batch)
Meta can identify a customer only by a BSUID (`user_id`, carried as `from_user_id`, `recipient_user_id` or `to_user_id`) and leave out `wa_id`, `recipient_id` or `to`.

Schema:
- **Phone columns are nullable:** `whatsapp_conversations.wa_id`, `whatsapp_messages.wa_id` and `whatsapp_outbox.to_wa_id`.
- **New BSUID columns:** `user_id` (conversations, messages) and `to_user_id` (outbox), with CHECK length 1..200 and no whitespace.
- **One id required:** each table has a CHECK that `wa_id` or `user_id` is NOT NULL (`to_wa_id` / `to_user_id` in the outbox).
- **Conversation uniqueness:** `UNIQUE (account_id, contact_key)`, where `contact_key` is `GENERATED ALWAYS AS (COALESCE(wa_id, 'bsuid:'||user_id)) STORED`. This is per tenant in practice, because `whatsapp_accounts` has `UNIQUE(tenant_id)` and the child tables have a composite FK `(account_id, tenant_id)`.

Conversation resolution:
- Look up by phone first (`contact_key = wa_id`), then by BSUID.
- Fill in `user_id` when it is missing.
- When a BSUID-only conversation receives a phone number that no other conversation has, set `wa_id` on it (merge).
- Limitation: if a phone-only conversation and a BSUID-only conversation already exist separately, they are not merged afterwards.

RPC contract changes:
- **`whatsapp_ingest(text, jsonb)`:** events may carry `user_id`; the signature is unchanged. A status with neither id can only advance an existing message.
- **`whatsapp_enqueue_outbound`:** new 8th parameter `p_to_user_id text DEFAULT NULL`.
- **`whatsapp_outbox_claim`:** returns `to_user_id`, and its `last_inbound_at` lookup also matches by BSUID.
- **`whatsapp_outbox_finish`:** stores `user_id` on the outbound message.

Rollback: the tables are dropped together with these columns, and functions are dropped by name.

Pending in later batches:
- **Batch 3 (parser):** emit `user_id` and accept events that have no phone.
- **Batch 4 (sender):** send to `to_user_id` when `to_wa_id` is NULL, after checking in Meta's docs whether BSUID recipients are allowed.

## Other Batch 2 deltas vs design.md
- **Tenant consistency:** composite FKs `(account_id, tenant_id) -> whatsapp_accounts(id, tenant_id)`, backed by `UNIQUE (id, tenant_id)` on accounts.
- **24h window guard:** the window value is capped at `now() + 5 min`; `provider_ts` keeps the raw value.
- **Claim:**
  - Clamps: lease 30..600 s, limit 1..50; NULL falls back to the defaults.
  - Exhausted pending rows also move to `dead`.
- **Finish:**
  - A `pending` result with no attempts left becomes `dead` in SQL.
  - `cancelled` is not accepted as a result in v1.
- **Enqueue:** an order from another tenant, or one that does not exist, raises 22023.
- **Ingest:**
  - Also returns `echoes_stored` and `skipped`.
  - Invalid events are skipped instead of aborting, because an abort would mean a 500 and a Meta retry storm.
- **Grants:** service_role has exactly SELECT, INSERT, UPDATE and DELETE (no TRUNCATE, TRIGGER or REFERENCES).
- **Inertness check:** it matches the regex `whatsapp_(accounts|...)` on non-internal triggers of `orders`. Existing order code already uses `channel = 'whatsapp'`, so matching the bare word would give false positives. The new FKs do create internal RI triggers on orders, customers and tenants.
- **RLS block:** it does not need `auth.users`, because the policies read only JWT claims and `permission_matrix`. It is skipped only if the anon/authenticated roles cannot be assumed.
- **Not addressed (noted):**
  - Concurrent-worker test (needs staging).
  - A finish arriving after the dead-sweep is lost (at-least-once; the sender should log it).
  - Future producers fired from `orders` triggers will need a DEFINER wrapper.
  - Possible 40P01 between concurrent ingests (idempotent, retried).

## Batch 3 (2026-12-15): webhook handler, wiring, config, simulator

Tasks 3.1-3.5 done [x]. Mode: Strict TDD.

- BSUID parser (first): `NormalizedMessage/Echo/Status` now carry `wa_id: string|null` and `user_id: string|null`
  (`from_user_id` / `to_user_id` / `recipient_user_id`). An event is kept if it has wa_id OR user_id; dropped only with neither.
  8 RED tests added to `whatsappInbound.test.ts` (7 failed first), then GREEN (44/44).
- `_shared/whatsappWebhook.ts`: `handleWhatsAppWebhook(req, {env, rpc, now, log})`. GET handshake (constant-time token compare, 403 otherwise);
  405; 413 by content-length and real bytes (2 MB exact passes); HMAC over raw bytes BEFORE JSON.parse (401, spy-verified); 400 bad JSON;
  one `whatsapp_ingest({p_phone_number_id, p_events:{messages, echoes, statuses: collapseStatuses}})` per group; unknown account 200 + masked log;
  rpc error or throw -> 500 after attempting all groups (idempotent retry); secrets read per request; logs via `logEvent` (only sqlstate, never rpc message).
  RED confirmed: module missing; GREEN 33/33.
- `supabase/functions/whatsapp-webhook/index.ts` + `deno.json` (copy of store-guest-order's): wiring only, mirrors store-guest-order imports.
- `supabase/config.toml`: `[functions.whatsapp-webhook]` and `[functions.whatsapp-sender]`, `verify_jwt=false`, commented.
- `tools/whatsapp/simulate-webhook.ts`: signs fixture bytes with `signMetaBody` using `WHATSAPP_APP_SECRET` from env; `--bad-signature`, `--repeat N`, `--url`; prints status only.

Gate: full `npx vitest run`: 204 files (203 passed, 1 failed = accepted excelUtils 'Manzana'), 2633 tests (2632 passed, 1 failed). Output: scratchpad wa-b3.txt.
`_shared` re-run after lint fix: 10 files, 272 passed. tsc exit 0. eslint (whatsapp*.ts, webhook index.ts, simulate script) exit 0.

Notes / risks:
- `whatsapp-webhook/index.ts` and `simulate-webhook.ts` NOT type-checked (no deno/supabase CLI). The simulator's arg parsing is ad hoc (manual check by the user).
- `config.toml` already references `whatsapp-sender` entrypoint/import_map, which Batch 4 (4.4) creates; until then `supabase functions serve/deploy` of that function would fail.
- Sender (Batch 4) must handle `to_wa_id` NULL / `to_user_id` (D-BSUID) and the status `wa_id` null case.

## Batch 4 + Batch 5 (2026-12-15): sender, Graph pin, runbook

Tasks 4.1-4.6, 5.1, 5.3, 5.4 done [x]. 5.2 (orchestrator full suite) and 5.5 (human E2E) intentionally not done. Mode: Strict TDD.

- 4.1 Graph API pinned to `v26.0` (versions page https://developers.facebook.com/docs/graph-api/changelog/versions/ read 2026-12-15: v26.0 released 2026-07-29, latest listed; v25.0 expires 2028-07-29). Docs examples already use v27.0 (not on the versions page yet). `createMetaProviderFromEnv(env, fetch, timeoutMs)` reads `WHATSAPP_ACCESS_TOKEN` + `WHATSAPP_GRAPH_API_VERSION` per request; fixed secret-free messages naming only the variable; version must match `vN.N`. Test-only constant `PINNED_GRAPH_API_VERSION='v26.0'`.
- BSUID send (resolves Batch 2 pending): Meta send-messages docs support `recipient` (BSUID) instead of `to`; `to` wins when both are present. `SendMessage` now has `to: string|null` + `toUserId?`; provider sends `recipient` only when no phone; neither -> `permanent/no_recipient` without calling Meta.
- 4.2 `_shared/whatsappOutbox.ts`: `buildDedupeKey` (normalized, <=200 chars via prefix + 2x FNV-1a hash, rejects phone-like parts), `enqueueOutbound` (rpc `whatsapp_enqueue_outbound`, 8 params incl. `p_to_user_id`), `WhatsAppOutboxError` carrying only sqlstate.
- 4.3 `_shared/whatsappSender.ts`: `handleWhatsAppSender`. 401/405, provider factory per request after auth (failure -> 500 before any claim), claim `(10,120)`, rows sequential, window check only for `kind='text'` (templates may go outside the window), retry/dead/template_required mapping, `finish` retried once, `finish=false` (stale token) logged WARN, summary `{claimed,sent,retried,dead,template_required,finish_failed}` (`finish_failed` added).
- 4.4 `whatsapp-sender/index.ts` + `deno.json` (wiring only; copy of webhook's deno.json). Satisfies the existing `config.toml` entry.
- 4.5 `whatsappSender.integration.test.ts` (in-memory claim/finish incl. lease token, exhaustion, stale worker no-op, dead never reclaimed).
- 5.1 `supabase/runbooks/whatsapp-bot.md` with today's adjustments: R6b gate, number migration by deleting the Messenger account (+ request_code/verify_code/register, URLs cited, no `smb_message_echoes`), Etapa 2 = repurchase reminder (MARKETING, opt-in) listed as next change.

### TDD Cycle Evidence (Batch 4)
| Task | Test file | Layer | Safety net | RED | GREEN | TRIANGULATE | REFACTOR |
|---|---|---|---|---|---|---|---|
| BSUID send | whatsappProvider.test.ts (+3) | Unit | 27/27 existing | 2 failed (recipient not sent, no_recipient) | 30/30 | to wins over recipient, none -> permanent | none |
| 4.1 | whatsappProvider.test.ts (+5) | Unit | 30/30 | 4 failed: `createMetaProviderFromEnv` not a function | all green | missing version/token/malformed/URL uses pinned | none |
| 4.2 | whatsappOutbox.test.ts (14) | Unit | N/A (new) | Failed: module missing | 14/14 | determinism, normalize, separator collision, PII, >200, 3 reasons, BSUID, rpc error, bad shape | none |
| 4.3 | whatsappSender.test.ts (37 incl. contract x6) | Unit/contract | N/A (new) | Failed: module missing | 36/37 then fixed fake (parseInbound) -> 37/37 | auth x3+unset+rotation, 405 x3, claim error, window edges, kind template, BSUID, all error classes, backoff+floor, exhaustion, throw, sequential, finish retry/false, factory, log masking | eslint unused var fix in test |
| 4.5 | whatsappSender.integration.test.ts (6) | Integration (in-memory) | 4.3 green | Characterization written after 4.3 GREEN (passed first run; RED not applicable) | 6/6 | retry->sent, exhaustion, permanent, stale token, lease expiry->dead, mixed batch | none |
| 4.4, 5.1 | wiring / docs | n/a | n/a | n/a (no logic; index.ts not type-checked, no deno) | n/a | n/a | n/a |

### Gate (Batch 4/5)
- `npx vitest run supabase/functions/_shared tools`: 13 files, 337 tests passed. Output scratchpad wa-b4/g3.txt.
- `npx tsc --noEmit -p tsconfig.app.json`: exit 0 (`supabase/functions` is outside this tsconfig; `deno check` unavailable, so both `index.ts` files are unchecked until deploy).
- `npx eslint supabase/functions/_shared/whatsapp*.ts supabase/functions/whatsapp-{sender,webhook}/index.ts tools/whatsapp/*.ts`: exit 0.
- Full suite (5.2) left to the orchestrator; Manzana status in this worktree not run by me.
- No build, push, SQL, migration or secret.
