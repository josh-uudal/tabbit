/**
 * @file Browser flows for the popup, run against the real popup.js inside
 * test/harness.html. These cover what `node --check` and the node tests cannot:
 * markup, styling and event wiring actually meeting each other in a page.
 * @module test/flows.popup
 */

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
  T("seeded groups render", document.querySelectorAll("#groups > *").length, 2);

  // --- reminder stepper (replaces the native number input) --------------------
  $("save-window-btn").click();
  await wait(200);
  T("create view opens", $("view-create").hidden, false);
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
  $("save-window-btn").click();
  await wait(200);
  T("save-window preselects every open tab", document.querySelectorAll("#f-tabs input:checked").length, 6);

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
  document.querySelectorAll("#f-mode .toggle-opt")[2].click();

  // A selection the user never assembled has to be confirmed before it closes
  // five tabs, so the first click arms the button rather than saving.
  $("create-btn").click();
  await wait(150);
  T("first click on a preselected window arms", $("create-btn").classList.contains("is-armed"), true);
  T("and saves nothing yet", chrome._log.filter((e) => e.api === "tabs.remove").length, 0);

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

  T("both layouts offer the same group actions, in the same order", listActions, swActions);
  T("and that set is the full one", listActions,
    ["Add current tab to this group", "Pin", "Archive group", "Open all tabs", "Expand view"]);

  // --- the list card's actions are quiet until you reach for them -------------
  document.querySelector(".view-opt[data-layout='list']").click();
  await wait(300);
  const card = document.querySelector("#groups .group");
  const tray = card.querySelector(".group-actions");
  T("actions are hidden at rest", getComputedStyle(tray).opacity, "0");
  T("and cannot be clicked while hidden", getComputedStyle(tray).pointerEvents, "none");
  T("they reserve their width while hidden, so revealing shifts nothing",
    tray.getBoundingClientRect().width > 0, true);
  T("the caret stays outside the tray — it is not hover furniture",
    !!card.querySelector(".group-right > .caret"), true);

  // :hover needs a real pointer and :focus-within needs a focused window, and a
  // headless run has neither — so the reveal is checked as a rule rather than
  // simulated. The resting half above is the half that can silently go wrong.
  const revealRule = [...document.styleSheets].flatMap((s) => {
    try { return [...s.cssRules]; } catch { return []; }
  }).find((r) => r.selectorText && r.selectorText.includes(".group:focus-within .group-actions"));
  T("a reveal rule exists for hover and focus", !!revealRule, true);
  T("it covers hover too", !!revealRule && revealRule.selectorText.includes(".group:hover"), true);
  T("it turns them on", revealRule && revealRule.style.opacity, "1");
  T("and makes them clickable again", revealRule && revealRule.style.pointerEvents, "auto");

  // --- no deadline means nothing to remind about ------------------------------
  chrome._log.length = 0;
  $("save-window-btn").click();
  await wait(200);
  $("f-name").value = "No deadline";
  $("create-btn").click();
  await wait(120);
  $("create-btn").click();
  await wait(400);
  T("a group without a deadline schedules no reminders",
    chrome._log.some((e) => e.api === "runtime.sendMessage" && e.msg.type === "SCHEDULE_REMINDERS"), false);

  return { pass, fail, lines };
}
