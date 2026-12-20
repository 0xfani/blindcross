import React from "react";
import ReactDOM from "react-dom/client";
import { MotionConfig } from "motion/react";
import App from "./App";
import "./index.css";

// Prefer the light trading desk unless the trader explicitly chose dark.
let theme = "light";
try {
  if (localStorage.getItem("bc-theme") === "dark") theme = "dark";
} catch { /* Storage may be disabled. */ }
document.documentElement.dataset.theme = theme;
document.documentElement.style.colorScheme = theme;

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* HARD RULE (DIRECTIVE #4 item 8): reducedMotion="user" disables
        transform/layout animations when the OS asks for less motion. */}
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </React.StrictMode>,
);