import { useState, type FormEvent } from "react";
import { MIN_LENGTH } from "../core/lock";
import { confirm, DialogHost } from "./dialog";
import { Logo } from "./icons";
import { reset, setPassword, unlock, type LockMode } from "./lock";
import s from "./ui.module.css";

/** 2つのパスワードの欄を確かめる。よければ空の文字を返す。 */
export function checkNew(first: string, second: string): string {
  if ([...first].length < MIN_LENGTH) return `パスワードは${MIN_LENGTH}文字以上にしてください。`;
  return first === second ? "" : "2つのパスワードが違います。";
}

export function LockScreen({ mode }: { mode: LockMode }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password"));
    const wrong = mode === "new" ? checkNew(password, String(data.get("again"))) : "";
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      if (mode === "new") await setPassword(password);
      else if (!(await unlock(password))) {
        setError("パスワードが違います。");
        form.reset();
        form.querySelector("input")?.focus();
      }
    } catch {
      setError("この端末に保存できませんでした。プライベートブラウズになっていないかを確かめてください。");
    }
    setBusy(false);
  };
  const forgot = async () => {
    const ok = await confirm({
      title: "はじめからやり直しますか",
      body: "この端末に残した写しと、まだ送っていない記録を消し、新しいパスワードを決めます。Google ドライブの台帳は消えません。",
      action: "消してやり直す",
    });
    if (ok) await reset();
  };
  return (
    <main className={s.lock}>
      <form className={s.lockForm} onSubmit={(e) => void submit(e)}>
        <h1 className={s.lockBrand}>
          <Logo />
          ラボ台帳
        </h1>
        {mode === "new" && <p>この端末でアプリを開くためのパスワードを決めてください。端末ごとに決めます。</p>}
        <label>
          パスワード
          <input name="password" type="password" className={s.input} autoComplete={mode === "new" ? "new-password" : "current-password"} autoFocus required />
        </label>
        {mode === "new" && (
          <label>
            もう一度
            <input name="again" type="password" className={s.input} autoComplete="new-password" required />
          </label>
        )}
        {error && (
          <p role="alert" className={s.warn}>
            {error}
          </p>
        )}
        <button className={`${s.solid} ${s.big}`} disabled={busy}>
          {mode === "new" ? "このパスワードにする" : "開く"}
        </button>
        {mode === "locked" && (
          <button type="button" className={s.text} onClick={() => void forgot()}>
            パスワードを忘れた
          </button>
        )}
      </form>
      <DialogHost />
    </main>
  );
}
