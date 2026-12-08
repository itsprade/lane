// Tauri-only capabilities, each guarded so the browser build still works.
import { isTauri } from "./engine";

export async function openUrl(url: string) {
  if (isTauri) {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
      return;
    } catch (e) {
      console.warn("openUrl failed", e);
    }
  }
  window.open(url, "_blank", "noopener");
}

export async function copyText(text: string) {
  if (isTauri) {
    try {
      const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
      await writeText(text);
      return;
    } catch (e) {
      console.warn("clipboard plugin failed, falling back", e);
    }
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Last resort for non-secure contexts.
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

export async function openPath(path: string): Promise<boolean> {
  if (!isTauri) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_path", { path });
  return true;
}

export async function setTrayBadge(count: number) {
  if (!isTauri) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("set_tray_badge", { count });
  } catch (e) {
    console.warn("set_tray_badge failed", e);
  }
}

/** From the tray popover: bring the main window forward (Rust `show_main`), optionally at a route. */
export async function showMainWindow(hash?: string) {
  if (!isTauri) {
    window.open(`${location.pathname}${hash ?? "#/inbox"}`, "_blank");
    return;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("show_main");
    if (hash) {
      const { emitTo } = await import("@tauri-apps/api/event");
      await emitTo("main", "navigate", hash);
    }
    await invoke("hide_tray").catch(() => {});
  } catch (e) {
    console.warn("showMainWindow failed", e);
  }
}

/** Native menu items ("menu" event on the main window). */
export async function onMenuAction(cb: (action: string) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ action: string }>("menu", (e) => cb(e.payload?.action));
}

export async function onEngineExited(cb: (restartInMs: number) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<{ restart_in_ms: number }>("engine-exited", (e) => cb(e.payload?.restart_in_ms ?? 0));
}

export async function onNavigateRequest(cb: (hash: string) => void): Promise<() => void> {
  if (!isTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<string>("navigate", (e) => cb(e.payload));
}

export async function hideTray() {
  if (!isTauri) return;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("hide_tray");
  } catch {}
}
