# Verify report: whatsapp-bot (hybrid)

Date: 2026-12-15. Branch `feat/whatsapp-bot` (5349c12, 7c05638 on main c341a04). Mode: Strict TDD. Verifier did not modify code, did not execute SQL, no build/commit/push.

## Verdict: PASS WITH WARNINGS

TypeScript side is green and traceable to specs. The SQL migration (auto-applies to PRODUCTION on push) has NEVER been executed; it is statically sound as far as review can tell (0 CRITICAL), but its ~110 self-check assertions are unproven. Failure mode of a bad migration is a clean abort of the transaction (nothing applied, deploy blocked), not data damage.

## 1. Execution evidence

| Check | Result |
|---|---|
| `npx vitest run` (full) | 310 files: 309 passed, 1 failed. 3809 tests: 3808 passed, 1 failed = accepted `src/utils/excelUtils.test.ts` 'Manzana'. |
| whatsapp test files (10 in `_shared`) | all green: webhook 33, sender 37, provider 35, sender.integration 6, inbound 44, signature 18, retry 44, outbox 14, log 5, window 9 (245 tests) |
| `npx tsc --noEmit -p tsconfig.app.json` | exit 0 (note: `supabase/functions` is outside this tsconfig; `deno check` unavailable) |
| `npx eslint` on changed TS (`_shared/whatsapp*.ts`, both `index.ts`, `tools/whatsapp/*.ts`) | exit 0, clean |
| `npx eslint supabase/functions tools/whatsapp` (everything) | 14 errors, ALL in files NOT touched by this change (`logger.ts`, `userAdmin.ts`, `invitePayload.test.ts`, `delete-employee`, `invite-employee`, `manage-users`). Pre-existing; not attributable. |
| Task 5.2 (full suite) | satisfied by this run. 5.5 (manual E2E) is human, still open. |

## 2. Spec scenario map

Legend: T = passing vitest; SQL = asserted only by the migration self-check (Sections A/B), NEVER executed; M = manual/staging; UNTESTED = no verification exists.

### whatsapp-webhook
| Scenario | Evidence |
|---|---|
| GET token correcto | T whatsappWebhook.test.ts:50 |
| GET token incorrecto/ausente/modo distinto | T :63 :70 :76 :82 |
| Firma valida | T whatsappWebhook.test.ts:177, whatsappSignature.test.ts:38 |
| Firma invalida (no parse, nothing stored) | T :133 and :123 (rpc and JSON.parse spies) |
| Header ausente/malformado | T :123, signature tests (header forms) |
| Cuerpo alterado | T :140, signature :49 :56 |
| Evento no soportado -> 200 | T :243 |
| Sin llamadas externas | PARTIAL: enforced structurally (deps has no `fetch`), no explicit assertion (SUGGESTION) |
| Dedupe: reintento mismo wamid (1 row) | T handler 200 :268; row-count = SQL I2 (unexecuted) |
| Dedupe: lote duplicados parciales | T parser dedupe (inbound tests); SQL I3 |
| Estados: orden normal / desorden / failed terminal | T `collapseStatuses` (inbound tests, webhook :223); persistence rule = SQL S2-S4, S7 (unexecuted) |
| Estado de wamid desconocido -> status_only | SQL S1 (unexecuted); unknown account: T :252 + SQL I7 |
| Ruteo: cuenta conocida (tenant) | SQL I1 (unexecuted) |
| Ruteo: cuenta desconocida (200, masked log) | T :252 :324 |
| Flag apagado (stores, no outbox row) | T :261 (only ingest called); SQL I10 |
| Flag encendido | n/a in this stage (content later) |
| Conversacion: primer mensaje / fuera de orden | SQL I1c, I4 (unexecuted) |
| RLS: staff lee / otro tenant / anon / escritura staff | SQL R0-R12 (unexecuted; block skipped with NOTICE if anon/authenticated roles missing) |
| Migracion inerte: catalogo | SQL Section A (unexecuted) |
| Rollback | `.down.sql` final verify block; never run (M) |
| Logs: telefono enmascarado / secreto por request / secreto no en logs | T :306 :324 :166 :151, whatsappLog.test.ts |

