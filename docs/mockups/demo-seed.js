/**
 * @file Made-up groups for the features page mockup (docs/mockups/features-page.html).
 * test/harness.html loads them with ?seed=demo, so the page shows the real
 * popup, side panel and group page with demo content instead of a drawn copy.
 */

const H = 3600000, D = 24 * H;

/** A letter-square favicon as a data URI: no network, clearly not a real site's icon. */
const icon = (letter, hex) =>
  "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="3" fill="${hex}"/>` +
    `<text x="8" y="12" font-family="monospace" font-size="10" font-weight="700" text-anchor="middle" fill="#0B0A08">${letter}</text></svg>`);

const C = { blue: "#5B9BFF", red: "#E5484D", cyan: "#2FC1D3", green: "#59C96B", pink: "#F06BA8", purple: "#A78BFA" };

function tab(id, title, url, ic, extra = {}) {
  return {
    id, title, url, favIconUrl: icon(ic[0], ic[1]), previewKey: null,
    addedAt: Date.now() - 2 * D, done: false, lastOpenedAt: null, note: "",
    preDoneIndex: null, originalUrl: null, originalTitle: null, syncedAt: null,
    scrollY: 0, scrollPct: null, ...extra,
  };
}

function group(id, name, color, deadline, tabs, extra = {}) {
  return {
    id, name, color, createdAt: Date.now() - 3 * D, deadline,
    reminderMode: "consistency", reminderCount: 4, tabs,
    pinned: false, lastOpenedAt: null, tags: [], archived: false, archivedAt: null,
    followNavigation: false, repeat: "none", lastResetAt: null, ...extra,
  };
}

/** @returns {object[]} The demo groups, with times relative to now. */
export function demoGroups() {
  const now = Date.now();
  return [
    group("g-alpha", "Thesis sources", "purple", now + 19 * H + 18 * 60000, [
      tab("d1", "Sampling methods in survey research", "https://example.edu/sampling", ["S", C.blue], { done: true, preDoneIndex: 0 }),
      tab("d2", "Journal of Field Studies, vol. 12", "https://example.org/jfs/12", ["J", C.green], { done: true, preDoneIndex: 1 }),
      tab("d3", "chapter-3-methods.pdf", "file:///C:/Users/demo/thesis/chapter-3-methods.pdf", ["P", C.pink], { scrollPct: 62, lastOpenedAt: now - 2 * H }),
      tab("d4", "Questionnaire draft v4", "https://docs.example.com/questionnaire", ["Q", C.cyan], { note: "Check question 7 wording" }),
      tab("d5", "Citation style guide", "https://example.edu/citations", ["C", C.purple]),
    ], { reminderMode: "consistency", reminderCount: 4 }),
    group("g-tax", "Tax return", "red", now - 2 * H, [
      tab("x1", "Income statement 2026", "https://example.gov/income", ["I", C.red]),
      tab("x2", "Deductions checklist", "https://example.gov/deductions", ["D", C.blue]),
    ]),
    group("g-trip", "Japan trip", "yellow", now + 3 * D + 4 * H, [
      tab("j1", "Rail pass, 7-day", "https://example.jp/railpass", ["R", C.red]),
      tab("j2", "Hostels in Kyoto", "https://example.com/kyoto", ["H", C.blue]),
      tab("j3", "Tokyo metro map", "https://example.jp/metro", ["M", C.green]),
    ], { reminderMode: "quick", reminderCount: 2 }),
    group("g-ts", "Learning TypeScript", "blue", now + 6 * D, [
      tab("l1", "Handbook: the basics", "https://example.dev/ts/basics", ["T", C.blue], { done: true }),
      tab("l2", "Narrowing", "https://example.dev/ts/narrowing", ["T", C.blue], { done: true }),
      tab("l3", "Generics", "https://example.dev/ts/generics", ["T", C.blue], { done: true }),
    ]),
    group("g-recipes", "Recipes to try", "green", null, [
      tab("r1", "Miso glazed aubergine", "https://example.com/miso", ["M", C.green], { lastOpenedAt: now - 34 * D, addedAt: now - 60 * D }),
      tab("r2", "Weeknight ramen", "https://example.com/ramen", ["R", C.red], { addedAt: now - 60 * D }),
    ], { reminderCount: 0, lastOpenedAt: now - 34 * D }),
  ];
}

/** @returns {object[]} Open tabs for the new-group picker, one of them off-task. */
export function demoTabs() {
  return [
    { title: "Sampling methods in survey research", url: "https://example.edu/sampling", favIconUrl: icon("S", C.blue) },
    { title: "Journal of Field Studies, vol. 12", url: "https://example.org/jfs/12", favIconUrl: icon("J", C.green) },
    { title: "chapter-3-methods.pdf", url: "file:///C:/Users/demo/thesis/chapter-3-methods.pdf", favIconUrl: icon("P", C.pink) },
    { title: "Lo-fi beats to write to", url: "https://example.com/lofi", favIconUrl: icon("L", C.red) },
    { title: "Questionnaire draft v4", url: "https://docs.example.com/questionnaire", favIconUrl: icon("Q", C.cyan) },
  ];
}
