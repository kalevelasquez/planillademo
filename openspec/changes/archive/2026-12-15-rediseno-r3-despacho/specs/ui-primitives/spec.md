# Delta for UI Primitives

## MODIFIED Requirements

### Requirement: Single order-status color source

One mapping from order status (`ORDER_STATUS`) to a badge tone MUST exist and be the only source used by StatusBadge and by `ORDER_STATUS_CONFIG` consumers and the Despacho board. Mapping: Pending -> pending; Approved -> approved; In Preparation -> preparing; Delivered/Available -> ok; Cancelled/alert -> alert; Draft -> neutral. The duplicated color definitions in `ORDER_STATUS_CONFIG` MUST be removed or derived from the single source. A pure function MUST resolve the tone so it is unit-testable.
(Previously: named DispatcherDashboard as consumer; consistency scenario moved to `admin-dispatch-board`)

#### Scenario: Each status maps to its tone

- GIVEN each known order status
- WHEN the mapping function is called
- THEN it returns pending / approved / preparing / ok / alert / neutral per the table above

#### Scenario: Unknown status falls back

- GIVEN an unrecognized status string
- WHEN the mapping function is called
- THEN it returns the neutral tone and does not throw

## ADDED Requirements

### Requirement: SidePanel

`SidePanel` MUST render a right-anchored panel in a portal on `document.body` over a dimmed overlay when `isOpen`, with a required `closeLabel` prop (accessible text of the close button; the primitive is i18n-free), fixed width `w-full md:w-[36rem]` (literal arbitrary-value class; never `max-w-md`; full screen on mobile), and layering panel `z-[60]` over overlay `z-[55]`. It MUST close on Escape, overlay click and its close button via `onClose`, including after the user clicked non-focusable content inside the panel; MUST trap focus while open (also after such clicks), move focus into the panel on open and restore it to the opener on close; MUST lock body scroll while open; MUST expose `role="dialog"`, `aria-modal="true"` and an accessible label (for the Despacho panel, the customer name only, not the whole header block); and MUST render nothing when closed.

#### Scenario: Open and label
- GIVEN `isOpen` with a title and `closeLabel`
- WHEN rendered
- THEN a `dialog` with `aria-modal` and its label is in `document.body` with an overlay

#### Scenario: Close paths
- GIVEN the panel open
- WHEN Escape, the overlay or the close button is used
- THEN `onClose` is called each time

#### Scenario: Focus handling
- GIVEN an opener button focused
- WHEN the panel opens, Tab is pressed repeatedly, then it closes
- THEN focus stays inside the panel and returns to the opener

#### Scenario: Esc and trap after clicking content
- GIVEN the panel open and the user clicks non-focusable text inside it
- WHEN Escape or Tab is pressed
- THEN the panel closes on Escape and focus stays trapped inside on Tab

#### Scenario: Accessible name
- GIVEN the Despacho panel open
- WHEN the dialog name is resolved
- THEN it equals the customer name only

#### Scenario: Layering and width
- GIVEN the panel open
- WHEN inspected
- THEN panel has `z-[60]`, overlay `z-[55]` and class `md:w-[36rem]` (no `max-w-md`)

#### Scenario: Closed
- GIVEN `isOpen` is false
- WHEN rendered
- THEN nothing is in the DOM and body scroll is not locked
