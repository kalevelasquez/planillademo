# Design: whatsapp-bot (provider-agnostic core)

## Technical Approach

Two Edge Functions built the same way as `store-guest-order`: `index.ts` only wires things together (`supabase/functions/store-guest-order/index.ts:5-40`), and all logic lives in `_shared/whatsapp*.ts` with injected deps (`fetch`, `rpc`, `env`, `now`, `random`, `log`). It runs under Deno and vitest (`// @vitest-environment node`, `.ts` relative imports as in `_shared/userAdmin.ts:5`). Every DB write goes through **4 service_role-only RPCs**, so each step is one transaction and Section B can test it in SQL. The migration ships **inert**: no rows, no triggers on `orders`, no extensions, no cron job. Activation is a manual runbook.

## Architecture Decisions

| # | Decision | Choice | Rejected | Rationale |
|---|---|---|---|---|
| D1 | Sender auth | `verify_jwt=false` and header `x-whatsapp-worker-secret` = function secret `WHATSAPP_WORKER_SECRET`, compared in constant time. The same value lives in Vault (`whatsapp_worker_secret`), and the cron command reads it from `vault.decrypted_secrets` | service_role key in Vault plus `verify_jwt=true` | Least privilege: a leaked worker secret only triggers an idempotent drain, while a leaked service key bypasses all RLS. The new non-JWT `sb_secret_` keys also don't fit `verify_jwt`. Matches the repo's `verify_jwt=false` and in-function auth pattern (`config.toml:81-85`, `:2-4`) |
| D2 | Webhook JWT | `verify_jwt=false`. Authenticity comes from HMAC `X-Hub-Signature-256` on the raw `req.arrayBuffer()`, checked before parsing | — | Meta sends no JWT |
| D3 | Persist before 200 | The webhook awaits one `whatsapp_ingest` RPC per `phone_number_id`, then answers 200. If the RPC errors it answers 500 and Meta retries (dedupe makes that safe) | 200 first + `waitUntil` | 200-before-persist loses data on a crash. The RPC takes milliseconds |
| D4 | Lease / attempts | Lease 120 s with `lease_token uuid`. Batch ≤10, sent one at a time, Meta fetch timeout 10 s (≤100 s < lease). `max_attempts` 8 (stored per row). Cron runs every 30 s | longer lease / unbounded | Fits the Edge wall clock. A late worker whose token no longer matches is a no-op |
| D5 | Backoff | `delay = min(3600, 30·2^(n-1)) s × (0.5 + 0.5·rand)` (equal jitter). Rate-limit classes use a floor of 60 s. Worst case is about 1 h before `dead` | fixed / no jitter | A stale "approved" message after an hour has no value. Jitter avoids thundering herds |
| D6 | Error classes | see table below | — | — |
| D7 | Migration | `20261228090000_whatsapp_core.sql` (> R3b `20261225090000` on `feat/tienda-web-clientes` commit `f21e703`; origin/main ends at `20261224090000`) | — | Ordering, see Rollout |
| D8 | Accounts uniqueness | `UNIQUE(phone_number_id)` and `UNIQUE(tenant_id)` for v1 | multi-number | One number per tenant matches `tenants.store_whatsapp`. Dropping the unique later is a cheap forward migration; adding it once duplicates exist is not |
| D9 | Extensions | **Runbook, not migration**: `pg_cron` and `pg_net` are enabled in the Dashboard when activating | `CREATE EXTENSION` in the migration (the proposal's choice) | Prod stays fully inert (no pg_net worker, no new surface). The migration doesn't depend on extension availability or ownership in CI/local. The down script never has to decide whether to drop them. Cost: a manual step, but it is scripted in the runbook. **Deviation from proposal: flag for approval** |
| D10 | RPC security | `SECURITY INVOKER`, `SET search_path = public, pg_temp`, EXECUTE only `service_role` | DEFINER | service_role already has BYPASSRLS and the grants, so DEFINER adds surface for nothing (the repo audits DEFINER: `supabase/tests/sql/audit_definer_exec.sql`) |
| D11 | Status ordering | Rank `sent 1 < delivered 2 < read 3 < failed 9`, enforced in SQL (`ON CONFLICT … WHERE new_rank > old_rank`) and collapsed per batch in TS. A status that arrives before its message creates a placeholder `kind='status_only'` that the sender later upgrades | TS-only check | Atomic under concurrent POSTs |
| D12 | 24 h window | `decideSendMode(lastInboundAt, now)`: free text if `now < last + 24h − 10 min`, else `template_required`. Echoes (`smb_message_echoes`) never touch `last_inbound_at` | — | The margin absorbs clock skew and send latency |
| D13 | PII | Reuse `maskPhone` (`_shared/guestOrder.ts:58`) in every log. Store only `value.messages[i]` / `statuses[i]` (no `contacts.profile`). Retention: `whatsapp_accounts.retention_days int NULL` (NULL = undecided) + `whatsapp_messages.redacted_at`. A future job clears `body`/`payload` | purge now | The retention period is an open business decision |

### D6 Meta error classification (`classifyMetaError`)

| Input | Class | Outbox result |
|---|---|---|
| network error / abort / timeout, HTTP 5xx, codes 1, 2, 131000, 131016, 133004 | `retryable` | `pending` + backoff; `dead` when `attempts ≥ max_attempts` |
| HTTP 429, codes 4, 80007, 130429, 131056 | `retryable` (floor 60 s) | same |
| codes 190, 10, 200–299 (token/permission) | `retryable` | same. Gives about 1 h to rotate the token, and the runbook re-queues `dead` rows |
| 131047 (re-engagement / outside window) | `template_required` | `template_required` (terminal in v1; Etapa 2 converts it) |
| 100, 131008, 131009, 131026, 131030 (test recipient not allowed), 131051, 132xxx, 133010, other 4xx | `permanent` | `dead` immediately |

Timeout after the request was sent means a possible duplicate (Meta has no idempotency key). This is accepted: delivery is at-least-once.

## Data Flow

```
Meta ──POST──> whatsapp-webhook
  1 arrayBuffer → size ≤ 2 MB (413) → verifySignature (401) → JSON.parse (400)
  2 parseMetaWebhook → groups by phone_number_id {messages, echoes, statuses(collapsed)}
  3 rpc whatsapp_ingest(pnid, events) ─tx─> account? no → {found:false} (200, log masked)
                                           yes → insert msgs ON CONFLICT(wamid) DO NOTHING,
                                                 conv.last_inbound_at = GREATEST(...), statuses monotonic
  4 200 (RPC error → 500, Meta retries)

pg_cron(30 s) ─net.http_post(+worker secret)─> whatsapp-sender
  1 secret check (401) → rpc whatsapp_outbox_claim(10,120) ─tx─> FOR UPDATE SKIP LOCKED, enabled accounts only
  2 per row: decideSendMode → template_required? finish(template_required)
             else provider.send → classify → rpc whatsapp_outbox_finish(id, token, result, wamid, err, next_at)
  3 200 {claimed, sent, retried, dead, template_required}

Producers (Etapa 1/2) ─> rpc whatsapp_enqueue_outbound(...)  -- refuses if account disabled
```

## DDL (migration `20261228090000_whatsapp_core.sql`, `BEGIN; SET LOCAL lock_timeout='3s'`)

```sql
CREATE TABLE public.whatsapp_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL UNIQUE REFERENCES public.tenants(id) ON DELETE CASCADE,
  phone_number_id text NOT NULL UNIQUE CHECK (phone_number_id ~ '^[0-9]{5,30}$'),
  waba_id text CHECK (waba_id ~ '^[0-9]{5,30}$'),
  display_phone text CHECK (display_phone ~ '^[0-9]{8,15}$'),
  provider text NOT NULL DEFAULT 'meta_cloud' CHECK (provider IN ('meta_cloud')),
  enabled boolean NOT NULL DEFAULT false,
  retention_days int CHECK (retention_days BETWEEN 1 AND 3650),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE public.whatsapp_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  wa_id text NOT NULL CHECK (wa_id ~ '^[0-9]{6,20}$'),
  customer_id uuid REFERENCES public.customers(id) ON DELETE SET NULL,
  last_inbound_at timestamptz, state jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, wa_id));

CREATE TABLE public.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  conversation_id uuid REFERENCES public.whatsapp_conversations(id) ON DELETE SET NULL,
  outbox_id uuid,  -- FK added after outbox
  wamid text NOT NULL UNIQUE CHECK (length(wamid) BETWEEN 1 AND 200),
  direction text NOT NULL CHECK (direction IN ('in','out')),
  wa_id text NOT NULL CHECK (wa_id ~ '^[0-9]{6,20}$'),
  kind text NOT NULL CHECK (kind ~ '^[a-z_]{2,30}$'),     -- text|image|...|echo|status_only|unsupported
  body text CHECK (length(body) <= 4096), payload jsonb,
  status text CHECK (status IN ('received','sent','delivered','read','failed')),
  status_rank smallint NOT NULL DEFAULT 0, status_at timestamptz, error_code text,
  provider_ts timestamptz, redacted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ix_wa_messages_conv ON public.whatsapp_messages (tenant_id, wa_id, created_at DESC);

CREATE TABLE public.whatsapp_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type ~ '^[a-z][a-z0-9_]{2,40}$'),
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 1 AND 200),
  to_wa_id text NOT NULL CHECK (to_wa_id ~ '^[0-9]{6,20}$'),
  kind text NOT NULL DEFAULT 'text' CHECK (kind IN ('text','template')),
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','sending','sent','template_required','dead','cancelled')),
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts int NOT NULL DEFAULT 8 CHECK (max_attempts BETWEEN 1 AND 20),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz, lease_token uuid,
  last_error_code text, last_error text CHECK (length(last_error) <= 500),
  sent_wamid text, sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, dedupe_key),
  CHECK ((status = 'sending') = (lease_token IS NOT NULL AND lease_until IS NOT NULL)));
CREATE INDEX ix_wa_outbox_due   ON public.whatsapp_outbox (next_attempt_at) WHERE status = 'pending';
CREATE INDEX ix_wa_outbox_lease ON public.whatsapp_outbox (lease_until)     WHERE status = 'sending';
ALTER TABLE public.whatsapp_messages ADD FOREIGN KEY (outbox_id) REFERENCES public.whatsapp_outbox(id) ON DELETE SET NULL;
```

**RLS / grants (all 4 tables):** `ENABLE ROW LEVEL SECURITY`; `REVOKE ALL … FROM PUBLIC, anon, authenticated` (Supabase default privileges grant ALL on new public tables); `GRANT SELECT … TO authenticated`; `GRANT SELECT, INSERT, UPDATE, DELETE … TO service_role`. A single policy per table, `<t>_select_staff FOR SELECT TO authenticated USING (tenant_id = public.get_auth_tenant_id() AND public.has_permission('pedidos','view'))`. There are no write policies. A store customer has no tenant claim, so `get_auth_tenant_id()` returns NULL and they see zero rows (`20261130090000…:72-90`).

**RPCs** (INVOKER, EXECUTE only `service_role`):
- `whatsapp_ingest(p_phone_number_id text, p_events jsonb) RETURNS jsonb`: returns `{found, enabled, tenant_id, inserted, duplicates, statuses_applied}`.
- `whatsapp_enqueue_outbound(p_tenant_id uuid, p_event_type text, p_dedupe_key text, p_to_wa_id text, p_kind text, p_payload jsonb, p_order_id uuid DEFAULT NULL) RETURNS jsonb`: returns `{enqueued, id, reason: 'disabled'|'no_account'|'duplicate'|null}`.
- `whatsapp_outbox_claim(p_limit int DEFAULT 10, p_lease_seconds int DEFAULT 120) RETURNS TABLE(id, tenant_id, account_id, phone_number_id, to_wa_id, kind, payload, attempts, max_attempts, lease_token, last_inbound_at)`. It first marks expired-lease rows with `attempts ≥ max_attempts` as `dead`. It then runs a CTE `… JOIN whatsapp_accounts a ON a.enabled … ORDER BY next_attempt_at, id LIMIT clamp(p_limit,1,50) FOR UPDATE OF o SKIP LOCKED` and sets `status='sending'`, `attempts+1`, a new `lease_token`, and `lease_until`.
- `whatsapp_outbox_finish(p_id uuid, p_lease_token uuid, p_result text, p_wamid text, p_error_code text, p_error text, p_next_attempt_at timestamptz) RETURNS boolean`: works only when `status='sending' AND lease_token=p_lease_token`. `sent` inserts or upgrades the outbound `whatsapp_messages` row.

**Section A** (catalog): checks the 4 tables, RLS enabled, exactly 1 SELECT policy with the expected qual and no other cmd, ACLs (anon none, authenticated only SELECT, service_role all), the uniques/CHECKs listed, `enabled` default false, and the 4 RPCs with exact signature, `NOT prosecdef`, fixed search_path, EXECUTE only service_role (PUBLIC/anon/authenticated denied). The claim source must contain `SKIP LOCKED`. It also asserts inertness: no trigger on `public.orders` whose function mentions `whatsapp`, zero `whatsapp_accounts` rows, and if the `cron` schema exists, no `cron.job` with `whatsapp`.

**Section B** (ZZ001 sentinel, R2b pattern `20261224090000…:397-824`):
- The service_role block always runs (OMITIDO only if `SET ROLE service_role` fails). It covers:
  - Ingest: dedupe (same wamid twice gives 1 row), out-of-order statuses (read then delivered stays read; failed then read stays failed), status before message, `last_inbound_at` never regressing, echoes not moving the window, unknown pnid writing nothing, disabled account storing messages.
  - Enqueue: disabled gives `reason='disabled'` and 0 rows; duplicate key gives 1 row.
  - Claim: honors the limit and leases, skips disabled accounts and future `next_attempt_at`, reclaims expired leases, moves exhausted rows to `dead`.
  - Finish: a wrong token is a no-op; `sent` stores the wamid and creates the message.
  - CHECKs return 23514.
- The RLS block needs `auth.users` and is skipped on 42501, as the repo does. It covers: staff of A sees only A; staff of B sees nothing of A; a store customer sees 0; anon gets 42501; authenticated INSERT/UPDATE/DELETE gets 42501; authenticated/anon EXECUTE on the 4 RPCs gets 42501.

**Rollback** `supabase/rollback/20261228090000_whatsapp_core.down.sql`, applied by hand per `_TEMPLATE.down.sql:175-176`:
1. If `to_regnamespace('cron')`, run `cron.unschedule('whatsapp-sender-drain')`.
2. If `vault` exists, delete the secrets `whatsapp_worker_secret` and `whatsapp_project_url`.
3. Drop the 4 functions.
4. Drop the tables in order: outbox (after dropping the FK on messages), messages, conversations, accounts.
5. Keep the extensions.
6. Run a check query: `to_regclass(...) IS NULL` for all four tables.

## File Changes

| File | Action |
|---|---|
| `supabase/functions/_shared/whatsappSignature.ts` | `hmacSha256Hex`, `timingSafeEqual(Uint8Array,Uint8Array)`, `verifyMetaSignature(raw, header, secret)`, `signMetaBody` (used by tests and script) |
| `_shared/whatsappInbound.ts` | `parseMetaWebhook(json)`: grouped by pnid; text/unsupported/echo/status; `STATUS_RANK`, `collapseStatuses` |
| `_shared/whatsappWindow.ts` | `decideSendMode` |
| `_shared/whatsappRetry.ts` | `classifyMetaError`, `nextAttemptDelayMs(attempt, rand, floorMs?)` |
| `_shared/whatsappProvider.ts` | `WhatsAppProvider` + `createMetaCloudProvider({fetch, accessToken, apiVersion, timeoutMs})` |
| `_shared/whatsappWebhook.ts` / `whatsappSender.ts` | `handleWhatsAppWebhook(req, deps)` / `handleWhatsAppSender(req, deps)` |
| `_shared/whatsappOutbox.ts` | `buildDedupeKey`, `enqueueOutbound(deps, args)` (the producer hook) |
| `_shared/*.test.ts` (one per module) | vitest |
| `_shared/__fixtures__/whatsapp/*.json` | `inbound-text`, `inbound-unsupported`, `status-{sent,delivered,read,failed}`, `smb-message-echo`, `multi-entry`, `send-ok`, `send-error-{131047,130429,100,190}` |
| `supabase/functions/whatsapp-{webhook,sender}/{index.ts,deno.json}` | Wiring. `deno.json` copied from `store-guest-order/deno.json` |
| `supabase/config.toml` | `[functions.whatsapp-webhook]` and `[functions.whatsapp-sender]`, both `verify_jwt = false`, with comments |
| `supabase/migrations/20261228090000_whatsapp_core.sql` + rollback | DB |
| `tools/whatsapp/simulate-webhook.ts` | Deno: `deno run --allow-net --allow-read --allow-env … <fixture> [--bad-signature] [--repeat N] [--url]`. Reads `WHATSAPP_APP_SECRET` from env (a dummy value) |
| `supabase/runbooks/whatsapp-bot.md` | Runbook (batch 5) |

## Interfaces

```ts
export interface WhatsAppProvider {
  parseInbound(json: unknown): ParsedWebhook;
  send(msg: { phoneNumberId: string; to: string; kind: 'text'|'template'; payload: unknown }):
    Promise<{ ok: true; wamid: string } | { ok: false; error: ClassifiedError }>;
  classifyError(input: { httpStatus: number | null; body: unknown; networkError?: unknown }): ClassifiedError;
}
type ClassifiedError = { class: 'retryable'|'permanent'|'template_required'; code: string; message: string; minDelayMs?: number };
```

## Testing Strategy (strict TDD, `npx vitest run supabase/functions/_shared`)

| Batch | Red tests first |
|---|---|
| 1 pure | Signature: valid / invalid / tampered byte / missing or malformed header / wrong length; `timingSafeEqual`. Parser: every fixture; ignores unknown fields; 1000 statuses; collapse. Window: edges ±margin, null. Retry: every classification row; backoff bounds with `rand` 0 and 1, cap, floor |
| 2 migration | Section A/B written as the spec (fail-first by running against a local `supabase db reset` before the DDL exists). Rollback check query |
| 3 webhook | GET handshake 200/403; 405; 413; 401 before parse (the rpc spy is never called); 400 bad JSON; unknown account 200; RPC error 500; logs carry no full phone (assert on the log spy). Manual check: simulate script, a duplicate gives 1 row, bad signature gives 401 |
| 4 provider + sender | Meta request shape; timeout gives retryable; each fixture error maps to its class; sender: 401 secret, empty claim, window closed gives `template_required` without calling fetch, retry and dead transitions, finish args |
| 5 | Runbook + manual E2E with the test number |

## Migration / Rollout

- **Branch**: `git worktree add ../planilla-whatsapp -b feat/whatsapp-bot origin/main`. Copy `openspec/changes/whatsapp-bot/` (currently untracked here) into it as the first docs commit, and run `npm ci` there for vitest. Don't touch this worktree, which belongs to R4a. R4a has no migrations (`rediseno-r4a-productos/proposal.md:62`).
- **Ordering**: merge **R3b (`20261225090000`) to main before** whatsapp-bot (`20261228090000`). If whatsapp lands first, R3b's file would be older than the last applied migration, and `db push` rejects that without `--include-all`. In that case, rename R3b's migration (it is unpushed) to a later timestamp. The core has no dependency on R3b objects.
- **Inert after push**: no rows, flag false, no triggers, no cron, no extensions.
- **Runbook**:
  1. The user runs `supabase secrets set WHATSAPP_APP_SECRET WHATSAPP_VERIFY_TOKEN WHATSAPP_ACCESS_TOKEN WHATSAPP_WORKER_SECRET WHATSAPP_GRAPH_API_VERSION` (in the dashboard/CLI only, never in the repo or chat).
  2. Deploy both functions.
  3. In the Meta App, set the webhook URL `https://<ref>.supabase.co/functions/v1/whatsapp-webhook` and the verify token, then subscribe to `messages` (and `smb_message_echoes` if coexistence).
  4. `INSERT whatsapp_accounts (enabled=false)` and send a test inbound.
  5. In the Dashboard, enable `pg_net` and `pg_cron`, then run `vault.create_secret` for `whatsapp_worker_secret` and `whatsapp_project_url`.
  6. `cron.schedule('whatsapp-sender-drain','30 seconds', $$select net.http_post(url:=(select decrypted_secret …)||'/functions/v1/whatsapp-sender', headers:=jsonb_build_object('x-whatsapp-worker-secret',(select decrypted_secret …)), timeout_milliseconds:=5000)$$)`.
  7. `UPDATE … SET enabled=true`.
  8. To disable: set `enabled=false` and run `cron.unschedule`. A re-queue SQL for `dead` rows is included.
- **No UI strings**, so the i18n rule doesn't apply.

## Open Questions

- [ ] Approve D9 (extensions via runbook, not migration). This is a deviation from the proposal.
- [ ] Retention days (column ready, NULL).
- [ ] Graph API version to pin (env var; check Meta's changelog when implementing).
- [ ] Merge order with R3b (recommended: R3b first).
