# Archive Report: rediseno-r3-despacho (R3a)

**Change**: rediseno-r3-despacho (Rediseño R3a — Despacho: tablero 3 columnas + panel lateral)
**Archived**: 2026-12-15
**Artifact store**: hybrid (openspec files + engram `sdd/rediseno-r3-despacho/*`)
**Archived to**: `openspec/changes/archive/2026-12-15-rediseno-r3-despacho/`
**Implementation**: commit `248b886` (feat) and docs commit `2e071ff`, pushed to `main`

## Verification gate

- Verify verdict: PASS WITH WARNINGS (0 CRITICAL, 8 WARNING, 6 SUGGESTION).
- Post-verify fixes W2, W3, W3b, W4, W5, W6, W7 and S1 applied under strict TDD (tasks 5.5–5.12).
- Spec drift D1–D8 applied to the delta specs before archive.
- Task 5.4 (manual QA) marked `[x]` on 2026-12-15 after the user reported "todo bien".
- No CRITICAL issues, so archiving is allowed.

## Specs synced to main

| Domain | Action | Requirements (main, after sync) | Details |
|--------|--------|------------------------------|---------|
| admin-dispatch-board | Created (new full spec, copied from delta) | 16 | Whole spec is new |
| admin-shell-navigation | Updated | 9 | MODIFIED "Nav badges" (Despacho badge = Approved + In Preparation; new "Only one status present" scenario) |
| admin-orders-list | Updated | 12 | MODIFIED "Row actions menu" ("Ver en Despacho" deep link to `/despacho?pedido=<id>`; new "Ver en Despacho deep link" scenario) |
| ui-primitives | Updated | 10 | MODIFIED "Single order-status color source" (DispatcherDashboard consumer replaced by Despacho board; consistency scenario removed); ADDED "SidePanel" (+8 scenarios) |

- All MODIFIED headers matched the main spec by exact header. No requirement was missing, so no STOP was needed.
- "(Previously: ...)" annotations were dropped from the main specs, matching earlier archives. The archived delta files keep them as audit trail.

## Archive contents

- proposal.md, exploration.md, design.md, tasks.md (33/33 tasks marked `[x]`, including 5.4), apply-progress.md, verify-report.md, specs/ (admin-dispatch-board, admin-orders-list, admin-shell-navigation, ui-primitives).
- The active `openspec/changes/rediseno-r3-despacho/` folder no longer exists.

## Engram traceability

| Artifact | topic_key | Engram observation |
|----------|-----------|--------------------|
| explore | `sdd/rediseno-r3-despacho/explore` | #715 |
| proposal | `sdd/rediseno-r3-despacho/proposal` | #717 |
| spec | `sdd/rediseno-r3-despacho/spec` | not found in engram (file-only; openspec delta is the source) |
| design | `sdd/rediseno-r3-despacho/design` | #719 |
| tasks | `sdd/rediseno-r3-despacho/tasks` | #720 |
| spec drift D1–D8 | (decision) | #718 |
| verify fixes W2–W7, S1 | (bugfix) | #722 |
| verify-report | `sdd/rediseno-r3-despacho/verify-report` | #724 |

## Deferred to R3b (not in R3a)

- DB-level state guards and RPC for start / deliver / cancel (R3a uses frontend stale detection only; `cancelDispatchOrder` guards cancel client-side).
- Assign-dispatcher RPC with `has_permission` (R3a has no assignment action on the board; `handled_by` is set only by `startPreparation`).
- S2: restrict the `/despacho?pedido=` deep link to board-relevant statuses (a Draft or Pending order currently opens read-only).
- S3: realtime channel has no tenant guard in the handler (RLS covers it).
- S4: the toolbar does not reject a reversed date range (`desde > hasta` returns empty columns).
- S5: keep the open panel during the board reload when a filter changes (Back button flicker).
- Awaiting `onStale` refetch: a stale-state response from another user should refetch the board (currently only start and deliver are guarded).
- Live refresh for status changes other than Cancelled (realtime scope per D8).
- W1 (TDD note, recorded only): batch 3 container tests (3.4 board, 3.5 realtime, 3.6 mobile) and `useMediaQuery` were written alongside the implementation and went green on first run without an observed RED against the new code. Behavior is covered by passing tests; the test-first evidence is weaker for those tasks. Accepted by apply-progress; no action needed for archive.

## Known baseline (accepted)

- `src/utils/excelUtils.test.ts` > "Manzana" fails before and after this change (pre-existing).
- 87 ESLint errors in untouched legacy files (pre-existing).
