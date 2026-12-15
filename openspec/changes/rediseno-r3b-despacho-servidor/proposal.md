# Proposal: R3b — Despacho en servidor

## Intent

Las transiciones de Despacho son UPDATE directos desde el front: reloj del cliente, `handled_by` pisa al asignado, gates solo de UI (`despacho.view`, roles por nombre) y no existe "asignar despachador". R3b las mueve a RPCs DEFINER con guard de estado, permiso y `now()` de servidor.

## Scope

### In Scope
- 4 RPCs DEFINER (sin DDL sobre `orders`, sin tocar policies/triggers): `assign_order_dispatcher`, `start_order_preparation`, `confirm_order_delivery`, `cancel_dispatch_order`.
- Servicio: `startPreparation`/`completeDelivery`/`cancelDispatchOrder` → `rpc`; nuevo `assignDispatcher`; WA001 → `DispatchStaleError` en un solo mapper.
- UI: selector Despachador editable en panel con `pedidos.approve` (asignar/quitar), solo lectura para el resto; S2 `getDispatchOrder` excluye Draft; S4 rango invertido; `await onStale` refetch; stale en `OrderListView` (hoy `err.message`).
- Opcional si barato: S3 guard de tenant en realtime, S5 panel durante recarga.

### Out of Scope
- Trigger guard de columnas (cambio posterior); endurecer RLS (descartado); `cancelOrder` generico; realtime de otros estados (D8).

## Capabilities

### New Capabilities
- `order-dispatch-transitions`: las 4 RPCs, permisos, estados, contrato de errores.

### Modified Capabilities
- `admin-dispatch-board`: Despachador editable con `pedidos.approve`; deep link sin Draft; rango invertido; stale/refetch; gating por `has_permission`.
- `admin-orders-list`: "Empezar a preparar" maneja stale.

## Approach

| RPC | Gate | Transicion |
|---|---|---|
| `assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid) → jsonb` | `pedidos.approve` | Approved/In Prep; NULL solo en Approved; destino activo, mismo tenant, `role && {despachador,admin,supervisor}`; 1..100, `{id,ok,code,order_number}` |
| `start_order_preparation(p_order_id)` | `despacho.edit` | Approved → In Prep; `handled_by = COALESCE(handled_by, auth.uid())`; `shipped_at = now()` |
| `confirm_order_delivery(p_order_id)` | `despacho.edit` | In Prep → Delivered; `delivered_at = now()` |
| `cancel_dispatch_order(p_order_id)` | `despacho.delete` | Approved/In Prep → Cancelled; stock lo restituye `on_order_cancelled` |

Patron R2b: `assert_internal_user()`, `FOR UPDATE`, search_path fijo. Errores: 42501, 22023, WA001, WA004, WA006. Migracion `20261225090000_despacho_rpcs.sql`: `lock_timeout 3s`, solo `CREATE OR REPLACE`, GRANT solo `authenticated`; autoverificacion A (catalogo) siempre + B (fixtures con `seller_id`, centinela ZZ001; solo `auth.users` omitible con NOTICE "OMITIDO … Motivo").

## Affected Areas

| Area | Impact |
|---|---|
| `supabase/migrations/20261225090000_despacho_rpcs.sql`, `supabase/rollback/20261225090000_despacho_rpcs.down.sql` | New (DB, multi-tenant) |
| `src/services/orderService.ts` (+ `orderService.dispatch.test.ts`) | Modified |
| `src/ui/features/dispatch/*` (`useDispatchActions`, `DispatcherDashboard`, `panel/*`, `useDispatchSelectedOrder`, `dispatchParams`) | Modified |
| `src/ui/features/orders/{OrderListView,OrderDetailView}.tsx` | Modified |
| `public/locales/{es,en}/common.json` | Modified |

## Risks

| Risk | Lik. | Mitigation |
|---|---|---|
| `permission_matrix` de prod difiere del seed | Med | Checklist pre-deploy; si difiere, el usuario elige: migracion de datos o ajustar gates |
| Autoverificacion falla en push (auto-apply) | Med | fixtures validos, ZZ001, `lock_timeout` |
| Bypass por UPDATE directo sigue abierto | High | Documentado; guard en cambio posterior |
| `handled_by` deja de pisarse | Low | Decision del usuario |

## Rollback Plan

`.down.sql`: `DROP FUNCTION` de las 4 RPCs (no hay objetos previos que restaurar). Front: revertir commits de servicio/UI (vuelven los UPDATE directos).

## Dependencies / Checks

- Pre-deploy: consulta solo lectura de `permission_matrix` (despachador `despacho.can_edit`; admin/supervisor `despacho.can_delete`, `pedidos.can_approve`).
- Post-deploy: log sin `OMITIDO` inesperado; `pg_proc` + `has_function_privilege` (authenticated si, anon no); humo Preparar/Entregar/Cancelar/Asignar.

## Delivery Batches

1. SQL + rollback → review ciega independiente (como R2b).
2. Servicio + tests (strict TDD).
3. UI + i18n.

## Success Criteria

- [ ] Las 4 transiciones solo por RPC; timestamps de servidor; asignado preservado.
- [ ] Stale/permiso con mensaje correcto en tablero, detalle y lista.
- [ ] Stock restituido una sola vez al cancelar.
- [ ] Migracion aplica limpia; vitest + tsc verdes.
