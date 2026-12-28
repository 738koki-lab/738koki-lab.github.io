import { useState, type FormEvent, type ReactNode } from "react";
import { ApiError, type ApiErrorCode } from "../core/google/http";
import { joining } from "../core/google/oauth";
import { MIN_LENGTH } from "../core/lock";
import { confirm, DialogHost } from "./dialog";
import { Logo } from "./icons";
import { acceptOffer, closeOffer, reset, submitMaster, unlock, unlockWithPasskey, useScreen, type Screen } from "./lock";
import { API_MESSAGES, AUTH_MESSAGES } from "./messages";
import { PasskeyError, passkeyName } from "./passkey";
import { connect, useConnection } from "./services";
import s from "./ui.module.css";

/** 2つのパスワードの欄を確かめる。よければ空の文字を返す。 */
export function checkNew(first: string, second: string): string {
  if ([...first].length < MIN_LENGTH) return `パスワードは${MIN_LENGTH}文字以上にしてください。`;
  return first === second ? "" : "2つのパスワードが違います。";
}
const apiText = (code: ApiErrorCode) => (code === "retry" ? "Google に届きませんでした。通信を確かめて、もう一度試してください。" : API_MESSAGES[code]);
/** 失敗のわけを、画面の文にする。 */
export function reason(e: unknown): string {
  if (e instanceof ApiError) return apiText(e.code);
  if (e instanceof PasskeyError)
    return e.code === "unsupported" ? `この端末の ${passkeyName} では開けません。パスワードを使ってください。` : `${passkeyName} で確かめられませんでした。もう一度押すか、パスワードを使ってください。`;
  return "この端末に保存できませんでした。プライベートブラウズになっていないかを確かめてください。";
}

/** 台帳を出してよいときだけ、中身を描く。 */
export function LockGate({ app }: { app?: ReactNode }) {
  const screen = useScreen();
  if (!screen) return app ?? null;
  return (
    <main className={s.lock}>
      <div className={s.lockForm}>
        <h1 className={s.lockBrand}>
          <Logo />
          ラボ台帳
        </h1>
        <Body key={screen.mode} screen={screen} />
      </div>
      <DialogHost />
    </main>
  );
}
const Problem = ({ text }: { text: string }) =>
  text ? (
    <p role="alert" className={s.warn}>
      {text}
    </p>
  ) : null;

function Body({ screen }: { screen: Screen }) {
  switch (screen.mode) {
    case "busy":
      return <p aria-busy="true">Google ドライブを確かめています。</p>;
    case "connect":
      return <Connect error={screen.error ? apiText(screen.error) : ""} />;
    case "offer":
      return <Offer />;
    case "locked":
      return <Locked passkey={screen.passkey} />;
    default:
      return <Master mode={screen.mode} account={screen.account} />;
  }
}

function Connect({ error }: { error: string }) {
  const { error: auth } = useConnection();
  return (
    <>
      {joining() ? (
        <p>消耗品の台帳が共有されています。共有された Google アカウントでつなぎ、自分用のマスターパスワードを決めてください。</p>
      ) : (
        <p>この端末で使うのは、はじめてです。台帳のある Google アカウントでつなぎ、マスターパスワードを入れてください。</p>
      )}
      <Problem text={auth ? AUTH_MESSAGES[auth] : error} />
      <button className={`${s.solid} ${s.big}`} onClick={() => void connect(true)}>
        Google ドライブにつなぐ
      </button>
      {!joining() && <p className={s.sub}>学生の方は、つながずに、実験室にある「はじめの QR」をカメラで読んでください。</p>}
    </>
  );
}

function Offer() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    await acceptOffer().catch((e: unknown) => setError(reason(e)));
    setBusy(false);
  };
  return (
    <>
      <p>次から、この端末ではパスワードの代わりに {passkeyName} で開けます。</p>
      <Problem text={error} />
      <button className={`${s.solid} ${s.big}`} disabled={busy} onClick={() => void make()}>
        {passkeyName} を使う
      </button>
      <button className={s.text} disabled={busy} onClick={closeOffer}>
        あとにする
      </button>
    </>
  );
}

function PasswordForm({ children, twice, action, submit }: { children?: ReactNode; twice?: boolean; action: string; submit: (password: string) => Promise<boolean> }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const password = String(data.get("password"));
    const wrong = twice ? checkNew(password, String(data.get("again"))) : "";
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      if (!(await submit(password))) {
        setError("パスワードが違います。");
        form.reset();
        form.querySelector("input")?.focus();
      }
    } catch (e) {
      setError(reason(e));
    }
    setBusy(false);
  };
  return (
    <form className={s.lockFields} onSubmit={(e) => void send(e)}>
      <label>
        {twice || action === "進む" ? "マスターパスワード" : "パスワード"}
        <input name="password" type="password" className={s.input} autoComplete={twice ? "new-password" : "current-password"} autoFocus={!children} required />
      </label>
      {twice && (
        <label>
          もう一度
          <input name="again" type="password" className={s.input} autoComplete="new-password" required />
        </label>
      )}
      <Problem text={error} />
      <button className={`${children ? s.line : s.solid} ${s.big}`} disabled={busy}>
        {action}
      </button>
    </form>
  );
}

function Master({ mode, account }: { mode: "new" | "enter"; account: string }) {
  return (
    <>
      <p>
        {mode === "new"
          ? "台帳を開くためのマスターパスワードを決めてください。ほかの端末ではじめて使うときも、同じものを入れます。"
          : "ほかの端末で決めたマスターパスワードを入れてください。"}
      </p>
      <p className={s.sub}>{account}</p>
      <PasswordForm twice={mode === "new"} action={mode === "new" ? "このパスワードにする" : "進む"} submit={submitMaster} />
      <button className={s.text} onClick={() => location.reload()}>
        別のアカウントでつなぐ
      </button>
    </>
  );
}

function Locked({ passkey }: { passkey: boolean }) {
  const [error, setError] = useState("");
  const open = async () => {
    setError("");
    try {
      if (!(await unlockWithPasskey())) setError(`${passkeyName} で開けませんでした。パスワードを使ってください。`);
    } catch (e) {
      setError(reason(e));
    }
  };
  const forgot = async () => {
    const ok = await confirm({
      title: "この端末をはじめからにしますか",
      body: "この端末に残した写しと、まだ送っていない記録を消し、Google につなぐところからやり直します。台帳は消えません。\nマスターパスワードを忘れたときは、先に Google ドライブの「ラボ台帳」フォルダで「アプリのパスワード」のファイルを消すと、決め直せます。",
      action: "消してやり直す",
    });
    if (ok) await reset();
  };
  return (
    <>
      {passkey && (
        <>
          <button className={`${s.solid} ${s.big}`} autoFocus onClick={() => void open()}>
            {passkeyName} で開く
          </button>
          <Problem text={error} />
        </>
      )}
      <PasswordForm action={passkey ? "パスワードで開く" : "開く"} submit={unlock}>
        {passkey || undefined}
      </PasswordForm>
      <button type="button" className={s.text} onClick={() => void forgot()}>
        パスワードを忘れた
      </button>
    </>
  );
}
