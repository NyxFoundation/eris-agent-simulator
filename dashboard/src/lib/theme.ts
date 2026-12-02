// Light / dark display mode. Dark is the default and is what a visitor who never chose sees; the
// operator asked for the light palette as an option, not as something the OS setting turns on.
//
// The choice lives on <html data-theme="light"> (styles/tokens/theme-light-mode.css scopes every
// light value under it) and in localStorage. index.html applies the stored choice before the first
// paint, so a light visitor never sees a dark frame first; this module only keeps React in step.

import { useSyncExternalStore } from "react";

export type Theme = "dark" | "light";

const STORAGE_KEY = "eris.theme";
const listeners = new Set<() => void>();

export function getTheme(): Theme {
  return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

export function setTheme(next: Theme): void {
  const root = document.documentElement;
  if (next === "light") root.dataset.theme = "light";
  else delete root.dataset.theme;
  try {
    if (next === "light") localStorage.setItem(STORAGE_KEY, "light");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage refused (private mode): the choice holds for this page view only.
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, getTheme, () => "dark");
}
