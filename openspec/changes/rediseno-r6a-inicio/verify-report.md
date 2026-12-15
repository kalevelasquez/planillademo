# Verification Report: rediseno-r6a-inicio

**Mode**: Strict TDD | **Artifact store**: hybrid | **Branch**: feat/rediseno-r6a-inicio
**Verdict**: PASS WITH WARNINGS

## Completeness
Tasks 0.1, 1.1, 2.1-2.9, 3.1-3.6, 4.1-4.6 all [x] (26/26 implementation tasks). Batch 5 (5.1-5.4) pending by design: 5.1-5.3 executed here, 5.4 is the manual QA below.

## Build & Tests Execution
- `npx vitest run` (output: /tmp/claude-1000/s/772565927860/scratchpad/r6a-verify.txt): 246 files, 2991 tests: 2990 passed / 1 failed. The only failure is the accepted `src/utils/excelUtils.test.ts > mapExcelRowToProduct` ('Manzana'). Skipped: 0 relevant.
- `npx tsc --noEmit -p tsconfig.app.json`: see Quality (orchestrator run: exit 0).
- ESLint (changed/new files): 0 errors in code of this change. 31 errors + 1 warning, all pre-existing in untouched code (`orderService.ts:780,783`, `productService.ts:586-622` `any`; `ReportExplorerView.tsx`, `hooks/useReportExplorer.tsx`).
- No `supabase/` changes (verified `git diff main -- supabase` empty). whatsapp-bot / ../planilla-whatsapp untouched.
- Stale references: `SalesTrendChart`, `KPICard`, `TrendIndicator`, Top 5 UI: none left. `reportService.getDashboardStats` + `top_products/top_customers` types remain (now unused by UI).

## TDD Compliance (Strict)
| Check | Result | Details |
|---|---|---|
| TDD evidence reported | OK | Tables per batch (B2, B3, B4) with RED/GREEN/triangulation/refactor; B1 has mutation proof; D6 has mutation proof |
| Format | WARNING | Tables use RED observed / GREEN / Triangulation / Refactor; no Safety Net column; B4 was reported in compact form |
| All tasks have tests | OK | every task maps to a test file that exists (see matrix) |
| GREEN confirmed | OK | all new test files pass in the full run |
| Triangulation | OK | multiple distinct values per behavior (7/30/90, three delta kinds, role matrix, DST-free edges 00:00/18:00/23:59) |
| Modified files safety net | OK | StatCard/orderService/productService/reportService had existing suites that stayed green |

Process notes: B4 created test files with `cat` heredocs (rule violation, content irrelevant) and only partially read strict-tdd.md; evidence still adequate because RED outputs are quoted per task and mutation proofs exist for the two riskiest guards (D6 label/value, characterization). Task 4.6 RED was "n/a (deletion)" (acceptable).

### Assertion quality
No tautologies, no ghost loops (`forEach` hits are in a helper `fail()` and i18n key scan, both guarded by a "scan finds expected keys" test). Implementation-detail coupling (WARNING-level): tone/layout asserted via CSS classes (`text-status-alert-fg`, `lg:col-span-*`, `grid-cols-1`) and `toHaveBeenCalledTimes` in hooks. Acceptable: spec itself mandates the token class and jsdom cannot evaluate breakpoints.

### Test layers
Unit (pure helpers, services with mocked supabase chain, hooks with fake timers): svTime, homeTime, periodSummary, homeLinks, chartLabels, 3 service suites, 6 hook suites. Integration (RTL): AttentionCards, SalesPanel, SalesChart, SellFirstList, RecentOrders, HomeGreeting, HomeEmpty, StatCard, DashboardView (+characterization, +refresh). No E2E tool (not installed). Coverage tool not run (not configured).

## Spec Compliance Matrix
Legend: C = compliant (test exists and passed). P = partial.

