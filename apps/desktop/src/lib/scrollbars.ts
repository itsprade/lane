// Scrollbars stay hidden until something actually scrolls, then fade out ~0.9s after it stops
// (like macOS overlay scrollbars, but everywhere and regardless of the system setting).
// One capturing listener marks whichever element scrolled with .is-scrolling.
const HIDE_AFTER_MS = 900;

export function initScrollbars() {
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  document.addEventListener(
    "scroll",
    (e) => {
      const el = e.target === document ? document.scrollingElement : (e.target as Element);
      if (!el || !(el instanceof Element)) return;
      if (!el.classList.contains("is-scrolling")) el.classList.add("is-scrolling");
      clearTimeout(timers.get(el));
      timers.set(
        el,
        setTimeout(() => el.classList.remove("is-scrolling"), HIDE_AFTER_MS),
      );
    },
    { capture: true, passive: true },
  );
}
