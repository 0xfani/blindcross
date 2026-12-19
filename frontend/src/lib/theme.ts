// Theme switcher — DIRECTIVE #4 (19 Des 2026).
// Persistence: localStorage "bc-theme" (spec: Fani). Default follows the OS
// prefers-color-scheme. The no-FOUC bootstrap lives inline in index.html
// (sets data-theme on <html> before React mounts); this module only mutates
// at runtime. Switching adds .theme-anim to <html> for a 200 ms color
// crossfade — skipped entirely under prefers-reduced-motion (hard rule).
export type Theme = "dark" | "light";

const KEY = ["bc", "theme"].join("-");

export function getTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "light"
    ? "light"
    : "dark";
}

export function setTheme(next: Theme): void {
  const html = document.documentElement;
  html.setAttribute("data-theme", next);
  html.style.colorScheme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private mode / storage blocked — theme still applies this page view.
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce) {
    html.classList.add("theme-anim");
    window.setTimeout(() => html.classList.remove("theme-anim"), 250);
  }
}

export function toggleTheme(): Theme {
  const next: Theme = getTheme() === "dark" ? "light" : "dark";
  setTheme(next);
  return next;
}