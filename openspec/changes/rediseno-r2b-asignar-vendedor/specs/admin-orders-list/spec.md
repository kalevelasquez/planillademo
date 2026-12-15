# Delta for Admin Orders List

Written against the R2 spec text (`rediseno-r2-pedidos`, archive R2 first).

## MODIFIED Requirements

### Requirement: Row actions menu

The "…" menu MUST list only actions supported today, next step first, destructive last: Pending (canApprove): Aprobar, Asignar vendedor, Ver detalle, Escribir por WhatsApp, Rechazar; Draft: Finalizar, Ver PDF, Duplicar, Eliminar; Approved: Enviar a preparación, Asignar vendedor, Enviar por WhatsApp, Ver PDF, Duplicar, Cancelar; In Preparation: Ver en Despacho (navigates to /despacho; delivery is owned by Despacho), Asignar vendedor, Ver PDF, Enviar por WhatsApp, Cancelar; Delivered: Ver PDF, Enviar por WhatsApp, Duplicar; Cancelled: Ver PDF, Duplicar. "Editar cantidades" MUST NOT appear. "Asignar vendedor" MUST appear only for Pending, Approved and In Preparation and only with `canApprove`. Aprobar/Rechazar MUST be hidden without `canApprove`. Cancelar MUST use the multi-role check (admin or supervisor in any role). Legacy internal Pending (`origin='interno'`) MUST show Aprobar disabled with an explanation, while Asignar vendedor stays enabled.
(Previously: "Asignar vendedor" MUST NOT appear in any menu.)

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

## ADDED Requirements

### Requirement: Bulk assign seller

With `canApprove`, rows in Por aprobar, Aprobado and En preparación MUST be selectable and the bulk bar MUST show the count and "Asignar vendedor", opening the assign modal (see `order-seller-assignment`). Results MUST be reported per order without stopping on failures; afterwards list, counts and selection MUST refresh.

#### Scenario: Bar action
- GIVEN canApprove and 2 selected Approved rows
- WHEN the bar renders
- THEN "Asignar vendedor" is shown with count 2

#### Scenario: Partial result
- GIVEN 3 selected, one no longer assignable
- WHEN confirmed
- THEN 2 are reassigned, 1 is reported failed with reason, counts refresh

#### Scenario: Hidden without permission
- GIVEN canApprove is false
- WHEN the tabs render
- THEN no checkboxes or Asignar vendedor action
