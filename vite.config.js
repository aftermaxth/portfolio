import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import sitePlugin from "./tools/vite-plugin-site.mjs";
import posterPlugin from "./tools/vite-plugin-poster.mjs";

// One HTML entry per page. The shells are copies of index.html (tools/make_pages.mjs); the site plugin renders
// each one from content/*.json by its path.
const { projects } = JSON.parse(readFileSync(resolve(import.meta.dirname, "content/projects.json"), "utf8"));
const pages = ["index.html", "about/index.html", "connect/index.html", ...projects.map((p) => `work/${p.slug}/index.html`)];

export default defineConfig({
  base: "/portfolio/",
  plugins: [sitePlugin(), posterPlugin()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 700,
    rollupOptions: { input: Object.fromEntries(pages.map((p) => [p.replace(/\/?index\.html$/, "") || "home", resolve(import.meta.dirname, p)])) },
  },
});
