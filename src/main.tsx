import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { Panel } from "./screens/Panel";
import "./styles.css";
import { actNative } from "./lib/native";

declare global {
  interface Window {
    __PANEL__?: boolean;
  }
}

actNative();

createRoot(document.getElementById("root")!).render(
  <StrictMode>{window.__PANEL__ ? <Panel /> : <App />}</StrictMode>,
);
