import { createRoot } from "react-dom/client";
import { consumeReturn } from "./core/google/oauth";
import { App } from "./ui/App";
import { start } from "./ui/services";
import { startUpdates } from "./ui/update";
import "./ui/global.css";

// GitHub Pages では frame-ancestors を設定できないので、埋め込まれていたら何も描かない
if (window.top === window.self) {
  const root = document.getElementById("root")!;
  const returned = consumeReturn(); // アドレスに付いたトークンを、描くより先に取り除く
  if (returned.kind === "popup") {
    root.textContent = "接続しました。この画面を閉じて、元の画面に戻ってください。";
    root.className = "popup-done";
  } else {
    startUpdates();
    let drawn = false;
    void start(returned, () => {
      if (!drawn) createRoot(root).render(<App />);
      drawn = true;
    });
  }
}
