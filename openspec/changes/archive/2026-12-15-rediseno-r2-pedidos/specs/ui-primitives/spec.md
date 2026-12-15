# Delta for UI Primitives

## MODIFIED Requirements

### Requirement: StatusBadge

StatusBadge MUST render a Badge using the single status mapping and the status label. The label for `Pending` MUST be "Por aprobar" (es) / "To approve" (en) everywhere (constants and i18n `status.pending`).
(Previously: Pending label was "Pendiente".)

#### Scenario: Pending order

- GIVEN `<StatusBadge status="Pending">`
- WHEN rendered
- THEN a Badge with the pending tone and label "Por aprobar" is shown

#### Scenario: In Preparation distinct from Pending

- GIVEN statuses Pending and In Preparation
- WHEN both render
- THEN their tones differ (pending vs preparing)

#### Scenario: English label

- GIVEN language `en`
- WHEN `<StatusBadge status="Pending">` renders
- THEN it shows "To approve"

## ADDED Requirements

### Requirement: Tabs

`Tabs` MUST render items `{ key, label, count? }` with the active item marked (`aria-selected`), show the count when provided, call `onChange(key)` on click and arrow-key navigation, and scroll horizontally when overflowing.

#### Scenario: Select tab
- GIVEN tabs A (active) and B
- WHEN B is clicked
- THEN `onChange('B')` is called

#### Scenario: Count shown
- GIVEN item with `count: 5`
- WHEN rendered
- THEN "5" is displayed; with no count nothing is shown

### Requirement: RowActionsMenu

`RowActionsMenu` MUST open a menu in a portal on `document.body`, list items in order with a divider before destructive items, support disabled items with a reason, close on Escape, outside click or selection, and support keyboard navigation (arrows, Enter). On mobile it MUST render as a bottom sheet.

#### Scenario: Portal and close
- GIVEN the menu is open inside an overflow table
- WHEN Escape is pressed
- THEN it closes and the menu was rendered outside the table

#### Scenario: Disabled item
- GIVEN an item `disabled` with a reason
- WHEN clicked
- THEN its handler is not called and the reason is exposed

#### Scenario: Keyboard
- GIVEN the menu open
- WHEN ArrowDown then Enter
- THEN the second item's handler runs

### Requirement: Checkbox

`Checkbox` MUST be a token-styled controlled input supporting `checked`, `indeterminate`, `disabled`, an accessible label and `onChange`.

#### Scenario: Indeterminate
- GIVEN `indeterminate`
- WHEN rendered
- THEN `aria-checked="mixed"`

#### Scenario: Disabled
- GIVEN `disabled`
- WHEN clicked
- THEN `onChange` is not called
