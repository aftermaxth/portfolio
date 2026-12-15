// Copies the shell (index.html) to every page route, so Vite builds one HTML file per page:
// about/, connect/ and work/<slug>/ for each project in content/projects.json. Run after adding a project.
//   node tools/make_pages.mjs
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const shell = readFileSync(resolve(root, "index.html"), "utf8");
const { projects } = JSON.parse(readFileSync(resolve(root, "content/projects.json"), "utf8"));
const routes = ["about", "connect", ...projects.map((p) => `work/${p.slug}`)];
for (const r of routes) {
  mkdirSync(resolve(root, r), { recursive: true });
  writeFileSync(resolve(root, r, "index.html"), shell);
}
console.log(`shell copied to ${routes.length} routes: ${routes.join(", ")}`);