### Header and greeting
| Scenario | Test | Result |
|---|---|---|
| Morning greeting | `HomeGreeting.test > manana SV...`; `homeTime.test > formatSvDateLine` | C |
| Hour uses SV | `HomeGreeting.test > la hora y la fecha son de SV...`; `svTime.test > 02:00 UTC es 20:00 SV` | C |
| No refresh button | `HomeGreeting.test > sin boton Refrescar y con "se actualiza solo"`; `DashboardView.characterization > ...no manual refresh button` | C |

### Auto-refresh
| Scenario | Test | Result |
|---|---|---|
| Polling | `useHomeClock.test > cada 60 s...`; `useAttention.test > un cambio de tick refetchea las tres fuentes`; `useSalesPanel.test > un tick refetchea todo`; `DashboardView.refresh.test > tick 60 s` | C |
| Paused while hidden | `useHomeClock.test > no avanza mientras la pestana esta oculta (120 s)` + `arrancar oculta no programa intervalo` | C (hook level) |
| Refetch on return | `useHomeClock.test > al volver visible sube el tick de inmediato...` | P: container-level "Actualizado" new time on return not asserted |
| Unmount | `useHomeClock.test > al desmontar limpia intervalo y listener`; `useHomeQuery.test > al desmontar ignora la respuesta pendiente` | P: no container-level "60 s after unmount, 0 calls" |

### Attention cards
| Scenario | Test | Result |
|---|---|---|
| Por aprobar with age | `AttentionCards.test > Por aprobar...`; `useAttention.test > ...edad en dias SV` | C |
| Por preparar excludes In Preparation | `DashboardView.test > despachador...countByStatus` (called with Approved); `AttentionCards.test > Por preparar` | C (query uses `ORDER_STATUS.APPROVED` only, `useAttention.ts:48`) |
| Stock bajo rule | `productService.home.test > active|incomplete, 0 < stock < umbral...`; `AttentionCards.test > Stock bajo...` | C |
| Todo al dia | `AttentionCards.test > todo en 0 -> un solo estado` | C |
| Zero card hidden | `AttentionCards.test > una tarjeta con conteo 0 se oculta...` | C |

### Sales panel
| Scenario | Test | Result |
|---|---|---|
| Selector drives KPIs and labels | `characterization > defaults the selector to 7 days and re-queries getSalesTrend for 30 and 90`; `SalesPanel.test > Mes cargado`; `useSalesPanel.test > cambiar a 30` | C |
| Labels never mismatch | `DashboardView.characterization > keeps the new labels hidden (skeleton)`; `SalesPanel.test > D6 x3` | C (mutation-proven) |
| Delta decline / growth / prev zero / both zero | `SalesPanel.test > caida / crecimiento / periodo previo en cero / ambos en cero`; `periodSummary.test` | C |
| Pure summary helper | `periodSummary.test > suma y delta pct (+200%)` | C |
| Role scope | `DashboardView.test > vendedor...` (same RPC/queries, no client-side tenant data claims) | P: RLS scope itself is DB-side, not testable here |

### Sales chart
| Scenario | Test | Result |
|---|---|---|
| Two series styled | `SalesChart.test > dibuja la serie actual SOLIDA y la anterior PUNTEADA`; `leyenda ... Valores en USD` | C |
| Empty series | `SalesChart.test > serie vacia`; `characterization > empty chart state` | C |

### Vender primero
| Scenario | Test | Result |
|---|---|---|
| Four oldest lots | `productService.home.test > getOldestLots (limit 4, entry_date asc)`; `SellFirstList.test > cada lote` | P: "oldest 4 of 6, oldest first" is a DB-ordering guarantee asserted on the query chain, not on data |
| Highlight threshold | `SellFirstList.test > chip resaltado con 24 dias o mas` | C |
| Exclusions | `productService.home.test` (`gt qty 0`, `in active|incomplete`) | C (query-shape) |
| Empty | `SellFirstList.test > vacio` | C |

