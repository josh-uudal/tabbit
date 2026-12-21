/**
 * @file Browser flows for the side panel: the real popup.js mounted with
 * `?surface=panel` inside test/harness.html.
 * @module test/flows.panel
 */

import { contrastRatio } from "./contrast.js";

const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until a check passes, or give up after a while. For changes that come
 * from a ResizeObserver: it reports at the browser's next frame, which can be
 * much later than a fixed wait when the page is in the background.
 * @param {() => boolean} check The condition.
 * @param {number} [ms] How long to keep trying.
 * @returns {Promise<void>}
 */
const until = async (check, ms = 3000) => {
  for (const end = Date.now() + ms; !check() && Date.now() < end;) await wait(25);
};

/**
 * A saved tab for seeding.
 * @param {string} id Tab id.
 * @param {string} url Its address.
 * @param {string} title Its title.
 * @param {boolean} [done=false] Whether it's ticked off.
 * @returns {object} A SavedTab-shaped object.
 */
const tab = (id, url, title, done = false) => ({
  id, url, title, favIconUrl: "", previewKey: null, addedAt: Date.now(), done, note: "",
  preDoneIndex: null, lastOpenedAt: null, scrollY: 0,
});

/**
 * A group for seeding.
 * @param {string} id Group id.
 * @param {string} name Its name.
 * @param {object[]} tabs Its tabs.
 * @param {object} [extra] Fields to override.
 * @returns {object} A TabGroup-shaped object.
 */
const group = (id, name, tabs, extra = {}) => ({
  id, name, color: "red", createdAt: Date.now(), deadline: Date.now() + 3600000,
  reminderMode: "consistency", reminderCount: 0, pinned: false, archived: false, tags: [],
  followNavigation: false, repeat: "none", lastResetAt: null, lastOpenedAt: null, tabs, ...extra,
});

