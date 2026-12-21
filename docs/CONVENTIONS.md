# Conventions

How code and docs are written in this project. The goal is consistency so the
codebase stays easy to read and reason about as it grows. When something here
stops making sense, change the rule and update this file.

---

## Files & folders

The project is flat (no `src/` wrapper):

- **`config/`** — values and theme the whole app shares (design tokens,
  constants). No logic.
- **`lib/`** — reusable logic modules. Each file owns one concern (storage,
  reminders, previews, models, formatting) and exports functions. Shared display
  helpers live in `lib/format.js` — don't re-implement them per surface.
- **`background/`** — the service worker and anything that only runs in the
  background context.
- **`popup/`, `modal/`, `options/`** — UI surfaces. Each holds its own `.html`,
  `.css`, and `.js`.
- **`docs/`** — project documentation (this file, ARCHITECTURE, CHANGELOG).
- **`icons/`** — toolbar/store icons.

**File names are `kebab-case`**: `service-worker.js`, `tokens.css`.

---

## JavaScript

- **ES modules everywhere.** Use `import` / `export`. The service worker is
  declared `"type": "module"` so it can import too.
- **`async`/`await`** over `.then()` chains. The extension APIs are async; keep
  it readable.
- **JSDoc on every function** (exported and internal): a description, then
  `@param {type} name description` lines in signature order, then an explicit
  `@returns`. Each file opens with a `/** @file … @module … */` header.
- **Typedefs live in `models.js`** and are referenced cross-file with
  `import("../lib/models.js").TabGroup` syntax — types without a build step.

### Naming

| Thing | Style | Example |
|---|---|---|
| Variables, functions | `camelCase` | `getGroups`, `groupDeparture` |
| Factory functions | `createX` | `createTabGroup` |
| Constants / enums | `UPPER_SNAKE` | `STORAGE_KEYS`, `MODES` |
| Classes (if any) | `PascalCase` | `PreviewStore` |
| Files | `kebab-case` | `reminders.js` |

### Single sources of truth — do not bypass these

- **All `chrome.storage.local` access goes through `lib/storage.js`.**
- **All preview / IndexedDB access goes through `lib/previews.js`.** Preview keys
  always come from `previewKeyForUrl(url)`, never ad-hoc strings.
- **All design values come from `config/tokens.css`** (CSS) or
  **`config/constants.js`** (JS). Never hard-code a hex color, font, or a mode's
  timing in a component.
- **The UI never schedules alarms directly** — it sends a message and the
  service worker schedules/clears them.
- **Deadline status and countdown strings come from `lib/departures.js`**
  (`groupDeparture`, `paintDeparture`) — never computed per surface.
- **Shared display formatting goes through `lib/format.js`** (`formatDate`,
  `relativeTime`, `hostOf`, `escapeHtml`, `safeHref`) — never a per-file copy.
- **Domain data lives in `chrome.storage.local` / IndexedDB; cosmetic UI
  preferences live in `localStorage`** (active tab, popup view, collapsed
  sections). Don't mix the two.

If a value is needed in both CSS and JS (like a group color), it's defined in
both token files and they must be kept in sync.

---

## UI

- **Import `tokens.css` first** in every UI stylesheet, then layer on top.
- **Colours come from tokens, always.** A raw colour works in one theme and
  breaks the other. For the usual traps use `--shadow`, `--accent-line` (focus
  rings and state borders), `--on-tint` (text on a group colour) and
  `--on-status` (text on `--danger`).
- **One typeface.** Numbers that change or line up get `.mono`, which only
  evens out digit widths.
- **Contrast floors.** Text the user reads needs **4.5:1** against its surface;
  icons, borders, and decoration need **3:1**. On this palette that means:
  `--text-primary` / `--text-secondary` / `--text-tertiary` are all safe for
  words; **`--text-faint` is decoration only** (separators, placeholders,
  disabled marks) — never put a sentence, a label, or an empty state on it.
  Amber is legible as text on its own (9.6:1 on a card), but words still use
  `--accent-text` (the light theme's amber fill is unreadable as text). Don't
  fade text with `opacity`; pick a quieter colour. `?audit=1` on the test
  harness measures all of this while the flows run; try `&theme=light` too. Check
  tinted backgrounds too: a lifted surface needs its text to step up a level.
- **Amber means "act" or "due soon", nothing else.** Primary buttons, focus
  rings, the ticked checkbox, drop indicators and the due soon label use the
  accent; progress, selection and calendar marks do not, because an amber bar
  reads as a status.
- **No text below 11px.** Small type fails on contrast before it fails on size,
  and fixing the color of 9px text doesn't make it readable.
- **Shared components live in `tokens.css`** (`.switch`, `.check`), not copied
  into each surface's stylesheet. A surface may override size, never behavior.
- **Sentence case** for all labels and headings — never Title Case or ALL CAPS.
  The one exception is visual: section and column labels are
  uppercased **in CSS** (`text-transform`); the markup stays sentence case, so
  screen readers say the word rather than spelling out capitals.
- **Font sizes come from the type scale** (`--text-2xs` … `--text-2xl` in
  `tokens.css`) — never a raw px size in a surface's stylesheet.
- **Thin line-style icons** only, sized explicitly (e.g. 13–16px). Inline SVG is
  fine; keep stroke widths light.
- **Tight corners, hairline borders.** Reach for the `--radius-*` and
  `--border` tokens rather than inventing values.
- **Guard destructive actions.** Anything that loses data needs a safety net:
  an undo toast (delete or archive a group, remove a tab, mark done, merge
  duplicates). Use the shared helpers in `lib/group-actions.js` so the undo
  restores everything (board place, reminders, previews). Never lose data on a
  single click that can't be undone.
- **Render expensive panels lazily.** Don't walk IndexedDB or recompute heavy
  views that aren't visible (e.g. the Info tab's stats render only when shown).
- **Sanitize untrusted values.** Saved URLs go through `safeHref` before becoming
  a link; user text is `escapeHtml`'d before `innerHTML`.

---

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/), so history is scannable:

```
feat: add expandable group detail to popup
fix(panel): skip reminders that fall in the past
docs: describe the saved-only model
refactor: drop live persistence and tabGroups
```

- **Subject:** `type: what changed`, with an optional scope (`popup`,
  `panel`, `options`, `site`). Plain words, lowercase after the colon, no
  full stop, 72 characters at most.
- **Types:** `feat`, `fix`, `docs`, `refactor`, `style`, `test`, `perf`,
  `chore`. Add `!` after the type when a change breaks saved data or
  settings.
- **Body:** a blank line, then what changed and why, wrapped at about 72
  characters. One bullet per change when there are several.
- **One logical change per commit.**
- Releases are committed as `Release vX.Y.Z`.

---

## Documentation

- **`ARCHITECTURE.md` says how it works.** When that changes, update it in the
  same commit as the code. Stale docs are worse than none.
- **`CHANGELOG.md`** gets an entry whenever something user-visible changes.
- **Code comments explain *why*, not *what*.** The code already says what it
  does; comments capture the reasoning that isn't obvious from reading it.
- Each `lib/` and `config/` file starts with a short `@file` header describing
  its one responsibility.