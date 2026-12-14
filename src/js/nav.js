// Marks the nav link for the section in view. No motion involved, so it runs for everyone.
export function initNav() {
  const links = [...document.querySelectorAll(".nav__link")];
  // The hero has no link of its own; watching it clears the highlight when the visitor is back at the top.
  const targets = ["#top", ...links.map((a) => a.getAttribute("href"))].map((h) => document.querySelector(h)).filter(Boolean);
  if (!targets.length || !("IntersectionObserver" in window)) return;

  const spy = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        for (const a of links) {
          if (a.getAttribute("href") === `#${entry.target.id}`) a.setAttribute("aria-current", "true");
          else a.removeAttribute("aria-current");
        }
      }
    },
    { rootMargin: "-40% 0px -55% 0px" }
  );
  targets.forEach((t) => spy.observe(t));

  // A hairline under the fixed header once the page has moved under it.
  const header = document.querySelector(".site-header");
  const title = document.querySelector("#hero-title");
  if (header && title) new IntersectionObserver(([e]) => header.toggleAttribute("data-scrolled", !e.isIntersecting)).observe(title);
}
