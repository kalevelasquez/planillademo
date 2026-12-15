# Admin Panel Theme Specification

Scoped visual theme (tokens, fonts, PWA assets) for the admin panel. Store and auth screens MUST remain visually unchanged.

## Requirements

### Requirement: Panel theme tokens exist

The system MUST define new design tokens in `@theme` (src/ui/styles/index.css): sidebar background, accent lime (`#7ac84f`), secondary-on-dark green (`#4e8f41`), app background (`#f4f7ee`), card surface (`#fefefa`), soft surface (`#e7eedc`), border (`#dfe6d6`), text tones (heading `#0d3a2d`, muted `#3e5146`, tertiary `#5e7167`, placeholder `#a2aea5`) and status pairs (bg/fg): pending `#fef0d5/#8a5200`, approved `#e1e7f5/#263f79`, preparing `#ece6fa/#5a3eb4`, ok `#dcf2e3/#1d6a39`, alert `#fce6d9/#9a3412`, whatsapp `#dbf4c7/#1d6a2d`, web `#e7eedc/#0d3a2d`. New token names MUST NOT collide with existing ones.

#### Scenario: Tokens are available as utilities

- GIVEN the stylesheet is built
- WHEN a status or sidebar token is referenced by a Tailwind utility
- THEN the utility resolves to the PDF value listed above

#### Scenario: Existing token names untouched outside the panel

- GIVEN the default (non-panel) scope
- WHEN `--color-primary`, `--color-surface` and `--font-display` are read
- THEN they keep their pre-change values

### Requirement: Scoped override via `.theme-panel` on `<html>`

The system MUST re-declare overridable tokens (`--color-*`, `--font-display`, `--font-sans`) only inside a `.theme-panel` selector. MainLayout MUST add the class to `document.documentElement` on mount and remove it on unmount. The class MUST NOT be placed on the layout root div, so that portaled content (modals, toasts, dropdowns) inherits the theme while the panel is mounted.

#### Scenario: Class applied while panel is mounted

- GIVEN MainLayout is rendered
- WHEN it mounts
- THEN `document.documentElement` has class `theme-panel`

#### Scenario: Class removed on leaving the panel

- GIVEN MainLayout is mounted with `theme-panel` on `<html>`
- WHEN MainLayout unmounts (e.g. navigation to store or logout)
- THEN `document.documentElement` no longer has class `theme-panel`

#### Scenario: Portaled content is themed

- GIVEN the panel is mounted
- WHEN a modal or toast is rendered into `document.body` via a portal
- THEN it resolves panel tokens because the class is on `<html>`

#### Scenario: Store and auth unchanged

- GIVEN the user is on a store route or an auth screen (no MainLayout mounted)
- WHEN the page renders
- THEN `<html>` has no `theme-panel` class and tokens/fonts resolve to their pre-change values

#### Scenario: Remount does not duplicate or leak the class

- GIVEN MainLayout mounts, unmounts and mounts again
- WHEN the final state is inspected
- THEN `<html>` has `theme-panel` exactly once while mounted and none after the last unmount

### Requirement: Fonts scoped to the panel

The system MUST load Fraunces (via `@fontsource/fraunces`, latin, weights including 600/700/900) and DM Sans (latin, needed weights). `--font-display` MUST resolve to Fraunces and `--font-sans` to DM Sans ONLY inside `.theme-panel`; the global h1-h6 rule MUST NOT change fonts outside the panel.

#### Scenario: Panel headings use Fraunces

- GIVEN `.theme-panel` is on `<html>`
- WHEN a heading or `font-display` element renders
- THEN its computed display font family begins with Fraunces

#### Scenario: Headings outside the panel keep prior font

- GIVEN `.theme-panel` is absent
- WHEN a heading renders
- THEN its font family equals the pre-change value

### Requirement: PWA font precache and theme-color

The Workbox precache configuration MUST include `woff2` assets (while respecting the existing size limit and ignores), and `theme-color` MUST be `#0d3a2d` in both `index.html` and `pwa.config.ts` (manifest `theme_color`).

#### Scenario: woff2 precached

- GIVEN the PWA config object
- WHEN `workbox.globPatterns` is inspected
- THEN it matches `woff2` files

#### Scenario: theme-color consistent

- GIVEN `index.html` and the PWA manifest config
- WHEN theme color values are read
- THEN both equal `#0d3a2d`

#### Scenario: Existing PWA assertions still hold

- GIVEN `src/config/pwaConfig.test.ts`
- WHEN it runs after the update
- THEN previously asserted fields (other than theme color / woff2 patterns) are unchanged and pass

### Requirement: Accessible accent usage

The lime accent (`#7ac84f`) MUST be used only on dark surfaces (sidebar) or as a fill/indicator, NOT as text color on light backgrounds.

#### Scenario: Lime not used for light-surface text

- GIVEN the primitives and shell styles
- WHEN text color tokens on light surfaces are reviewed
- THEN none reference the lime accent
