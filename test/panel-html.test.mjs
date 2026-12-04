// The side panel page is a copy of the popup page that says it is the panel.
// Brave and older Chromium builds don't always load a side_panel.default_path
// with a query string, so the panel gets its own file. This keeps the two from
// drifting apart: regenerate with `node scripts/sync-panel-html.mjs`.
import { readFile } from "node:fs/promises";

const root = new URL("../popup/", import.meta.url);
const popup = await readFile(new URL("popup.html", root), "utf8");
let panel = "";
try { panel = await readFile(new URL("panel.html", root), "utf8"); } catch { /* missing */ }

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`${ok ? "ok  " : "FAIL"} ${name}`); };

check("popup/panel.html exists", panel.length > 0);
check("its body says it is the panel", panel.includes('<body data-surface="panel">'));
check("otherwise it matches popup.html (run node scripts/sync-panel-html.mjs)",
  panel === popup.replace("<body>", '<body data-surface="panel">'));

const manifest = JSON.parse(await readFile(new URL("../manifest.json", import.meta.url), "utf8"));
check("the manifest points the side panel at it", manifest.side_panel?.default_path === "popup/panel.html");

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
