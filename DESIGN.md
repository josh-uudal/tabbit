# Design decisions

The look itself is specified in `config/tokens.css` and
[the departures spec](docs/superpowers/specs/2026-10-02-departures-design.md).
This file logs each decision that changes it: date, choice, and why.

| Date | Decision | Why |
|---|---|---|
| 2026-12-07 | UI font is **IBM Plex Sans**, data font is **IBM Plex Mono** (weights 400, 500, 600, 700), replacing Geist and Geist Mono. Doto stays for countdowns. | Geist read as generic. Plex has an engineered, signage-like feel that suits the departure board, and its Mono pairs with it by design. Picked from a font comparison in `docs/mockups/warm-tree.html`. |
| 2026-12-08 | Every departure countdown gets a **timer circle** before it, draining clockwise as the deadline nears (from `docs/mockups/warm-tree.html`). Sidebar countdown column widened 40 → 56 px to fit it. | Reads how much time is left at a glance, before you parse the digits. |
| 2026-12-08 | The hovered tab gets a **2 px ring in `--text-secondary`** (icon grid) or a **`--border-strong` fill with a 2 px left bar** (list rows). A ring, not a scale-up. | The old hover was too faint to follow in a full panel; a ring stays visible on any favicon and moves nothing around it. |
| 2026-12-08 | The side panel's hover details line is **two lines, 40 px tall**: title (14 px) over site and last visit, or group name over progress and departure (12 px). Matches the popup's detailed rows. | One 11 px line was hard to read and dropped useful facts the popup already shows. |
| 2026-12-09 | The hovered icon also **lifts 3 px** with a soft shadow under it (snaps up with no animation, like everything in the panel; off under reduced motion). An invisible 3 px strip under it keeps the hover at its bottom edge. Clicking still presses it to 0.85 with no lift. | With many tabs the ring alone was easy to lose; movement catches the eye. A transform moves no neighbors, and 3 px fits the 4 px gap. |