### Ultimos pedidos
| Scenario | Test | Result |
|---|---|---|
| Five latest without drafts | `orderService.home.test > excluye Draft, mas reciente primero, limita`; `RecentOrders.test > cada fila` | C (query-shape) |
| Navigation | `RecentOrders.test > click en una fila`, `"Ver todos"` | C |
| Empty | `RecentOrders.test > vacio` | C |

### Top 5 removed
`characterization > does not render the legacy content (Top 5, Pedidos Pendientes KPI, N/D, +100%)`: C

### Role gating
| Scenario | Test | Result |
|---|---|---|
| Despachador | `DashboardView.test > despachador` (no other query) | C |
| Seller | `DashboardView.test > vendedor`; `useHomeAccess.test > Por aprobar depende solo de can_approve` | C |
| No permissions | `DashboardView.test > sin ningun permiso`; `mientras se resuelven los permisos no muestra el mensaje vacio` | C |

### Mobile layout
`DashboardView.test > muestra Requiere atencion, Ventas, Vender primero y Ultimos pedidos en ese orden` + `grilla: una columna en movil`: P (DOM order + `grid-cols-1`; real breakpoint behavior needs manual QA)

### Loading and error per block
| Scenario | Test | Result |
|---|---|---|
| One block fails / Retry | `DashboardView.test > Ultimos pedidos falla...reintentar recupera`; `Vender primero falla` | C |
| Initial skeleton | `DashboardView.test > primera carga: cada bloque lento muestra su Skeleton` | C |
| Failed refetch keeps data | `useHomeQuery.test > refetch fallido conserva...`; `SalesPanel.test > refetch fallido del MISMO periodo` | C |

### Internationalization
| Scenario | Test | Result |
|---|---|---|
| English | `homeI18n.test` (keys exist, same keys es/en, real English, plural keys); `HomeGreeting.test > en`; `enLocalePlaceholders.test` | P: no full-container render in `en` (labels/deltas/attention in English only via key parity) |

### SV date bounds
| Scenario | Test | Result |
|---|---|---|
| Day bounds | `svTime.test > 21:00 SV del 13 dic...` | C |
| Period window | `homeTime.test > periodWindow 7/30/90` | C |
| Relative days | `homeTime.test > 7 dic 20:00 SV -> 7` | C |

### ui-primitives (StatCard.hintTone)
Negative / Default / Positive: `StatCard.test > hintTone ...` (4 tests + value-tone-untouched): C

**Compliance**: 0 FAILING, 0 UNTESTED; 6 PARTIAL (see above); every other scenario COMPLIANT. UNCOVERED at container level: "Refetch on return shows new time", "Unmount: 0 calls after 60 s", "English full render".

## Binding user decisions
| Decision | Status |
|---|---|
| Frontend-only, no `supabase/` | OK (diff empty) |
| Rolling 7 days (N SV days ending today) | OK (`homeTime.periodWindow`, tested) |
| KPIs follow selector | OK |
| No N/D, no +100% | OK (`periodSummary`, characterization) |
| One layout, gated per block, seller own data | OK (`useHomeAccess`, container) |
| Por preparar = Approved only | OK (`useAttention.ts:48`) |
| Low stock excludes 0 | OK (`productService.ts` `.gt(0).lt(40)`) |
| Polling 60 s + visibilitychange, no realtime, no manual button | OK; no realtime subscription anywhere in `home/` |
| Top 5 removed | OK |
| Mobile stacked, attention first | OK (DOM order) |
| Header "1:16 p. m." style | OK (`formatSvClock12`, manual, ICU-independent) |

## Design coherence
Followed: thin container at same path, per-block hooks with seq guard, single clock, `hintTone`, lazy chart, SV helpers in `utils/svTime.ts` (D4), `SalesTrendChart` deleted. Documented deviations (D1-D7) are reasonable. Request count per tick is at most 9 as designed. Extra: `HomeBlock` shared wrapper.

