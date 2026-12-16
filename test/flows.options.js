/**
 * @file Browser flows for the options page: the real options.js mounted with
 * `?surface=options` inside test/harness.html.
 * @module test/flows.options
 */

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Exercise the options page and report each assertion.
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
  const radio = (v) => document.querySelector(`[data-toolbar="${v}"]`);
  const key = (el, k) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));

  // --- toolbar button -------------------------------------------------------------------
  T("the toolbar card shows where there's a side panel", document.getElementById("opt-toolbar-card").hidden, false);
  const desc = document.querySelector("#opt-toolbar-card .opt-row-desc").textContent;
  T("it names the shortcut the browser actually has", [desc.includes("Ctrl+Shift+Y"), desc.includes("Alt+Shift+K")], [true, false]);
  T("only the chosen option is in the tab order", [radio("popup").tabIndex, radio("sidepanel").tabIndex], [0, -1]);

  radio("popup").focus();
  key(radio("popup"), "ArrowRight");
  await wait(100);
  T("an arrow key moves to the next option and picks it",
    [document.activeElement === radio("sidepanel"), radio("sidepanel").getAttribute("aria-checked"), chrome._local.settings.toolbarAction],
    [true, "true", "sidepanel"]);
  T("and the tab order follows", [radio("popup").tabIndex, radio("sidepanel").tabIndex], [-1, 0]);
  key(radio("sidepanel"), "ArrowRight");
  await wait(100);
  T("arrows wrap around", [document.activeElement === radio("popup"), chrome._local.settings.toolbarAction], [true, "popup"]);
  key(radio("popup"), "ArrowLeft");
  await wait(100);
  T("left goes the other way", chrome._local.settings.toolbarAction, "sidepanel");
  radio("popup").click();
  await wait(100);
  T("a click still picks", [radio("popup").getAttribute("aria-checked"), chrome._local.settings.toolbarAction], ["true", "popup"]);

  // --- theme ----------------------------------------------------------------------------
  const theme = (v) => document.querySelector(`[data-theme-choice="${v}"]`);
  const look = () => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor, localStorage.getItem("tabbit-theme")];
  const initial = chrome._local.settings.theme ?? "dark";
  T("the saved theme is selected at startup", [theme(initial).getAttribute("aria-checked"), ...look()],
    ["true", initial, initial === "light" ? "rgb(250, 247, 240)" : "rgb(11, 10, 8)", initial]);
  theme("light").click();
  await wait(100);
  T("light repaints the page and is kept for the next one", [chrome._local.settings.theme, ...look()], ["light", "light", "rgb(250, 247, 240)", "light"]);
  key(theme("light"), "ArrowLeft");
  await wait(100);
  T("and back with the keyboard", [chrome._local.settings.theme, ...look()], ["dark", "dark", "rgb(11, 10, 8)", "dark"]);
  await chrome.storage.local.set({ settings: { ...chrome._local.settings, theme: "light" } });
  await wait(100);
  T("an external change updates selection and tab order",
    ["dark", "light"].map((v) => [theme(v).getAttribute("aria-checked"), theme(v).tabIndex]),
    [["false", -1], ["true", 0]]);

  return { pass, fail, lines };
}
