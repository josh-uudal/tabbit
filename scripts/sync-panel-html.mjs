// Regenerate popup/panel.html from popup/popup.html. The side panel loads its
// own file (Brave doesn't always honour a query string in side_panel's path);
// the only difference is the body attribute that tells popup.js it is the panel.
// test/panel-html.test.mjs fails when the two drift apart.
import { readFile, writeFile } from "node:fs/promises";

const dir = new URL("../popup/", import.meta.url);
const popup = await readFile(new URL("popup.html", dir), "utf8");
if (!popup.includes("<body>")) throw new Error("popup.html has no plain <body> tag to mark");
await writeFile(new URL("panel.html", dir), popup.replace("<body>", '<body data-surface="panel">'));
console.log("wrote popup/panel.html");
