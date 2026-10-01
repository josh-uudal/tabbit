/**
 * @file Browser flows for the detail page, run against the real modal.js inside
 * test/harness.html. Weighted towards the things that only show up in a real
 * page: what the board hides (an [hidden] attribute a class can quietly beat),
 * how the checkboxes actually render, and what a drag does to storage.
 * @module test/flows.modal
 */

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

  // --- boot ------------------------------------------------------------------
  T("opens the group named in the query string", $("m-title").textContent, "Reading list");
  T("every group is listed in the rail", document.querySelectorAll("#m-side-list > *").length, 2);
  T("both tabs render", document.querySelectorAll("#m-tabs .tab-card").length, 2);
  T("progress counts the done tab", $("m-progress-text").textContent, "1 / 2 done");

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

  return { pass, fail, lines };
}