### whatsapp-outbox
| Scenario | Evidence |
|---|---|
| Encolado: primer / mismo key / flag apagado | T whatsappOutbox.test.ts (RPC wiring, reasons); semantics SQL E1-E4 (unexecuted) |
| Claim: dos workers concurrentes | UNTESTED (only sequential non-overlap SQL C2; `SKIP LOCKED` asserted textually, migration:1006). Needs staging. |
| Claim: lease vencido | T integration :142 (in-memory model); SQL C4 |
| Claim: fila no vencida | SQL C3 (unexecuted); in-memory integration |
| Claim: permisos | SQL R10/R11 + Section A ACL checks (unexecuted) |
| Backoff: fallo reintentable / agotamiento | T sender :186 :205, integration :103, retry tests; SQL F5 F10 |
| Clasificacion: 429/5xx, permanente, 131047 | T whatsappRetry.test.ts, sender :212 :218 |
| Ventana: dentro / margen / 24h / sin inbound | T whatsappWindow.test.ts (all four), sender :162 |
| Contrato: parseInbound / send exitoso / proveedor sustituible | T whatsappProvider.test.ts (+ contract helper), sender :347 |
| Sender: dentro de ventana / fuera / flag apagado / secretos | T sender :133 :146 :324 :313 |
| Outbox inerte (sin cron) | SQL Section A (cron.job count, no extensions); static: no `CREATE EXTENSION`/`cron.schedule` in migration (only a comment and the regex guard) |

## 3. Static review of the migration (supabase/migrations/20261228090000_whatsapp_core.sql, 1798 lines)

Verified OK:
- Dependencies exist: `get_auth_tenant_id`, `has_permission(text,text)` (20261124090000, SECURITY DEFINER), `tenants`, `customers`, `orders`, `permission_matrix`. No other migration references `whatsapp_*` objects. Same fixture/BEGIN/COMMIT/ZZ001-sentinel pattern as the already-applied R2b (20261224090000).
- Not SECURITY DEFINER: all 4 RPCs are SECURITY INVOKER with `SET search_path = public, pg_temp`; REVOKE ALL from PUBLIC/anon/authenticated/service_role, GRANT EXECUTE only service_role (:427 :484 :556 :648). The only SECURITY DEFINER involved is the pre-existing `has_permission`.
- Tables: RLS enabled, one SELECT policy each (staff of tenant + `pedidos.view`), REVOKE ALL then SELECT to authenticated and SIUD to service_role (no TRUNCATE/TRIGGER). No anon access, no write policies, so messages cannot leak to anon or cross-tenant. Composite FKs `(account_id, tenant_id)` prevent cross-tenant children.
- Inert: no triggers, no seed rows, `enabled DEFAULT false`, no `CREATE EXTENSION`, no `cron.schedule`; nothing requires pg_net/pg_cron to exist (the `cron.job` probe is guarded by `to_regclass` and an `insufficient_privilege` handler, :1041-1051).
- RPC signatures/args vs callers match exactly: `whatsapp_ingest(p_phone_number_id, p_events)` (whatsappWebhook.ts:86); `whatsapp_enqueue_outbound` 8 params incl. `p_to_user_id` (whatsappOutbox.ts:76); `whatsapp_outbox_claim(p_limit, p_lease_seconds)` returning `id, tenant_id, account_id, phone_number_id, to_wa_id, to_user_id, kind, payload, attempts, max_attempts, lease_token, last_inbound_at` = `ClaimedOutboxRow` (whatsappSender.ts:23); `whatsapp_outbox_finish(p_id, p_lease_token, p_result, p_wamid, p_error_code, p_error, p_next_attempt_at)` (whatsappSender.ts:121). Return shapes (`found`, `enqueued/id/reason`) consumed correctly.
- Self-check regexes traced by hand against the DDL/function text (policy qual, generated `contact_key`, defaults, CHECK fragments, lease CHECK, `pg_get_function_arguments/result`, prosrc key phrases, ingest not mentioning `whatsapp_outbox`): no mismatch found. Section B traced for ~60 assertions (ingest, BSUID merge, statuses, claim sequence, finish, clamps, RLS): expected values are consistent with the function logic.
- Rollback consistent: drops the 4 RPCs by name, drops FK then outbox/messages/conversations/accounts, keeps extensions, final verify block, guard for dependents, cron/vault cleanup guarded by existence.