/**
 * Exercise the side panel and report each assertion.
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
  /** Write groups to storage and give the panel time to redraw. */
  const setGroups = async (groups) => { await chrome.storage.local.set({ groups }); await wait(350); };
  const groups = () => structuredClone(chrome._local.groups);
  const rowOf = (id) => document.querySelector(`.pn-group[data-group-id="${id}"]`);

  // --- panel mode ------------------------------------------------------------------
  T("the body says panel", document.body.dataset.surface, "panel");
  // Run with &layout=switcher too: the popup's layout choice must not reach the panel.
  T("the panel's list shows whatever the popup's layout", [$("view-list").hidden, $("view-switcher").hidden], [false, true]);
  T("seeded groups are listed", !!rowOf("g-alpha"), true);

  await setGroups([...groups(), group("g-new", "Fresh group", [])]);
  T("a change elsewhere redraws the panel", !!rowOf("g-new"), true);
  T("an empty group leaves no gap for icons", getComputedStyle(rowOf("g-new").querySelector(".pn-icons")).display, "none");

  $("new-group-btn").click();
  await wait(200);
  T("new group works in the panel", $("view-create").hidden, false);
  $("back-btn").click();
  await wait(100);
  T("back returns to the list", $("view-main").hidden, false);

  // --- A1 icon rows ------------------------------------------------------------------
  const bigTabs = Array.from({ length: 40 }, (_, i) => tab(`b${i}`, `https://site${i % 7}.org/p${i}`, `Page ${i}`, i < 3));
  await setGroups([...groups().filter((g) => g.id !== "g-new"), group("g-big", "Big group", bigTabs, { deadline: Date.now() + 7200000 })]);
  T("sections in order", [...document.querySelectorAll(".pn-sec-title")].map((h) => h.textContent), ["Deadlines", "Collections"]);
  const doneFold = (id) => document.querySelector(`.pn-done[data-group-id="${id}"]`);
  T("done starts folded in icons", [rowOf("g-alpha").querySelectorAll(".pn-icon").length,
    doneFold("g-alpha").textContent, doneFold("g-alpha").getAttribute("aria-expanded")], [1, "Done (1)", "false"]);
  doneFold("g-alpha").click();
  T("expanding one group leaves the others folded", doneFold("g-big").getAttribute("aria-expanded"), "false");
  T("done tab is faded", rowOf("g-alpha").querySelector('[data-tab-id="t2"]').classList.contains("is-done"), true);
  T("next tab is ringed", rowOf("g-alpha").querySelector('[data-tab-id="t1"]').classList.contains("is-next"), true);
  T("icons are named by title and site", rowOf("g-alpha").querySelector(".pn-icon").getAttribute("aria-label"), "Chapter one, example.com");
  T("the clock is painted from the deadline", rowOf("g-alpha").querySelector(".pn-clock").dataset.depAs, "clock");
  T("a collection gets a visit clock", rowOf("g-beta").querySelector(".pn-clock").dataset.visitAs, "clock");
  T("count reads done/total", rowOf("g-alpha").querySelector(".pn-count").textContent, "1/2");

  // --- hover details line ---------------------------------------------------------
  const hoverBox = $("panel-hover");
  const hoverText = () => [...hoverBox.querySelectorAll(".ph-hint, .ph-title, .ph-tag, .ph-meta")].map((el) => el.textContent);
  // The second line ends in a relative time, which depends on when the test runs.
  const hoverHead = () => hoverText().map((x) => x.split(" · ")[0]);
  const over = (el) => el.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
  T("the hover line shows in the panel", getComputedStyle(hoverBox).display, "flex");
  T("it starts with a hint", hoverText(), ["Hover for details · drag a tab or group to act on it"]);
  const lineHeight = hoverBox.offsetHeight;
  const listTop = $("groups").getBoundingClientRect().top;
  over(rowOf("g-alpha").querySelector('[data-tab-id="t1"]'));
  T("hovering an icon shows its title, state and site", hoverHead(), ["Chapter one", "Next", "example.com"]);
  T("and when it was saved or last active, as in the popup", /· (Saved|Last active) /.test(hoverText()[2]), true);
  T("tabs carry no native tooltip, the line replaces it",
    [...document.querySelectorAll("#groups .pn-icon, #groups .pt-title")].filter((el) => el.title).length, 0);
  over(rowOf("g-alpha").querySelector('[data-tab-id="t2"]'));
  T("a done tab says so", hoverText().includes("Done"), true);
  doneFold("g-alpha").click();
  over(rowOf("g-alpha").querySelector(".pn-name"));
  T("hovering a group's name shows the group", hoverHead(), ["Reading list", "1/2 done"]);
  T("and when it's due", /· Due in /.test(hoverText()[1]), true);
  over(rowOf("g-alpha").querySelector(".pn-icons"));
  T("the gap between icons keeps what's shown", hoverHead(), ["Reading list", "1/2 done"]);
  const long = "A very long page title ".repeat(12);
  await setGroups(groups().map((g) => g.id === "g-big"
    ? { ...g, tabs: g.tabs.map((t) => (t.id === "b5" ? { ...t, title: long } : t)) } : g));
  over(rowOf("g-big").querySelector('[data-tab-id="b5"]'));
  const titleEl = hoverBox.querySelector(".ph-title");
  T("a long title is cut short on one line",
    [titleEl.textContent === long, titleEl.scrollWidth > titleEl.clientWidth, getComputedStyle(titleEl).textOverflow], [true, true, "ellipsis"]);
  T("the hover line never changes height", hoverBox.offsetHeight, lineHeight);
  T("and the list below doesn't move", $("groups").getBoundingClientRect().top, listTop);
  $("groups").dispatchEvent(new PointerEvent("pointerleave"));
  T("leaving the list goes back to the hint", hoverText(), ["Hover for details · drag a tab or group to act on it"]);

  /** Distinct icon rows in a group, counting the +N button. */
  const rowsOfIcons = (row) => new Set([...row.querySelectorAll(".pn-icons > .pn-icon, .pn-icons > .pn-more")].map((el) => el.offsetTop)).size;
  const perRow = (row) => {
    const tops = [...row.querySelectorAll(".pn-icons > .pn-icon")].map((el) => el.offsetTop);
    return tops.filter((t) => t === tops[0]).length;
  };
  T("a long group stops at two rows", rowsOfIcons(rowOf("g-big")), 2);
  T("the overflow button says how many more",
    rowOf("g-big").querySelector(".pn-more").textContent.trim(),
    `+${37 - rowOf("g-big").querySelectorAll(".pn-icons > .pn-icon").length}`);
  const wideRow = perRow(rowOf("g-big"));
  $("surface").style.width = "220px";
  await until(() => perRow(rowOf("g-big")) < wideRow && rowsOfIcons(rowOf("g-big")) === 2);
  T("a narrower panel fits fewer per row", perRow(rowOf("g-big")) < wideRow, true);
  T("and still stops at two rows", rowsOfIcons(rowOf("g-big")), 2);
  $("surface").style.width = "340px";
  await until(() => perRow(rowOf("g-big")) === wideRow);

  const tabsBefore = chrome._tabs.length;
  rowOf("g-alpha").querySelector('[data-tab-id="t1"]').click();
  await wait(200);
  T("clicking an icon opens the tab", chrome._tabs.length > tabsBefore && chrome._tabs.some((t) => t.url === "https://example.com/one"), true);
  T("the clicked icon is marked as opened", rowOf("g-alpha").querySelector('[data-tab-id="t1"]').classList.contains("is-opened"), true);
  T("only that icon", document.querySelectorAll("#groups .is-opened").length, 1);
  await wait(1500);
  T("the mark clears after a moment", document.querySelectorAll("#groups .is-opened").length, 0);
  const fading = rowOf("g-alpha").querySelector('[data-tab-id="t1"]');
  T("and fades out rather than switching off",
    [fading.classList.contains("is-fading"), getComputedStyle(fading).transitionDuration.split(",")[0].trim()], [true, "0.6s"]);
  await wait(700);
  T("the fade finishes", document.querySelectorAll("#groups .is-fading").length, 0);
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));

  window.close = () => { window.__closed = true; };
  rowOf("g-alpha").querySelector(".pn-name").click();
  await wait(100);
  T("a group name opens its page", chrome._log.some((l) => l.msg?.type === "OPEN_GROUP_MODAL" && l.msg.groupId === "g-alpha"), true);
  T("opening a group does not close the panel", window.__closed ?? false, false);

  // The + checks the page you're on when you reach the group.
  const add = () => rowOf("g-beta").querySelector(".pn-add");
  rowOf("g-beta").dispatchEvent(new Event("pointerenter"));
  await wait(100);
  T("+ is enabled on a saveable page", add().getAttribute("aria-disabled"), "false");
  add().click();
  await wait(200);
  T("+ reads the panel's own window", chrome._log.some((l) => l.api === "tabs.query" && l.q?.active && l.q.currentWindow === true), true);
  T("+ added the page", groups().find((g) => g.id === "g-beta").tabs.length, 1);
  // A double click's second click lands after the first one's write.
  const plus = add();
  plus.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
  await wait(40);
  plus.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
  await wait(300);
  T("double-clicking + adds the page once", groups().find((g) => g.id === "g-beta").tabs.length, 2);
  add().click();
  await wait(300);
  T("a later single click adds it again", groups().find((g) => g.id === "g-beta").tabs.length, 3);
  const settingsTab = chrome._tabs.find((t) => t.url.startsWith("chrome://"));
  chrome._tabs.forEach((t) => { t.active = t === settingsTab; });
  rowOf("g-beta").dispatchEvent(new Event("pointerenter"));
  await wait(100);
  T("+ says it can't save this page, and stays focusable",
    [add().getAttribute("aria-disabled"), add().getAttribute("aria-label"), add().disabled],
    ["true", "Add the page you're on to Shipping: this page can't be saved", false]);
  add().click();
  await wait(200);
  T("clicking it then adds nothing", groups().find((g) => g.id === "g-beta").tabs.length, 3);
  await setGroups(groups().map((g) => g.id === "g-alpha" ? { ...g, name: "Reading list, again" } : g));
  T("a redraw keeps it marked", add().getAttribute("aria-disabled"), "true");
  await setGroups(groups().map((g) => g.id === "g-alpha" ? { ...g, name: "Reading list" } : g));
  chrome._tabs.forEach((t, i) => { t.active = i === 0; });

  // --- overflow dropdown ------------------------------------------------------------
  const more = () => rowOf("g-big").querySelector(".pn-more");
  const drop = () => document.querySelector('.pn-drop[data-group-id="g-big"]');
  const hiddenCount = Number(more().dataset.hidden);
  const after = () => rowOf("g-big").nextElementSibling;
  const afterTop = after().getBoundingClientRect().top;
  more().click();
  await wait(50);
  T("the dropdown opens", !!drop(), true);
  T("it holds every hidden tab", drop()?.querySelectorAll(".pn-icon").length, hiddenCount);
  T("the button says it's open", more().getAttribute("aria-expanded"), "true");
  T("it lays over the list, nothing below moves", after().getBoundingClientRect().top, afterTop);
  T("its icons open tabs like the others", drop()?.querySelector(".pn-icon").dataset.tabId, `b${40 - hiddenCount}`);
  const dropIcons = () => [...drop().querySelectorAll(".pn-icon")];
  dropIcons()[0].focus();
  dropIcons()[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  T("arrow keys move between its icons", document.activeElement === dropIcons()[1], true);
  dropIcons()[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(20);
  T("Esc closes it", drop(), null);
  T("and focus goes back to the button", document.activeElement === more(), true);
  more().click(); await wait(20);
  more().click(); await wait(20);
  T("a second click closes it", drop(), null);
  more().click(); await wait(20);
  document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  await wait(20);
  T("a click elsewhere closes it", drop(), null);

  // A redraw from elsewhere keeps it open while the group still overflows.
  more().click(); await wait(20);
  await setGroups(groups().map((g) => g.id === "g-big" ? { ...g, tabs: g.tabs.slice(0, -1) } : g));
  T("still open after a change elsewhere", !!drop(), true);
  T("with one icon fewer", drop()?.querySelectorAll(".pn-icon").length, hiddenCount - 1);
  await setGroups(groups().map((g) => g.id === "g-big" ? { ...g, archived: true } : g));
  T("gone once its group is archived", drop(), null);
  await setGroups(groups().map((g) => g.id === "g-big" ? { ...g, archived: false } : g));

  // --- A2 tree and the layout toggle -------------------------------------------
  const view = $("view-btn");
  const viewPop = $("panel-view-pop");
  const picked = () => [...viewPop.querySelectorAll('[aria-checked="true"]')].map((b) => b.querySelector("b").textContent);
  T("the View menu starts closed", getComputedStyle(viewPop).display, "none");
  view.click();
  T("it opens with the panel's own choices", [getComputedStyle(viewPop).display, getComputedStyle($("view-pop")).display, picked()],
    ["block", "none", ["Icons", "By deadline"]]);
  const popBox = viewPop.getBoundingClientRect();
  T("inside the panel", popBox.left >= 0 && popBox.right <= $("surface").getBoundingClientRect().right, true);
  viewPop.querySelector('[data-panel-sort="automatic"]').focus();
  viewPop.querySelector('[data-panel-sort="automatic"]').click();
  T("picking closes it and gives focus back", [viewPop.hidden, document.activeElement === view], [true, true]);
  document.querySelector('[data-panel-layout="tree"]').click();
  await wait(250);
  const tg = (id) => document.querySelector(`.pt-group[data-group-id="${id}"]`);
  const tabRows = () => document.querySelectorAll(".pt-tab");
  T("the tree shows", !!tg("g-alpha"), true);
  T("the choice is saved", chrome._local.settings.panelLayout, "tree");
  T("groups start closed", tabRows().length, 0);
  tg("g-alpha").querySelector(".pt-toggle").click();
  await wait(250);
  T("opening a tree group lists unfinished tabs", tabRows().length, 1);
  doneFold("g-alpha").click();
  T("the tree can reveal completed tabs", tabRows().length, 2);
  T("and remembers it", chrome._local.settings.panelOpenIds, ["g-alpha"]);
  const trunk = (row) => getComputedStyle(row, "::after").content !== "none";
  T("the tree line runs on past every tab but the last", [...tabRows()].map(trunk), [true, false]);
  T("its line says it's open", tg("g-alpha").querySelector(".pt-toggle").getAttribute("aria-expanded"), "true");
  const doneTitle = document.querySelector('.pt-tab[data-tab-id="t2"] .pt-title');
  T("a done tab is struck through", getComputedStyle(doneTitle).textDecorationLine, "line-through");
  T("the next tab says so", document.querySelector('.pt-tab[data-tab-id="t1"]').classList.contains("is-next"), true);

  tg("g-big").querySelector(".pt-toggle").click();
  await wait(250);
  const bigCount = groups().find((g) => g.id === "g-big").tabs.filter((t) => !t.done).length;
  const bigRows = () => document.querySelectorAll('.pt-tab[data-group-id="g-big"]');
  T("a long group shows six, then more", [bigRows().length, document.querySelector('.pt-more[data-group-id="g-big"]')?.textContent],
    [6, `+ ${bigCount - 6} more`]);
  document.querySelector('.pt-more[data-group-id="g-big"]').click();
  await wait(50);
  T("more lists the rest in place", bigRows().length, bigCount);

  document.querySelector('.pt-tab[data-tab-id="t1"] .pt-done').click();
  await wait(300);
  T("done from the tree", groups().find((g) => g.id === "g-alpha").tabs.find((t) => t.id === "t1").done, true);
  document.querySelector('.pt-tab[data-tab-id="t1"] .pt-done').click();
  await wait(300);
  document.querySelector('.pt-tab[data-tab-id="t2"] .pt-remove').click();
  await wait(300);
  T("remove from the tree", groups().find((g) => g.id === "g-alpha").tabs.map((t) => t.id), ["t1"]);
  const tabsNow = chrome._tabs.length;
  document.querySelector('.pt-tab[data-tab-id="t1"] .pt-open').click();
  await wait(200);
  T("open from the tree", chrome._tabs.length > tabsNow, true);
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));

  document.querySelector(".pt-collapse").click();
  await wait(250);
  T("collapse all", [chrome._local.settings.panelOpenIds, tabRows().length], [[], 0]);

  document.querySelector('[data-panel-layout="icons"]').click();
  await wait(250);
  T("back to icons", [!!rowOf("g-alpha"), chrome._local.settings.panelLayout], [true, "icons"]);

  // --- search ---------------------------------------------------------------------------
  const search = $("panel-search");
  T("search shows in the panel", getComputedStyle(search).display !== "none", true);
  const type = async (text) => {
    search.value = text;
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await wait(80);
  };
  await type("page 0");
  T("search includes folded done tabs", !!rowOf("g-big").querySelector('[data-tab-id="b0"]'), true);
  await type("");
  T("clearing search restores the fold", doneFold("g-big").getAttribute("aria-expanded"), "false");
  await type("page 3");
  T("search keeps matching groups only", [...document.querySelectorAll(".pn-group")].map((r) => r.dataset.groupId), ["g-big"]);
  T("and only the matching tabs", rowOf("g-big").querySelectorAll(".pn-icon").length, 10); // Page 3, 30–38 (39 was removed above)
  const bigBefore = groups().find((g) => g.id === "g-big").tabs.length;
  rowOf("g-big").querySelector(".pn-icon").click();
  await wait(250);
  T("opening a found tab keeps the rest of its group", groups().find((g) => g.id === "g-big").tabs.length, bigBefore);
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));
  T("the query survives a redraw", [search.value, document.querySelectorAll(".pn-group").length], ["page 3", 1]);
  await type("page 4");
  T("a search doesn't ring a later tab as next", rowOf("g-big").querySelector('[data-tab-id="b4"]').classList.contains("is-next"), false);
  await type("zzzz");
  T("no match says so", document.querySelector(".pn-nomatch")?.textContent, "No tabs match");
  search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await wait(80);
  T("Esc clears the search", [search.value, !!rowOf("g-alpha")], ["", true]);
  search.blur();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }));
  T("Ctrl K focuses search", document.activeElement === search, true);
  T("the focused search box shows a ring", getComputedStyle(search.closest(".panel-search")).boxShadow !== "none", true);
  document.querySelector('[data-panel-layout="tree"]').click();
  await wait(250);
  await type("chapter");
  T("in the tree, matches show open", [...document.querySelectorAll(".pt-tab")].map((r) => r.dataset.tabId), ["t1"]);
  T("without changing what's saved open", chrome._local.settings.panelOpenIds, []);
  document.querySelector('.pt-group[data-group-id="g-alpha"] .pt-toggle').click();
  await wait(250);
  T("closing a match during a search hides its tabs", [document.querySelectorAll(".pt-tab").length,
    document.querySelector('.pt-group[data-group-id="g-alpha"] .pt-toggle').getAttribute("aria-expanded")], [0, "false"]);
  T("and saves nothing", chrome._local.settings.panelOpenIds, []);
  document.querySelector('.pt-group[data-group-id="g-alpha"] .pt-toggle').click();
  await wait(250);
  document.querySelector(".pt-collapse").click();
  await wait(250);
  T("collapse all works during a search", document.querySelectorAll(".pt-tab").length, 0);
  await type("chapter");
  T("a new search opens the matches again", document.querySelectorAll(".pt-tab").length, 1);
  await type("");
  document.querySelector('[data-panel-layout="icons"]').click();
  await wait(250);

  const live = groups().filter((g) => !g.archived);
  T("footer counts groups and tabs", document.querySelector(".pn-foot-count")?.textContent,
    `${live.length} groups · ${live.reduce((n, g) => n + g.tabs.length, 0)} tabs`);

  // --- acting on a group that changed since the last redraw ------------------------
  // The service worker writes groups while the panel stays open (a followed
  // tab's scroll and address). Write straight into the store, as a write that
  // lands between two redraws would, then act from the panel.
  const sneak = (mutate) => {
    const g = chrome._local.groups.find((x) => x.id === "g-alpha");
    mutate(g);
  };
  sneak((g) => g.tabs.push(tab("t9", "https://example.com/nine", "Written meanwhile")));
  rowOf("g-alpha").querySelector('[data-tab-id="t1"]').click();
  await wait(300);
  T("opening a tab keeps what was saved meanwhile", groups().find((g) => g.id === "g-alpha").tabs.some((t) => t.id === "t9"), true);
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));
  sneak((g) => { g.name = "Renamed meanwhile"; });
  document.querySelector('[data-panel-layout="tree"]').click();
  await wait(250);
  document.querySelector(`.pt-group[data-group-id="g-alpha"] .pt-toggle`).click();
  await wait(250);
  sneak((g) => { g.tags = ["meanwhile"]; });
  document.querySelector('.pt-tab[data-tab-id="t1"] .pt-done').click();
  await wait(300);
  T("ticking a tab off keeps what was saved meanwhile", groups().find((g) => g.id === "g-alpha").tags, ["meanwhile"]);
  document.querySelector('[data-panel-layout="icons"]').click();
  await wait(250);

  // --- redraws: only when something shown changed, and focus survives them --------
  const icon = rowOf("g-alpha").querySelector('[data-tab-id="t1"]');
  icon.focus();
  await setGroups(groups().map((g) => g.id === "g-alpha"
    ? { ...g, tabs: g.tabs.map((t) => t.id === "t1" ? { ...t, scrollY: 900 } : t) } : g));
  T("a scroll-only write doesn't redraw the panel", document.activeElement === icon && icon.isConnected, true);
  await setGroups(groups().map((g) => g.id === "g-beta" ? { ...g, name: "Shipping, renamed" } : g));
  T("a real change redraws", rowOf("g-beta").querySelector(".pn-name").textContent, "Shipping, renamed");
  T("and focus stays on the same tab", [document.activeElement?.classList.contains("pn-icon"), document.activeElement?.dataset.tabId], [true, "t1"]);

  document.querySelector('[data-panel-layout="tree"]').click();
  await wait(250);
  const toggleOf = (id) => document.querySelector(`.pt-group[data-group-id="${id}"] .pt-toggle`);
  toggleOf("g-beta").focus();
  toggleOf("g-beta").click();
  await wait(250);
  T("opening a tree group by keyboard keeps focus on it", document.activeElement === toggleOf("g-beta"), true);
  await setGroups(groups().filter((g) => g.id !== "g-beta"));
  toggleOf("g-alpha").click();
  await wait(250);
  T("saving open groups forgets deleted ones", chrome._local.settings.panelOpenIds.includes("g-beta"), false);
  if (toggleOf("g-alpha").getAttribute("aria-expanded") !== "true") { toggleOf("g-alpha").click(); await wait(250); }
  const treeTitle = document.querySelector('.pt-tab[data-tab-id="t1"] .pt-title');
  treeTitle.click();
  await wait(200);
  const treeRow = () => document.querySelector('.pt-tab[data-tab-id="t1"]');
  T("a tree tab is marked opened, through the redraw", treeRow().classList.contains("is-opened"), true);
  T("it says Opened in place of its site", [getComputedStyle(treeRow().querySelector(".pt-opened")).display !== "none", getComputedStyle(treeRow().querySelector(".pt-next, .pt-host")).display], [true, "none"]);
  // A click leaves focus behind, but only keyboard focus may hold a row's highlight and buttons.
  await until(() => !document.querySelector("#groups :is(.is-opened, .is-fading)"));
  const css = (el) => getComputedStyle(el);
  const focusAs = (el, focusVisible) => { el.blur(); el.focus({ focusVisible }); };
  const rowTitle = () => treeRow().querySelector(".pt-title");
  const rowState = () => [css(treeRow()).boxShadow !== "none", css(treeRow().querySelector(".pt-acts")).opacity];
  focusAs(rowTitle(), false);
  T("a clicked tree tab doesn't stay highlighted", rowState(), [false, "0"]);
  $("groups").dispatchEvent(new PointerEvent("pointerleave"));
  T("nor does the details line keep describing it", !!document.querySelector("#panel-hover .ph-hint"), true);
  const token = (name) => css(document.documentElement).getPropertyValue(name);
  T("quiet text reads on a highlighted row", contrastRatio(token("--text-tertiary"), token("--row-hover")) >= 4.5, true);
  const treeAdd = () => css(document.querySelector('.pt-group[data-group-id="g-alpha"] .pn-add'));
  focusAs(toggleOf("g-alpha"), false);
  T("a clicked tree group puts its + away", [treeAdd().opacity, treeAdd().width], ["0", "0px"]);
  // Chromium matches :focus-visible only while the window itself has focus.
  if (document.hasFocus()) {
    focusAs(toggleOf("g-alpha"), true);
    T("keyboard focus on a tree group shows its +", [treeAdd().opacity, treeAdd().width], ["1", "20px"]);
    focusAs(rowTitle(), true);
    T("keyboard focus highlights a tab and shows its buttons", rowState(), [true, "1"]);
    rowTitle().blur();
  } else lines.push("skip keyboard focus in the tree: click the page while it runs to test it");
  toggleOf("g-alpha").blur();
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));
  document.querySelector('[data-panel-layout="icons"]').click();
  await wait(250);

  // --- menus: every group action, and a tab menu on right-click ------------------
  const menuEl = () => document.querySelector(".gm-menu");
  const menuLabels = () => [...(menuEl()?.querySelectorAll(".menu-item") ?? [])].map((b) => b.textContent.trim());
  const closeMenu = async () => { document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait(50); };
  const rightClick = (el) => el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: 40, clientY: 60 }));
  const ALL = ["Add this tab", "Pin", "Follow navigation", "Archive", "Open group page", "Delete group"];
  const menuBtn = rowOf("g-alpha").querySelector(".pn-menu-btn");
  const alphaName = groups().find((g) => g.id === "g-alpha").name;
  T("every group has a ⋯ button", [!!menuBtn, menuBtn?.getAttribute("aria-label")], [true, `More actions for ${alphaName}`]);
  menuBtn.click(); await wait(50);
  T("it opens the full action menu", menuLabels(), ALL);
  T("inside the panel", menuEl().getBoundingClientRect().right <= innerWidth, true);
  await closeMenu();
  rightClick(rowOf("g-alpha").querySelector(".pn-name")); await wait(50);
  T("right-clicking a group's name opens the same menu", menuLabels(), ALL);
  await closeMenu();
  const t1Done = () => groups().find((g) => g.id === "g-alpha").tabs.find((t) => t.id === "t1").done;
  const wasDone = t1Done();
  rightClick(rowOf("g-alpha").querySelector('[data-tab-id="t1"]')); await wait(50);
  T("right-clicking a tab icon opens the tab menu", menuLabels(), ["Open", wasDone ? "Mark not done" : "Mark done", "Remove from group"]);
  menuEl().querySelector('[data-action="done"]').click(); await wait(400);
  T("Mark done flips it", t1Done(), !wasDone);
  T("the toast sits under the list, covering none of it",
    $("p-toast").getBoundingClientRect().top >= document.querySelector(".app").getBoundingClientRect().bottom - 1, true);
  T("along the bottom edge", Math.round($("p-toast").getBoundingClientRect().bottom), innerHeight);
  T("with an Undo", $("p-toast").querySelector(".toast-msg")?.textContent, wasDone ? "Marked not done" : "Marked done");
  $("p-toast").querySelector(".toast-action").click(); await wait(400);
  T("Undo flips it back", t1Done(), wasDone);
  T("the popup's own archived section stays hidden in the panel", $("archived-section").hidden, true);

  rowOf("g-alpha").querySelector(".pn-menu-btn").click(); await wait(50);
  menuEl().querySelector('[data-action="archive"]').click(); await wait(400);
  T("Archive in the menu archives it", groups().find((g) => g.id === "g-alpha").archived, true);
  const archHead = () => document.querySelector(".pn-arch-head");
  T("it moves under Archived", [archHead()?.querySelector(".pn-sec-title").textContent, archHead()?.querySelector(".pn-sec-count").textContent], ["Archived", "1"]);
  T("which starts folded", [archHead().getAttribute("aria-expanded"), rowOf("g-alpha")], ["false", null]);
  archHead().click(); await wait(100);
  T("unfolded, it's drawn as a panel row", rowOf("g-alpha")?.classList.contains("is-archived"), true);
  rowOf("g-alpha").querySelector(".pn-menu-btn").click(); await wait(50);
  T("and its menu offers Restore, not Pin", menuLabels(), ["Add this tab", "Follow navigation", "Restore", "Open group page", "Delete group"]);
  menuEl().querySelector('[data-action="restore"]').click(); await wait(400);
  T("Restore brings it back", [groups().find((g) => g.id === "g-alpha").archived, rowOf("g-alpha")?.classList.contains("is-archived")], [false, false]);

  // A menu left open while the panel redraws does what it said, not the opposite.
  const pinnedNow = () => groups().find((g) => g.id === "g-alpha").pinned;
  await setGroups(groups().map((g) => (g.id === "g-alpha" ? { ...g, pinned: false } : g)));
  rowOf("g-alpha").querySelector(".pn-menu-btn").focus();
  rowOf("g-alpha").querySelector(".pn-menu-btn").click(); await wait(50);
  T("the menu offers Pin", menuLabels().includes("Pin"), true);
  await setGroups(groups().map((g) => (g.id === "g-alpha" ? { ...g, pinned: true } : g)));
  T("it stays open through a redraw", !!menuEl(), true);
  menuEl().querySelector('[data-action="pin"]').click(); await wait(400);
  T("picking Pin after it was pinned elsewhere leaves it pinned", pinnedNow(), true);

  // A pinned group says so after its name, in both layouts.
  const pinAfter = (sel) => {
    const el = document.querySelector(`#groups [data-group-id="g-alpha"] ${sel}`)?.nextElementSibling;
    return el?.classList.contains("pn-pin") ? el.getAttribute("aria-label") : null;
  };
  T("a pinned group has a pin after its name", pinAfter(".pn-name"), "Pinned");
  document.querySelector('[data-panel-layout="tree"]').click(); await wait(100);
  T("and in the tree", pinAfter(".pt-name"), "Pinned");
  document.querySelector('[data-panel-layout="icons"]').click(); await wait(100);
  await setGroups(groups().map((g) => (g.id === "g-alpha" ? { ...g, pinned: false } : g)));
  T("unpinned, the pin goes away", [!!rowOf("g-alpha"), pinAfter(".pn-name")], [true, null]);

  rowOf("g-alpha").querySelector(".pn-menu-btn").focus();
  rowOf("g-alpha").querySelector(".pn-menu-btn").click(); await wait(50);
  await chrome.storage.local.set({ groups: groups().map((g) => (g.id === "g-alpha" ? { ...g, tags: [...g.tags, "redraw"] } : g)) });
  await wait(350);
  menuEl().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  T("Esc after a redraw puts focus back on the group's new ⋯ button",
    document.activeElement === rowOf("g-alpha").querySelector(".pn-menu-btn"), true);
  await setGroups(groups().map((g) => (g.id === "g-alpha" ? { ...g, tags: g.tags.filter((t) => t !== "redraw") } : g)));

  // The menu key / Shift+F10 opens a menu on the focused element itself.
  const t1Icon = rowOf("g-alpha").querySelector('[data-tab-id="t1"]');
  t1Icon.focus();
  t1Icon.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 0, clientX: 30, clientY: 40 }));
  await wait(50);
  T("a keyboard-opened menu hangs from the element", t1Icon.getAttribute("aria-expanded"), "true");
  menuEl().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  T("and Esc gives focus back to it", document.activeElement === rowOf("g-alpha").querySelector('[data-tab-id="t1"]'), true);

  document.querySelector('[data-panel-layout="tree"]').click(); await wait(250);
  const treeMenu = document.querySelector('.pt-group[data-group-id="g-alpha"] .pn-menu-btn');
  T("tree lines have the ⋯ button too", !!treeMenu, true);
  treeMenu.click(); await wait(50);
  T("with the same menu", menuLabels(), ALL);
  await closeMenu();
  document.querySelector('[data-panel-layout="icons"]').click(); await wait(250);

  // Add this tab from a menu works on the group as stored, not as last drawn:
  // the panel doesn't redraw for a followed tab's scroll position.
  const t1Scroll = () => groups().find((g) => g.id === "g-alpha").tabs.find((t) => t.id === "t1").scrollY;
  const tabIdsBeforeAdd = groups().find((g) => g.id === "g-alpha").tabs.map((t) => t.id);
  await chrome.storage.local.set({ groups: groups().map((g) => g.id === "g-alpha"
    ? { ...g, tabs: g.tabs.map((t) => (t.id === "t1" ? { ...t, scrollY: 777 } : t)) } : g) });
  await wait(350);
  rowOf("g-alpha").querySelector(".pn-menu-btn").click(); await wait(50);
  menuEl().querySelector('[data-action="add"]').click(); await wait(500);
  T("Add this tab from the menu keeps changes made since the last redraw", t1Scroll(), 777);
  await setGroups(groups().map((g) => g.id === "g-alpha"
    ? { ...g, tabs: g.tabs.filter((t) => tabIdsBeforeAdd.includes(t.id)) } : g));

  // --- drag a tab or a group onto the drop bar --------------------------------------
  const dropBar = $("p-drop");
  const zoneEl = (z) => dropBar.querySelector(`[data-zone="${z}"]`);
  const zoneState = () => ["done", "archive", "delete"].filter((z) => !zoneEl(z).hidden).map((z) => zoneEl(z).textContent.trim());
  const start = (el, dt) => el.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
  const end = (el, dt) => el.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: dt }));
  const dropOnZone = async (el, z) => {
    const dt = new DataTransfer();
    start(el, dt);
    zoneEl(z).dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: dt }));
    zoneEl(z).dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    end(el, dt);
    await wait(400);
  };
  const toastMsg = () => $("p-toast").querySelector(".toast-msg")?.textContent;
  const undoToast = async () => { $("p-toast").querySelector(".toast-action").click(); await wait(400); };
  const opened = () => chrome._tabs.filter((t) => t.id >= 1000).length;
  const alpha = () => groups().find((g) => g.id === "g-alpha");
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));
  const alphaIcon = () => rowOf("g-alpha").querySelector('[data-tab-id="t1"]');
  const groupName = () => rowOf("g-alpha").querySelector(".pn-name");
  T("tab icons and group names can be dragged", [alphaIcon().draggable, groupName().draggable], [true, true]);
  T("the bar is hidden at rest", dropBar.hidden, true);
  const alphaTabsBefore = alpha().tabs.map((t) => `${t.id}:${t.done}`);
  const dtTab = new DataTransfer();
  start(alphaIcon(), dtTab);
  T("dragging a tab shows the bar with only what a tab can do", [dropBar.hidden, zoneState()],
    [false, [alpha().tabs[0].done ? "Not done" : "Done", "Delete"]]);
  const barRect = dropBar.getBoundingClientRect();
  T("the bar fills the panel's bottom edge", [barRect.left, barRect.right, barRect.bottom], [0, innerWidth, innerHeight]);
  T("with targets at least 44px tall", zoneEl("done").getBoundingClientRect().height >= 44, true);
  T("and covers none of the list", document.querySelector(".app").getBoundingClientRect().bottom <= barRect.top, true);
  T("a copy of the tab is picked up", document.querySelectorAll(".pn-lift .pn-icon").length, 1);
  T("the bar doesn't animate in the panel", getComputedStyle(dropBar).animationName, "none");
  T("starting a drag opens nothing", opened(), 0);
  end(alphaIcon(), dtTab);
  T("letting go elsewhere hides it", [dropBar.hidden, document.querySelector(".pn-lift")], [true, null]);
  alphaIcon().dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: new DataTransfer(), clientY: innerHeight - 10 }));
  T("grabbed at the bottom, the bar opens at the top instead", dropBar.getBoundingClientRect().top, 0);
  await chrome.storage.local.set({ groups: groups().map((g) => g.id === "g-alpha" ? { ...g, name: "Renamed mid-drag" } : g) });
  const heldIcon = alphaIcon();
  await wait(350);
  T("a change elsewhere doesn't redraw under the drag", heldIcon.isConnected, true);
  end(heldIcon, dtTab);
  await wait(350);
  T("but does once it ends", groupName().textContent, "Renamed mid-drag");
  await setGroups(groups().map((g) => g.id === "g-alpha" ? { ...g, name: alphaName } : g));
  await wait(300);
  T("and changes nothing", alpha().tabs.map((t) => `${t.id}:${t.done}`), alphaTabsBefore);
  alphaIcon().click(); await wait(300);
  T("a plain click still opens the tab", opened(), 1);
  await chrome.tabs.remove(chrome._tabs.filter((t) => t.id >= 1000).map((t) => t.id));

  const wasDoneT1 = alpha().tabs.find((t) => t.id === "t1").done;
  await dropOnZone(alphaIcon(), "done");
  T("dropping a tab on Done flips it", alpha().tabs.find((t) => t.id === "t1").done, !wasDoneT1);
  await undoToast();
  await dropOnZone(alphaIcon(), "delete");
  T("dropping a tab on Delete removes it", alpha().tabs.some((t) => t.id === "t1"), false);
  T("with an Undo", toastMsg(), "Tab removed");
  await undoToast();
  T("Undo brings it back", alpha().tabs.some((t) => t.id === "t1"), true);

  const dtGroup = new DataTransfer();
  start(groupName(), dtGroup);
  T("dragging a group offers Archive instead of Done", zoneState(), ["Archive", "Delete"]);
  end(groupName(), dtGroup);
  await dropOnZone(groupName(), "archive");
  T("dropping a group on Archive archives it", alpha().archived, true);
  T("with an Undo", toastMsg(), `Archived "${alpha().name}"`);
  if (archHead().getAttribute("aria-expanded") !== "true") { archHead().click(); await wait(100); }
  const dtArch = new DataTransfer();
  start(groupName(), dtArch);
  T("an archived group's Archive area says Restore", zoneState(), ["Restore", "Delete"]);
  end(groupName(), dtArch);
  await dropOnZone(groupName(), "archive");
  T("dropping it there restores it", alpha().archived, false);
  const orderBefore = groups().map((g) => g.id);
  await dropOnZone(groupName(), "delete");
  T("dropping a group on Delete deletes it", groups().some((g) => g.id === "g-alpha"), false);
  T("with an Undo", toastMsg()?.startsWith("Deleted"), true);
  await undoToast();
  T("Undo puts it back in place", groups().map((g) => g.id), orderBefore);

  document.querySelector('[data-panel-layout="tree"]').click(); await wait(250);
  const treeToggle = document.querySelector('.pt-group[data-group-id="g-alpha"] .pt-toggle');
  if (treeToggle.getAttribute("aria-expanded") !== "true") { treeToggle.click(); await wait(250); }
  const treeTabEl = document.querySelector('.pt-tab[data-tab-id="t1"]');
  T("tree tabs and group lines can be dragged too",
    [treeTabEl?.draggable, document.querySelector('.pt-group[data-group-id="g-alpha"] .pt-toggle').draggable], [true, true]);
  const dtTree = new DataTransfer();
  start(treeTabEl, dtTree);
  T("a tree tab drags as a tab", zoneEl("archive").hidden, true);
  end(treeTabEl, dtTree);
  document.querySelector('[data-panel-layout="icons"]').click(); await wait(250);

  // A group the background sweep archives while the panel is open is announced.
  if (!$("p-toast").hidden) $("p-toast").querySelector(".toast-close").click();
  await wait(300);
  const beforeSweep = structuredClone(groups());
  await setGroups(groups().map((g) => g.id === "g-alpha" ? { ...g, archived: true, archivedAt: Date.now(), archiveUnseen: true } : g));
  await wait(300);
  T("an auto-archived group is announced", toastMsg(), `Finished, so archived: "${alpha().name}"`);
  $("p-toast").querySelector(".toast-action").click(); await wait(400);
  T("Restore brings it back for good", [alpha().archived, alpha().archiveUnseen, alpha().restoredAt > 0], [false, false, true]);
  // One that lands while another message is up waits for it, then shows once.
  await setGroups([...beforeSweep, group("g-gone", "Gone", [])]);
  await wait(300);
  if (!$("p-toast").hidden) $("p-toast").querySelector(".toast-close").click();
  document.querySelector('.pn-group[data-group-id="g-gone"] .pn-menu-btn').click();
  [...document.querySelectorAll(".gm-menu .menu-item")].find((b) => b.textContent.includes("Delete")).click();
  await wait(400);
  await setGroups(groups().map((g) => g.id === "g-alpha" ? { ...g, archived: true, archivedAt: Date.now(), archiveUnseen: true } : g));
  await wait(400);
  T("the archive notice doesn't replace an Undo", toastMsg(), 'Deleted "Gone"');
  $("p-toast").querySelector(".toast-close").click(); await wait(300);
  T("and shows once that closes", [$("p-toast").hidden, toastMsg()], [false, `Finished, so archived: "${alpha().name}"`]);
  await setGroups(groups().map((g) => g.id === "g-beta" ? { ...g, lastOpenedAt: 1 } : g)); // a change while it's up
  await wait(400);
  $("p-toast").querySelector(".toast-close").click(); await wait(500);
  T("and dismissing it is final", [$("p-toast").hidden, alpha().archiveUnseen], [true, false]);
  await setGroups(beforeSweep);

  const orderBtn = (value) => document.querySelector(`[data-panel-sort="${value}"]`);
  const chooseOrder = async (value) => { orderBtn(value).click(); await wait(300); };
  const ids = () => [...document.querySelectorAll("#groups :is(.pn-group, .pt-group):not(.is-archived)")].map((el) => el.dataset.groupId);
  const autoIds = ids();
  T("automatic by default", orderBtn("automatic").getAttribute("aria-checked"), "true");
  await chooseOrder("manual");
  T("manual starts from the visible order", ids(), autoIds);
  const firstName = () => document.querySelector("#groups :is(.pn-name, .pt-toggle)");
  T("no handle takes up the row", firstName().parentElement.firstElementChild === firstName(), true);
  const data = new DataTransfer();
  start(firstName(), data);
  T("a picked-up group can be archived or deleted", [dropBar.hidden, zoneState()], [false, ["Archive", "Delete"]]);
  const target = rowOf(autoIds[1]);
  const targetBox = target.getBoundingClientRect();
  const liftedHeight = rowOf(autoIds[0]).getBoundingClientRect().height;
  const overTarget = (type, el = target) => el.dispatchEvent(new DragEvent(type, {
    bubbles: true, cancelable: true, dataTransfer: data, clientY: targetBox.bottom - 1,
  }));
  // A hidden tab never advances a transition, so end it by hand.
  const settle = () => document.getAnimations().forEach((a) => a.finish());
  overTarget("dragover");
  T("the rows slide rather than jump", document.getAnimations().length > 0 || matchMedia("(prefers-reduced-motion: reduce)").matches, true);
  settle();
  T("the next group slides up to make room", Math.round(targetBox.top - target.getBoundingClientRect().top), Math.round(liftedHeight));
  T("and the space sits right below it",
    Math.abs(document.querySelector(".pn-slot").getBoundingClientRect().top - target.getBoundingClientRect().bottom) <= 1, true);
  overTarget("dragover", zoneEl("archive"));
  settle();
  T("over an action, the rows close up again", target.getBoundingClientRect().top, targetBox.top);
  overTarget("dragover");
  overTarget("drop");
  T("a drop leaves the dragged name in place until the drag ends", ids(), autoIds);
  end(firstName(), data);
  await wait(300);
  const swapped = [autoIds[1], autoIds[0], ...autoIds.slice(2)];
  T("dragging a name changes only the panel order", [ids(), groups().map(g => g.id)], [swapped, beforeSweep.map(g => g.id)]);
  T("and puts everything away", [dropBar.hidden, document.querySelector(".pn-lift, .pn-slot, .is-lifted, .is-sorting")], [true, null]);
  await chooseOrder("automatic");
  T("automatic restores sorting", ids(), autoIds);
  await chooseOrder("manual");
  document.querySelector('[data-panel-layout="tree"]').click(); await wait(300);
  T("tree remembers manual order after switching back", ids(), swapped);
  firstName().focus();
  firstName().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));
  await wait(300);
  T("keyboard reorder persists and keeps focus", [ids(), chrome._local.settings.panelOrder, document.activeElement.closest("[data-group-id]")?.dataset.groupId],
    [autoIds, autoIds, swapped[0]]);
  const menuActions = () => [...document.querySelectorAll(".gm-menu .menu-item")].map((b) => b.dataset.action);
  document.querySelector(`.pt-group[data-group-id="${autoIds[0]}"] .pn-menu-btn`).click();
  T("the first group's menu only moves it down", [menuActions().includes("move-up"), menuActions()[0]], [false, "move-down"]);
  document.querySelector('.gm-menu [data-action="move-down"]').click(); await wait(300);
  T("and Move down moves it", ids(), swapped);
  // Dragging a group with its tabs open moves all of it; a cancelled drag moves nothing.
  if (firstName().getAttribute("aria-expanded") !== "true") { firstName().click(); await wait(300); }
  const block = [...document.querySelectorAll(`#groups > [data-group-id="${ids()[0]}"]`)];
  start(firstName(), data);
  T("an open tree group is picked up with its tabs", [block.length > 1, document.querySelector(".pn-lift").children.length], [true, block.length]);
  document.querySelector(".pt-group:not(.is-lifted)").dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data, clientY: innerHeight - 60 }));
  end(firstName(), data);
  await wait(300);
  T("a cancelled drag changes nothing", [ids(), document.querySelector('#groups [style*="translate"]')], [swapped, null]);
  await chooseOrder("automatic");
  document.querySelector("#groups .pn-menu-btn").click();
  T("sorted by deadline, there is nothing to move", menuActions().some((a) => a.startsWith("move-")), false);
  document.querySelector(".gm-menu .menu-item").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));

  // Handing the toolbar button back to the popup closes the open panel, which
  // the button can no longer toggle.
  window.__closed = false;
  await chrome.storage.local.set({ settings: { ...chrome._local.settings, panelLayout: "icons" } });
  await wait(50);
  T("other settings changes leave the panel open", window.__closed, false);
  await chrome.storage.local.set({ settings: { ...chrome._local.settings, toolbarAction: "sidepanel" } });
  await wait(50);
  T("switching to the side panel leaves it open", window.__closed, false);
  await chrome.storage.local.set({ settings: { ...chrome._local.settings, toolbarAction: "popup" } });
  await wait(50);
  T("switching to the popup closes the panel", window.__closed, true);

  return { pass, fail, lines };
}
