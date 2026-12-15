# UI Primitives Specification

Contracts for Button, Badge, StatusBadge, Card, PageHeader and the single order-status color source.

## Requirements

### Requirement: Single order-status color source

One mapping from order status (`ORDER_STATUS`) to a badge tone MUST exist and be the only source used by StatusBadge and by `ORDER_STATUS_CONFIG` consumers and the Despacho board. Mapping: Pending -> pending; Approved -> approved; In Preparation -> preparing; Delivered/Available -> ok; Cancelled/alert -> alert; Draft -> neutral. The duplicated color definitions in `ORDER_STATUS_CONFIG` MUST be removed or derived from the single source. A pure function MUST resolve the tone so it is unit-testable.

#### Scenario: Each status maps to its tone

- GIVEN each known order status
- WHEN the mapping function is called
- THEN it returns pending / approved / preparing / ok / alert / neutral per the table above

#### Scenario: Unknown status falls back

- GIVEN an unrecognized status string
- WHEN the mapping function is called
- THEN it returns the neutral tone and does not throw

### Requirement: Badge variants

Badge MUST support solid-pair variants `pending`, `approved`, `preparing`, `ok`, `alert`, `whatsapp`, `web`, `neutral` backed by the status tokens (bg/fg pairs from the palette), while ALL existing variants remain supported with unchanged API.

#### Scenario: Variant renders its pair

- GIVEN `<Badge variant="pending">`
- WHEN rendered
- THEN it applies the pending bg and fg token classes

#### Scenario: Legacy variant still works

- GIVEN `<Badge variant="success">` (pre-existing)
- WHEN rendered
- THEN it renders without error using its prior styling contract

#### Scenario: Channel variants

- GIVEN `variant="whatsapp"` and `variant="web"`
- WHEN rendered
- THEN each uses its own pair (`#dbf4c7/#1d6a2d`, `#e7eedc/#0d3a2d`)

### Requirement: StatusBadge

StatusBadge MUST render a Badge using the single status mapping and the status label. The label for `Pending` MUST be "Por aprobar" (es) / "To approve" (en) everywhere (constants and i18n `status.pending`).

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

### Requirement: Button restyle without hardcoded colors

Button MUST keep its existing variants and props API, use token-based colors (no raw `hover:bg-blue-700/red-700/amber-500` or hex hover values), and follow the PDF look (~10px radius; secondary-on-light variant with soft border; primary dark green).

#### Scenario: Existing variants render

- GIVEN each existing Button variant
- WHEN rendered
- THEN it renders and forwards props (`onClick`, `disabled`, `type`) as before

#### Scenario: No raw palette classes

- GIVEN the Button source/class output
- WHEN scanned for `blue-700`, `red-700`, `amber-500` hover classes and hex hover colors
- THEN none are present

#### Scenario: Disabled state

- GIVEN `<Button disabled>`
- WHEN clicked
- THEN `onClick` is not invoked

### Requirement: Card restyle

Card MUST use the card surface token, ~12px radius, soft border token and minimal shadow, keeping its existing props (children, className) backward compatible.

#### Scenario: Default render

- GIVEN `<Card>content</Card>`
- WHEN rendered
- THEN content is shown with card-surface/border token classes

#### Scenario: className merge

- GIVEN `<Card className="p-6">`
- WHEN rendered
- THEN the extra class is applied in addition to base classes

### Requirement: PageHeader with eyebrow and actions

PageHeader MUST accept optional `eyebrow` (uppercase small text above the title), optional `actions` (ReactNode aligned right) and an OPTIONAL `icon`. Title uses the display font; description is muted. Existing callers passing `icon`, `title`, `description` MUST render compatibly with no required changes.

#### Scenario: Eyebrow rendered

- GIVEN `<PageHeader eyebrow="Operación" title="Pedidos">`
- WHEN rendered
- THEN the eyebrow text appears above the title

#### Scenario: Actions rendered

- GIVEN `actions={<button>Nuevo</button>}`
- WHEN rendered
- THEN the button appears in the actions area

#### Scenario: Icon optional

- GIVEN no `icon` prop
- WHEN rendered
- THEN the header renders without an icon box and without error

#### Scenario: Backward compatible

- GIVEN `<PageHeader icon={X} title="T" description="D">` (legacy usage)
- WHEN rendered
- THEN icon, title and description are all shown

#### Scenario: Omitted optionals

- GIVEN no `eyebrow` and no `actions`
- WHEN rendered
- THEN no empty eyebrow or actions container is rendered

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