## Issues Found

**CRITICAL**: None.

**WARNING**
1. `useAttention.ts:62-63,91-94` + `AttentionCards.tsx:48`: block-level failure. If ONE of the three sources fails with no prior data, `data` stays null and the whole "Requiere atencion" block shows the error, hiding the cards that did load. Documented as accepted, but it contradicts the per-card independence a seller/dispatcher would expect. Fix: expose per-card state or render ready cards plus an inline error for the failed one.
2. `useHomeQuery.ts:42-45,62` + `SalesPanel.tsx:38`: `error` is never cleared on a new fetch start. After a failed refetch, switching period (or retrying) shows the error banner instead of a Skeleton while the new request is in flight (flash of error), and `retry()` gives no loading feedback. Minor UX; spec "until new data arrives: Skeleton (or error if the fetch fails)" is satisfied only after the failure, not before.
3. `useAttention.ts:72`: `fromStore = origin === 'web'`, but `orderService.ts:47-50,123` shows web orders with `channel: 'whatsapp'` also have `origin: 'web'`. A pending WhatsApp order would read "Llego de la tienda hace N dias". Should be `origin === 'web' && channel !== 'whatsapp'` (channel is already fetched). Tests use `origin: 'tienda'` fixtures (`orderService.home.test.ts:31`), which do not match real data values (`'web' | 'interno'`).
4. `useHomeAccess.ts:44`: if `tenantId` or `roles` is empty the effect returns without settling, so `isReady` stays false forever and the page shows skeletons (never HomeEmpty). Happens for a profile with no roles. Also on `getMyPermissions` failure the user sees the "no sections, ask an admin" welcome with no retry (misleading for a transient error).
5. Tests tied to tick/identity: `useSalesPanel.ts:50` includes `now` in fetcher deps; this works only because `now` and `tick` change in the same `setState` (`useHomeClock.ts:15`). If anyone separates them the panel will double fetch each tick. No test pins "exactly 4 calls per tick" with the real clock at container level (hook test does: `useSalesPanel.test > un tick refetchea todo`), so risk is low but fragile.
6. Container-level scenarios UNCOVERED: refetch-on-return updates the "Actualizado" time; unmount stops service calls; full English render. Covered only at hook level.

**SUGGESTION**
1. `SalesChartImpl.tsx:52-53` + `chartLabels.ts:12`: with `interval` 4 (30 d) and 14 (90 d) the last tick (index N-1) is not drawn, so the "Hoy" label is never visible for Mes/90 dias; only the 7-day view shows it. Test asserts the formatter, not what is rendered.
2. Accessibility: chart has no `role="img"`/`aria-label` or text summary; `SellFirstList.tsx:36` image `alt={lot.name}` duplicates the adjacent name (use `alt=""`); AttentionCard accessible name concatenates label+count+subtitle without separators (visually fine).
3. `reportService.getDashboardStats` and `top_products/top_customers` types are now dead UI-wise; remove in R6b together with the RPC cleanup.
4. `DaysChip`/`daysInStorage` use the browser-local midnight (R4a code), not SV; fine for SV users, inconsistent with the "SV not browser zone" principle used elsewhere in the page.
5. `homeTime.ts` leaves `formatSvDateLine` dependent on ICU (comma removal via `replace(',', '')`); and `Intl.ListFormat` in `AttentionCards.tsx:67` is ICU-dependent ("A y B"). Both pass under the project's Node ICU; unit tests would break on small-icu builds.
6. Process: add the Safety Net column and a Files Changed table to apply-progress for future Strict TDD audits.

## Quality
- Type check: orchestrator reported tsc exit 0; verifier run result appended below if finished.
- ESLint on changed/new files: clean for this change; pre-existing errors listed above.

