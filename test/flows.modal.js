/**
 * @file Browser flows for the detail page, run against the real modal.js inside
 * test/harness.html. Weighted towards the things that only show up in a real
 * page: what the board hides (an [hidden] attribute a class can quietly beat),
 * how the checkboxes actually render, and what a drag does to storage.
 * @module test/flows.modal
 */

import { paintDeparture, refreshDepartures } from "../lib/departures.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Exercise the detail page and report each assertion.
 * @param {object} chrome The installed mock, for reading storage.
 * @returns {Promise<{pass: number, fail: number, lines: string[]}>}
 */
export async function run(chrome) {
  const lines = [];
  let pass = 0, fail = 0;
  const T = (name, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    lines.push(`${ok ? "ok  " : "FAIL"} ${name}` +
      (ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`));
  };
  /** Whether an element is actually off the screen, not merely [hidden]. */
  const shown = (el) => !!el && el.offsetParent !== null;
  const progressSegmentsFor = window.__tabbitProgressSegments;
  /** Wait for any first-load flip animation to land on its real characters. */
  const settle = async () => {
    for (let i = 0; i < 80 && document.querySelector("[data-flipping]"); i++) await wait(50);
  };
  await settle();

  // --- boot ------------------------------------------------------------------
  T("opens the group named in the query string", $("m-title").textContent, "Reading list");
  const railHeads = () => [...document.querySelectorAll("#m-side-list .side-title")].map((h) => h.textContent);
  T("every group is listed in the rail", document.querySelectorAll("#m-side-list .side-item").length, 2);
  T("the rail splits departures from collections", railHeads(), ["Departures", "Collections"]);
  const firstDue = document.querySelector("#m-side-list .side-item .side-due");
  T("a departure shows its countdown", firstDue?.textContent, "3d");
  T("keyed by status", firstDue?.dataset.kind, "ontime");
  const dues = [...document.querySelectorAll("#m-side-list .side-item .side-due")];
  T("a collection shows its last visit instead", [dues[1]?.dataset.visitAs, dues[1]?.textContent], ["short", "new"]);
  T("not a departure", dues[1]?.dataset.depAs, undefined);
  T("both tabs render", document.querySelectorAll("#m-tabs .tab-card").length, 2);
  T("progress counts the done tab", $("m-progress-text").textContent, "1 / 2 done");

  // --- departure header ------------------------------------------------------
  T("the header flap says the group is on time", $("m-dep-flap").textContent, "On time");
  T("and is keyed for styling", $("m-dep-flap").dataset.kind, "ontime");
  T("the tiles count down in days and hours",
    [...$("m-dep-tiles").querySelectorAll(".dep-tile")].map((t) => t.textContent).join(""), "3D23H");
  T("the tiles are spoken as a sentence",
    $("m-dep-tiles").getAttribute("aria-label").startsWith("Departs in 3 days 23 hours"), true);

  // --- first load flips the clocks in -------------------------------------------
  T("the header tiles flipped in on first load", $("m-dep-tiles").dataset.flipped, "1");
  T("and so did the rail's countdowns",
    document.querySelector("#m-side-list .side-due")?.dataset.flipped, "1");
  const spun = document.createElement("div");
  document.body.appendChild(spun);
  const soon = Date.now() + 3 * 86400000 + 30 * 60000;
  paintDeparture(spun, { deadline: soon, tabs: [] }, "tiles", { flip: true });
  T("a flip is under way straight after painting", spun.dataset.flipping, "1");
  T("its spoken label is already the real time", spun.getAttribute("aria-label"), "Departs in 3 days");
  await settle();
  T("and it lands on the real characters",
    [...spun.querySelectorAll(".dep-tile")].map((t) => t.textContent).join(""), "3D00H");
  T("then stops", spun.dataset.flipping, undefined);
  const plain = document.createElement("span");
  paintDeparture(plain, { deadline: soon, tabs: [] }, "short");
  T("without the flip option it paints at once", [plain.textContent, plain.dataset.flipping], ["3d", undefined]);
  spun.remove();

  const selectedOrNull = () => document.querySelector("#m-tabs .tab-card.is-selected");
  // --- timetable density ---------------------------------------------------------
  const styleIs = () => $("m-style-toggle").dataset.style;
  for (let i = 0; i < 4 && styleIs() !== "timetable"; i++) { $("m-style-toggle").click(); await wait(300); }
  T("the tab list can be a timetable", $("m-tabs").classList.contains("is-timetable"), true);
  T("with column heads", [...document.querySelectorAll("#m-tabs .tt-head span")].map((s) => s.textContent),
    ["No.", "Tab", "Saved", "Status"]);
  const firstRow = document.querySelector("#m-tabs .tab-section:not(.is-collapsed) .tab-card");
  // The heads are a separate grid from the rows; they only read as columns if
  // their edges agree (an auto-width last column once let them drift 46px).
  const leftOf = (el) => Math.round(el.getBoundingClientRect().left);
  const widthOf = (el) => Math.round(el.getBoundingClientRect().width);
  // The harness is 560px wide, which leaves the list narrow — the case where a
  // fixed-width timetable once crushed every title to nothing.
  T("in a narrow list the titles keep room to be read",
    widthOf(firstRow.querySelector(".tab-card-body")) >= 120, true);
  // Then wide, where the separate head grid has to agree with the rows.
  const surfaceWidth = $("surface").style.width;
  $("surface").style.width = "1200px";
  await wait(100);
  const headCells = [...document.querySelectorAll("#m-tabs .tt-head span")];
  T("the column heads line up with the row cells",
    [leftOf(headCells[2]), leftOf(headCells[3])],
    [leftOf(firstRow.querySelector(".tab-saved")), leftOf(firstRow.querySelector(".tab-status"))]);
  T("and rows run the full width of the list", widthOf(firstRow), widthOf($("m-tabs")));
  $("surface").style.width = surfaceWidth;
  await wait(100);
  T("rows are numbered", firstRow.querySelector(".tab-no").textContent, "01");
  T("the next tab is marked next", firstRow.querySelector(".tab-status").textContent, "Next");
  T("and says when it was saved", firstRow.querySelector(".tab-saved").textContent.endsWith("ago")
    || firstRow.querySelector(".tab-saved").textContent === "just now", true);
  firstRow.click();
  await wait(300);
  T("it is still a card underneath: selecting opens the panel", !!selectedOrNull(), true);
  $("m-drawer-close").click();
  await wait(200);
  for (let i = 0; i < 4 && styleIs() !== "thumb"; i++) { $("m-style-toggle").click(); await wait(300); }
  T("and thumbnails are still one click round", styleIs(), "thumb");

  // --- amber marks actions and boarding, nothing else --------------------------
  const css = (el, prop, pseudo) => getComputedStyle(el, pseudo)[prop];
  const segs = () => [...document.querySelectorAll("#m-progress .seg")];
  T("progress is one segment per tab", segs().length, 2);
  T("the done one is filled", segs().filter((s) => s.classList.contains("is-done")).length, 1);
  T("in the group's own colour, not the accent",
    css(document.querySelector("#m-progress .seg.is-done"), "backgroundColor"), "rgb(91, 155, 255)");
  T("and says so to a screen reader", $("m-progress").firstElementChild.getAttribute("aria-label"), "1 of 2 done");
  const big = document.createElement("div");
  big.appendChild(progressSegmentsFor({ tabs: Array.from({ length: 30 }, (_, i) => ({ done: i < 12 })) }));
  T("thirty tabs become one continuous bar", big.querySelector(".segs").classList.contains("is-continuous"), true);
  T("filled to the done share", big.querySelector(".seg-fill").style.width, "40%");
  const none = progressSegmentsFor({ tabs: [] });
  T("an empty group has an empty bar, not no bar", [none.className, none.getAttribute("aria-label")],
    ["segs is-continuous", "0 of 0 done"]);
  const activeRow = document.querySelector("#m-side-list .side-item.is-active");
  T("the selected rail row is lifted, not amber", css(activeRow, "backgroundColor"), "rgb(38, 34, 28)");
  T("and outlined in a neutral line", css(activeRow, "borderTopColor"), "rgb(58, 52, 42)");
  // The calendar renders lazily, so probe its classes directly.
  const day = document.createElement("div");
  day.className = "cal-day is-deadline is-reminder";
  document.body.appendChild(day);
  T("the calendar's deadline day is not an amber fill", css(day, "backgroundColor") === "rgb(255, 176, 0)", false);
  T("it is outlined in primary text instead", css(day, "borderTopColor"), "rgb(237, 230, 214)");
  day.className = "cal-day is-reminder";
  T("reminder dots are neutral, not amber", css(day, "backgroundColor", "::after"), "rgb(166, 158, 140)");
  day.remove();

  // --- colour names match what is on screen ------------------------------------
  const swatchNames = [...document.querySelectorAll("#m-colors .swatch")].map((b) => b.getAttribute("aria-label"));
  T("the cyan swatch is announced as cyan", swatchNames.includes("Cyan group color"), true);
  T("nothing is announced as yellow", swatchNames.some((n) => /yellow/i.test(n)), false);

  T("the header says exactly when it departs", $("m-dep-label").textContent.startsWith("Departs "), true);
  T("on the right of the header, at board size",
    getComputedStyle($("m-dep-tiles")).fontSize,
      matchMedia("(max-width: 720px)").matches ? "20px" : "40px");

  // A deadline passing while you watch flips the status without a reload.
  const live = document.createElement("span");
  document.body.appendChild(live);
  paintDeparture(live, { deadline: Date.now() + 900, tabs: [] }, "flap");
  T("a near deadline is boarding", live.dataset.kind, "boarding");
  // The ticker runs once a second at whatever phase it started on, so only
  // deadline + one full period is sure to include a tick after the deadline.
  await wait(2200);
  T("and is delayed once it passes, by the ticker alone", live.dataset.kind, "delayed");
  live.remove();

  // --- checkbox rendering ----------------------------------------------------
  // The per-surface sizes live behind selectors that have to out-specify the
  // base rule in tokens.css; a plain `.tab-card .check` silently loses to it.
  const card = document.querySelector("#m-tabs .tab-card .check");
  T("the card checkbox gets its own size, not the base 16px",
    getComputedStyle(card).width, "22px");
  T("and its own radius", getComputedStyle(card).borderRadius, "6px");
  T("the fill sits behind the tick, hidden until checked",
    getComputedStyle(card, "::before").transform, "matrix(0, 0, 0, 0, 0, 0)");
  T("the tick exists while unchecked, so it has somewhere to animate from",
    getComputedStyle(card, "::after").content, '""');

  // --- ticking a tab ---------------------------------------------------------
  const before = (await chrome.storage.local.get("groups")).groups
    .find((g) => g.id === "g-alpha").tabs.filter((t) => t.done).length;
  card.click();
  await wait(400);
  const after = (await chrome.storage.local.get("groups")).groups
    .find((g) => g.id === "g-alpha").tabs.filter((t) => t.done).length;
  T("ticking a tab persists it as done", after, before + 1);
  T("progress follows", $("m-progress-text").textContent, "2 / 2 done");
  T("both segments fill when both are done",
    [...document.querySelectorAll("#m-progress .seg.is-done")].length, 2);
  T("finishing every tab departs the group", $("m-dep-flap").textContent, "Departed");

  // --- removing a tab: Delete key and drag-to-trash ---------------------------
  const alphaTabs = async () => (await chrome.storage.local.get("groups")).groups
    .find((g) => g.id === "g-alpha").tabs.map((t) => t.id);
  const undo = async () => { document.querySelector("#m-toast .toast-action").click(); await wait(400); };

  // Ticking above may have reordered the tabs; compare against what's stored.
  const order = await alphaTabs();
  // The trash zone is position: fixed, so offsetParent can't tell if it shows.
  const trashShown = () => getComputedStyle($("m-trash")).display !== "none";

  document.querySelector('#m-tabs .tab-card[data-tab-id="t1"]').click();
  await wait(200);
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
  await wait(400);
  T("Delete removes the selected tab", await alphaTabs(), order.filter((id) => id !== "t1"));
  await undo();
  T("undo puts it back in place", await alphaTabs(), order);

  const note = document.querySelector("#m-detail-content textarea");
  if (note) {
    note.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true }));
    await wait(400);
    T("Backspace inside the note doesn't remove the tab", await alphaTabs(), order);
  }

  T("the trash zone is hidden at rest", trashShown(), false);
  const dragged = document.querySelector('#m-tabs .tab-card[data-tab-id="t2"]');
  const tdt = new DataTransfer();
  dragged.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: tdt }));
  T("the trash zone appears while a tab is dragged", trashShown(), true);
  $("m-trash").dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: tdt }));
  $("m-trash").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: tdt }));
  dragged.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: tdt }));
  await wait(400);
  T("dropping on the trash removes the tab", await alphaTabs(), order.filter((id) => id !== "t2"));
  T("the trash zone hides again", trashShown(), false);
  await undo();
  T("undo restores the dropped tab", await alphaTabs(), order);

  // --- follow navigation, one click from the header -----------------------------
  const alphaGroup = async () =>
    (await chrome.storage.local.get("groups")).groups.find((g) => g.id === "g-alpha");
  T("the follow chip sits beside the summary, off for this group",
    [shown($("m-follow-chip")), $("m-follow-chip").getAttribute("aria-pressed"), $("m-follow-chip-label").textContent],
    [true, "false", "Follow navigation"]);
  $("m-follow-chip").click();
  await wait(400);
  T("one click turns following on in storage", (await alphaGroup()).followNavigation, true);
  T("the chip says so",
    [$("m-follow-chip").getAttribute("aria-pressed"), $("m-follow-chip-label").textContent], ["true", "Following navigation"]);
  T("the panel's switch agrees without a save", $("m-follow").checked, true);
  T("the summary leaves following to the chip", $("m-summary-text").textContent.includes("navigation"), false);
  T("a toast says when it starts", $("m-toast").textContent.includes("next time"), true);
  T("up top, clear of the tab cards", $("m-toast").getBoundingClientRect().top < 60, true);
  $("m-toast").querySelector(".toast-close").click();
  T("its close button hides it at once", $("m-toast").hidden, true);
  // Save changes writes the panel's other fields; it must not put follow back.
  $("m-summary").click();
  await wait(200);
  $("m-save-edits").click();
  await wait(400);
  T("saving the panel keeps following on", (await alphaGroup()).followNavigation, true);
  $("m-follow").click();
  await wait(400);
  T("the panel's switch saves on its own too", (await alphaGroup()).followNavigation, false);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  T("Escape dismisses the toast before anything else", [$("m-toast").hidden, $("m-settings").hidden], [true, false]);
  T("and the chip goes with it", $("m-follow-chip").getAttribute("aria-pressed"), "false");
  $("m-summary").click();
  await wait(200);

  // --- the board -------------------------------------------------------------
  // Everything below describes one group, and the board is not about one group.
  T("the status bars are visible on the group view", shown(document.querySelector(".head-status")), true);
  T("the tab filter is visible on the group view", shown(document.querySelector(".tabs-search")), true);

  $("m-board-toggle").click();
  await wait(500);

  T("the board replaces the tab list", $("m-board").hidden, false);
  T("progress and deadline leave the board", shown(document.querySelector(".head-status")), false);
  T("the single-group filter leaves the board", shown(document.querySelector(".tabs-search")), false);
  T("so do the single-group actions", $("m-continue").hidden, true);
  T("and the settings panel stays shut", $("m-settings").hidden, true);
  T("the title names the board", $("m-title").textContent, "Board");
  T("the browser tab does too", document.title, "Board · Tabbit");
  T("add-group appears in its place", $("m-board-add-wrap").hidden, false);
  T("fold-all appears with it", shown($("m-board-fold")), true);
  // display:flex on .col-add-btn used to beat the [hidden] attribute, leaving
  // this on the board — where it filed into whichever group the page was
  // opened on, not into any column on screen.
  T("add-tabs actually leaves the board", shown($("m-add-toggle")), false);
  T("the density button stays, speaking the board's scale",
    $("m-style-toggle").title.startsWith("Board rows"), true);

  // --- columns: density, folding, spines --------------------------------------
  for (let i = 0; i < 2; i++) {
    $("m-board-add").click();
    await wait(150);
    document.querySelector("#m-board-add-pop .menu-item")?.click();
    await wait(400);
  }
  T("both groups can be put up", document.querySelectorAll(".board-panel").length, 2);
  T("columns opened after load don't flip",
    document.querySelector('.board-panel[data-group-id="g-alpha"] .board-panel-dep .dep-tiles')?.dataset.flipped, undefined);
  // A narrow window turns the board into an accordion with one column open, and
  // a folded column (a spine) carries no departure row — so open each first.
  const flapOf = async (id) => {
    const panel = () => document.querySelector(`.board-panel[data-group-id="${id}"]`);
    if (panel().classList.contains("is-collapsed")) {
      panel().querySelector(".board-panel-fold").click();
      await wait(400);
    }
    return panel().querySelector(".board-panel-dep .dep-flap")?.textContent;
  };
  // Every tab in Reading list was ticked earlier, so it has departed.
  T("a finished column says so", await flapOf("g-alpha"), "Departed");
  T("a collection's column shows its last visit", [await flapOf("g-beta"),
    document.querySelector('.board-panel[data-group-id="g-beta"] .board-panel-dep .dep-flap')?.dataset.visitAs], ["New", "flap"]);
  T("columns count down in tiles",
    document.querySelectorAll('.board-panel:not(.is-collapsed) .board-panel-dep .dep-tile').length > 0, true);
  // Narrow, only the column opened last stays open — the empty collection, by
  // now, which has no segments — so look at Reading list itself, reopened.
  await flapOf("g-alpha");
  T("board columns show their progress as segments too",
    document.querySelectorAll('.board-panel[data-group-id="g-alpha"] .board-panel-dep .seg').length, 2);

  $("m-style-toggle").click();
  await wait(300);
  T("the density button drives the board's rows",
    $("m-board").classList.contains("is-rows-compact"), true);
  $("m-style-toggle").click();
  await wait(300);
  $("m-style-toggle").click();
  await wait(300);
  T("and cycles back round to comfortable", $("m-style-toggle").dataset.style, "comfortable");

  // Below the narrow breakpoint the board is an accordion — one column open,
  // the rest spines — so "unfolded" means one column there and all of them on a
  // wide window. The harness runs in whatever window you have it open in.
  const narrow = window.matchMedia("(max-width: 720px)").matches;

  $("m-board-fold").click();
  await wait(400);
  const panels = [...document.querySelectorAll(".board-panel")];
  T("fold-all folds every column at once",
    panels.every((p) => p.classList.contains("is-collapsed")), true);
  T("and then offers the way back", $("m-board-fold-label").textContent, "Unfold all");

  const alpha = document.querySelector('.board-panel[data-group-id="g-alpha"]');
  const stored = (await chrome.storage.local.get("groups")).groups
    .find((g) => g.id === "g-alpha");
  const pct = Math.round(
    (stored.tabs.filter((t) => t.done).length / stored.tabs.length) * 100);
  T("a spine paints its own progress", alpha.style.getPropertyValue("--spine-pct"), `${pct}%`);

  alpha.dispatchEvent(new MouseEvent("mouseenter"));
  await wait(400);
  T("hovering a spine says what it is holding",
    $("m-board-peek").textContent.includes("Reading list"), true);
  alpha.dispatchEvent(new MouseEvent("mouseleave"));
  T("and the peek leaves with the pointer", $("m-board-peek").hidden, true);

  $("m-board-fold").click();
  await wait(400);
  T("unfold-all brings back everything the window has room for",
    document.querySelectorAll(".board-panel.is-collapsed").length, narrow ? 1 : 0);

  // --- filing a tab into a folded column ---------------------------------------
  // One column open, one spine — reached from either side, since a narrow board
  // folds the others itself the moment one is opened.
  const panelFor = (id) => document.querySelector(`.board-panel[data-group-id="${id}"]`);
  if (panelFor("g-alpha").classList.contains("is-collapsed")) {
    panelFor("g-alpha").querySelector(".board-panel-fold").click();
    await wait(400);
  }
  if (!panelFor("g-beta").classList.contains("is-collapsed")) {
    panelFor("g-beta").querySelector(".board-panel-fold").click();
    await wait(400);
  }
  T("one column is open and the other a spine",
    [panelFor("g-alpha").classList.contains("is-collapsed"),
     panelFor("g-beta").classList.contains("is-collapsed")], [false, true]);

  // Everything in this group is done by now, so one gets unticked to give the
  // column a draggable row — only the undone run reorders.
  const alphaCol = panelFor("g-alpha");
  alphaCol.querySelector(".board-done-head").click();
  await wait(150);
  alphaCol.querySelector(".board-done-body .check").click();
  await wait(400);

  const row = document.querySelector(
    '.board-panel[data-group-id="g-alpha"] > .board-panel-body > .board-row');
  const spine = document.querySelector('.board-panel[data-group-id="g-beta"]');
  const dt = new DataTransfer();
  row.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
  spine.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
  T("a spine lights up for a tab dragged from another column",
    spine.classList.contains("is-tab-target"), true);
  spine.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  await wait(500);
  const afterDrop = (await chrome.storage.local.get("groups")).groups;
  T("dropping files it into the folded group",
    afterDrop.find((g) => g.id === "g-beta").tabs.length, 1);
  T("and takes it out of the one it left",
    afterDrop.find((g) => g.id === "g-alpha").tabs.length, 1);

  document.querySelector("#m-toast .toast-action").click();
  await wait(600);
  const afterUndo = (await chrome.storage.local.get("groups")).groups;
  T("undo returns it", afterUndo.find((g) => g.id === "g-alpha").tabs.length, 2);
  T("leaving the other group as it was",
    afterUndo.find((g) => g.id === "g-beta").tabs.length, 0);

  // --- and back --------------------------------------------------------------
  $("m-board-toggle").click();
  await wait(500);
  T("progress and deadline come back with the group",
    shown(document.querySelector(".head-status")), true);
  T("the filter comes back too", shown(document.querySelector(".tabs-search")), true);
  T("the group's name is restored", $("m-title").textContent, "Reading list");
  T("and the browser tab's with it", document.title, "Reading list · Tabbit");
  T("the density button speaks the tab list's scale again",
    $("m-style-toggle").title.startsWith("Tab list"), true);
  T("fold-all goes away with the board", shown($("m-board-fold")), false);


  // --- collections: the header counts since your last visit ------------------
  const seed = (await chrome.storage.local.get("groups")).groups;
  const rerender = async () => {
    $("m-board-toggle").click(); await wait(400);
    $("m-board-toggle").click(); await wait(400);
    await settle();
  };
  /** Rewrite g-alpha from the seed with a patch, and re-render the page. */
  const withAlpha = async (patch) => {
    await chrome.storage.local.set({ groups: seed.map((g) => (g.id === "g-alpha" ? { ...g, ...patch(g) } : g)) });
    await rerender();
  };
  const twoHoursAgo = Date.now() - 2 * 3600000;
  await withAlpha((g) => ({ deadline: null, followNavigation: true, lastOpenedAt: twoHoursAgo,
    // Earlier blocks tick and untick tabs; pin the state this block reads.
    tabs: g.tabs.map((t) => (t.id === "t1" ? { ...t, done: false, lastOpenedAt: twoHoursAgo } : { ...t, done: true })) }));
  T("a collection's header shows its last visit", $("m-dep-label").textContent, "Last visited 2 hours ago");
  T("its flap stands by", [$("m-dep-flap").dataset.kind, $("m-dep-flap").textContent], ["recent", "Standby"]);
  T("its tiles count hours", $("m-dep-tiles").getAttribute("aria-label"), "Last visited 2 hours ago");
  refreshDepartures(document, Date.now() + 3600000);
  T("the label ticks with the tiles", [$("m-dep-label").textContent, $("m-dep-tiles").getAttribute("aria-label")],
    ["Last visited 3 hours ago", "Last visited 3 hours ago"]);
  refreshDepartures();
  T("progress becomes what kind of collection it is",
    [$("m-progress-label").textContent, $("m-progress-text").textContent], ["Collection", "2 tabs · follows navigation"]);
  T("with no segments", $("m-progress").children.length, 0);
  T("resume names the tab", $("m-continue").textContent.trim(), "Resume Chapter one");
  T("open a random one is offered", shown($("m-random")), true);
  // Resume opens the tab it names: the one you were last in, not the first undone.
  await withAlpha((g) => ({ deadline: null, followNavigation: true, lastOpenedAt: twoHoursAgo,
    tabs: g.tabs.map((t) => ({ ...t, done: false,
      lastOpenedAt: t.id === "t1" ? Date.now() - 10 * 86400000 : twoHoursAgo })) }));
  T("resume names the tab you were last in", $("m-continue").textContent.trim(), "Resume Chapter two");
  chrome._log.length = 0;
  $("m-continue").click();
  await wait(400);
  T("and opens that one", chrome._log.filter((e) => e.api === "tabs.create").map((e) => e.url), ["https://example.com/two"]);
  const resumedTabs = (await chrome.tabs.query({})).filter((t) => t.id >= 1000);
  if (resumedTabs.length) await chrome.tabs.remove(resumedTabs.map((t) => t.id));
  $("m-drawer-close").click(); await wait(200);
  await withAlpha((g) => ({ deadline: null, followNavigation: true, lastOpenedAt: twoHoursAgo,
    tabs: g.tabs.map((t) => (t.id === "t1" ? { ...t, done: false, lastOpenedAt: twoHoursAgo } : { ...t, done: true })) }));
  refreshDepartures();
  T("the ticker leaves a visit a visit", [$("m-dep-tiles").dataset.depAs, $("m-dep-flap").textContent], [undefined, "Standby"]);

  await withAlpha(() => ({ deadline: null, followNavigation: false, lastOpenedAt: null }));
  T("a bookmark collection has nothing to resume", shown($("m-continue")), false);
  T("so the random pick is the primary action", $("m-random").classList.contains("btn-head-primary"), true);
  T("a never-opened collection is new", $("m-dep-flap").textContent, "New");
  T("and says it keeps bookmarks", $("m-progress-text").textContent, "2 tabs · bookmarks");

  await withAlpha(() => ({}));
  T("a departure again once it has a deadline", $("m-dep-flap").dataset.kind, "ontime");
  T("and drops the visit marks", $("m-dep-flap").dataset.visitAs, undefined);
  refreshDepartures();
  T("the label stays the departure time under the ticker", $("m-dep-label").textContent.startsWith("Departs "), true);
  T("random goes away for a departure", shown($("m-random")), false);
  T("continue is continue again", $("m-continue").textContent.trim(), "Continue");
  T("progress is segments again", [$("m-progress-label").textContent, $("m-progress").children.length > 0], ["Progress", true]);

  // --- collection rows: where you left off, and when you last went ------------
  for (let i = 0; i < 4 && styleIs() !== "timetable"; i++) { $("m-style-toggle").click(); await wait(300); }
  const hourAgo = Date.now() - 3600000;
  await withAlpha((g) => ({ deadline: null, followNavigation: true,
    tabs: g.tabs.map((t) => (t.id === "t1"
      ? { ...t, done: false, originalTitle: "Chapter 1", title: "Chapter 2", lastOpenedAt: hourAgo }
      : { ...t, done: true, note: "<b>at 38:12</b>\nmore", lastOpenedAt: null })) }));
  const leftOffOf = (id) => document.querySelector(`#m-tabs [data-tab-id="${id}"] .tab-leftoff`);
  const cellOf = (id, cls) => document.querySelector(`#m-tabs [data-tab-id="${id}"] .${cls}`).textContent;
  const ttHeads = () => [...document.querySelectorAll("#m-tabs .tt-head span")].map((h) => h.textContent);
  T("a followed tab says where you left off", leftOffOf("t1")?.textContent, "Ch. 2");
  T("and that it came from the title", leftOffOf("t1")?.dataset.source, "title");
  await withAlpha((g) => ({ deadline: null, followNavigation: true,
    tabs: g.tabs.map((t) => (t.id === "t1" ? { ...t, done: false, originalTitle: "Blog x", title: 'Blog x" style="color:red' } : t)) }));
  T("a quote in a page title can't add attributes",
    [leftOffOf("t1")?.hasAttribute("style"), leftOffOf("t1")?.getAttribute("title").startsWith('Left off at x" style="color red')], [false, true]);
  await withAlpha((g) => ({ deadline: null, followNavigation: true,
    tabs: g.tabs.map((t) => (t.id === "t1"
      ? { ...t, done: false, originalTitle: "Chapter 1", title: "Chapter 2", lastOpenedAt: hourAgo }
      : { ...t, done: true, note: "<b>at 38:12</b>\nmore", lastOpenedAt: null })) }));
  T("a note stands in when nothing was followed", leftOffOf("t2")?.dataset.source, "note");
  T("and isn't repeated beside it", document.querySelector('#m-tabs [data-tab-id="t2"] .tab-card-noteline'), null);
  T("a note's markup is text", [leftOffOf("t2")?.textContent, !!leftOffOf("t2")?.querySelector("b")], ["<b>at 38:12</b>", false]);
  T("collection heads", ttHeads(), ["No.", "Tab", "Last visit", "Status"]);
  T("the visit column says when you last went", [cellOf("t1", "tab-saved"), cellOf("t2", "tab-saved")], ["1h ago", "never"]);
  T("a followed tab is being read", cellOf("t1", "tab-status"), "Reading");
  T("a finished tab says so", cellOf("t2", "tab-status"), "Finished");
  T("keyed for colour", document.querySelector('#m-tabs [data-tab-id="t2"] .tab-status').classList.contains("is-finished"), true);

  await withAlpha((g) => ({ deadline: null, followNavigation: true,
    tabs: g.tabs.map((t) => ({ ...t, done: false, lastOpenedAt: t.id === "t1" ? hourAgo : null })) }));
  const cardOrder = () => [...document.querySelectorAll("#m-tabs .tab-card")].map((c) => c.dataset.tabId);
  const sortBy = async (v) => { $("m-sort").value = v; $("m-sort").dispatchEvent(new Event("change")); await wait(300); };
  await sortBy("visited-asc");
  T("longest unvisited first", cardOrder(), ["t2", "t1"]);
  await sortBy("visited-desc");
  T("last visited first", cardOrder(), ["t1", "t2"]);
  await sortBy("manual");

  await withAlpha((g) => ({ tabs: g.tabs.map((t) => (t.id === "t1" ? { ...t, originalTitle: "Chapter 1", title: "Chapter 2" } : t)) }));
  T("a departure keeps its Saved column", ttHeads(), ["No.", "Tab", "Saved", "Status"]);
  T("and no left-off marks", document.querySelectorAll("#m-tabs .tab-leftoff").length, 0);
  for (let i = 0; i < 4 && styleIs() !== "thumb"; i++) { $("m-style-toggle").click(); await wait(300); }
  await withAlpha(() => ({}));

  // --- reverting a followed tab forgets how far down the followed page you were
  await withAlpha((g) => ({ tabs: g.tabs.map((t) => (t.id === "t1"
    ? { ...t, done: false, url: "https://example.com/one-later", originalUrl: "https://example.com/one",
        originalTitle: "Chapter one", title: "Chapter one, later", syncedAt: Date.now(), scrollY: 4000, scrollPct: 87 }
    : t)) }));
  const t1Now = async () => (await chrome.storage.local.get("groups")).groups
    .find((g) => g.id === "g-alpha").tabs.find((t) => t.id === "t1");
  document.querySelector('#m-tabs [data-tab-id="t1"]').click(); await wait(300);
  document.querySelector(".detail-followed-revert").click(); await wait(400);
  T("revert drops the followed page's scroll", [(await t1Now()).scrollY, (await t1Now()).scrollPct], [0, null]);
  await undo();
  T("undo brings it back", [(await t1Now()).scrollY, (await t1Now()).scrollPct], [4000, 87]);
  $("m-drawer-close").click(); await wait(200);
  await withAlpha(() => ({}));

  // --- rediscover: bookmarks you have not opened in a month -------------------
  const longAgo = Date.now() - 40 * 86400000;
  const markup = '<img src=x onerror="window.__xss=1">';
  /** t1 and t3 forgotten for 40 days, t2 opened yesterday. */
  const stash = (g) => [
    { ...g.tabs[0], id: "t1", done: false, addedAt: longAgo, lastOpenedAt: null },
    { ...g.tabs[1], id: "t2", done: false, lastOpenedAt: Date.now() - 86400000 },
    { ...g.tabs[0], id: "t3", url: "https://example.com/three", title: markup, done: false, addedAt: longAgo, lastOpenedAt: null },
  ];
  const rdIds = () => [...document.querySelectorAll("#m-rediscover .rd-card")].map((c) => c.dataset.tabId).sort();
  const rdCard = (id) => document.querySelector(`#m-rediscover .rd-card[data-tab-id="${id}"]`);
  await withAlpha((g) => ({ deadline: null, followNavigation: false, tabs: stash(g) }));
  T("a bookmark collection offers forgotten tabs", shown($("m-rediscover")), true);
  T("only the stale ones", rdIds(), ["t1", "t3"]);
  T("each says how long it has waited", rdCard("t1")?.querySelector(".rd-when").textContent, "Saved 40d ago · never opened");
  T("a page title is text, not markup",
    [rdCard("t3")?.querySelector("img"), window.__xss, rdCard("t3")?.querySelector(".rd-title").textContent], [null, undefined, markup]);
  $("m-rediscover").querySelector(".rd-shuffle")?.click(); await wait(200);
  T("shuffle keeps to the stale ones", rdIds(), ["t1", "t3"]);
  const search = (q) => { $("m-search").value = q; $("m-search").dispatchEvent(new Event("input")); return wait(300); };
  await search("three");
  T("filtering hides the shelf", shown($("m-rediscover")), false);
  await search("");
  rdCard("t1")?.click(); await wait(500);
  T("opening one takes it off the shelf", rdIds(), ["t3"]);
  T("and opens it", (await chrome.tabs.query({})).some((t) => t.id >= 1000 && t.url === "https://example.com/one"), true);
  const openedHere = (await chrome.tabs.query({})).filter((t) => t.id >= 1000);
  if (openedHere.length) await chrome.tabs.remove(openedHere.map((t) => t.id));
  $("m-drawer-close").click(); await wait(200);
  await withAlpha((g) => ({ deadline: null, followNavigation: true, tabs: stash(g) }));
  T("a following collection has no shelf", shown($("m-rediscover")), false);
  await withAlpha((g) => ({ tabs: stash(g) }));
  T("nor does a departure", shown($("m-rediscover")), false);
  await withAlpha(() => ({}));

  // --- a rail with nothing due has no empty Departures heading ----------------
  const all = (await chrome.storage.local.get("groups")).groups;
  await chrome.storage.local.set({ groups: all.map((g) => ({ ...g, deadline: null })) });
  $("m-board-toggle").click(); await wait(400);
  $("m-board-toggle").click(); await wait(400);
  T("with no deadlines anywhere, only Collections is headed", railHeads(), ["Collections"]);
  await chrome.storage.local.set({ groups: all });
  await wait(300);

  // --- the ⋯ menu: the same actions as every other surface ---------------------
  const savedGroups = async () => (await chrome.storage.local.get("groups")).groups;
  const menuLabels = () => [...$("m-menu").querySelectorAll(".menu-item")].map((b) => b.textContent.trim());
  const openMenu = async () => { $("m-more").click(); await wait(100); };
  const pick = async (action) => {
    await openMenu();
    $("m-menu").querySelector(`.menu-item[data-action="${action}"]`).click();
    await wait(500);
  };
  const toastText = () => $("m-toast").querySelector(".toast-msg")?.textContent;
  const toastUndo = async () => { $("m-toast").querySelector(".toast-action").click(); await wait(600); };
  T("we're on Reading list", $("m-title").textContent, "Reading list");
  await openMenu();
  T("the menu lists every group action", menuLabels(),
    ["Pin", "Follow navigation", "Archive", "Mark all done", "Delete group"]);
  document.body.click(); await wait(100);

  await pick("follow");
  T("Follow in the menu turns following on",
    [(await savedGroups()).find((g) => g.id === "g-alpha").followNavigation, $("m-follow-chip-label").textContent],
    [true, "Following navigation"]);
  await openMenu();
  T("and the menu then offers to stop", menuLabels().includes("Stop following"), true);
  document.body.click(); await wait(100);
  await pick("unfollow");
  T("Stop following turns it off", (await savedGroups()).find((g) => g.id === "g-alpha").followNavigation, false);

  // The menu works from the keyboard: focus goes in, arrows move, Esc comes back.
  $("m-more").focus();
  $("m-more").click(); await wait(100);
  const focusedAction = () => document.activeElement?.dataset.action;
  T("opening the menu moves focus to its first entry", focusedAction(), "pin");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  T("ArrowDown moves to the next entry", focusedAction(), "follow");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
  T("End jumps to the last", focusedAction(), "delete");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  T("and it wraps around", focusedAction(), "pin");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  T("Esc closes it and returns focus to ⋯", [$("m-menu").hidden, document.activeElement?.id], [true, "m-more"]);

  await pick("archive");
  T("Archive archives the group", (await savedGroups()).find((g) => g.id === "g-alpha").archived, true);
  T("and moves on to another group", $("m-title").textContent, "Shipping");
  T("with an Undo", [toastText(), !!$("m-toast").querySelector(".toast-action")], ['Archived "Reading list"', true]);
  await toastUndo();
  T("Undo brings it back", (await savedGroups()).find((g) => g.id === "g-alpha").archived, false);
  T("and returns to it", $("m-title").textContent, "Reading list");

  await pick("archive");
  $("m-toast").querySelector(".toast-close")?.click();
  const archivedItem = () => document.querySelector('#m-side-list .side-item.is-archived[data-group-id="g-alpha"]');
  if (!archivedItem()) { document.querySelector(".side-archived-head")?.click(); await wait(300); }
  archivedItem()?.click(); await wait(500);
  T("an archived group's page says so", [$("m-title").textContent, shown($("m-archived-flap"))], ["Reading list", true]);
  await openMenu();
  T("and its menu offers Restore, not Pin", menuLabels(), ["Follow navigation", "Restore", "Mark all done", "Delete group"]);
  document.body.click(); await wait(100);
  await pick("restore");
  T("Restore restores it and stays on it",
    [(await savedGroups()).find((g) => g.id === "g-alpha").archived, $("m-title").textContent, shown($("m-archived-flap"))],
    [false, "Reading list", false]);

  const beforeDelete = await savedGroups();
  const prevSettings = (await chrome.storage.local.get("settings")).settings;
  await chrome.storage.local.set({ settings: { ...prevSettings, boardGroupIds: ["g-alpha"], boardCollapsedIds: [] } });
  await wait(300);
  await pick("delete");
  T("Delete deletes on one click", (await savedGroups()).some((g) => g.id === "g-alpha"), false);
  T("with an Undo", [toastText(), !!$("m-toast").querySelector(".toast-action")], ['Deleted "Reading list"', true]);
  await toastUndo();
  T("Undo puts it back in its place", (await savedGroups()).map((g) => g.id), beforeDelete.map((g) => g.id));
  T("and on the board", (await chrome.storage.local.get("settings")).settings.boardGroupIds, ["g-alpha"]);
  T("and in the rail", !!document.querySelector('#m-side-list .side-item[data-group-id="g-alpha"]'), true);
  T("and opens it again", $("m-title").textContent, "Reading list");
  await chrome.storage.local.set({ settings: prevSettings });

  // Closing the page while a delete's Undo is still up lets its previews go.
  const { putPreview } = await import("../lib/previews.js");
  await putPreview("flow-delete-key", new Blob(["x"], { type: "image/webp" }), { pinned: true });
  const keep = await savedGroups();
  await chrome.storage.local.set({ groups: keep.map((g) => g.id === "g-alpha"
    ? { ...g, tabs: g.tabs.map((t, i) => (i === 0 ? { ...t, previewKey: "flow-delete-key" } : t)) } : g) });
  await pick("pin"); await pick("unpin"); // re-render from storage
  await pick("delete");
  window.dispatchEvent(new Event("pagehide"));
  await wait(300);
  const pinnedNow = await new Promise((resolve) => {
    const req = indexedDB.open("tabbit-previews");
    req.onsuccess = () => {
      const get = req.result.transaction("previews").objectStore("previews").get("flow-delete-key");
      get.onsuccess = () => { resolve(get.result?.pinned); req.result.close(); };
    };
  });
  T("closing the page after a delete unpins its previews", pinnedNow, false);
  if (!$("m-toast").hidden && $("m-toast").querySelector(".toast-action")) await toastUndo();
  await chrome.storage.local.set({ groups: keep });

  // Archiving the only group keeps the page on it: it still exists, archived.
  const allGroups = await savedGroups();
  await chrome.storage.local.set({ groups: allGroups.filter((g) => g.id === "g-alpha") });
  await pick("pin"); await pick("unpin"); // re-render from storage
  await pick("archive");
  T("archiving the only group stays on its page",
    [$("m-title").textContent, shown($("m-archived-flap")), toastText()], ["Reading list", true, 'Archived "Reading list"']);
  await toastUndo();
  T("and Undo works from there", (await savedGroups())[0].archived, false);
  await chrome.storage.local.set({ groups: allGroups });

  return { pass, fail, lines };
}
