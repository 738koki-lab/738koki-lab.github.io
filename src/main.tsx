import { createRoot } from "react-dom/client";
import { consumeReturn, joining } from "./core/google/oauth";
import { App } from "./ui/App";
import { LockGate } from "./ui/LockScreen";
import { start } from "./ui/services";
import { findStudent } from "./student/link";
import { Student } from "./student/Student";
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
    const app = createRoot(root);
    // 学生の端末では、台帳にもドライブにも触れない別の画面を出す
    void findStudent(returned.kind === "none" && !joining()).then((student) => {
      if (student) return app.render(<Student link={student} />);
      app.render(<LockGate />);
      return start(returned, () => app.render(<LockGate app={<App />} />));
    });
  }
}
