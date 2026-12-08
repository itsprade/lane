// Appearance: System / Light / Dark. Stored per Mac in localStorage so it applies before first paint
// (index.html reads the same key), and shared by the main window and the menu-bar popover.
import { useEffect, useState } from "react";

export type ThemePref = "system" | "light" | "dark";
const KEY = "mellow.theme";
const media = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: light)") : null;
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function getThemePref(): ThemePref {
  const v = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
  return v === "light" || v === "dark" ? v : "system";
}

function resolved(pref: ThemePref): "light" | "dark" {
  return pref === "system" ? (media?.matches ? "light" : "dark") : pref;
}

export function applyTheme(pref: ThemePref = getThemePref()) {
  const theme = resolved(pref);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  // Native title bar and traffic lights follow too (null = follow macOS).
  if (isTauri) {
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(pref === "system" ? null : pref))
      .catch(() => {});
  }
}

export function setThemePref(pref: ThemePref) {
  localStorage.setItem(KEY, pref);
  applyTheme(pref);
  window.dispatchEvent(new Event("lane-theme"));
}

/** Call once at startup: follows macOS when on System, and other Mellow windows when changed. */
export function initTheme() {
  applyTheme();
  media?.addEventListener("change", () => getThemePref() === "system" && applyTheme());
  window.addEventListener("storage", (e) => e.key === KEY && applyTheme());
}

export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState(getThemePref);
  useEffect(() => {
    const on = () => setPref(getThemePref());
    window.addEventListener("lane-theme", on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener("lane-theme", on);
      window.removeEventListener("storage", on);
    };
  }, []);
  return [pref, setThemePref];
}
