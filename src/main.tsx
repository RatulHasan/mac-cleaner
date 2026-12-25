import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Panel } from "./screens/Panel";
import "./styles.css";

declare global {
  interface Window {
    __PANEL__?: boolean;
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>{window.__PANEL__ ? <Panel /> : <App />}</StrictMode>,
);
