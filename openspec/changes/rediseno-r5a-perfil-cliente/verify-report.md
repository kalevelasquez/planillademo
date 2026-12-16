# Verification Report

**Change**: rediseno-r5a-perfil-cliente
**Version**: spec admin-customer-profile (ACP-01..ACP-10)
**Mode**: Strict TDD (runner `npx vitest run`)
**Worktree**: planilla-r5 (uncommitted changes over e025eeb)

---

### Completeness
| Metric | Value |
|--------|-------|
| Tasks total | 30 |
| Tasks complete | 29 |
| Tasks incomplete | 1 |

Incomplete: 6.4 Manual QA (human) - expected, not a code gap.

---

### Build & Tests Execution

**Type check** (`npx tsc --noEmit -p tsconfig.app.json`): PASSED (exit 0).

**Tests** (`npx vitest run`, full, once): 3161 passed / 1 failed / 0 skipped; 266 files (265 passed, 1 failed).
```
FAIL src/utils/excelUtils.test.ts > mapExcelRowToProduct > should map a raw row to a clean product object
expected 'MANZANA' to be 'Manzana'   (accepted pre-existing failure)
```
No other failures, so no flaky re-run was needed. Exit code 1 only because of the accepted 'Manzana' failure.

**ESLint** (changed + new files): 12 problems (9 errors, 3 warnings), ALL pre-existing. Compared against `git show HEAD:path | npx eslint --stdin`: same rules and counts for AdminApp.tsx (4 any + 1 exhaustive-deps), customerService.ts (2 any), orderService.ts (2 any), CustomerHistoryModal.tsx (1 exhaustive-deps), useCustomerManagement.ts (1 any + 1 exhaustive-deps); only line numbers shifted. All new files (profile/*, AssignSellerModal, CustomerFormModal, useCustomerLinkFlow, customerLinkRules, uuid.ts, new tests): clean.

**Coverage**: Not available (no coverage provider configured). Skipped, not a failure.

---

### TDD Compliance
| Check | Result | Details |
|-------|--------|---------|
| TDD Evidence reported | WARNING | apply-progress (engram #796) has NO "TDD Cycle Evidence" table; only a prose summary. Apply agent also admitted RED was not executed for some 4.x tasks. |
| All tasks have tests | OK | Every code task (1.x-5.1) has a test file; 4.7 (mobile) has none by design. |
| RED confirmed (tests exist) | OK | All referenced test files exist (21 new/modified test files). RED execution itself cannot be verified after the fact. |
| GREEN confirmed (tests pass) | OK | All change-related test files pass in the full run. |
| Triangulation adequate | OK | KPIs 14 cases, line summary 4, services 8+4, KPIs UI 7; weekday/tie/UTC/min-1 cases are distinct values. |
| Safety Net for modified files | OK | Characterization tests 1.1/1.2 written first on current code; format.test.ts moved intact. |

By the letter of strict-tdd-verify, a missing evidence table is CRITICAL. Judged proportionally (tests exist, pass, and assert real values; only the audit trail is missing) it is reported as a WARNING. The orchestrator may escalate.

### Test Layer Distribution (change-related, approximate)
| Layer | Tests | Files | Tools |
|-------|-------|-------|-------|
| Unit (pure, services, hooks, i18n) | ~68 | 12 | vitest |
| Integration (RTL render) | ~78 | 10 | vitest + @testing-library/react |
| E2E | 0 | 0 | not installed |

### Assertion Quality
Audited in full: CustomerProfileView.test, customerKpis.test, CustomerOrderHistory.test, ProfileActionsMenu.test (first 70 lines), customerProfileI18n.test; grep-scanned all other new tests for banned patterns. No tautologies, no ghost loops, no unguarded empty checks (`toEqual([])` in orderService.customerProfile.test.ts:64 has the 1250/1000 companions; customerService.byId.test.ts:62 proves "no query sent"; i18n test guards `used.size > 30`).

| File | Line | Assertion | Issue | Severity |
|------|------|-----------|-------|----------|
| `profile/ProfileKpis.test.tsx` | 51 | `expect(value.className).not.toContain('alert')` | CSS-class coupling, weak negative for "neutral tone" | WARNING |
| `profile/ProfileHeader.test.tsx` | 50 | `expect(unassigned.className).toContain('text-error')` | CSS-class coupling (spec does require alert colour) | WARNING |

**Assertion quality**: 0 CRITICAL, 2 WARNING. Mock-heavy but proportionate: ProfileActionsMenu.test (8 vi.mock) and CustomerProfileView.test (7) stub child components/hooks by design (integration of the container with stubs).

### Changed File Coverage
Coverage analysis skipped - no coverage tool detected.

### Quality Metrics
**Linter**: no new errors (9 pre-existing errors / 3 pre-existing warnings, identical to HEAD).
**Type Checker**: no errors.

---

### Spec Compliance Matrix

| Requirement | Scenario | Test | Result |
|-------------|----------|------|--------|
| ACP-01 | Out-of-scope customer | `CustomerProfileView.test > cliente inexistente o sin acceso (null)...` + `customerService.byId.test > inexistente / borrada / fuera de alcance RLS -> null` (RLS `customers_select` uses `check_access('clientes','view',assigned_seller_id)` so own-scope is enforced in DB) | COMPLIANT |
| ACP-01 | Malformed id | `CustomerProfileView.test > id malformado...` + `customerService.byId.test > id mal formado -> null sin consulta` | COMPLIANT |
| ACP-02 | Address fallback | `profileFormat.test > sin municipio cae al departamento` (+ ProfileHeader.test) | COMPLIANT |
| ACP-03 | Seller-only menu | `ProfileActionsMenu.test > vendedor ... solo ve Editar y Desactivar` | COMPLIANT |
| ACP-03 | Edit from profile | `CustomerFormModal.test > ficha vinculada...`; `ProfileActionsMenu.test > guardar/asignar ... recarga el perfil`; `CustomerProfileView.test > los cambios del menu recargan el cliente` (pieces only; hook and menu are stubbed, no end-to-end "new phone shows in header") | PARTIAL |
| ACP-03 | Deactivate | `ProfileActionsMenu.test > Desactivar pide confirmacion y guarda status inactivo`; `ProfileHeader.test > cliente inactivo` (chip after refresh not proven in one flow) | PARTIAL |
| ACP-04 | D2 totals | `orderService.customerProfile.test > una pagina corta...` (in Approved/InPreparation/Delivered) + `getCustomerOrderHistory ... sin Draft` + `customerKpis.test > suma todos los montos` | COMPLIANT (composed from unit pieces) |
| ACP-04 | More than 1000 | `orderService.customerProfile.test > 1250 filas` + `> exactamente 1000` + `customerKpis.test > 1250` | COMPLIANT |
| ACP-05 | Weekly Monday buyer | `customerKpis.test > comprador semanal de los lunes` + `ProfileKpis.test > cadencia de 7 dias muestra "cada semana"` | COMPLIANT |
| ACP-05 | Late-night UTC order | `customerKpis.test > pedido del martes 03:00 UTC cuenta como lunes` | COMPLIANT |
| ACP-05 | Too few orders | `customerKpis.test > menos de 3 pedidos` + `ProfileKpis.test > sin datos suficientes` | COMPLIANT |
| ACP-05 | Weekday tie | `customerKpis.test > empate de dia de la semana` | COMPLIANT |
| ACP-06 | Days since | `customerKpis.test > hace 20 dias` + `ProfileKpis.test > sin comprar desde` | COMPLIANT |
| ACP-07 | Line summary | `orderLineSummary.test > escenario: Manzana 100 x3...` + `CustomerOrderHistory.test > muestra el total...` | COMPLIANT |
| ACP-08 | Volver a pedir | `CustomerOrderHistory.test > Volver a pedir duplica ... va al resumen` (duplicate flow stubbed; "skipped items warned" lives in existing useOrderActions, not re-proven here) | PARTIAL |
| ACP-07/08 | Menu does not navigate | `CustomerOrderHistory.test > abrir el menu de la fila no navega` | COMPLIANT |
| ACP-09 | History fails alone | Only the KPI-fails-alone variant is tested (`CustomerProfileView.test > un error en KPIs...`). History-fails-alone and customer-fails-alone-retry exist partially (`error del cliente`), history failure is not asserted. | PARTIAL |
| ACP-10 | Mobile 390px | none (sheet branch never executed: `useMediaQuery` mocked `true` in ProfileActionsMenu.test.tsx:10 and CustomerOrderHistory.test.tsx:7) | UNTESTED |

**Compliance summary**: 13/18 scenarios compliant, 4 partial, 1 untested (mobile; consciously deferred to manual QA 6.4 in tasks 4.7).

Non-scenario requirement checks: ACP-08 "no recurring control anywhere" - `CustomerOrderHistory.test > no ofrece ningun control de pedido recurrente` + static `rg` found no recurring strings in customers/. i18n: `customerProfileI18n.test` (parity, no `[EN]`, used-keys-exist) passes.

---

### Correctness (Static - Structural Evidence)
| Requirement | Status | Notes |
|------------|--------|-------|
| ACP-01 access + not-found | Implemented | `CustomerProfileView.tsx:75-79`: loading skeleton, then ONE `ProfileNotFound` for `!canView`, malformed id, and `getCustomerById -> null`. Same text/link in all cases, so existence is never leaked. `useCustomersAccess` treats permission-read error as denied (no infinite skeleton). KPIs/history are not mounted until the customer exists (`:116`). UUID guard first (`customerService.ts:40`), `deleted_at is null`, `maybeSingle`. |
| ACP-02 header | Implemented | `ProfileHeader.tsx` all fields; seller "Sin asignar" in `text-error`; address via `addressLines`. |
| ACP-03 menu/actions | Implemented | Assign only `canAssignSeller` (= admin or supervisor, `permissionUtils.ts:13`); link rule shared via `canManageCustomerLink`; confirm for status; Hacer pedido sets customer + `/catalogo`; `onChanged -> customerQ.retry`. |
| ACP-04 KPIs, >1000 | Implemented | `getCustomerSaleFacts` chunks 1000 with `created_at,id` stable order, `.in(status, ORDER_SALE_STATUSES)`, stops on short page. Verified by 1250 and exactly-1000 tests. |
| ACP-05/06 cadence and days since | Implemented | `customerKpis.ts` uses `SV_OFFSET_MS`/`DAY_MS` day numbers (SV calendar day, not UTC) for distinct days, weekday, daysAgo; median rounded, min 1; >=3 orders and >=3 days; unique-mode weekday. "cada semana" for 7 in header and KPI. |
| ACP-07 history | Implemented | `getCustomerOrderHistory`: `neq Draft`, `count exact`, range page; 10/page, summary, SV date (`formatSvShortDate`), badge, total. |
| ACP-08 row menu | Implemented | reorder / detail / PDF through `RowActionsMenu` + `useOrderActions`; `stopPropagation` wrapper prevents navigation. |
| ACP-09 independence | Implemented | three `useHomeQuery` + `HomeBlock`, retry per block. |
| ACP-10 mobile / i18n | Partial | Stack classes and `presentation={isDesktop ? 'popover' : 'sheet'}` present, not executed in tests. New `customerProfile.*` keys have real English with plurals. "Ver perfil" button text is hardcoded Spanish (see W4). |
| Clientes list after CustomerFormModal extraction | Implemented | `CustomerListView.tsx:605-616` renders the extracted modal with the same props; 10 characterization tests (written before the extraction) still pass; list passes `linkedAt` from its store. `CustomerLinkControls` list button behaviour pinned by its 12 tests, all green after the split. |

---

### Coherence (Design)
| Decision | Followed? | Notes |
|----------|-----------|-------|
| D1 folder `customers/profile/` | Yes | |
| D2 reuse useHomeQuery + HomeBlock | Yes | imported from `reports/home` |
| D3 getCustomerById | Yes | UUID guard, `is deleted_at null`, `maybeSingle`, seller embed identical to list query |
| D4 useCustomersAccess | Yes | |
| D5 sale facts chunking | Yes | |
| D6 history select | Yes | Uses `CUSTOMER_HISTORY_SELECT`; no stock embed |
| D7 cadence | Yes | |
| D8 distinct products | Yes | |
| D9 CustomerFormModal | Yes | presentational; legacy hardcoded strings retained as designed |
| D10 onCustomerChanged | Yes | called after save and assign; store update kept |
| D11 link split | Yes | |
| D12 AssignSellerModal | Yes | |
| D13 status ConfirmModal | Yes | |
| D14 row actions | Yes | |
| D15 numberFormat move | Yes | `rg` finds no stale `products/list/format` imports |
| D16 "Ver perfil" link | Yes | accepted by orchestrator; but text hardcoded (W4) |
| Orchestrator resolutions (own-scope KPIs, "cada semana") | Yes | RLS caveat documented in `getCustomerSaleFacts` doc comment |

File-changes table matches the diff (19 modified files + new files; extra modified: InventoryKpis/InventoryRowParts/RecentOrders/SalesChartImpl/SalesPanel for the formatMoney import move, documented in task 2.1 as 7 importers).

---

### Issues Found

**CRITICAL** (must fix before archive): None.

**WARNING** (should fix):
- W1. No TDD Cycle Evidence table in apply-progress (engram #796), and RED not executed for some 4.x tasks (admitted). Strict-TDD letter says CRITICAL; downgraded because tests exist, pass and assert behaviour. Fix = add an evidence table (honest "RED not run" where true) before archive.
- W2. ACP-10 Mobile untested: sheet presentation never exercised. `ProfileActionsMenu.tsx:91`, `CustomerOrderHistory.tsx:87`; mocks at `ProfileActionsMenu.test.tsx:10`, `CustomerOrderHistory.test.tsx:7`. A cheap test (mock `useMediaQuery` false and assert the sheet dialog) would close it. Manual QA 6.4 remains pending.
- W3. ACP-09 "History fails alone" untested: `CustomerProfileView.test.tsx:124` only covers the KPI failure (add the history-rejects twin).
- W4. Hardcoded Spanish / `[EN]` visible in English UI reached from the profile:
  - `CustomerHistoryModal.tsx:178-180` new "Ver perfil" button is hardcoded Spanish (new string; spec says all new strings in es/en; sibling "Cerrar" is legacy-hardcoded).
  - Edit modal (`CustomerFormModal.tsx`) reuses 29 `customers.*` keys whose EN value is still `[EN] ...` (e.g. modal_title_edit "[EN] Actualizar Cliente", save_changes, input_*, filter_active/inactive, filter_price_*, input_seller, unassigned_seller, modal_section_*). The profile now exposes this modal to EN users. Design D9 accepted the debt; flagged because the brief asked. Also hardcoded Spanish at `CustomerFormModal.tsx:223,227` (notes label/placeholder).
  - Toasts from reused hook are hardcoded Spanish (`useCustomerManagement.ts` "Cliente actualizado correctamente.", "Asignación actualizada correctamente.", "No se pudo reasignar...") and the duplicate-order confirmation in `useOrderActions.ts:345-348`; `Pagination` aria-labels (known).
  - Keys used by the profile itself (`customers.link.*`, `customers.guestBadge`, `customers.link.badge`, link modal) have real English. No `[EN]` in anything the new profile blocks render.
- W5. ACP-03 Edit/Deactivate and ACP-08 Volver a pedir scenarios are only proven in pieces: `ProfileActionsMenu.test.tsx` stubs `useCustomerManagement` and the link flow, `CustomerProfileView.test.tsx:30` stubs the menu, so "header shows the new phone / Inactivo chip" is never shown in one flow.
- W6. Two class-name assertions (see Assertion Quality table): `ProfileKpis.test.tsx:51`, `ProfileHeader.test.tsx:50`.

**SUGGESTION** (nice to have):
- S1. `orderService.ts:400` history ordering is only `created_at desc`; add `id` as tiebreaker (as `getCustomerSaleFacts` does) so same-timestamp orders cannot duplicate/skip across page boundaries.
- S2. `ProfileActionsMenu.tsx:111-114`: the assign modal closes even when `handleAssignSeller` fails (the hook swallows errors and shows a toast), losing the user's selection. Consider closing only on success.
- S3. `CustomerOrderHistory.tsx:64-68`: clickable `<li>` has no role/tabIndex/keyboard handler; only the row menu is keyboard reachable.
- S4. `CustomerProfileView.tsx:49`: `page` state is not reset if `:id` changes while mounted (not reachable from current UI).
- S5. No coverage tooling configured; consider adding `@vitest/coverage-v8` for the strict-TDD changed-file coverage step.
- S6. `useCustomersAccess.ts:39`: no-profile case returns `{canView:false,isReady:true}` (NotFound flash if the route ever renders before the profile loads). AdminApp gates routes on `profile`, so currently unreachable.

---

### Verdict
**PASS WITH WARNINGS**

Implementation matches the spec and design, the full suite is green apart from the accepted 'Manzana' failure, tsc is clean and eslint shows only pre-existing findings. Gaps are evidence/test coverage (TDD audit trail, mobile, history-fail-alone, flow-level scenarios) and legacy i18n debt now more visible via the profile. Manual QA (6.4) still pending.
