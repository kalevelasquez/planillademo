# Proposal: R2b — Asignar vendedor a pedidos

## Intent

El PDF (p.3) pide "Asignar vendedor" por fila y masivo. Hoy es imposible: el guard WA005 bloquea todo UPDATE de un web Pending, y `approve_web_order` pisa `seller_id` con el aprobador.

## Scope

### In Scope
- RPC DEFINER `assign_order_seller(p_order_ids uuid[], p_seller_id uuid) RETURNS jsonb` (1..100 ids; resultado por pedido `{id, ok, code}`; subtransaccion por pedido, `FOR UPDATE ORDER BY id`).
- `approve_web_order`: `seller_id = COALESCE(seller_id, v_uid)`.
- Policy `orders_select_web_pending`: `seller_id IS NULL OR has_permission('pedidos','approve')`.
- Migracion autoverificada + rollback.
- UI: `assignSeller` en `getOrderRowActions` y en `BulkActionBar`; `AssignSellerModal` (portal, `max-w-[28rem]`); resultados por pedido; refresco de lista y conteos; i18n es/en.

### Out of Scope
- Vendedor de clientes (R4), editar cantidades, pedidos recurrentes, Draft/Delivered/Cancelled.

## Capabilities

### New Capabilities
- `order-seller-assignment`: RPC, reglas de permiso/estado/vendedor valido, guard WA005, UI menu + masivo + modal.

### Modified Capabilities
- `web-order-approval`: aprobar conserva vendedor asignado; visibilidad de web Pending asignados para aprobadores.
- `admin-orders-list` (delta de R2, aun no archivado): accion de fila y masiva "Asignar vendedor".

## Approach

| Decision | Eleccion | Por que |
|---|---|---|
| Quien asigna | `has_permission('pedidos','approve')` + `assert_internal_user()` | Asignar cambia propiedad/visibilidad RLS = autoridad de aprobador; admin/supervisor por seed; UI ya tiene `useCanApproveOrders` |
| Estados | `Pending` (web o legacy), `Approved`, `In Preparation` | Draft es del creador; Delivered/Cancelled son historicos (reportes) |
| Vendedor valido | activo, mismo tenant, `role && ARRAY['admin','supervisor','vendedor']` | excluye despachador; `useSellerOptions` aplica el mismo filtro en el modal |
| WA005 | `set_config('teknergy.web_order_op', id, true)` por pedido, limpiada tras cada UPDATE | guard intacto |
| Errores | 42501, WA004 (inexistente/otro tenant), WA001 (estado), WA006 (vendedor invalido) | consistente con D1.2 |

## Affected Areas

| Area | Impact |
|---|---|
| `supabase/migrations/20261224090000_asignar_vendedor_pedidos.sql` | New |
| `supabase/rollback/20261224090000_asignar_vendedor_pedidos.down.sql` | New |
| `src/services/orderService.ts` | Modified (`assignSeller`) |
| `src/ui/features/orders/list/{orderRowActions.ts,useSellerOptions.ts,OrderListView}` | Modified |
| `src/ui/features/orders/list/{AssignSellerModal.tsx,useAssignSeller.ts}` | New |
| `public/locales/{es,en}/common.json` | Modified |

## Risks

| Risk | Likelihood | Mitigation |
|---|---|---|
| Auto-apply en produccion rompe aprobar | Med | autoverificacion (ataques WA005, aprobar con/sin vendedor, stock 1 vez); `lock_timeout`; NOTICE+skip sin fixtures |
| Vendedor asignado luego desactivado queda en el pedido | Low | aceptado; reasignable |
| Otros vendedores `own` dejan de ver el web Pending asignado | Low | deseado (spec actualizado) |

## Rollback Plan

`.down.sql` restaura `approve_web_order` y la policy originales (copias literales de 20261215090000) y `DROP FUNCTION assign_order_seller`. UI: revertir commit; la accion se oculta sin la RPC.

## Dependencies

- R2 (`rediseno-r2-pedidos`) verificado y archivado antes de sdd-spec.

## Success Criteria

- [ ] Asignar individual/masivo funciona en web Pending sin debilitar WA005 (ataques siguen fallando).
- [ ] Aprobar un pedido asignado conserva el vendedor; sin asignar → aprobador.
- [ ] Aprobador ve asignados en "Por aprobar"; vendedor ve los suyos.
- [ ] Migracion aplica limpia; tests vitest + i18n parity verdes.
