// Header hairline once the page has moved under it, and the Connect page's copy button.
// The current page is marked in the HTML (aria-current="page"), so nothing here tracks sections.
export function initNav() {
  const header = document.querySelector(".site-header");
  if (header) {
    const sync = () => header.toggleAttribute("data-scrolled", scrollY > 8);
    sync();
    addEventListener("scroll", sync, { passive: true });
  }

  // Copy the email address. Hidden without JS or without the clipboard API; the mailto link always works.
  for (const button of document.querySelectorAll("[data-copy]")) {
    if (!navigator.clipboard) continue;
    button.hidden = false;
    const label = button.querySelector("[data-copy-label]");
    const idle = label.textContent;
    let timer;
    button.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(button.dataset.copy);
        label.textContent = "Copied";
      } catch {
        label.textContent = "Copy failed, use the link";
      }
      clearTimeout(timer);
      timer = setTimeout(() => (label.textContent = idle), 2400);
    });
  }
}
