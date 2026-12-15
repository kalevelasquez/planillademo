# Order Dispatch Transitions Specification

## Purpose

Server-side Despacho transitions as `SECURITY DEFINER` RPCs: `assign_order_dispatcher`, `start_order_preparation`, `confirm_order_delivery`, `cancel_dispatch_order`. They replace direct front UPDATEs: state guard, permission gate and server clock. No RLS, trigger or DDL change on `orders`; the generic `cancelOrder` (Pedidos/Detalle) is unchanged.

## Requirements

### Requirement: Common contract

Every RPC MUST call `assert_internal_user()`, resolve the tenant from the caller, lock the order row (`FOR UPDATE`) before reading its status, and be executable only by `authenticated` (not `anon`/`PUBLIC`). Errors MUST use: `42501` (no permission), `22023` (invalid argument), `WA001` (invalid state), `WA004` (order not found or from another tenant), `WA006` (invalid dispatcher). The RPCs MUST NOT modify `products` (stock is restored by the existing `on_order_cancelled` trigger).

#### Scenario: Anonymous caller
- GIVEN an `anon` role
- WHEN any RPC is invoked
- THEN it is rejected (no execute privilege)

#### Scenario: Cross-tenant order
- GIVEN an order of tenant B and a caller of tenant A
- WHEN `start_order_preparation` is invoked with that id
- THEN it fails with `WA004` and nothing changes

#### Scenario: Unknown order
- GIVEN a non-existent id
- WHEN any single-order RPC runs
- THEN it fails with `WA004`

### Requirement: Start preparation

`start_order_preparation(p_order_id)` MUST require `has_permission('despacho','edit')` (else `42501`), accept only status Approved (else `WA001`), and set status In Preparation, `handled_by = COALESCE(handled_by, auth.uid())` and `shipped_at = now()` of the server.

#### Scenario: Unassigned order
- GIVEN an Approved order with null `handled_by` and dispatcher D
- WHEN D starts preparation
- THEN status is In Preparation, `handled_by` = D and `shipped_at` is the server time

#### Scenario: Assigned dispatcher preserved
- GIVEN an Approved order assigned to X
- WHEN Y (with `despacho.edit`) starts preparation
- THEN `handled_by` remains X

#### Scenario: Concurrent start
- GIVEN two users start the same Approved order at once
- WHEN both RPCs run
- THEN one succeeds and the other fails with `WA001`

#### Scenario: Wrong state
- GIVEN an order in Delivered
- WHEN start is invoked
- THEN it fails with `WA001` and the order is unchanged

#### Scenario: Permission denied
- GIVEN a caller without `despacho.edit`
- WHEN start is invoked
- THEN it fails with `42501`

### Requirement: Confirm delivery

`confirm_order_delivery(p_order_id)` MUST require `despacho.edit` (else `42501`), accept only In Preparation (else `WA001`), and set Delivered with `delivered_at = now()` of the server.

#### Scenario: Deliver
- GIVEN an In Preparation order
- WHEN confirmed by an authorized user
- THEN status is Delivered and `delivered_at` is the server time

#### Scenario: Deliver from Approved
- GIVEN an Approved order
- WHEN delivery is confirmed
- THEN it fails with `WA001`

#### Scenario: Double confirm
- GIVEN two users confirm the same order
- WHEN both run
- THEN one succeeds and the other fails with `WA001`

### Requirement: Cancel from Despacho

`cancel_dispatch_order(p_order_id)` MUST require `has_permission('despacho','delete')` (else `42501`) and accept only Approved or In Preparation (else `WA001`), setting Cancelled. Stock MUST be restored exactly once by the existing trigger.

#### Scenario: Cancel restores stock
- GIVEN an Approved order of 5 units of product P
- WHEN an admin cancels it
- THEN status is Cancelled and P `available_quantity` increases by 5 once

#### Scenario: Already cancelled
- GIVEN a Cancelled or Delivered order
- WHEN cancel is invoked
- THEN it fails with `WA001` and stock is unchanged

#### Scenario: Despachador cannot cancel
- GIVEN a despachador whose `despacho.delete` is false
- WHEN cancel is invoked
- THEN it fails with `42501`

### Requirement: Assign dispatcher

`assign_order_dispatcher(p_order_ids uuid[], p_dispatcher_id uuid)` MUST require `has_permission('pedidos','approve')` (else `42501`) and accept 1..100 ids (else `22023`). It MUST set `handled_by` only on Approved or In Preparation orders; `p_dispatcher_id = NULL` (unassign) is allowed only on Approved. The target, validated once, MUST be active, of the caller tenant and have a role in {despachador, admin, supervisor}, else `WA006`. The result MUST be jsonb `[{id, ok, code, order_number}]`, one entry per order; a per-order failure MUST NOT stop the rest. Assigning the same dispatcher MUST be idempotent.

#### Scenario: Assign
- GIVEN an Approved order and an active despachador D of the tenant
- WHEN an admin assigns D
- THEN `handled_by` = D and the entry is `ok`

#### Scenario: Reassign in preparation
- GIVEN an In Preparation order assigned to X
- WHEN an admin assigns Y
- THEN `handled_by` = Y

#### Scenario: Unassign in Approved
- GIVEN an Approved order assigned to X
- WHEN NULL is assigned
- THEN `handled_by` is null

#### Scenario: Unassign in preparation rejected
- GIVEN an In Preparation order
- WHEN NULL is assigned
- THEN that entry fails with `WA001` and `handled_by` is unchanged

#### Scenario: Invalid dispatcher
- GIVEN a target that is inactive, a vendedor-only user, or from another tenant
- WHEN assigning
- THEN the call fails with `WA006` and no order changes

#### Scenario: Partial bulk
- GIVEN 3 ids: Approved, Delivered, and one from another tenant
- WHEN assigning D
- THEN the Approved one is ok and the others report `WA001` and `WA004` respectively

#### Scenario: Limits and permission
- GIVEN an empty array, 101 ids, or a caller without `pedidos.approve`
- WHEN invoked
- THEN it fails with `22023`, `22023` and `42501` respectively

#### Scenario: Idempotent
- GIVEN an order already assigned to D
- WHEN D is assigned again
- THEN the entry is ok and nothing else changes

### Requirement: Scope boundaries

The migration MUST be additive (`CREATE OR REPLACE` functions only; no policy, trigger or table DDL) with a rollback that drops the four functions. Direct UPDATE access by API remains out of scope and MUST NOT be claimed as closed.

#### Scenario: Generic cancel untouched
- GIVEN the Pedidos/Detalle cancel of a Delivered order
- WHEN it runs after this change
- THEN it behaves as before

#### Scenario: Catalog check
- GIVEN the migration is applied
- WHEN `pg_proc` and execute privileges are inspected
- THEN four DEFINER functions exist, `authenticated` can execute and `anon` cannot
