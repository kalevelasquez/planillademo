# Delta for product-sale-unit (NEW capability)

Sale unit used by the WhatsApp bot (and available to other consumers). There is no product-management spec in `openspec/specs/`, so this is a new capability. User decision 2026-12-16: tenant default + optional per-product override.

## ADDED Requirements

### Requirement: Closed list of units
The system MUST accept only these unit codes: `caja`, `bolsa`, `unidad`, `libra`, `saco`, `docena`. Each code MUST have a Spanish singular and plural form for bot copy (caja/cajas, bolsa/bolsas, unidad/unidades, libra/libras, saco/sacos, docena/docenas) and an i18n label (es/en) for the admin UI. Any other value MUST be rejected by the database.

#### Scenario: Invalid unit
- WHEN a product or tenant is saved with unit "kilo"
- THEN the write is rejected and nothing changes

### Requirement: Tenant default unit
Each tenant MUST have a default sale unit (initially `unidad`). An admin MUST be able to view and change it in Configuración. Non-admin users MUST NOT be able to change it.

#### Scenario: Admin changes the default
- GIVEN an admin in Configuración
- WHEN they pick "bolsa" and save
- THEN the tenant default is `bolsa` and products without their own unit now resolve to `bolsa`

#### Scenario: Non-admin
- WHEN a non-admin calls the setter
- THEN it fails with a permission error

### Requirement: Product unit override
`products.sale_unit` MUST be nullable; NULL means "use the tenant default". Products created by import or by earlier code MUST stay valid with NULL.

#### Scenario: Legacy products
- GIVEN products existing before the migration
- THEN their `sale_unit` is NULL and they resolve to the tenant default

### Requirement: Effective unit
The effective unit of a product MUST be its own `sale_unit`, else the tenant default, else `unidad`. A product with several lots (same name, caliber and quality) MUST resolve to one unit: the first non-NULL `sale_unit` among its lots in FIFO order, else the tenant default.

#### Scenario: Override wins
- GIVEN tenant default `bolsa` and product unit `caja`
- THEN the effective unit is `caja`

### Requirement: Product form unit selector
The manual product creation form MUST show a unit selector with the closed list, PRESELECTED with the tenant default. The user MAY pick another unit. Saving with the tenant default selected MUST store NULL (the product keeps following the default); any other choice MUST be stored as the override. Editing an existing product MUST allow changing the unit (including back to "tenant default"), and the change MUST apply to every lot of the same product (same name, caliber and quality) of the tenant.

#### Scenario: Create with default
- GIVEN tenant default `bolsa`
- WHEN a user creates a product leaving the preselected "bolsa"
- THEN the product is saved with `sale_unit` NULL

#### Scenario: Create with another unit
- WHEN the user picks "caja" before saving
- THEN the product is saved with `sale_unit = 'caja'`

#### Scenario: Edit applies to all lots
- GIVEN 3 lots of "Manzana / 100 / Primera"
- WHEN the user changes the unit of one of them to "saco"
- THEN all 3 lots have `sale_unit = 'saco'`
