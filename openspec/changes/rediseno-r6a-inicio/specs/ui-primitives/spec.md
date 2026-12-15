# Delta for UI Primitives

Note: `StatCard` is introduced by R4a (ADDED there, not yet in the main spec). This change extends it additively; if R4a is archived first, this applies as written.

## ADDED Requirements

### Requirement: StatCard delta line

`StatCard` MUST accept an optional `hintTone` (`neutral` default | `negative` | `positive`) that colors only the `hint` line using status tokens (`negative` red, `positive` green; no raw palette classes). It MUST NOT change the value tone controlled by `tone`, and omitting `hintTone` MUST keep the R4a rendering unchanged.

#### Scenario: Negative hint
- GIVEN `<StatCard label="Esta semana" value="$0.00" hint="-100% vs. semana anterior" hintTone="negative" />`
- WHEN rendered
- THEN the hint uses the negative token class and the value keeps the neutral one

#### Scenario: Default unchanged
- GIVEN a StatCard with `hint` and no `hintTone`
- WHEN rendered
- THEN the hint uses the secondary text class as before

#### Scenario: Positive hint
- GIVEN `hintTone="positive"`
- WHEN rendered
- THEN the hint uses the positive token class
