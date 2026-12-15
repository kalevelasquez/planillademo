# Delta for Admin Orders List

## MODIFIED Requirements

### Requirement: Row actions menu

The "…" menu MUST list only actions supported today, next step first, destructive last: Pending (canApprove): Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp, Rechazar; Draft: Finalizar, Ver PDF, Duplicar, Eliminar; Approved: Enviar a preparación, Asignar vendedor, Enviar por WhatsApp, Ver PDF, Duplicar, Cancelar; In Preparation: Ver en Despacho (navigates to `/despacho?pedido=<id>` so the Despacho panel opens for that order; delivery is owned by Despacho), Asignar vendedor, Ver PDF, Enviar por WhatsApp, Cancelar; Delivered: Ver PDF, Enviar por WhatsApp, Duplicar; Cancelled: Ver PDF, Duplicar. "Editar cantidades" MUST NOT appear. "Asignar vendedor" MUST appear only for Pending, Approved and In Preparation and only with `canApprove`. Aprobar/Rechazar MUST be hidden without `canApprove`. Cancelar MUST use the multi-role check (admin or supervisor in any role). Legacy internal Pending (`origin='interno'`) MUST show Aprobar disabled with an explanation, while Asignar vendedor stays enabled.
(Previously: Ver en Despacho navigated to plain `/despacho`)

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
