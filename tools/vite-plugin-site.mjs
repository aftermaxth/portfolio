// Vite plugin: renders the page as static HTML from content/*.json and
// discovers assets by folder, so adding a file and rebuilding is all it takes.
//   models/<slug>.glb            -> that project gets a pinned 3D viewer
//   models/<slug>--<label>.glb   -> several models for one project (viewer tabs)
//   images/<slug>/*              -> that project gets a gallery (video needs a same-named poster image)
// Pages: index.html (home), about/, connect/ and work/<slug>/ share one shell; the shell path picks the renderer.
// Layout per project page: model -> viewer, images only -> videos or photos, neither -> text-only.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve, extname, basename, join } from "node:path";

const IMG = /\.(webp|png|jpe?g|avif)$/i;
const VID = /\.(mp4|webm)$/i;
const USLI_SLUG = "nasa-student-launch";

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Visible prose: escaped, then typographic quotes and a no-break space between a number and its unit. Applied at
// render time only, so content/*.json stays verbatim and tools/verify_content.mjs keeps checking the real strings.
const txt = (s) => esc(s)
  .replace(/(\w)'(?=\w)/g, "$1\u2019").replace(/(\w)'(?=[\s.,;:)]|$)/g, "$1\u2019")
  .replace(/&quot;([^&]+?)&quot;/g, "\u201c$1\u201d")
  .replace(/(\d) (?=(?:in|ft|s|min|hr|mL|g|psi)\b)/g, "$1\u00a0");
// Spoken only: what a link opening a new tab will do.
const NEW_TAB = '<span class="visually-hidden"> (opens in a new tab)</span>';
const titleCase = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Attribution line: plain text, or {label, title, titleUrl, author, authorUrl, license, licenseUrl, changes}.
const creditHTML = (c) => {
  if (typeof c === "string") return esc(c);
  const a = (href, text, rel = "") => `<a class="link" href="${esc(href)}"${rel ? ` rel="${rel}"` : ""}>${esc(text)}</a>`;
  return `${esc(c.label)}: ${a(c.titleUrl, c.title)} by ${a(c.authorUrl, c.author)}, ${a(c.licenseUrl, c.license, "license")}, ${esc(c.changes)}`;
};

