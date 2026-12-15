# Delta for Admin Orders List

## MODIFIED Requirements

### Requirement: Row actions menu

The "…" menu MUST list only actions supported today, next step first, destructive last: Pending (canApprove): Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp, Rechazar; Draft: Finalizar, Ver PDF, Duplicar, Eliminar; Approved: Enviar a preparación, Asignar vendedor, Enviar por WhatsApp, Ver PDF, Duplicar, Cancelar; In Preparation: Ver en Despacho (navigates to `/despacho?pedido=<id>` so the Despacho panel opens for that order; delivery is owned by Despacho), Asignar vendedor, Ver PDF, Enviar por WhatsApp, Cancelar; Delivered: Ver PDF, Enviar por WhatsApp, Duplicar; Cancelled: Ver PDF, Duplicar. "Editar cantidades" MUST NOT appear. "Asignar vendedor" MUST appear only for Pending, Approved and In Preparation and only with `canApprove`. Aprobar/Rechazar MUST be hidden without `canApprove`. Cancelar MUST use the multi-role check (admin or supervisor in any role). Legacy internal Pending (`origin='interno'`) MUST show Aprobar disabled with an explanation, while Asignar vendedor stays enabled. "Enviar a preparación" MUST run through the server RPC and MUST handle server outcomes without showing raw error text: if the order is no longer Approved (`WA001`) the neutral stale message (`dispatch.errors.stale`: "Este pedido cambió mientras lo veías. Actualizamos los datos.") MUST be shown and the list and counts MUST be refetched; if the server rejects for permission (`42501`) a permission message MUST be shown.
(Previously: "Enviar a preparación" failures showed the raw error message and a stale order was not handled)

#### Scenario: Pending menu order
- GIVEN a web Pending order and canApprove
- WHEN the menu opens
- THEN Aprobar is first, Asignar vendedor second and Rechazar last

#### Scenario: Legacy Pending
- GIVEN an internal Pending order and canApprove
- WHEN the menu opens
- THEN Aprobar is disabled with a reason and Asignar vendedor is enabled

#### Scenario: Multi-role cancel
- GIVEN a user whose roles array includes supervisor but primary role is vendedor
- WHEN an Approved order's menu opens
- THEN Cancelar is shown

#### Scenario: No approve permission
- GIVEN canApprove is false
- WHEN a Pending or Approved menu opens
- THEN Aprobar, Rechazar and Asignar vendedor are absent

#### Scenario: Status gating
- GIVEN canApprove and Draft, Delivered and Cancelled orders
- WHEN their menus open
- THEN Asignar vendedor is absent

#### Scenario: Ver en Despacho deep link
- GIVEN an In Preparation order with id `abc` and a user who can dispatch
- WHEN "Ver en Despacho" is chosen
- THEN navigation goes to `/despacho?pedido=abc`

#### Scenario: Start preparation stale
- GIVEN an Approved order started by another user meanwhile
- WHEN "Enviar a preparación" is chosen in the list
- THEN the neutral stale message (`dispatch.errors.stale`) is shown (not the raw error) and the list and counts refresh

#### Scenario: Start preparation denied
- GIVEN the server rejects with `42501`
- WHEN "Enviar a preparación" is chosen
- THEN a permission message is shown and the list is unchanged
