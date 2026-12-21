import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { applyLang } from "./i18n";
import "@fontsource-variable/inter";
import "./styles.css";

applyLang();

if ("serviceWorker" in navigator) {
  void import("virtual:pwa-register").then(({ registerSW }) => registerSW({ immediate: true }));
}

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
