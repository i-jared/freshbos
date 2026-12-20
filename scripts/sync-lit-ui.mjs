// Run from a workspace containing sibling acc, crm and erp checkouts.
// Each app must also build on its own in Docker. Check by default, pass --write to sync.
import { copyFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const shared = [
  "src/client/lit/Settings.tsx",
  "src/client/lit/system.css",
  "src/client/components/LitSeal.tsx",
  ...["atkinson-hyperlegible-next", "source-serif-4"].flatMap((name) => [
    `public/fonts/${name}.woff2`,
    `public/fonts/${name}-LICENSE.txt`,
  ]),
];
const workspace = ["src/client/styles/workspace.css", "src/client/views/AccountSettings.tsx"];

function sync(from, to, files) {
  for (const file of files) {
    const source = resolve(root, from, file);
    const target = resolve(root, to, file);
    if (process.argv.includes("--write")) copyFileSync(source, target);
    if (!readFileSync(source).equals(readFileSync(target))) {
      console.error(`${to}/${file} differs from ${from}/${file}`);
      process.exitCode = 1;
    }
  }
}
sync("acc", "crm", shared);
sync("acc", "erp", shared);
sync("crm", "erp", workspace);
