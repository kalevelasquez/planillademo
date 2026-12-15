# Delta for UI Primitives

## ADDED Requirements

### Requirement: StatCard

`StatCard` MUST render a KPI tile with a required `label`, a `value` (string or number, already formatted by the caller), an optional `hint` (secondary line) and an optional `tone` (`neutral` default | `alert`) that tints the value using status tokens. It MUST be i18n-free (all text via props), use token colors (no raw palette classes) and expose the label and value as readable text.

#### Scenario: Renders label, value and hint
- GIVEN `<StatCard label="Stock total" value="1.240" hint="cajas" />`
- WHEN rendered
- THEN "Stock total", "1.240" and "cajas" are in the document

#### Scenario: Alert tone
- GIVEN `tone="alert"`
- WHEN rendered
- THEN the value uses the alert token class, and the default tone uses the neutral one

#### Scenario: Hint is optional
- GIVEN no `hint`
- WHEN rendered
- THEN no empty hint element is rendered

### Requirement: FilterChips

`FilterChips` MUST render a list of options `{ value, label, count? }` as toggle buttons with the `selected` value highlighted (`aria-pressed="true"` on the active one) and `onChange(value)` called on click. When `count` is defined it MUST be shown next to the label. It MUST be i18n-free, keyboard operable (native buttons) and MUST NOT call `onChange` for the already-selected chip.

#### Scenario: Selected chip
- GIVEN options Todos(120), Cítricos(30) with `selected="all"`
- WHEN rendered
- THEN "Todos" has `aria-pressed="true"`, "Cítricos" `"false"`, and both counts are visible

#### Scenario: Selecting another chip
- GIVEN the chips above
- WHEN the user clicks "Cítricos"
- THEN `onChange` is called once with its value

#### Scenario: Clicking the selected chip
- GIVEN "Todos" selected
- WHEN the user clicks "Todos"
- THEN `onChange` is not called

#### Scenario: Count omitted
- GIVEN an option without `count`
- WHEN rendered
- THEN only its label is shown
