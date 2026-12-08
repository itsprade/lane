import { initNavMemory } from "./lib/nav-memory";
import { initScrollbars } from "./lib/scrollbars";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/jetbrains-mono/400.css";
import "@fontsource/jetbrains-mono/500.css";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/views.css";
import "./styles/light.css";
import "./styles/motion.css";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { queryClient, wireEngineEvents } from "./lib/query-client";
import { initTheme } from "./lib/theme";

initTheme();
initScrollbars();
initNavMemory();

wireEngineEvents();
if (window.location.hash.startsWith("#/tray")) document.documentElement.classList.add("is-tray");
// Main window in the app: macOS draws a frosted "sidebar" material behind the transparent window.
else if ("__TAURI_INTERNALS__" in window) document.documentElement.classList.add("glass");

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
