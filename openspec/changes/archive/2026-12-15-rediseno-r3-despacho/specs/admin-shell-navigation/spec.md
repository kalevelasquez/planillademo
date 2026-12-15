# Delta for Admin Shell Navigation

## MODIFIED Requirements

### Requirement: Nav badges

`orderService.countByStatus(tenantId, status)` MUST perform a head-only exact count (`select('id', { count: 'exact', head: true })`) filtered by `tenant_id` and `status`, returning a number. `useNavBadges` MUST provide: Pedidos badge = count of `ORDER_STATUS.PENDING`; Despacho badge = count of `ORDER_STATUS.APPROVED` plus count of `ORDER_STATUS.IN_PREPARATION`; each fetched only if the user can view that resource. A zero count MUST render no badge. Any error MUST degrade silently (no badge, no thrown error, no UI crash). Badges render in the lime accent on the dark sidebar.
(Previously: Despacho badge = count of Approved only)

#### Scenario: Count service filters

- GIVEN `countByStatus('t1', 'Pending')`
- WHEN executed against a mocked client
- THEN it queries `orders` with head-only exact count, `eq('tenant_id','t1')` and `eq('status','Pending')` and returns the count

#### Scenario: Tenant isolation

- GIVEN two tenants with different pending counts
- WHEN each tenant's user loads the shell
- THEN each sees only their tenant's count

#### Scenario: Pedidos badge

- GIVEN 5 Pending orders and the user can view `pedidos`
- WHEN the sidebar renders
- THEN Pedidos shows badge `5`

#### Scenario: Despacho badge

- GIVEN 9 Approved and 2 In Preparation orders and the user can view `despacho`
- WHEN the sidebar renders
- THEN Despacho shows badge `11`

#### Scenario: Only one status present

- GIVEN 0 Approved and 3 In Preparation orders
- WHEN the sidebar renders
- THEN Despacho shows badge `3`

#### Scenario: Zero hides badge

- GIVEN count is 0
- WHEN the sidebar renders
- THEN no badge is displayed

#### Scenario: No permission, no query

- GIVEN a user who cannot view `despacho`
- WHEN `useNavBadges` runs
- THEN no Approved or In Preparation count query is issued and no Despacho badge exists

#### Scenario: Failure degrades silently

- GIVEN `countByStatus` rejects or returns `{ error }`
- WHEN `useNavBadges` runs
- THEN no badge is shown, no error propagates, and the sidebar renders normally
