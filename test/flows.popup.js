/**
 * @file Browser flows for the popup, run against the real popup.js inside
 * test/harness.html. These cover what `node --check` and the node tests cannot:
 * markup, styling and event wiring actually meeting each other in a page.
 * @module test/flows.popup
 */

import * as floatingMenu from "../lib/group-menu.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Exercise the popup and report each assertion.
 * @param {object} chrome The installed mock, for reading storage and the call log.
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

  // --- boot ------------------------------------------------------------------
  T("the popup is still the popup", document.body.dataset.surface, "popup");
  // --- header ------------------------------------------------------------------------
  T("one typeface everywhere", getComputedStyle(document.body).fontFamily.startsWith('"Atkinson Hyperlegible Next"'), true);
  const light = chrome._local.settings.theme === "light";
  T("the popup uses the saved theme", [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor],
    light ? ["light", "rgb(250, 247, 240)"] : ["dark", "rgb(11, 10, 8)"]);
  T("new group is the primary action", getComputedStyle($("new-group-btn")).backgroundColor, "rgb(255, 176, 0)");
  T("there is no save-window button any more", $("save-window-btn"), null);
  T("the active tag filter is not amber — amber means act or due soon",
    getComputedStyle(document.querySelector(".filter-chip.is-active")).backgroundColor, light ? "rgb(230, 223, 207)" : "rgb(38, 34, 28)");

  // --- the board ---------------------------------------------------------------
  const rows = () => [...document.querySelectorAll("#groups .dep-row")];
  const rowOf = (id) => document.querySelector(`#groups .dep-row[data-group-id="${id}"]`);
  // Opening a tab here really opens one in the fake browser; close what the
  // board opened, so the create flows below still see six open tabs.
  const closeOpened = async () => {
    const opened = (await chrome.tabs.query({})).filter((t) => t.id >= 1000);
    if (opened.length) await chrome.tabs.remove(opened.map((t) => t.id));
  };
  T("seeded groups render as board rows", rows().length, 2);
  T("the board splits departures from collections",
    [...document.querySelectorAll("#groups .board-head-title")].map((h) => h.textContent),
    ["Deadlines", "Collections"]);
  T("a departure counts down", rowOf("g-alpha").querySelector(".dep-row-clock").textContent, "3d");
  T("with its status under the clock", rowOf("g-alpha").querySelector(".dep-row-status").textContent, "On track");
  T("and says what is next", rowOf("g-alpha").querySelector(".row-next").textContent, "Next: Chapter one");
  T("a collection shows its last visit instead", rowOf("g-beta").querySelector(".dep-row-clock").textContent, "New");
  T("and carries no departure status", rowOf("g-beta").querySelector(".dep-flap"), null);
  T("an empty group says so", rowOf("g-beta").querySelector(".row-next").textContent, "No tabs yet");
  T("rows start folded", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "false");

  rowOf("g-alpha").querySelector(".row-toggle").click();
  await wait(300);
  T("a row unfolds in place", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "true");
  T("to its tabs", rowOf("g-alpha").querySelectorAll(".dep-row-body .sw-tile").length >= 1, true);
  T("with open all and add-this-tab, and nothing that picks a tab for you",
    [...rowOf("g-alpha").querySelectorAll(".dep-row-bar .row-btn")].map((b) => b.textContent),
    ["Open all", "+ This tab"]);
  // Unfolded, the row's other actions join the bar, so each one shows once.
  const iconLabels = (id) => [...rowOf(id).querySelectorAll(".dep-row-bar .row-icons button")]
    .map((b) => b.getAttribute("aria-label").replace(/^Unpin$/, "Pin"));
  T("an unfolded row has no hover tray", rowOf("g-alpha").querySelector(".group-actions"), null);
  T("its other actions end the button bar", iconLabels("g-alpha"), ["Pin", "Follow navigation", "Archive", "Open group page", "More actions"]);
  T("nothing is offered twice",
    rowOf("g-alpha").querySelectorAll('[aria-label="Open all tabs"], [aria-label="Add this tab"]').length, 0);
  const barRect = rowOf("g-alpha").querySelector(".dep-row-bar").getBoundingClientRect();
  const iconsRect = rowOf("g-alpha").querySelector(".row-icons").getBoundingClientRect();
  T("pushed to the bar's right edge, on the same line",
    [iconsRect.width > 0, Math.abs(iconsRect.right - barRect.right) <= 1, barRect.height <= 30], [true, true, true]);

  // --- follow navigation, one click from the row ---------------------------------
  const followPill = (id) => rowOf(id).querySelector('.row-icons [data-action="follow"]');
  const alphaFollows = async () =>
    (await chrome.storage.local.get("groups")).groups.find((g) => g.id === "g-alpha").followNavigation;
  T("an unfolded row offers follow as a toggle", followPill("g-alpha")?.getAttribute("aria-pressed"), "false");
  followPill("g-alpha").click();
  await wait(400);
  T("one click turns following on in storage", await alphaFollows(), true);
  T("the icon lights up",
    [followPill("g-alpha").classList.contains("is-active"), followPill("g-alpha").getAttribute("aria-pressed")], [true, "true"]);
  T("a toast says when it starts, with Undo",
    [$("p-toast").textContent.includes("next time"), !!$("p-toast").querySelector(".toast-action")], [true, true]);
  $("p-toast").querySelector(".toast-action").click();
  await wait(400);
  T("undo turns it back off", await alphaFollows(), false);
  T("and the icon goes with it", followPill("g-alpha").getAttribute("aria-pressed"), "false");
  const esc = () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  followPill("g-alpha").click();
  await wait(400);
  $("p-toast").querySelector(".toast-close").click();
  T("the toast's close button hides it at once", $("p-toast").hidden, true);
  T("and keeps the change", await alphaFollows(), true);
  followPill("g-alpha").click();
  await wait(400);
  esc();
  T("Escape dismisses it too", [$("p-toast").hidden, await alphaFollows()], [true, false]);
  // --- clicking a tab: it opens, and the tile says so ----------------------------
  const tileOf = (gid, tid) => rowOf(gid).querySelector(`.sw-tile[data-tab-id="${tid}"]`);
  chrome._log.length = 0;
  tileOf("g-alpha", "t1").click();
  T("the tile reacts at once", tileOf("g-alpha", "t1").classList.contains("is-opened"), true);
  await wait(300);
  T("clicking a tile opens that tab",
    chrome._log.filter((e) => e.api === "tabs.create").map((e) => e.url), ["https://example.com/one"]);
  T("and the repaint keeps the confirmation", tileOf("g-alpha", "t1").classList.contains("is-opened"), true);
  T("the meta line reads Opened",
    getComputedStyle(tileOf("g-alpha", "t1").querySelector(".meta-opened")).display !== "none" &&
    getComputedStyle(tileOf("g-alpha", "t1").querySelector(".meta-text")).display === "none", true);
  T("in the group's colour", tileOf("g-alpha", "t1").style.getPropertyValue("--group-color") !== "", true);
  await wait(1500);
  T("then it settles", tileOf("g-alpha", "t1").classList.contains("is-opened"), false);
  await closeOpened();

  // --- drag a tile onto the drop bar ----------------------------------------------
  const bar = $("p-drop");
  const zone = (z) => bar.querySelector(`[data-zone="${z}"]`);
  const zoneState = () => ["done", "archive", "delete"].filter((z) => !zone(z).hidden).map((z) => zone(z).textContent.trim());
  const dragTo = async (tile, z, dt = new DataTransfer()) => {
    tile.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
    zone(z).dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    zone(z).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    tile.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
    await wait(400);
  };
  T("the drop bar is hidden until a drag", bar.hidden, true);
  const dt = new DataTransfer();
  tileOf("g-alpha", "t1").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
  T("tiles are draggable", tileOf("g-alpha", "t1").draggable, true);
  T("a drag shows the drop bar", bar.hidden, false);
  const tileGap = bar.getBoundingClientRect().top - tileOf("g-alpha", "t1").getBoundingClientRect().bottom;
  T("it opens right under the dragged tile", [getComputedStyle(bar).position, tileGap >= 0 && tileGap <= 16], ["fixed", true]);
  T("a tab can be marked done or deleted, not archived", zoneState(), ["Done", "Delete"]);
  const archiveOver = new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt });
  zone("archive").dispatchEvent(archiveOver);
  T("the greyed area refuses it", [archiveOver.defaultPrevented, zone("archive").classList.contains("is-drop-target")], [false, false]);
  zone("delete").dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
  T("hovering Delete lights it up", zone("delete").classList.contains("is-drop-target"), true);
  zone("delete").dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
  await wait(400);
  T("a drop waits for the drag to end", !!tileOf("g-alpha", "t1"), true);
  tileOf("g-alpha", "t1").dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
  await wait(400);
  const alphaTabs = async () => (await chrome.storage.local.get("groups")).groups.find((g) => g.id === "g-alpha").tabs.map((t) => t.id);
  const alphaDone = async () => (await chrome.storage.local.get("groups")).groups.find((g) => g.id === "g-alpha").tabs.find((t) => t.id === "t1").done;
  T("dropping on Delete removes the tab", await alphaTabs(), ["t2"]);
  T("the board repaints without it", tileOf("g-alpha", "t1"), null);
  T("the bar goes away", bar.hidden, true);
  T("a toast says so, with Undo", [$("p-toast").hidden, $("p-toast").textContent], [false, "Tab removedUndo"]);
  T("docked at the bottom, under the list — covering none of it",
    $("p-toast").getBoundingClientRect().top >= document.querySelector(".app").getBoundingClientRect().bottom - 1, true);
  T("with a way to close it", !!$("p-toast").querySelector('.toast-close[aria-label="Dismiss"]'), true);
  $("p-toast").querySelector(".toast-action").click();
  await wait(400);
  T("undo puts it back where it was", await alphaTabs(), ["t1", "t2"]);
  T("and the toast clears", $("p-toast").hidden, true);
  await dragTo(tileOf("g-alpha", "t1"), "done");
  T("dropping on Done ticks it off", await alphaDone(), true);
  T("with an Undo", $("p-toast").querySelector(".toast-msg")?.textContent, "Marked done");
  $("p-toast").querySelector(".toast-action").click();
  await wait(400);
  T("undo unticks it", await alphaDone(), false);
  // A drag that ends anywhere else removes nothing.
  const dt2 = new DataTransfer();
  tileOf("g-alpha", "t1").dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt2 }));
  tileOf("g-alpha", "t1").dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt2 }));
  T("letting go elsewhere hides the bar and keeps the tab", [bar.hidden, await alphaTabs()], [true, ["t1", "t2"]]);
  rowOf("g-alpha").querySelector(".row-toggle").click();
  await wait(300);
  T("and folds back", rowOf("g-alpha").querySelector(".row-toggle").getAttribute("aria-expanded"), "false");
  T("folded, the hover tray is back with all six", rowOf("g-alpha").querySelectorAll(".group-actions button").length, 6);
  T("and none of them is open-all — that lives on the unfolded row and the O key",
    rowOf("g-alpha").querySelectorAll('.group-actions [aria-label="Open all tabs"]').length, 0);
  const trayFollow = (id) => rowOf(id).querySelector('.group-actions [data-action="follow"]');
  T("its follow icon shows whether the group follows",
    [trayFollow("g-alpha").getAttribute("aria-pressed"), trayFollow("g-beta").getAttribute("aria-pressed")], ["false", "true"]);
  T("and lights up when it does",
    [trayFollow("g-alpha").classList.contains("is-active"), trayFollow("g-beta").classList.contains("is-active")], [false, true]);
  T("and the bar's icons are gone with the body", rowOf("g-alpha").querySelector(".row-icons"), null);

  // --- collections: a visit that ticks, and the tab you were last in ------------------
  const betaClock = () => rowOf("g-beta").querySelector(".dep-row-clock");
  T("a collection row's clock ticks as a visit", [betaClock().dataset.visitAs, betaClock().dataset.depAs], ["short", undefined]);
  const barLabels = (id) => [...rowOf(id).querySelectorAll(".dep-row-bar .row-btn")].map((b) => b.textContent);
  rowOf("g-beta").querySelector(".row-toggle").click();
  await wait(300);
  T("a collection has the same buttons as any group", barLabels("g-beta"), ["Open all", "+ This tab"]);
  [...rowOf("g-beta").querySelectorAll(".dep-row-bar .row-btn")].find((b) => b.textContent === "+ This tab").click();
  await wait(400);
  T("before any visit, a following collection says what's next", rowOf("g-beta").querySelector(".row-next").textContent.startsWith("Next: "), true);
  const idleProbe = document.createElement("span");
  idleProbe.className = "dep-row-clock dep-visit";
  idleProbe.dataset.kind = "idle";
  rowOf("g-beta").querySelector(".dep-row-time").appendChild(idleProbe);
  T("idle is the same colour as on the group page", getComputedStyle(idleProbe).color, light ? "rgb(107, 80, 16)" : "rgb(201, 164, 92)");
  idleProbe.remove();
  chrome._log.length = 0;
  rowOf("g-beta").querySelector(".sw-tile").click();
  await wait(300);
  T("after one, it names the tab you were last in", rowOf("g-beta").querySelector(".row-next").textContent.startsWith("Last opened: "), true);
  await closeOpened();
  const withDone = (await chrome.storage.local.get("groups")).groups;
  const betaTabs = withDone.find((g) => g.id === "g-beta").tabs;
  betaTabs.push({ ...betaTabs[0], id: "g-beta-last", title: "Read and done", done: true, lastOpenedAt: Date.now() + 1000 });
  await chrome.storage.local.set({ groups: withDone });
  for (let i = 0; i < 2; i++) { rowOf("g-beta").querySelector(".row-toggle").click(); await wait(300); } // redraws
  T("even if you have ticked it off since", rowOf("g-beta").querySelector(".row-next").textContent, "Last opened: Read and done");
  betaTabs.pop();
  await chrome.storage.local.set({ groups: withDone });
  await wait(400);
  rowOf("g-beta").querySelector(".row-toggle").click();
  await wait(300);

  // --- compact rows ----------------------------------------------------------------
  T("the view button names the board", $("view-btn-label").textContent, "Board");
  document.querySelector(".view-opt[data-rows='compact']").click();
  await wait(300);
  T("compact rows are one line",
    document.querySelector("#groups .dep-row-head").getBoundingClientRect().height <= 34, true);
  T("and drop the next-tab line", getComputedStyle(document.querySelector("#groups .row-next")).display, "none");
  const compactTime = rowOf("g-alpha").querySelector(".dep-row-time");
  T("status sits beside the time", compactTime.querySelector(".dep-row-status").getBoundingClientRect().right <=
    compactTime.querySelector(".dep-row-clock").getBoundingClientRect().left, true);
  T("the choice is saved", (await chrome.storage.local.get("settings")).settings.popupRowStyle, "compact");
  document.querySelector(".view-opt[data-rows='comfortable']").click();
  await wait(300);
  T("comfortable comes back", getComputedStyle(document.querySelector("#groups .row-next")).display !== "none", true);
  T("and stays short", document.querySelector("#groups .dep-row-head").getBoundingClientRect().height <= 46, true);
  const nameBox = rowOf("g-alpha").querySelector(".row-title").getBoundingClientRect();
  const timeBox = rowOf("g-alpha").querySelector(".dep-row-time").getBoundingClientRect();
  T("the name leads the row and the time ends it", [nameBox.left < timeBox.left, nameBox.right <= timeBox.left], [true, true]);

  // --- keyboard ---------------------------------------------------------------------
  const toggles = () => [...document.querySelectorAll("#groups .row-toggle")];
  const key = (el, k) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  toggles()[0].focus();
  key(toggles()[0], "ArrowDown");
  T("down moves to the next row", document.activeElement === toggles()[1], true);
  key(toggles()[1], "k");
  T("k moves back up", document.activeElement === toggles()[0], true);
  key(toggles()[0], "ArrowRight");
  await wait(300);
  T("right unfolds the row", toggles()[0].getAttribute("aria-expanded"), "true");
  T("and focus stays on it", document.activeElement === toggles()[0], true);
  key(toggles()[0], "ArrowLeft");
  await wait(300);
  T("left folds it again", toggles()[0].getAttribute("aria-expanded"), "false");
  chrome._log.length = 0;
  key(toggles()[0], "o");
  await wait(300);
  T("o opens the whole group", chrome._log.filter((e) => e.api === "tabs.create").length, 2);
  await closeOpened();
  T("the keys are not spelled out under the board", $("board-keys"), null);

  // --- reminder stepper (replaces the native number input) --------------------
  $("new-group-btn").click();
  await wait(200);
  T("create view opens", $("view-create").hidden, false);
  const saveRect = $("create-btn").getBoundingClientRect();
  T("save is visible before scrolling the form",
    saveRect.top >= document.querySelector(".header").getBoundingClientRect().bottom &&
    saveRect.bottom <= document.querySelector(".app").getBoundingClientRect().bottom, true);
  T("it opens with nothing ticked — you pick the tabs", document.querySelectorAll("#f-tabs input:checked").length, 0);
  T("and no name filled in", $("f-name").value, "");
  T("stepper is mounted", !!$("f-count-stepper"), true);
  T("count field is no longer a native number input", $("f-count").type, "text");
  T("count field is read-only, so it can only move by the buttons", $("f-count").readOnly, true);
  T("seeded from settings.defaultReminderCount", $("f-count").value, "3");
  T("dec enabled mid-range", $("f-count-dec").disabled, false);
  T("inc enabled mid-range", $("f-count-inc").disabled, false);

  for (let i = 0; i < 9; i++) $("f-count-inc").click();
  T("clamps at the maximum", $("f-count").value, "10");
  T("inc disables at the maximum", $("f-count-inc").disabled, true);
  T("dec stays live at the maximum", $("f-count-dec").disabled, false);

  for (let i = 0; i < 12; i++) $("f-count-dec").click();
  T("clamps at the minimum", $("f-count").value, "0");
  T("dec disables at the minimum", $("f-count-dec").disabled, true);
  T("inc stays live at the minimum", $("f-count-inc").disabled, false);

  // --- mode picker (vertical, matching the detail page) -----------------------
  const modes = [...document.querySelectorAll("#f-mode .toggle-opt")];
  T("every mode is offered", modes.length, 3);
  T("options stack vertically", getComputedStyle($("f-mode")).flexDirection, "column");
  T("each option carries its dot marker", getComputedStyle(modes[0], "::before").width, "7px");
  T("each option carries its tooltip", modes.every((m) => m.title.length > 0), true);
  T("exactly one is active at rest", modes.filter((m) => m.classList.contains("is-active")).length, 1);
  modes[0].click();
  T("clicking activates that option", modes[0].classList.contains("is-active"), true);
  T("and deactivates the others", modes.filter((m) => m.classList.contains("is-active")).length, 1);

  // --- the create flow carries both settings through to storage ---------------
  chrome._log.length = 0;
  $("new-group-btn").click();
  await wait(200);
  $("f-tabs-all").click();
  T("select all ticks every open tab", document.querySelectorAll("#f-tabs input:checked").length, 6);
  T("and the button says what saving will close", $("create-btn").textContent, "Save & close 6 tabs");
  const popupSwatches = [...document.querySelectorAll("#f-colors .swatch")];
  T("the create form names the cyan swatch cyan",
    popupSwatches.map((b) => b.getAttribute("aria-label")).includes("Cyan group color"), true);
  T("and its tooltip agrees", popupSwatches.map((b) => b.title).includes("Cyan"), true);

  // --- local files are saveable; browser-internal pages still are not ---------
  const rowText = [...document.querySelectorAll("#f-tabs .tab-row")].map((li) => li.textContent);
  T("the open local file is offered", rowText.includes("notes.pdf"), true);
  T("the chrome:// page is not", rowText.some((t) => t.includes("Settings")), false);

  $("f-name").value = "Stepper trial";
  $("f-deadline").value = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16);
  for (let i = 0; i < 10; i++) $("f-count-dec").click();
  for (let i = 0; i < 7; i++) $("f-count-inc").click();
  T("count dialled to 7", $("f-count").value, "7");
  // Object.values(MODES) order: procrastinator, consistency, quick.
  const dotsAt = () => [...document.querySelectorAll("#f-rline .rline-dot")].map((d) => parseFloat(d.style.getPropertyValue("--at")));
  T("the reminder line has a dot per reminder", dotsAt().length, 7);
  const evenFirst = dotsAt()[0];
  document.querySelectorAll("#f-mode .toggle-opt")[2].click();
  T("picking Quick slides the first reminder earlier", dotsAt()[0] < evenFirst, true);
  T("and the line ends at the deadline", $("f-rline").querySelector(".rline-to").textContent.startsWith("Due "), true);

  $("create-btn").click();
  await wait(400);

  const saved = (await chrome.storage.local.get("groups")).groups.find((g) => g.name === "Stepper trial");
  T("the group is persisted", !!saved, true);
  T("the stepper's value reaches storage", saved && saved.reminderCount, 7);
  T("the mode picker's choice reaches storage", saved && saved.reminderMode, "quick");
  T("every picked tab is saved", saved && saved.tabs.length, 6);
  T("including the local file, by its full path",
    saved && saved.tabs.some((t) => t.url === "file:///C:/Users/me/Documents/notes.pdf"), true);
  T("saving closes the tabs it saved", chrome._log.some((e) => e.api === "tabs.remove"), true);
  T("reminders are scheduled through the worker",
    chrome._log.some((e) => e.api === "runtime.sendMessage" && e.msg.type === "SCHEDULE_REMINDERS"), true);
  T("the form closes behind the save", $("view-create").hidden, true);

  // --- the two layouts offer the same actions --------------------------------
  // Not "the same buttons": the caret is list-only on purpose, because the
  // switcher's chip row already collapses every group but one. What has to
  // match is the set of things you can do to a group, and their order.
  // Pin/Unpin is one action wearing its current state, so it normalises to one
  // name — otherwise this compares whether two groups happen to be pinned.
  const labels = (root) => [...root.querySelectorAll("button[aria-label]")]
    .map((b) => b.getAttribute("aria-label").replace(/^Unpin$/, "Pin"));

  document.querySelector(".view-opt[data-layout='list']").click();
  await wait(300);
  const listActions = labels(document.querySelector("#groups .group-actions"));

  document.querySelector(".view-opt[data-layout='switcher']").click();
  await wait(300);
  const swActions = labels(document.querySelector(".sw-head-actions"));
  const swHead = document.querySelector(".sw-head");
  const swMeta = swHead.querySelector(".sw-head-meta");
  T("the switcher's stats don't run into its buttons",
    [swMeta.getBoundingClientRect().right <= swHead.querySelector(".sw-head-actions").getBoundingClientRect().left, swMeta.scrollWidth > swMeta.clientWidth], [true, false]);
  T("the chip names the group, so the line under it doesn't", swHead.textContent.includes(document.querySelector(".sw-chip.is-active .sw-chip-name").textContent), false);
  const swFlap = swMeta.querySelector(".dep-flap");
  const swKind = swFlap.dataset.kind;
  swFlap.dataset.kind = "departed";
  T("a finished group says Done once in the switcher", getComputedStyle(swFlap).display, "none");
  swFlap.dataset.kind = swKind;
  T("the switcher's chip row holds only groups — New group lives in the header",
    document.querySelectorAll("#sw-chips .sw-chip-add").length, 0);

  T("both layouts offer the same group actions, in the same order", listActions, swActions);
  T("and that set is the full one", listActions,
    ["Add this tab", "Pin", "Follow navigation", "Archive", "Open group page", "More actions"]);

  // --- the list card's actions are quiet until you reach for them -------------
  document.querySelector(".view-opt[data-layout='list']").click();
  await wait(300);
  const card = document.querySelector("#groups .group");
  const tray = card.querySelector(".group-actions");
  T("actions are hidden at rest", getComputedStyle(tray).opacity, "0");
  T("and cannot be clicked while hidden", getComputedStyle(tray).pointerEvents, "none");
  T("they take no room from the text while hidden", getComputedStyle(tray).position, "absolute");
  T("the fold toggle stays outside the tray — it is not hover furniture",
    !!card.querySelector(".dep-row-head > .row-toggle") && !card.querySelector(".group-actions .row-toggle"), true);

  // :hover needs a real pointer and :focus-within needs a focused window, and a
  // headless run has neither — so the reveal is checked as a rule rather than
  // simulated. The resting half above is the half that can silently go wrong.
  const revealRule = [...document.styleSheets].flatMap((s) => {
    try { return [...s.cssRules]; } catch { return []; }
  }).find((r) => r.selectorText && r.selectorText.includes(".group-actions:focus-within") && r.style.opacity);
  T("a reveal rule exists for hover and focus", !!revealRule, true);
  T("it covers hover too", !!revealRule && revealRule.selectorText.includes(".group:hover"), true);
  T("it turns them on", revealRule && revealRule.style.opacity, "1");
  T("and puts them in the row, so the text stops short of them", revealRule && revealRule.style.position, "static");
  rowOf("g-alpha").querySelector(".row-toggle").focus();
  T("focus on the name alone keeps the time", getComputedStyle(rowOf("g-alpha").querySelector(".dep-row-time")).display, "flex");
  T("and makes them clickable again", revealRule && revealRule.style.pointerEvents, "auto");

  // --- no deadline means nothing to remind about ------------------------------
  chrome._log.length = 0;
  await chrome.tabs.create({ url: "https://example.com/later" });
  $("new-group-btn").click();
  await wait(200);
  $("f-name").value = "No deadline";
  $("f-tabs-all").click();
  $("create-btn").click();
  await wait(400);
  T("a group without a deadline still saves",
    (await chrome.storage.local.get("groups")).groups.some((g) => g.name === "No deadline"), true);
  T("a group without a deadline schedules no reminders",
    chrome._log.some((e) => e.api === "runtime.sendMessage" && e.msg.type === "SCHEDULE_REMINDERS"), false);

  // --- the ⋯ menu: every action, Delete included, with Undo -------------------
  const savedGroups = async () => (await chrome.storage.local.get("groups")).groups;
  const menuEl = () => document.querySelector(".gm-menu");
  const menuLabels = () => [...(menuEl()?.querySelectorAll(".menu-item") ?? [])].map((b) => b.textContent.trim());
  const trayBtn = (id, action) => rowOf(id).querySelector(`[data-action="${action}"]`);
  const toastMsg = () => $("p-toast").querySelector(".toast-msg")?.textContent;
  const undoToast = async () => { $("p-toast").querySelector(".toast-action").click(); await wait(400); };
  await wait(300);
  trayBtn("g-alpha", "more").click(); await wait(100);
  T("More actions opens the full menu", menuLabels(),
    ["Add this tab", "Pin", "Follow navigation", "Archive", "Open group page", "Delete group"]);
  T("it says it's open", trayBtn("g-alpha", "more").getAttribute("aria-expanded"), "true");
  T("focus moves into it", document.activeElement?.dataset.action, "add");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  T("arrow keys move through it", document.activeElement?.dataset.action, "pin");
  document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  T("Esc closes it", menuEl(), null);
  T("and the popup's own Esc handling doesn't also fire", $("p-toast").hidden, true);

  const order = (await savedGroups()).map((g) => g.id);
  trayBtn("g-alpha", "more").click(); await wait(100);
  menuEl().querySelector('[data-action="delete"]').click(); await wait(400);
  T("Delete from the menu deletes the group", (await savedGroups()).some((g) => g.id === "g-alpha"), false);
  T("and offers Undo", [toastMsg(), !!$("p-toast").querySelector(".toast-action")], ['Deleted "Reading list"', true]);
  await undoToast();
  T("Undo puts it back where it was", (await savedGroups()).map((g) => g.id), order);

  trayBtn("g-alpha", "archive").click(); await wait(400);
  T("the tray's Archive archives it", (await savedGroups()).find((g) => g.id === "g-alpha").archived, true);
  T("with an Undo", toastMsg(), 'Archived "Reading list"');
  T("and shows where it went", $("archived-body").hidden, false);
  await undoToast();
  T("Undo brings it back", (await savedGroups()).find((g) => g.id === "g-alpha").archived, false);

  // The popup grows its window to fit an open menu; that resize must not close it.
  trayBtn("g-alpha", "more").click(); await wait(100);
  window.dispatchEvent(new Event("resize"));
  T("the popup growing to fit the menu doesn't close it", !!menuEl(), true);
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await wait(50);

  // A menu near the bottom of the window stays inside it.
  const bottomAnchor = document.createElement("button");
  bottomAnchor.style.cssText = `position:fixed;right:10px;bottom:2px;height:10px;width:10px`;
  document.body.appendChild(bottomAnchor);
  openFloatingMenuForTest(bottomAnchor);
  const r = menuEl().getBoundingClientRect();
  T("a menu opened at the bottom edge fits in the window", r.bottom <= innerHeight && r.top >= 0, true);
  document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  T("a press elsewhere closes it", menuEl(), null);
  bottomAnchor.remove();

  // --- the themed date picker ---------------------------------------------------
  $("new-group-btn").click(); await wait(300);
  const field = $("f-deadline");
  const calBtn = field.parentElement.querySelector(".dp-btn");
  const pop = calBtn.popoverTargetElement;
  const isOpen = () => pop.matches(":popover-open");
  const pressed = (key, el = document.activeElement) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const dayLabel = () => document.activeElement.getAttribute("aria-label");
  calBtn.click(); await wait(100);
  T("the calendar opens on today, with focus there", [isOpen(), document.activeElement.getAttribute("aria-current")], [true, "date"]);
  const box = pop.getBoundingClientRect();
  T("inside the window", box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth, true);
  const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
  pressed("ArrowRight");
  T("the right arrow moves a day", dayLabel(), tomorrow.toLocaleDateString(undefined, { dateStyle: "full" }));
  document.activeElement.click();
  const pad = (n) => String(n).padStart(2, "0");
  const tomorrowYmd = `${tomorrow.getFullYear()}-${pad(tomorrow.getMonth() + 1)}-${pad(tomorrow.getDate())}`;
  T("picking a day makes it due at its end", field.value, `${tomorrowYmd}T23:59`);
  T("and the reminder line follows", $("f-rline").querySelector(".rline-to").textContent.startsWith("Due "), true);
  T("the day reads as selected", [document.activeElement.getAttribute("aria-selected"), isOpen()], ["true", true]);
  pop.querySelector('.dp-quick[data-time="17:00"]').click();
  T("a time button changes only the time", field.value, `${tomorrowYmd}T17:00`);
  const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  pop.querySelector(".dp-done").dispatchEvent(escape);
  T("Escape closes the calendar, not the popup", [isOpen(), escape.defaultPrevented, field.value], [false, true, `${tomorrowYmd}T17:00`]);
  pressed("F4", field); await wait(100);
  T("the browser's own calendar key opens this one", isOpen(), true);
  const timeInput = pop.querySelector(".dp-time-input");
  timeInput.focus();
  timeInput.value = "";
  timeInput.dispatchEvent(new Event("input", { bubbles: true }));
  pop.querySelector(".dp-done").click();
  T("clearing only the time restores end of day", field.value, `${tomorrowYmd}T23:59`);
  calBtn.click(); await wait(100);
  pop.querySelector(".dp-clear").click();
  T("Clear empties the field and closes", [field.value, isOpen()], ["", false]);
  $("cancel-btn").click();

  return { pass, fail, lines };
}

/**
 * Open a sample floating menu from the shared module, for placement checks.
 * @param {HTMLElement} anchor What it hangs from.
 * @returns {void}
 */
function openFloatingMenuForTest(anchor) {
  const items = Array.from({ length: 6 }, (_, i) => ({ id: `x${i}`, label: `Entry ${i}`, icon: `<svg width="14" height="14"></svg>` }));
  floatingMenu.openFloatingMenu(anchor, items, () => {});
}
