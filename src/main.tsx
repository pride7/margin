import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";

// Excalidraw 默认从 CDN 加载手绘字体；改为从本地加载（public/fonts，由 scripts/copy-excalidraw-assets.mjs 复制），离线也能用。
window.EXCALIDRAW_ASSET_PATH = "/";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
