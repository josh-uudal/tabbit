// Side panel helpers: icon overflow, search, and the toolbar button wiring.
const { iconsPerRow, iconOverflow, filterGroups, hasSidePanel, applyToolbarAction, registerPanelMenu, PANEL_MENU_ID, openFromShortcut } = await import("../lib/sidepanel.js");

let pass = 0, fail = 0;
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n       got  ${JSON.stringify(got)}\n       want ${JSON.stringify(want)}`}`);
};

// --- how many icons fit -------------------------------------------------------
check("316px row fits 16 icons", iconsPerRow(316), 16); // floor((316+4)/(16+4))
check("never zero per row", iconsPerRow(5), 1);
check("a width that isn't a number still gives one", iconsPerRow(NaN), 1);

// --- overflow ---------------------------------------------------------------------
check("two full rows: no overflow", iconOverflow(30, 15), { visible: 30, hidden: 0 });
check("one more: the button takes a slot", iconOverflow(31, 15), { visible: 29, hidden: 2 });
check("one row allowed", iconOverflow(20, 15, 1), { visible: 14, hidden: 6 });
check("no tabs", iconOverflow(0, 15), { visible: 0, hidden: 0 });
check("a button two slots wide", iconOverflow(31, 15, 2, 2), { visible: 28, hidden: 3 });
check("still all visible when they fit", iconOverflow(30, 15, 2, 2), { visible: 30, hidden: 0 });

// --- search -------------------------------------------------------------------------
const G = [
  { name: "Bio", tabs: [{ title: "Calvin cycle", url: "https://k.org/c" }, { title: "Lab", url: "https://w.org/lab" }] },
  { name: "Trip", tabs: [{ title: "Flights", url: "https://g.com/f" }] },
];
check("blank query keeps all", filterGroups(G, "  "), G);
check("title match keeps only that tab", filterGroups(G, "calvin").map((g) => [g.name, g.tabs.length]), [["Bio", 1]]);
check("url match", filterGroups(G, "g.com").map((g) => g.name), ["Trip"]);
check("group name match keeps every tab", filterGroups(G, "bio")[0].tabs.length, 2);
check("no match drops every group", filterGroups(G, "zzz"), []);
check("does not mutate", G[0].tabs.length, 2);

// --- toolbar button -------------------------------------------------------------------
check("no sidePanel → false", hasSidePanel({}), false);
check("Chrome 114-115 (no sidePanel.open) → false", hasSidePanel({ sidePanel: { setPanelBehavior() {} } }), false);
const calls = [];
const api = {
  action: { setPopup: (o) => calls.push(["popup", o.popup]) },
  sidePanel: { setPanelBehavior: (o) => calls.push(["behavior", o.openPanelOnActionClick]), open: async () => {} },
};
check("sidePanel present → true", hasSidePanel(api), true);
await applyToolbarAction(api, "sidepanel");
await applyToolbarAction(api, "popup");
check("toolbar wiring", calls, [["popup", ""], ["behavior", true], ["popup", "popup/popup.html"], ["behavior", false]]);
await applyToolbarAction({ action: api.action }, "sidepanel");
check("no-op without sidePanel", calls.length, 4);

// --- right-click menu on the toolbar icon -----------------------------------------
const menu = [];
const menuApi = { ...api, contextMenus: {
  removeAll: async () => { menu.push("removeAll"); },
  create: (o) => { menu.push([o.id, o.title, o.contexts]); },
} };
await registerPanelMenu(menuApi);
check("menu: cleared, then one item on the icon", menu, ["removeAll", [PANEL_MENU_ID, "Open side panel", ["action"]]]);
const none = [];
await registerPanelMenu({ contextMenus: { removeAll: async () => none.push(1), create: () => none.push(2) } });
check("menu: nothing where there's no side panel", none, []);

// --- the keyboard shortcut ------------------------------------------------------------
const opened = [];
openFromShortcut({ ...api, sidePanel: { ...api.sidePanel, open: async (o) => opened.push(["panel", o.windowId]) } }, 7);
openFromShortcut({ action: { openPopup: async () => opened.push(["popup"]) } }, 7); // Opera GX: no side panel
openFromShortcut({ ...api, sidePanel: { ...api.sidePanel, open: async () => opened.push("x") } }, undefined);
check("shortcut: side panel where there is one, else the popup; nothing without a window", opened, [["panel", 7], ["popup"]]);
check("shortcut: no openPopup either is fine", (openFromShortcut({ action: {} }, 7), true), true);

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
