// Vite plugin: renders the page as static HTML from content/*.json and
// discovers assets by folder, so adding a file and rebuilding is all it takes.
//   models/<slug>.glb            -> that project gets a pinned 3D viewer
//   models/<slug>--<label>.glb   -> several models for one project (viewer tabs)
//   images/<slug>/*              -> that project gets a gallery (video needs a same-named poster image)
// Layout per project: model -> viewer, images only -> gallery, neither -> text-only.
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
        (models[slug] ||= []).push({ id, label: m.label || titleCase(id), alt: m.alt || "", url: url(`models/${f}`) });
      }
    }
    const idir = resolve(root, "images");
    if (existsSync(idir)) {
      for (const slug of readdirSync(idir, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== "hero").map((d) => d.name)) {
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

  function projectHTML(p, i, assets) {
    const num = String(i + 1).padStart(2, "0");
    const models = assets.models[p.slug] || [];
    // USLI card: launch scene (src/js/usli-scene.js) instead of a drag viewer; images/<slug>/scene-*.webp are its still frames.
    const scene = p.slug === USLI_SLUG && assets.flight;
    const stills = scene ? (assets.media[p.slug] || []).filter((m) => /^scene-/.test(m.file)) : [];
    const media = (assets.media[p.slug] || []).filter((m) => !stills.includes(m));
    const layout = scene ? "scene" : models.length ? "model" : media.length ? "gallery" : "text";
    const cardSecs = p.sections.filter((s) => s.inCard);
    const moreSecs = p.sections.filter((s) => !s.inCard);
    const sec = (s) => `<section class="prose"><h4 class="label">${txt(s.heading)}</h4>${s.paragraphs.map((t) => `<p>${txt(t)}</p>`).join("")}</section>`;
    const facts = [
      ["Role", p.role], p.org ? ["Org", p.org] : null, p.timeline ? ["Timeline", p.timeline] : null, ["Tools", p.tools.join(", ")],
    ].filter(Boolean).map(([k, v]) => `<div class="facts__row"><dt class="label">${k}</dt><dd>${txt(v)}</dd></div>`).join("");
    const chips = p.numbers.length ? `<ul class="chips" aria-label="Numbers">${p.numbers.map((n) => `<li>${txt(n)}</li>`).join("")}</ul>` : "";

    let mediaCol = "";
    if (layout === "model") {
      const first = media[0];
      const fallback = first ? `<img src="${first.src}" width="${first.width}" height="${first.height}" alt="${esc(first.alt)}" loading="lazy" decoding="async">` : "";
      const tabs = models.length > 1
        ? `<div class="viewer__tabs" role="group" aria-label="Choose model">${models.map((m, k) => `<button type="button" class="viewer__tab" data-model="${esc(m.id)}" aria-pressed="${k === 0}">${esc(m.label)}</button>`).join("")}</div>`
        : "";
      mediaCol = `<div class="project__media"><div class="viewer" data-viewer data-state="idle" data-models="${esc(JSON.stringify(models))}" role="group" aria-label="Interactive 3D model, ${esc(p.title)}">
        <div class="viewer__fallback">${fallback}</div>
        <p class="viewer__status label" aria-live="polite"></p>
        <div class="viewer__ui"><p class="viewer__hint label">Drag to rotate</p>${tabs}</div></div></div>`;
    } else if (layout === "gallery") {
      mediaCol = `<div class="project__media project__media--gallery gallery">${media.map(figure).join("")}</div>`;
    }
    const galleryRow = layout === "model" && media.length ? `<div class="project__gallery gallery" data-count="${media.length}">${media.map((m) => figure(m, false)).join("")}</div>` : "";
    const toggle = moreSecs.length
      ? `<button type="button" class="project__toggle" data-toggle aria-expanded="false" aria-controls="more-${p.slug}" hidden><span data-toggle-label>Read the full write-up</span><span class="visually-hidden">: ${esc(p.title)}</span><span aria-hidden="true" class="project__toggle-glyph">+</span></button>`
      : "";
    const more = moreSecs.length ? `<div class="project__more" id="more-${p.slug}" data-more>${moreSecs.map(sec).join("")}</div>` : "";

    // USLI card: the schematic fills the column left of the text (no canvas, no WebGL); the write-up opens below
    // as its own grid row with the recovery sequence player at its bottom, left column.
    if (layout === "scene") {
      const figure = assets.schematic
        ? `<figure class="usli__schematic">${schematicSVG(assets.schematic)}${schematicLegend(assets.schematic)}</figure>`
        : "";
      // Two columns on a laptop (left: drawing, then the player under it; right: summary, toggle, then the write-up
      // text directly under the toggle, so no column has a gap). On a phone the wrappers dissolve (display: contents)
      // and CSS order gives: summary, drawing, toggle, player, write-up text.
      const moreText = moreSecs.length ? `<div class="project__more usli__more-text" id="more-${p.slug}" data-more>${moreSecs.map(sec).join("")}</div>` : "";
      const player = moreSecs.length ? usliPlayerHTML(assets.flight, stills) : "";
      return `<li class="project usli" id="${p.slug}" data-project data-layout="scene">
      <div class="container grid project__head" data-reveal>
        <p class="project__index label"><span>${num}</span>${p.kicker ? ` / ${esc(p.kicker)}` : ""}</p>
        <h3 class="project__title">${esc(p.title)}</h3>
      </div>
      <div class="container grid project__row usli__row">
        <div class="usli__left">${figure}${player}</div>
        <div class="usli__right">
          <div class="project__body" data-reveal><p class="project__lede">${esc(p.oneLiner)}</p><dl class="facts">${facts}</dl>${chips}${cardSecs.map(sec).join("")}</div>
          ${toggle}
          ${moreText}
        </div>
      </div>
    </li>`;
    }

    return `<li class="project" id="${p.slug}" data-project data-layout="${layout}">
      <div class="container grid project__head" data-reveal>
        <p class="project__index label"><span>${num}</span>${p.kicker ? ` / ${esc(p.kicker)}` : ""}</p>
        <h3 class="project__title">${esc(p.title)}</h3>
      </div>
      <div class="container grid project__row">
        ${layout === "gallery" ? "" : mediaCol}
        <div class="project__body" data-reveal>
          <p class="project__lede">${esc(p.oneLiner)}</p>
          <dl class="facts">${facts}</dl>
          ${chips}
          ${cardSecs.map(sec).join("")}
          ${toggle}
          ${more}
        </div>
        ${layout === "gallery" ? mediaCol : ""}
      </div>
      ${galleryRow ? `<div class="container">${galleryRow}</div>` : ""}
    </li>`;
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
      sameAs: site.contact.rows.filter((r) => /^(LinkedIn|GitHub)$/.test(r.label)).map((r) => r.href),
    },
  }).replace(/</g, "\\u003c");

  function bodyHTML(site, projects, assets) {
    const h = site.hero;
    const btn = (b) => `<a class="button ${b.primary ? "button--primary" : "button--ghost"}" href="${esc(b.href)}"${b.external ? ' target="_blank" rel="noopener"' : ""}>${esc(b.label)} <span class="button__glyph" aria-hidden="true">${b.glyph}</span>${b.external ? NEW_TAB : ""}</a>`;
    // No numbered eyebrow here: it repeated the heading and clashed with the project numbers (01 to 06).
    const head = (s, id) => `<header class="section__head container" data-reveal><h2 class="section__title" id="${id}">${txt(s.heading)}</h2></header>`;
    return `
  <a class="skip-link" href="#main">Skip to content</a>
  <header class="site-header">
    <div class="container site-header__inner">
      <a class="site-header__name" href="#top">${esc(site.name)}</a>
      <nav aria-label="Primary"><ul class="nav">${site.nav.map((n) => `<li class="nav__item nav__item--${n.label.toLowerCase()}"><a class="nav__link" href="${n.href}">${esc(n.label)}</a></li>`).join("")}</ul></nav>
    </div>
  </header>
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

    <section class="section" id="projects" aria-labelledby="projects-title">
      ${head(site.projects, "projects-title")}
      <ol class="project-list">${projects.map((p, i) => projectHTML(p, i, assets)).join("")}</ol>
    </section>

    <section class="section" id="next" aria-labelledby="next-title">
      ${head(site.next, "next-title")}
      <div class="container grid"><ul class="next-list">${site.next.cards.map((c) => `<li class="next-card" data-reveal><p class="label next-card__tag">${esc(c.tag)}${c.date ? ` / ${esc(c.date)}` : ""}</p><h3 class="next-card__title">${esc(c.title)}</h3>${c.text ? `<p class="next-card__text">${txt(c.text)}</p>` : ""}</li>`).join("")}</ul></div>
    </section>

    <section class="section" id="about" aria-labelledby="about-title">
      ${head(site.about, "about-title")}
      <div class="container grid"><dl class="rows" data-reveal>${site.about.rows.map((r) => `<div class="rows__row"><dt class="label">${esc(r.label)}</dt><dd>${r.items.length > 3 ? `<ul class="chips">${r.items.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : r.items.map((x) => `<p>${txt(x)}</p>`).join("")}</dd></div>`).join("")}</dl></div>
    </section>

    <section class="section" id="contact" aria-labelledby="contact-title">
      ${head(site.contact, "contact-title")}
      <div class="container grid"><dl class="rows" data-reveal>${site.contact.rows.map((r) => `<div class="rows__row"><dt class="label">${esc(r.label)}</dt><dd><a class="link" href="${esc(r.href)}"${r.external ? ' target="_blank" rel="noopener"' : ""}><span class="visually-hidden">${esc(r.label)}: </span>${esc(r.text)}${r.external ? ` <span aria-hidden="true">↗</span>${NEW_TAB}` : ""}</a></dd></div>`).join("")}</dl></div>
    </section>
  </main>
  <footer class="site-footer">
    <div class="container site-footer__inner">
      <p>${esc(site.footer.left)}</p>
      <p>${esc(site.footer.right)} · <a class="link" href="${esc(site.footer.sourceHref)}" target="_blank" rel="noopener">${esc(site.footer.sourceLabel)} <span aria-hidden="true">↗</span>${NEW_TAB}</a></p>
    </div>
  </footer>`;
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
        // The sans face draws every heading and the first paint, so it is fetched with the CSS instead of after it.
        const font = Object.keys(ctx.bundle || {}).find((f) => /archivo-latin-wght-normal.*\.woff2$/.test(f));
        const preload = font ? `<link rel="preload" href="${url(font)}" as="font" type="font/woff2" crossorigin>` : "";
        return html
          .replace("<!--HEAD_EXTRA-->", `${preload}<script type="application/ld+json">${personLD(site)}</script>`)
          .replace(/%TITLE%/g, esc(site.title))
          .replace(/%DESCRIPTION%/g, esc(site.description))
          .replace(/%OG_DESCRIPTION%/g, esc(site.ogDescription))
          .replace("<!--SITE_BODY-->", bodyHTML(site, projects, assets));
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
