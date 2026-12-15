# Archive Report: rediseno-r2b-asignar-vendedor

**Change**: rediseno-r2b-asignar-vendedor (R2b, Asignar vendedor a pedidos)
**Archived**: 2026-12-15
**Artifact store**: hybrid (openspec files + engram `sdd/rediseno-r2b-asignar-vendedor/*`)
**Project (engram)**: planillademo
**Status**: ARCHIVED WITH OPEN HUMAN CHECKS (tasks 5.3 and 5.4 pending)

## Traceability

| Artifact | Location | Engram observation |
|----------|----------|--------------------|
| proposal | `openspec/changes/archive/2026-12-15-rediseno-r2b-asignar-vendedor/proposal.md` | #699 |
| specs (delta) | `.../specs/{order-seller-assignment,web-order-approval,admin-orders-list}/spec.md` | #702 |
| design | `.../design.md` | #703 |
| tasks | `.../tasks.md` | #704 |
| apply-progress | `.../apply-progress.md` | #705 |
| verify-report | `.../verify-report.md` | #710 |

Implementation: commit `e2ec762` (feat(orders): asignar vendedor a pedidos, R2b), docs commit `0f9cb9e`, both on `main` (2026-12-15). Migration `supabase/migrations/20261224090000_asignar_vendedor_pedidos.sql` (rollback in `supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql`) applies on deploy.

Predecessor: `rediseno-r2-pedidos`, archived the same day at `openspec/changes/archive/2026-12-15-rediseno-r2-pedidos/`. R2b deltas were written against R2 text and were applied against the current main specs (which already contained R2).

## Verification

Verdict from verify phase: **PASS WITH WARNINGS, 0 CRITICAL**.
- `tsc --noEmit -p tsconfig.app.json`: exit 0.
- `vitest run`: 2181 passed, 1 known unrelated failure (`excelUtils.test.ts`, 'Manzana').
- SQL DO-block assertions were written but never executed locally (no local Postgres); they run at deploy time, so SQL compliance is static only.

## Specs Synced (openspec/specs/)

| Domain | Action | Details |
|--------|--------|---------|
| `order-seller-assignment` | Created (new domain) | Delta file was a full spec; copied as-is. 5 requirements: Permission and tenant scope, Assignable statuses, Valid seller, WA005 guard intact, Assign UI. |
| `web-order-approval` | Updated | 2 MODIFIED replaced whole blocks: "Visibilidad de Pending web", "Aprobación" (now `seller_id = COALESCE(seller_id, auth.uid())`). Requirements total: 10 (7 base + 3 Batch E, Batch E untouched). |
| `admin-orders-list` | Updated | 1 MODIFIED: "Row actions menu" (replaced whole block). 1 ADDED: "Bulk assign seller" (appended). Requirements total: 12. |

The "(Previously: ...)" annotations from the delta were dropped in the main specs, matching how R2 was synced. No requirement named in a MODIFIED delta was missing from main, so nothing was skipped.

## Open Items (pending human checks, archived by user decision 2026-12-15)

- **5.3 Manual QA** (row and bulk assign per tab, partial failure, approve keeps seller, approver sees assigned Pending, other vendedor does not): PENDING. Archived by user decision, not confirmed.
- **5.4 Post-deploy SQL checks** (migration log, `pg_proc` for `assign_order_seller` and `COALESCE(seller_id`, policy text, `has_function_privilege`): PENDING. Archived by user decision, not confirmed.

These do not block archiving per the user's instruction, but they should be run after the migration is applied to the database.

## Risks

- The migration is not yet applied to the database; its SQL behavior assertions have never run. A failure at deploy would surface only in the DO blocks.
- Visibility change: approvers and `own` sellers now see assigned web Pending orders of other sellers. Covered by spec scenarios, but only manual QA (5.3) confirms it end to end.
- Approval now preserves the assigned seller (COALESCE). Any caller that relied on approval always overwriting `seller_id` will behave differently.