function imageSize(buf, name) {
  const ext = extname(name).toLowerCase();
  if (ext === ".png") return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  if (ext === ".webp") {
    const kind = buf.toString("ascii", 12, 16);
    if (kind === "VP8X") return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (kind === "VP8 ") return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") { const b = buf.readUInt32LE(21); return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 }; }
  }
  if (ext === ".jpg" || ext === ".jpeg") {
    let i = 2;
    while (i < buf.length) {
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return { width: 0, height: 0 };
}

export default function sitePlugin() {
  let root = process.cwd();
  let base = "/";
  const read = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
  const url = (rel) => `${base}${rel}`.replace(/\/{2,}/g, "/");

  function scan(mediaMeta) {
    const models = {};
    const media = {};
    const mdir = resolve(root, "models");
    if (existsSync(mdir)) {
      for (const f of readdirSync(mdir).filter((f) => f.endsWith(".glb")).sort()) {
        const [slug, label] = basename(f, ".glb").split("--");
        const id = label || "model";
        const m = (mediaMeta[slug]?.models || {})[id] || {};
        (models[slug] ||= []).push({ id, label: m.label || titleCase(id), alt: m.alt || "", url: url(`models/${f}`), ...(m.frame ? { frame: m.frame } : {}) });
      }
    }
    const idir = resolve(root, "images");
    if (existsSync(idir)) {
      for (const slug of readdirSync(idir, { withFileTypes: true }).filter((d) => d.isDirectory() && !["hero", "covers", "about"].includes(d.name)).map((d) => d.name)) {
        const dir = join(idir, slug);
        const files = readdirSync(dir).sort();
        const videos = files.filter((f) => VID.test(f));
        const videoBases = new Set(videos.map((v) => basename(v, extname(v))));
        const items = [];
        for (const f of files) {
          const meta = mediaMeta[slug]?.files?.[f] || {};
          const buf = readFileSync(join(dir, f));
          if (VID.test(f)) {
            const poster = files.find((p) => IMG.test(p) && basename(p, extname(p)) === basename(f, extname(f)));
            const pp = poster ? imageSize(readFileSync(join(dir, poster)), poster) : { width: 0, height: 0 };
            items.push({ type: "video", file: f, src: url(`images/${slug}/${f}`), poster: poster ? url(`images/${slug}/${poster}`) : "", width: meta.width || pp.width, height: meta.height || pp.height, alt: meta.alt || "", caption: meta.caption || "" });
          } else if (IMG.test(f) && !videoBases.has(basename(f, extname(f)))) {
            const s = imageSize(buf, f);
            items.push({ type: "image", file: f, src: url(`images/${slug}/${f}`), width: s.width, height: s.height, alt: meta.alt || "", caption: meta.caption || "" });
          }
        }
        const order = mediaMeta[slug]?.order || [];
        items.sort((a, b) => (order.indexOf(a.file) + 1 || 99) - (order.indexOf(b.file) + 1 || 99) || a.file.localeCompare(b.file));
        if (items.length) media[slug] = items;
      }
    }
    return { models, media };
  }

  const figure = (m, allowWide = true) => {
    const wide = allowWide && m.width / m.height >= 1.4 ? " figure--wide" : "";
    const cap = m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : "";
    const dims = m.width ? ` width="${m.width}" height="${m.height}"` : "";
    const inner = m.type === "video"
      ? `<video src="${m.src}"${m.poster ? ` poster="${m.poster}"` : ""}${dims} controls muted loop playsinline preload="none" aria-label="${esc(m.alt)}"></video>`
      : `<img src="${m.src}"${dims} alt="${esc(m.alt)}" loading="lazy" decoding="async">`;
    return `<figure class="figure${wide}"><div class="figure__frame">${inner}</div>${cap}</figure>`;
  };

  // USLI schematic (images/nasa-student-launch/usli-schematic.svg, the team's labeled side view), inlined so it
  // uses the site tokens: every hex in it becomes var(--token, hex), presentation attributes become style
  // properties (CSS variables do not work in attributes), the <style> rules are scoped to this SVG, and the
  // title and desc ids get unique names. The drawing itself is not changed.
  const SCHEMATIC_TOKENS = { "#111317": "--color-surface", "#a0a6ad": "--color-ink-muted", "#f2f1ee": "--color-ink", "#23272d": "--color-rule", "#ff8100": "--color-accent" };
  function schematicSVG(raw) {
    const tok = (hex) => {
      const t = SCHEMATIC_TOKENS[hex.toLowerCase()];
      if (!t) throw new Error(`usli-schematic.svg: no token for ${hex}`);
      return `var(${t}, ${hex})`;
    };
    const s = raw.replace(/<\?xml[^>]*\?>/, "").trim()
      .replace('aria-labelledby="t d"', 'aria-labelledby="usli-schematic-title usli-schematic-desc"')
      .replace('id="t"', 'id="usli-schematic-title"').replace('id="d"', 'id="usli-schematic-desc"')
      .replace(/<style>([\s\S]*?)<\/style>/, (_, css) => `<style>${css
        .replace(/(^|\})([^{}]+)\{/g, (m, end, sel) => `${end}${sel.split(",").map((x) => `.usli-schematic ${x.trim()}`).join(",")}{`)
        .replace(/#[0-9a-f]{6}\b/gi, tok)}</style>`)
      .replace(/<(\w+)([^<>]*?)(\/?)>/g, (m, tag, attrs, close) => {
        const style = [];
        const rest = attrs.replace(/\s(fill|stroke)="(#[0-9a-fA-F]{6})"/g, (_, k, hex) => { style.push(`${k}:${tok(hex)}`); return ""; });
        return style.length ? `<${tag}${rest} style="${style.join(";")}"${close}>` : m;
      })
      .replace("<svg ", '<svg class="usli-schematic" focusable="false" ');
    if (/#[0-9a-f]{6}\b/i.test(s.replace(/var\(--[\w-]+, #[0-9a-f]{6}\)/gi, ""))) throw new Error("usli-schematic.svg: a hex color was not tokenized");
    return s;
  }
  // The schematic's side labels as a definition list, top to bottom. Shown under the drawing when the drawing is
  // too narrow for its labels to stay at 12 px or more; otherwise visually hidden (still read by screen readers).
  function schematicLegend(raw) {
    const items = [...raw.matchAll(/<text class="t1( ta)?"[^>]*\by="([\d.]+)"[^>]*>([^<]+)<\/text><text class="t2"[^>]*>([^<]+)<\/text>/g)]
      .map(([, accent, y, k, v]) => ({ y: +y, k, v, accent: !!accent })).sort((a, b) => a.y - b.y);
    const overall = raw.match(/<text class="t2" transform[^>]*>([^<]+)<\/text>/)?.[1];
    const cap = raw.match(/<text class="cap"[^>]*>([^<]+)<\/text>/)?.[1];
    const row = (k, v, accent) => `<div class="usli__legend-row"><dt${accent ? ' class="usli__legend-accent"' : ""}>${esc(k)}</dt><dd>${esc(v)}</dd></div>`;
    // A details element: open (and its summary hidden) when the drawing carries its own labels; on a phone-width
    // drawing, projects.js closes it so the list does not push the summary text down the page.
    return `<details class="usli__parts" open data-usli-parts><summary class="usli__parts-sum"><span>Parts list</span><span aria-hidden="true" class="usli__parts-glyph">+</span></summary><dl class="usli__legend">${items.map((i) => row(i.k, i.v, i.accent)).join("")}${overall ? row("LENGTH", overall) : ""}</dl>${cap ? `<p class="usli__legend-cap">${esc(cap)}</p>` : ""}</details>`;
  }

  // USLI recovery sequence player, under the drawing (left column on wide screens; after the toggle on a phone). Without JS, without
  // WebGL, or with reduced motion until Play is pressed, the first still frame (the pad) shows. projects.js loads the WebGL
  // chunk (usli-scene.js) only when the write-up opens. Nothing autoplays.
  // The step list for screen readers is built from content/usli-flight.json.
  function usliPlayerHTML(f, stills) {
    const ev = Object.fromEntries(f.events.map((e) => [e.id, e]));
    const chute = Object.fromEntries(f.parachutes.map((c) => [c.id, c]));
    const cord = Object.fromEntries(f.shockCords.map((c) => [c.id, c]));
    const pins = f.separations.map((s) => s.shearPins);
    const sep = ev["main-and-payload-separation"];
    const steps = [
      `On the pad: the ${f.vehicle.lengthIn} in rocket, ${f.vehicle.diameterIn} in in diameter, stands on the sheet. The drogue is packed in the forward 17 in of the booster, the main in the main bay, and the payload parachute is folded and held by its release device.`,
      `Motor burn: the ${f.vehicle.motor.name} fires from liftoff at ${ev.liftoff.t} s to burnout at ${f.vehicle.motor.burnoutS} s.`,
      `Coast to apogee: ${ev.apogee.altFt} ft at ${ev.apogee.t} s.`,
      `Apogee: the primary drogue charge (${ev["drogue-charge-primary"].chargeG} g) fires at ${ev["drogue-charge-primary"].t} s and the backup (${ev["drogue-charge-backup"].chargeG} g) at ${ev["drogue-charge-backup"].t} s. ${pins[0]} shear pins break, the booster separates, and the ${chute.drogue.diameterIn} in drogue is pulled out and opens on its ${cord["drogue-forward"].lengthFt} ft and ${cord["drogue-aft"].lengthFt} ft cords.`,
      `Drogue descent to ${sep.altFt} ft.`,
      `${sep.altFt} ft at ${sep.t} s: the main charge (${sep.chargeG} g, backup ${sep.backupChargeG} g) fires at the forward avionics bulkhead. ${pins[1]} shear pins break, the nosecone and payload tube separate, the ${chute.main.diameterIn} in main is pulled out on its ${cord.main.lengthFt} ft Kevlar cord and opens, and the payload and nosecone fall free, tethered together. The drogue stays attached between the middle body and the booster.`,
      `${ev["payload-parachute-release"].altFt} ft at ${ev["payload-parachute-release"].t} s: the ${chute.payload.diameterIn} in payload parachute is released and opens on its ${cord["payload-to-parachute"].lengthFt} ft cord, with the nosecone ${cord["payload-to-nosecone"].lengthFt} ft below the payload.`,
      `Landing on the sheet: the payload and nosecone land first at ${ev["payload-landing"].t} s (${ev["payload-landing"].speedFtS} ft/s); the middle body and booster land under the main at ${ev["main-booster-landing"].t} s (${ev["main-booster-landing"].speedFtS} ft/s).`,
    ];
    // Only the first frame (the pad) shows until Play: same box and crop as the canvas, no caption.
    const first = stills.find((m) => /^scene-1-/.test(m.file)) || stills[0];
    const poster = first ? `<img class="usli__poster" src="${first.src}" width="${first.width}" height="${first.height}" alt="${esc(first.alt)}" loading="lazy" decoding="async">` : "";
    return `<section class="usli__player" data-usli data-more data-state="still" aria-labelledby="usli-player-title">
        <h4 class="label usli__player-title" id="usli-player-title">Recovery sequence</h4>
        <div class="usli__stage">
          <div class="usli__canvas-wrap" data-usli-canvas><p class="usli__tag" data-usli-tag aria-hidden="true"></p></div>
          ${poster}
        </div>
        <div class="usli__bar" data-usli-controls hidden>
          <button type="button" class="usli__button" data-usli-toggle aria-pressed="false">Play</button>
          <button type="button" class="usli__button" data-usli-restart>Restart</button>
          <p class="usli__readout" aria-hidden="true"><span data-r-time>T+ 0.0 s</span><span data-r-alt>Altitude 0 ft</span><span data-r-phase>On the pad</span></p>
        </div>
        <p class="usli__note">Illustrative, path not to scale. Based on the team’s OpenRocket simulation of the PDR design.</p>
        <div class="visually-hidden" id="usli-sequence" data-usli-sequence>
          <h5>Launch and recovery sequence, from the team’s OpenRocket simulation (draft PDR values)</h5>
          <ol>${steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
          <p>The path is not to scale. Shock cords and parachute lines are drawn at ${f.scene.cordScale} of their real length; the tube, fin and canopy diameters at ${f.stylization.diameterScale} times real.</p>
        </div>
      </section>`;
  }


  // ---------------------------------------------------------------------------------------------------------
  // Pages. One shell (index.html, copied to about/, connect/ and work/<slug>/) and one renderer per page kind.
  // The kind comes from the shell's path, so adding a project only needs its work/<slug>/index.html copy.
  // ---------------------------------------------------------------------------------------------------------
  const arrow = '<span class="arrow" aria-hidden="true">→</span>';
  const ext = (r) => (r.external ? ' target="_blank" rel="noopener"' : "");
  const href = (h) => (/^(https?:|mailto:|#)/.test(h) ? h : url(h));

  // The image a project shows on the work index: images/covers/<slug>.webp, else media.json's "cover", else the
  // first gallery image or video poster.
  function coverOf(p, assets, mediaMeta) {
    const own = resolve(root, "images/covers", `${p.slug}.webp`);
    if (existsSync(own)) { const s = imageSize(readFileSync(own), own); return { src: url(`images/covers/${p.slug}.webp`), ...s, alt: "" }; }
    const items = assets.media[p.slug] || [];
    const want = mediaMeta[p.slug]?.cover;
    const m = (want && items.find((x) => x.file === want || basename(x.file, extname(x.file)) === basename(want, extname(want)))) || items.find((x) => !/^scene-/.test(x.file));
    if (!m) return null;
    if (m.type === "video") return m.poster ? { src: m.poster, width: m.width, height: m.height, alt: "" } : null;
    return { src: m.src, width: m.width, height: m.height, alt: "" };
  }
  const img = (c, cls, sizes = "") => `<img class="${cls}" src="${c.src}" width="${c.width}" height="${c.height}" alt="${esc(c.alt || "")}" loading="lazy" decoding="async"${sizes}>`;
  const metaLine = (p) => [p.role, p.timeline].filter(Boolean).map(txt).join('<span class="dot" aria-hidden="true"> · </span>');

  function header(site, page) {
    const isHome = page.kind === "home";
    const link = (n) => {
      const h = n.href.startsWith("#") ? (isHome ? n.href : url(n.href)) : url(n.href);
      const current = n.page === page.kind || (n.page === "home" && page.kind === "project");
      return `<li><a class="nav__link" href="${h}"${current ? ' aria-current="page"' : ""}>${esc(n.label)}</a></li>`;
    };
    return `<a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="container site-header__inner">
      <a class="site-header__name" href="${url("")}">${esc(site.name)}</a>
      <nav aria-label="Primary"><ul class="nav">${site.nav.map(link).join("")}<li><a class="nav__link nav__link--resume" href="${url(site.resume.href)}" target="_blank" rel="noopener">${esc(site.resume.label)} <span aria-hidden="true">↗</span>${NEW_TAB}</a></li></ul></nav>
    </div>
  </header>`;
  }

  function footer(site) {
    const c = site.connect;
    const links = [c.email, ...c.rows].map((r) => `<li><a class="link" href="${href(r.href)}"${ext(r)}>${esc(r.label)}${r.external ? ` <span aria-hidden="true">↗</span>${NEW_TAB}` : ""}</a></li>`).join("");
    return `<footer class="site-footer">
    <div class="container site-footer__inner">
      <ul class="site-footer__links">${links}</ul>
      <p>${esc(site.footer.left)}</p>
      
    </div>
  </footer>`;
  }

  // ---------- Home ----------
  function homeHTML(site, projects, assets, mediaMeta) {
    const h = site.hero;
    const btn = (b) => `<a class="button ${b.primary ? "button--primary" : "button--ghost"}" href="${href(b.href)}"${b.external ? ' target="_blank" rel="noopener"' : ""}>${esc(b.label)} <span class="button__glyph" aria-hidden="true">${b.glyph}</span>${b.external ? NEW_TAB : ""}</a>`;
    const featured = projects.find((p) => p.slug === site.work.featured) || projects[0];
    const rest = projects.filter((p) => p !== featured);
    const caseUrl = (p) => url(`work/${p.slug}/`);
    const chips = (list, n) => (list.length ? `<ul class="chips" aria-label="Numbers">${list.slice(0, n).map((x) => `<li>${txt(x)}</li>`).join("")}</ul>` : "");

    const fc = coverOf(featured, assets, mediaMeta);
    const feature = `<article class="feature container grid">
        ${fc ? `<a class="feature__media" href="${caseUrl(featured)}" tabindex="-1" aria-hidden="true">${img(fc, "feature__img", ' sizes="(min-width: 900px) 46vw, 100vw"')}</a>` : ""}
        <div class="feature__body">
          <h3 class="feature__title"><a href="${caseUrl(featured)}">${esc(featured.title)}</a></h3>
          <p class="feature__lede">${txt(featured.oneLiner)}</p>
          <p class="meta">${metaLine(featured)}</p>
          ${chips(featured.numbers, 4)}
          <a class="arrow-link" href="${caseUrl(featured)}">${esc(site.work.cta)}<span class="visually-hidden">: ${esc(featured.title)}</span> ${arrow}</a>
        </div>
      </article>`;

    const row = (p) => {
      const c = coverOf(p, assets, mediaMeta);
      return `<li class="work-row${c ? "" : " work-row--text"}">
          ${c ? `<div class="work-row__media">${img(c, "work-row__img", ' sizes="(min-width: 900px) 22vw, 40vw"')}</div>` : ""}
          <div class="work-row__text">
            <h4 class="work-row__title"><a class="work-row__link" href="${caseUrl(p)}">${esc(p.title)}</a></h4>
            <p class="work-row__lede">${txt(p.oneLiner)}</p>
            <p class="meta">${metaLine(p)}</p>
          </div>
          <span class="work-row__go" aria-hidden="true">→</span>
        </li>`;
    };

    const a = site.about;
    const next = site.next.cards.map((c) => `<li class="next-card"><h3 class="next-card__title">${esc(c.title)}</h3>${c.text ? `<p class="next-card__text">${txt(c.text)}</p>` : ""}</li>`).join("");
    return `
  <main id="main">
    <section class="hero" id="top" aria-labelledby="hero-title" data-hero>
      <div class="container hero__grid">
        <h1 class="hero__title" id="hero-title" data-intro>${esc(site.name)}</h1>
        <div class="hero__copy" data-intro>
          <p class="hero__lede">${txt(h.lede)}</p>
          <div class="button-row">${h.buttons.map(btn).join("")}</div>
        </div>
        <dl class="specs" data-intro>${h.specs.map((s) => `<div class="specs__row"><dt class="label">${esc(s.label)}</dt><dd>${s.values.map((v) => `<span class="specs__line">${esc(v)}</span>`).join("")}</dd></div>`).join("")}</dl>
        <div class="hero__frame" data-hero-stage>${heroPoster(h.poster)}</div>
        <p class="hero__credit">${creditHTML(h.poster.credit)}</p>
      </div>
    </section>

    <section class="section work" id="work" aria-labelledby="work-title">
      <header class="section__head container"><h2 class="section__title" id="work-title">${txt(site.work.heading)}</h2></header>
      ${feature}
      <div class="container">
        <h3 class="work__sub label" id="more-title">${esc(site.work.moreHeading)}</h3>
        <ol class="work-list" aria-labelledby="more-title">${rest.map(row).join("")}</ol>
      </div>
    </section>

    <section class="section section--tight" id="next" aria-labelledby="next-title">
      <header class="section__head container"><h2 class="section__title section__title--sm" id="next-title">${txt(site.next.heading)}</h2></header>
      <div class="container"><ul class="next-list">${next}</ul></div>
    </section>

    <section class="section section--tight" aria-labelledby="about-teaser-title">
      <div class="container grid teaser">
        <img class="teaser__img" src="${url((a.teaserPhoto || a.portrait).src)}" ${sizeAttr((a.teaserPhoto || a.portrait).src)} alt="${esc((a.teaserPhoto || a.portrait).alt)}" loading="lazy" decoding="async">
        <div class="teaser__body">
          <h2 class="section__title section__title--sm" id="about-teaser-title">${esc(a.heading)}</h2>
          <p class="teaser__text">${txt(a.teaser)}</p>
          <a class="arrow-link" href="${url("about/")}">${esc(a.teaserLink)} ${arrow}</a>
          <div class="teaser__connect">
            <p>${txt(site.connect.lede)}</p>
            <p><a class="link" href="${site.connect.email.href}">${esc(site.connect.email.text)}</a></p>
          </div>
        </div>
      </div>
    </section>
  </main>`;
  }
  const sizeAttr = (rel) => { const s = imageSize(readFileSync(resolve(root, rel)), rel); return `width="${s.width}" height="${s.height}"`; };


  // Justified rows: the photos in a row share one height and keep their whole frame (no crop, no letterbox).
  // Each figure grows in proportion to its aspect ratio; rows hold up to three, and the last row never holds one
  // alone when it can borrow from the row before. On a phone every figure takes the full width.
  function photoRows(items, max = 3) {
    const n = items.length;
    if (!n) return "";
    const sizes = [];
    let left = n;
    while (left > 0) { const take = left <= max ? left : left === 4 ? 2 : Math.min(max, left); sizes.push(take); left -= take; }
    if (sizes.length > 1 && sizes.at(-1) === 1) { sizes[sizes.length - 2] -= 1; sizes[sizes.length - 1] = 2; }
    let i = 0;
    return `<div class="photo-rows">${sizes.map((k) => {
      const row = items.slice(i, (i += k));
      return `<div class="photo-row">${row.map((m) => {
        const ar = m.width && m.height ? (m.width / m.height).toFixed(4) : "1.3333";
        const inner = m.type === "video"
          ? `<video src="${m.src}"${m.poster ? ` poster="${m.poster}"` : ""} width="${m.width}" height="${m.height}" controls muted loop playsinline preload="${m.poster ? "none" : "metadata"}" aria-label="${esc(m.alt)}"></video>`
          : `<img src="${m.src}" width="${m.width}" height="${m.height}" alt="${esc(m.alt)}" loading="lazy" decoding="async">`;
        return `<figure class="photo-row__item${row.length === 1 ? " photo-row__item--single" : ""}" style="--ar: ${ar}"><div class="figure__frame">${inner}</div>${m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : ""}</figure>`;
      }).join("")}</div>`;
    }).join("")}</div>`;
  }

  // ---------- Project page ----------
  function projectPageHTML(p, i, projects, site, assets, meta = {}) {
    const models = assets.models[p.slug] || [];
    const scene = p.slug === USLI_SLUG && assets.flight;
    const all = assets.media[p.slug] || [];
    const stills = scene ? all.filter((m) => /^scene-/.test(m.file)) : [];
    const media = all.filter((m) => !stills.includes(m));
    const layout = scene ? "scene" : models.length ? "model" : media.length ? "gallery" : "text";
    const facts = [["Role", p.role], p.org ? ["Org", p.org] : null, p.timeline ? ["Timeline", p.timeline] : null, ["Tools", p.tools.join(", ")]]
      .filter(Boolean).map(([k, v]) => `<div class="facts__row"><dt class="label">${k}</dt><dd>${txt(v)}</dd></div>`).join("");
    const chips = p.numbers.length ? `<ul class="chips" aria-label="Numbers">${p.numbers.map((n) => `<li>${txt(n)}</li>`).join("")}</ul>` : "";

    // Lead media: up to three photos (the first large), a 3D viewer, or the demo videos.
    let lead = "";
    let gallery = media;
    if (layout === "scene" && media.length) {
      // media.json "lead" names the photos in the opening row (one row of up to four); otherwise the first three.
      const leadItems = meta.lead ? meta.lead.map((f) => media.find((m) => m.file === f)).filter(Boolean) : media.slice(0, 3);
      lead = `<div class="container case__lead">${photoRows(leadItems, 4)}</div>`;
      gallery = media.filter((m) => !leadItems.includes(m));
    } else if (layout === "model") {
      const first = media[0];
      const fallback = first ? `<img src="${first.src}" width="${first.width}" height="${first.height}" alt="${esc(first.alt)}" loading="lazy" decoding="async">` : "";
      const tabs = models.length > 1
        ? `<div class="viewer__tabs" role="group" aria-label="Choose model">${models.map((m, k) => `<button type="button" class="viewer__tab" data-model="${esc(m.id)}" aria-pressed="${k === 0}">${esc(m.label)}</button>`).join("")}</div>`
        : "";
      lead = `<div class="container"><div class="case__viewer"><div class="viewer" data-viewer data-state="idle" data-models="${esc(JSON.stringify(models))}" role="group" aria-label="Interactive 3D model, ${esc(p.title)}">
        <div class="viewer__fallback">${fallback}</div>
        <p class="viewer__status label" aria-live="polite"></p>
        <div class="viewer__ui"><p class="viewer__hint label">Drag to rotate</p>${tabs}</div></div>${meta.viewerNote ? `<p class="case__note">${txt(meta.viewerNote)}</p>` : ""}</div></div>`;
    } else if (layout === "gallery") {
      lead = `<div class="container"><div class="gallery case__videos">${media.map((m) => figure(m, false)).join("")}</div></div>`;
      gallery = [];
    }

    const sections = p.sections.map((s) => `<section class="case__sec"><h2 class="case__h">${txt(s.heading)}</h2><div class="case__prose">${s.paragraphs.map((t) => `<p>${txt(t)}</p>`).join("")}</div></section>`).join("");

    const vehicle = scene && assets.schematic
      ? `<section class="case__vehicle container" aria-labelledby="vehicle-title">
          <h2 class="case__h" id="vehicle-title">The vehicle</h2>
          <div class="usli case__usli" data-project-scene>
            <figure class="usli__schematic">${schematicSVG(assets.schematic)}${schematicLegend(assets.schematic)}</figure>
            ${usliPlayerHTML(assets.flight, stills)}
          </div>
        </section>` : "";

    // Photos: media.json "groups" splits them into titled sets (each set its own rows); anything not in a group follows.
    const groupHTML = () => {
      const used = new Set();
      const sets = (meta.groups || []).map((g) => {
        const items = g.files.map((f) => gallery.find((m) => m.file === f)).filter(Boolean);
        items.forEach((m) => used.add(m));
        return items.length ? `<div class="photo-set"><h3 class="photo-set__h">${esc(g.heading)}</h3>${photoRows(items)}</div>` : "";
      }).join("");
      const rest = gallery.filter((m) => !used.has(m));
      return sets + (rest.length ? `<div class="photo-set">${photoRows(rest)}</div>` : "");
    };
    const photos = gallery.length
      ? `<section class="case__photos container" aria-labelledby="photos-title"><h2 class="case__h" id="photos-title">${esc(meta.photosHeading || (layout === "scene" ? "From the build and launch" : "Photos and renders"))}</h2>${groupHTML()}</section>`
      : "";

    const prev = projects[(i - 1 + projects.length) % projects.length];
    const next = projects[(i + 1) % projects.length];
    const pager = `<nav class="pager container" aria-label="More projects">
        <a class="pager__link" href="${url(`work/${prev.slug}/`)}"><span class="label">Previous</span><span class="pager__title"><span aria-hidden="true">← </span>${esc(prev.title)}</span></a>
        <a class="pager__link pager__link--next" href="${url(`work/${next.slug}/`)}"><span class="label">Next</span><span class="pager__title">${esc(next.title)}<span aria-hidden="true"> →</span></span></a>
      </nav>`;

    return `
  <main id="main">
    <article class="case" data-project data-layout="${layout}">
      <header class="case__head container grid">
        <p class="case__back"><a class="back-link" href="${url("")}#work"><span aria-hidden="true">←</span>All work</a></p>
        <h1 class="case__title">${esc(p.title)}</h1>
        <p class="case__lede">${txt(p.oneLiner)}</p>
        <div class="case__facts"><dl class="facts">${facts}</dl>${chips}</div>
      </header>
      ${lead}
      <div class="case__body container">${sections}</div>
      ${vehicle}
      ${photos}
      ${pager}
    </article>
  </main>`;
  }

  // ---------- About ----------
  function aboutHTML(site) {
    const a = site.about;
    const [why, day, ...more] = a.sections;
    const sec = (s) => `<h2 class="case__h">${esc(s.heading)}</h2><div class="case__prose">${s.paragraphs.map((t) => `<p>${txt(t)}</p>`).join("")}</div>`;
    const dd = (r) => (r.chips ? `<ul class="chips">${r.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : r.items.length > 2 ? `<ul class="plain-list">${r.items.map((x) => `<li>${txt(x)}</li>`).join("")}</ul>` : r.items.map((x) => `<p>${txt(x)}</p>`).join(""));
    const h = a.headshot;
    return `
  <main id="main">
    <section class="container page-head about-intro">
      <img class="about-intro__img" src="${url(h.src)}" ${sizeAttr(h.src)} alt="${esc(h.alt)}" decoding="async" fetchpriority="high">
      <h1 class="page-head__title">${esc(a.heading)}</h1>
      <div class="about-intro__text">${sec(why)}</div>
    </section>
    <section class="container grid about-split">
      <figure class="about-split__media"><div class="figure__frame"><img src="${url(a.fieldPhoto.src)}" ${sizeAttr(a.fieldPhoto.src)} alt="${esc(a.fieldPhoto.alt)}" loading="lazy" decoding="async"></div>${a.fieldPhoto.caption ? `<figcaption>${esc(a.fieldPhoto.caption)}</figcaption>` : ""}</figure>
      <div class="about-split__text">${sec(day)}</div>
    </section>
    ${more.map((m) => `<section class="container about-text">${sec(m)}</section>`).join("")}
    <section class="container about-facts" aria-labelledby="facts-title">
      <h2 class="case__h" id="facts-title">The short version</h2>
      <dl class="rows">${a.rows.map((r) => `<div class="rows__row"><dt class="label">${esc(r.label)}</dt><dd>${dd(r)}</dd></div>`).join("")}</dl>
    </section>
    <section class="container cta">
      <p class="cta__text">${txt(site.connect.lede)}</p>
      <a class="button button--primary" href="${url("connect/")}">Get in touch <span class="button__glyph" aria-hidden="true">→</span></a>
    </section>
  </main>`;
  }

  // ---------- Connect ----------
  function connectHTML(site) {
    const c = site.connect;
    return `
  <main id="main">
    <header class="page-head container">
      <h1 class="page-head__title">${esc(c.heading)}</h1>
      <p class="page-head__lede">${txt(c.lede)}</p>
    </header>
    <section class="container connect" aria-label="Ways to reach me">
      <div class="connect__primary">
        <p class="label">${esc(c.email.label)}</p>
        <p class="connect__address"><a href="${c.email.href}">${esc(c.email.text)}</a></p>
        <div class="connect__actions">
          <a class="button button--primary" href="${c.email.href}">Write an email <span class="button__glyph" aria-hidden="true">→</span></a>
          <button type="button" class="button button--ghost" data-copy="${esc(c.email.text)}" hidden><span data-copy-label aria-live="polite">Copy address</span></button>
        </div>
        <p class="connect__note">${txt(c.note)}</p>
      </div>
      <dl class="rows connect__rows">${c.rows.map((r) => `<div class="rows__row"><dt class="label">${esc(r.label)}</dt><dd><a class="link" href="${href(r.href)}"${ext(r)}><span class="visually-hidden">${esc(r.label)}: </span>${esc(r.text)}${r.external ? ` <span aria-hidden="true">↗</span>${NEW_TAB}` : ""}</a></dd></div>`).join("")}
      ${c.facts.map((f) => `<div class="rows__row"><dt class="label">${esc(f.label)}</dt><dd><p>${esc(f.text)}</p></dd></div>`).join("")}</dl>
    </section>
  </main>`;
  }

  // Hero poster: the wide render, plus "<name>-narrow" (under 600 px) and "<name>-medium" (600 to 899 px)
  // renders for the stacked layouts when they exist. Sizes come from the files, so the markup always
  // matches the renders.
  function heroPoster(poster) {
    const size = (rel) => imageSize(readFileSync(resolve(root, rel)), rel);
    const wide = size(poster.src);
    const variant = (suffix, media) => {
      const rel = poster.src.replace(/(\.[a-z]+)$/i, `${suffix}$1`);
      if (!existsSync(resolve(root, rel))) return "";
      const s = size(rel);
      return `<source media="${media}" srcset="${url(rel)}" width="${s.width}" height="${s.height}">`;
    };
    const sources = variant("-narrow", "(max-width: 599px)") + variant("-medium", "(min-width: 600px) and (max-width: 899px)");
    return `<picture class="hero__picture">${sources}<img class="hero__poster" src="${url(poster.src)}" width="${wide.width}" height="${wide.height}" alt="${esc(poster.alt)}" fetchpriority="high" decoding="async"></picture>`;
  }

  // Structured data: only facts already on the page (name, school from the description, profile links).
  const personLD = (site) => JSON.stringify({
    "@context": "https://schema.org", "@type": "ProfilePage", url: site.url,
    mainEntity: {
      "@type": "Person", name: site.name, url: site.url, description: site.description,
      affiliation: { "@type": "CollegeOrUniversity", name: "Stevens Institute of Technology" },
      sameAs: site.connect.rows.filter((r) => /^(LinkedIn|GitHub)$/.test(r.label)).map((r) => r.href),
    },
  }).replace(/</g, "\\u003c");

  // "/index.html" -> home, "/about/index.html" -> about, "/work/<slug>/index.html" -> project.
  function pageOf(path, projects) {
    const p = (path || "/index.html").replace(/\\/g, "/").replace(/^.*?(\/(?:about|connect|work)\/|\/index\.html$)/, "$1");
    if (p.startsWith("/about/")) return { kind: "about", path: "about/" };
    if (p.startsWith("/connect/")) return { kind: "connect", path: "connect/" };
    const m = p.match(/^\/work\/([^/]+)\//);
    if (m) {
      const i = projects.findIndex((x) => x.slug === m[1]);
      if (i < 0) throw new Error(`work/${m[1]}/index.html has no project in content/projects.json`);
      return { kind: "project", path: `work/${m[1]}/`, project: projects[i], index: i };
    }
    return { kind: "home", path: "" };
  }

  return {
    name: "portfolio-site",
    configResolved(c) { root = c.root; base = c.base.endsWith("/") ? c.base : c.base + "/"; },
    transformIndexHtml: {
      order: "post",
      handler(html, ctx) {
        const site = read("content/site.json");
        const { projects } = read("content/projects.json");
        const mediaMeta = existsSync(resolve(root, "content/media.json")) ? read("content/media.json") : {};
        const assets = scan(mediaMeta);
        assets.flight = existsSync(resolve(root, "content/usli-flight.json")) ? read("content/usli-flight.json") : null;
        const schematic = resolve(root, "images", USLI_SLUG, "usli-schematic.svg");
        assets.schematic = existsSync(schematic) ? readFileSync(schematic, "utf8") : null;
        const page = pageOf(ctx.path || ctx.filename, projects);

        let main, title = site.title, description = site.description;
        if (page.kind === "home") main = homeHTML(site, projects, assets, mediaMeta);
        else if (page.kind === "about") { main = aboutHTML(site); title = `About · ${site.name}`; }
        else if (page.kind === "connect") { main = connectHTML(site); title = `Connect · ${site.name}`; description = site.connect.lede; }
        else { main = projectPageHTML(page.project, page.index, projects, site, assets, mediaMeta[page.project.slug]); title = `${page.project.title} · ${site.name}`; description = page.project.oneLiner; }

        // The sans face draws every heading and the first paint, so it is fetched with the CSS instead of after it.
        const font = Object.keys(ctx.bundle || {}).find((f) => /archivo-latin-wght-normal.*\.woff2$/.test(f));
        const preload = font ? `<link rel="preload" href="${url(font)}" as="font" type="font/woff2" crossorigin>` : "";
        const ld = page.kind === "home" ? `<script type="application/ld+json">${personLD(site)}</script>` : "";
        return html
          .replace("<!--HEAD_EXTRA-->", `${preload}${ld}`)
          .replace(/%TITLE%/g, esc(title))
          .replace(/%DESCRIPTION%/g, esc(description))
          .replace(/%OG_DESCRIPTION%/g, esc(page.kind === "home" ? site.ogDescription : description))
          .replace(/%CANONICAL%/g, esc(site.url + page.path))
          .replace(/%BASE%/g, base)
          .replace("<!--SITE_BODY-->", `${header(site, page)}${main}\n  ${footer(site)}`);
      },
    },
    // Rebuild the page when content or asset folders change.
    configureServer(server) {
      for (const d of ["content", "models", "images"]) server.watcher.add(resolve(root, d));
      server.watcher.on("all", (_e, f) => { if (/[\\/](content|models|images)[\\/]/.test(f)) server.ws.send({ type: "full-reload" }); });
    },
    // models/ and images/ live at the repo root; ship them as-is.
    generateBundle() {
      for (const d of ["models", "images"]) {
        const walk = (dir, rel) => {
          if (!existsSync(dir)) return;
          for (const e of readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) walk(join(dir, e.name), `${rel}/${e.name}`);
            else this.emitFile({ type: "asset", fileName: `${rel}/${e.name}`, source: readFileSync(join(dir, e.name)) });
          }
        };
        walk(resolve(root, d), d);
      }
    },
  };
}