## Manual QA checklist (human, Spanish)
1. Cargar `/inicio` como admin: saludo por hora SV, fecha larga ("Lunes 14 de diciembre de 2026"), "Actualizado a la 1:16 p. m. · se actualiza solo", sin boton Refrescar.
2. Esperar 60 s con la pestana visible y mirar la pestana Network: se disparan las consultas de todos los bloques y la hora de "Actualizado" avanza; con la pestana oculta 2 minutos no hay requests y al volver se refresca al instante.
3. Tarjetas de atencion: conteos y enlaces (Por aprobar -> /pedidos?tab=por-aprobar, Por preparar -> /despacho, Stock bajo -> /inventario); verificar que una orden Pending de WhatsApp NO diga "de la tienda" (W3) y que una de la tienda si.
4. Ventas: alternar Semana / Mes / 90 dias; los 4 KPIs y las etiquetas cambian juntos sin mostrar valores viejos bajo etiquetas nuevas; deltas (+X%, -100%, "Sin ventas la semana anterior", "Sin ventas"), nunca "N/D" ni "+100%".
5. Grafico: linea actual solida y anterior punteada, leyenda, "Valores en USD", eje Y en dolares; probar con una cuenta sin ventas (estado vacio).
6. Roles: entrar como vendedor (solo Ventas y Ultimos pedidos con sus cifras), despachador (solo Por preparar) y un usuario sin permisos (saludo + mensaje de bienvenida); revisar en Network que los bloques ocultos no hacen consultas.
7. Vender primero (4 lotes mas antiguos, chip resaltado desde 24 dias, sin chip si no hay fecha) y su enlace a `/inventario?orden=mas-dias`; Ultimos pedidos (5, sin Draft, con Cancelled, clic abre el detalle, "Ver todos").
8. Movil 390 px: una columna en el orden atencion, Ventas (KPIs 2x2, grafico a todo el ancho), Vender primero, Ultimos pedidos; sin desbordes.
9. Cambiar idioma es/en: textos, plurales ("1 pedido"/"2 pedidos"), AM/PM y fechas localizadas; ninguna clave cruda.
10. Entre 18:00 y 24:00 hora SV: revisar el desfase conocido del grafico (UTC `CURRENT_DATE`) vs. conteos y "Hoy" (limitacion R6b, debe estar en las notas de release). Simular falla de red en un bloque: error + Reintentar solo en ese bloque.

## Post-verify fixes (batch 6, user approved)
All fixed test-first (RED observed, then GREEN); specs updated (Attention cards, Sales chart, Role gating, Loading and error).
- W1: per-source isolation in `useAttention`/`AttentionCards` (`failed`, `retry(source?)`, compact error per failed source, block error only if all enabled sources failed, no "Todo al dia" while any failed).
- W2: `useHomeQuery` clears `error` when a new fetch starts (fetcher/tick/enabled change adjusted during render; `retry` clears in the handler); `HomeBlock.staleError` shows a subtle note when a refetch fails but data remains (Ventas, Vender primero, Ultimos pedidos).
- W3: `pending.source` = `store | whatsapp | internal` (channel `whatsapp` checked first); new i18n keys `home.attention.pendingWhatsappAge/Today`; fixtures use real values (`origin: 'web'|'interno'`, `channel: 'tienda'|'whatsapp'|null`).
- W4: `useHomeAccess` settles immediately (no access, no error) with empty tenant/roles; exposes `retry`; `DashboardView` shows error + Reintentar when permissions fail instead of the welcome message.
- W5: `useSalesPanel` fetcher no longer depends on `now` (ref read at call time); tests prove one fetch per tick/period even when `now` and `tick` update separately.
- S1: `chartTicks` builds an explicit `ticks` array (first + last always, evenly thinned) replacing `chartTickInterval`; formatter compares by value so "Hoy" is always drawn.
- S2: chart container `role="img"` + `aria-label` (`home.sales.chart.aria`); `SellFirstList` image `alt=""`.
Remaining (not in scope): W6 container-level coverage gaps, S3-S6.

