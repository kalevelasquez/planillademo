# Order Seller Assignment Specification

## Purpose

Assign or reassign the seller of one or many orders from `/pedidos` without weakening the web-Pending lock (WA005).

## Requirements

### Requirement: Permission and tenant scope

`assign_order_seller(p_order_ids uuid[], p_seller_id uuid)` MUST return jsonb with one `{id, ok, code}` entry per order. It MUST require `assert_internal_user()` and `has_permission('pedidos','approve')` (else 42501), accept 1..100 ids, and reject orders of another tenant or nonexistent (WA004).

#### Scenario: Approver assigns
- GIVEN a user with approve permission and an order of their tenant
- WHEN they call the RPC with a valid seller
- THEN the result is `ok=true` and `seller_id` is the seller

#### Scenario: No permission
- GIVEN a user without approve permission or a store customer
- WHEN they call the RPC
- THEN it fails with 42501 and nothing changes

#### Scenario: Foreign or unknown order
- GIVEN an id from tenant B called by tenant A
- WHEN the RPC runs
- THEN that entry is `ok=false, code=WA004`

### Requirement: Assignable statuses

Orders in `Pending` (web or legacy internal), `Approved` or `In Preparation` MUST be assignable. `Draft`, `Delivered` and `Cancelled` MUST be rejected with WA001. Only `seller_id` MAY change; status, stock and items MUST NOT.

#### Scenario: Allowed status
- GIVEN orders Pending, Approved and In Preparation
- WHEN assigned
- THEN all succeed and stock is unchanged

#### Scenario: Forbidden status
- GIVEN a Draft, Delivered or Cancelled order
- WHEN assigned
- THEN entry is `ok=false, code=WA001` and `seller_id` is unchanged

### Requirement: Valid seller

The seller MUST be active, in the caller's tenant, with `role && ARRAY['admin','supervisor','vendedor']`; otherwise WA006. The seller picker MUST list only such users.

#### Scenario: Invalid seller
- GIVEN an inactive, cross-tenant or dispatcher-only user
- WHEN used as `p_seller_id`
- THEN every entry fails with WA006

#### Scenario: Picker filter
- GIVEN users of all roles and states
- WHEN the modal opens
- THEN only valid sellers are listed

### Requirement: WA005 guard intact

Assignment of a web Pending MUST pass the guard per order via a transaction-local `teknergy.web_order_op` flag cleared after each update. The guard MUST remain unchanged: direct UPDATE/DELETE, other columns, and forged flags from API roles MUST still fail. One order failing MUST NOT roll back others.

#### Scenario: Attacks still fail
- GIVEN a web Pending order
- WHEN an API role updates it directly or sets the flag for another column change
- THEN the guard rejects it (WA005)

#### Scenario: Partial batch
- GIVEN 3 ids, the 2nd Delivered
- WHEN the RPC runs
- THEN 1st and 3rd are `ok`, 2nd is WA001

### Requirement: Assign UI

"Asignar vendedor" MUST open a portal modal (`max-w-[28rem]`) with the seller picker, for one order (row menu) or many (bulk bar), visible only with approve permission. Bulk MUST show per-order results; list and counts MUST refresh afterwards. Strings MUST exist in es and en.

#### Scenario: Row assign
- GIVEN canApprove and an Approved row
- WHEN a seller is confirmed
- THEN the row shows that seller and counts refresh

#### Scenario: Bulk results
- GIVEN 3 selected, one forbidden status
- WHEN confirmed
- THEN the modal lists 2 successes and 1 failure with reason
