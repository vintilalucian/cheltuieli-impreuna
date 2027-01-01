// Verifică, la fiecare rulare de teste (deci înainte de fiecare publicare), că lista ASSETS din sw.js
// conține exact fișierele din js/. Un fișier nou care nu e în ASSETS nu se precachează și rămâne
// servit din cache-ul HTTP al browserului (până la 10 minute vechi) — exact bug-ul care a ascuns
// buildul 2027-01-01.12 pe telefonul lui Lucian.
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const swPath = path.join(root, "sw.js");
const sw = fs.readFileSync(swPath, "utf8");

const block = sw.match(/const\s+ASSETS\s*=\s*\[([\s\S]*?)\];/);
if (!block) {
  console.error("check-assets: nu am găsit lista ASSETS în sw.js");
  process.exit(1);
}

const listed = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const listedJs = listed.filter((u) => u.startsWith("./js/")).map((u) => u.slice(2));
const onDisk = fs.readdirSync(path.join(root, "js")).filter((f) => f.endsWith(".js")).map((f) => "js/" + f);

const missing = onDisk.filter((f) => !listedJs.includes(f)).sort();
const stale = listedJs.filter((f) => !onDisk.includes(f)).sort();

// Fiecare cale din ASSETS trebuie să existe pe disc (prinde și un nume scris greșit).
const absent = listed
  .map((u) => u.replace(/^\.\//, ""))
  .filter((rel) => rel && rel !== "" && !fs.existsSync(path.join(root, rel)));

let bad = false;
if (missing.length) {
  bad = true;
  console.error("check-assets: fișiere în js/ care lipsesc din ASSETS:\n  " + missing.join("\n  "));
}
if (stale.length) {
  bad = true;
  console.error("check-assets: intrări în ASSETS care nu mai există în js/:\n  " + stale.join("\n  "));
}
if (absent.length) {
  bad = true;
  console.error("check-assets: căi din ASSETS care nu există pe disc:\n  " + absent.join("\n  "));
}
if (bad) process.exit(1);

console.log(`check-assets: ${onDisk.length} fișiere js, toate în ASSETS (${listed.length} căi verificate)`);
