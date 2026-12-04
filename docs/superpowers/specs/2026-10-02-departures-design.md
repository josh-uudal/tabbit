# Departures — UI direction

**Status:** chosen 2026-10-02. Mockups: the "Tabbit Redesign Directions" canvas
(rows B and C) — https://claude.ai/artifact/DhwHAcSwRiUuVVxgns4FyL

## Why

Deadlines are Tabbit's core idea, but the old UI made them the quietest thing
on screen: "Overdue" rendered in neutral text, the board and the rail showed no
deadlines at all, and the look (Geist + indigo on near-black) was the generic
developer-tool default. Departures makes time the identity: every group is a
departure with a countdown and a status, styled after a station departure board.

## The look

| Decision | Value |
|---|---|
| Ground | Warm black, layered: base `#0B0A08` → surface `#15130F` → card `#1C1915` |
| Borders | `#2A261F` hairline, `#3A342A` strong |
| Text | primary `#EDE6D6`, secondary `#A69E8C`, tertiary `#8C8472`, faint `#5E584C` (decoration only) |
| Accent | Amber `#FFB000`, dark text on it (`#1A1200`). Actions and "boarding" only |
| Status | delayed `#FF6A4D` (fill `#FF5A3C`), boarding = accent, on time `#9DBF8A` |
| Display font | **Doto** (OFL, dot-matrix), self-hosted. Countdowns and status flaps only |
| UI / data fonts | Geist / Geist Mono, unchanged |
| Corners | Tighter: 4 / 6 / 8 / 10 px |
| Group colours | blue `#5B9BFF`, red `#E5484D`, yellow → cyan `#2FC1D3` (amber is the accent now), green `#59C96B`, pink `#F06BA8`, purple `#A78BFA` |
| Type scale | 10 / 11 / 12 / 13 / 14 / 16 / 20 / 26 px as tokens — no ad-hoc sizes |

## Departure status (one source of truth)

Every surface asks `lib/departures.js` for a group's status; none computes it.

| Kind | When | Flap | Board clock | Compact |
|---|---|---|---|---|
| none | no deadline | No deadline | `--:--` | `—` |
| departed | has a deadline and every tab is done (≥1 tab) | Departed | `DONE` | `done` |
| delayed | deadline ≤ now | Delayed | `+02:15` under a day, `+1D 02H` under 10 days, `+12D` after | `+2h` / `+15m` / `+1d` |
| boarding | under 24 h left | Boarding | `17:58` | `17:58` |
| on time | 24 h or more left | On time | `3D 23H` under 10 days, `12D` after | `3d` |

Labels are sentence case in markup; CSS uppercases flaps (screen readers read
"Boarding", not "B-O-A-R-D-I-N-G"). Tile clocks carry a spoken label
("Departs in 17 hours 58 minutes", "Overdue by 1 day 2 hours").

## Where it shows (foundation)

- **Group page header** — a status flap and a tile countdown replace the
  "Time left" bar.
- **Rail** — two sections: *Departures* (groups with a deadline, soonest
  first, each with a compact countdown) and *Collections* (no deadline).
- **Board** — each open column carries its tile countdown and flap.
- **Popup** — each group shows its compact countdown and flap where the old
  "3d 23h left" text was.
- Everything already on screen re-ticks once a second on the detail page, so a
  deadline that passes while you watch flips from Boarding to Delayed.

## Full redesign (decided 2026-10-02, after the foundation)

Built in three follow-up plans on the same branch, in this order (all three
built 2026-10-02):

1. **Popup board** — the list layout becomes a departures board: one row per
   group under *Departures* (soonest first, departed last) and *Collections*
   (no deadline; time since last visit, *Idle* past 30 days). Rows come in
   two densities — comfortable (countdown over status, name over "Next: …")
   and compact (one line). A row unfolds in place to its tabs plus *Continue
   / Open all / + This tab*; folded, every group action stays one hover away,
   in the same order as the switcher; unfolded, pin / archive / expand sit at
   the end of the row's button bar and the hover tray goes, so nothing shows
   twice. Keyboard: ↑↓ (or j/k) move, → / ← fold, A adds
   the current tab, O opens all. Amber dot-matrix brand mark and live clock
   in the header; *Save window* becomes the primary button. The switcher
   layout stays, re-skinned.
2. **Group page + board** — the header carries the large tile countdown and
   flap on the right and a segmented progress bar (one segment per tab); the
   tab list gains a *timetable* density (No. / tab / saved / status) while
   the thumbnail density stays, so page previews are not lost.
3. **Collections** — groups without a deadline: "Left off at" from the
   followed page title / scroll / note, last-visit countdown, *Open a random
   one*, and a Rediscover shelf for bookmark collections.

## Later (separate plans)

- A per-minute flip on countdowns that change while you watch (the
  first-load flip shipped with the foundation), and a "departed" moment when
  a group's last tab is ticked — both reduced-motion aware.