### CRITICAL
None.

### WARNING
- W1 migration:1058-1796 (+ whole file). The migration has never executed (no Postgres/Deno available); first execution is the production `db push`. A false failure in Section A/B aborts atomically (safe) but blocks the pipeline. Strongly recommended before merging: run UP, DOWN, UP on a disposable Postgres 16 (podman, as R3b did) or a Supabase branch/staging.
- W2 migration:683-686, 788, 803, 878. Section A asserts on deparsed catalog text (policy qual, `pg_get_expr` of defaults/generated column, `pg_get_constraintdef`). Traced OK for current PG deparse output but is brittle to Postgres version differences; a false fail would block deploy.
- W3 migration:1006 / spec "Dos workers concurrentes". No concurrency test exists; `FOR UPDATE OF o SKIP LOCKED` is only checked textually. UNTESTED, needs staging.
- W4 apply-progress.md. TDD evidence gaps: Batch 3 (3.1 webhook, 3.2-3.4) has no evidence table (RED/GREEN only in prose, no TRIANGULATE/REFACTOR columns); Batch 2 SQL RED/GREEN were never executed (documented); 4.5 integration test is a characterization written after GREEN (documented); header still says "Batch 0 + Batch 1 + Batch 2"; fixture shapes were written from memory then verified against docs on 2026-12-15 (documented). Evidence is honest about limits but not complete.
- W5 `index.ts` x2 and `tools/whatsapp/simulate-webhook.ts` are not type-checked (no deno). Static review OK: imports mirror `store-guest-order/index.ts` (supabase-js, Logger, `LogEntry`), `deno.json` identical to store-guest-order's (only trailing newline differs), `createMetaProviderFromEnv(env, fetch, 10_000)` matches the exported signature, env names (`WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_WORKER_SECRET`, `WHATSAPP_GRAPH_API_VERSION`) match tasks/D1/D4 and are read per request, nothing logs secrets/signature/body, no secret-like strings in repo (regex scan clean). Still unverified by a compiler until first deploy.
- W6 spec drift. Policy adds `has_permission('pedidos','view')` on top of tenant match (migration:195-206); specs say "staff of the same tenant". Stricter than spec, intentional per tasks 2.1, but the specs should say so (staff without pedidos.view see nothing).

### SUGGESTION
- S1 whatsappWebhook.test.ts: add an explicit "no outbound fetch" assertion for spec scenario "Sin llamadas externas" (currently structural only).
- S2 simulate-webhook.ts:23 fixture detection uses `args.indexOf(a)` (breaks if the same token repeats); ad hoc parsing, no test. Fine for a manual tool.
- S3 whatsappWebhook.ts:63: unsigned requests can force reading up to 2 MB before the HMAC check; consider rejecting earlier by content-length policy (minor).
- S4 `_shared/whatsappProviderContract.ts` imports `vitest` but lives next to deployable code; harmless (not reachable from any `index.ts`) but a `__tests__` location would avoid confusion.
- S5 Staff with `pedidos.view` can read raw `payload` jsonb of messages (design D13 already excludes `contacts.profile`); confirm that is acceptable for PII.
- S6 Pre-existing eslint errors elsewhere in `supabase/functions` (not this change).

## 4. TDD evidence table review (apply-progress.md)
- Batches 1 and 4: complete tables, RED failure reasons, triangulation, counts match the test files (e.g. inbound 44, retry 44, outbox 14, sender 37, integration 6).
- Batch 2: table present but SQL RED/GREEN "NOT executed" (honest); blind review 0 CRITICAL / 7 WARNING, all fixed.
- Batch 3: no table (see W4). Prose reports RED confirmed (module missing; 7 of 8 BSUID tests failing first) and GREEN 33/33.
- Test counts in apply-progress (203/204 files) differ from this run (310 files) because the worktree includes R4b `src/` tests from main; not a defect.

## 5. Next recommended
1. Run the migration UP/DOWN/UP on a disposable Postgres 16 or Supabase branch (W1) BEFORE pushing; keep R3b-first merge order (runbook gate).
2. Human E2E checklist (task 5.5) with the test number after deploy.
3. Optionally close W4/W6/S1 documentation gaps, then `/sdd-archive`.
