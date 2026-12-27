import { useState } from "react";
import { isConfigured } from "../config";
import { LEDGER_KINDS, type LedgerKind } from "../core/schema";
import { isoJst } from "../core/time";
import { confirm } from "./dialog";
import { JoinPanel } from "./Share";
import { API_MESSAGES, AUTH_MESSAGES } from "./messages";
import { connect, disconnect, engine, useConnection, useEngine } from "./services";
import s from "./ui.module.css";

const KIND_NAMES: Record<LedgerKind, string> = { funds: "研究費と備品", stock: "試薬と消耗品" };

/** つなぐまで、または台帳を用意できるまでに出す。 */
export function ConnectPanel() {
  const { phase, busy, error, account, link } = useEngine();
  const { connected, error: authError } = useConnection();
  const problem = authError ? AUTH_MESSAGES[authError] : error && error !== "missing" ? API_MESSAGES[error] : "";
  const alert = problem && (
    <p role="alert" className={s.warn}>
      {problem}
    </p>
  );
  if (!isConfigured())
    return (
      <section className={s.card}>
        <h2>クライアント ID が入っていません</h2>
        <p>「準備の手順」の2で控えたクライアント ID を、src/config.ts に入れると、Google ドライブにつなげます。</p>
      </section>
    );
  if (busy && connected)
    return (
      <section className={s.card} aria-busy="true">
        <h2>台帳を用意しています</h2>
        <p>はじめての端末では、10秒ほどかかります。</p>
      </section>
    );
  if (phase === "join") return <JoinPanel />;
  if (phase === "choose") return <Choose />;
  if (phase === "account")
    return (
      <section className={s.card}>
        <h2>前と違うアカウントです</h2>
        <p>
          この端末は {link?.account} の台帳を使っています。いまつないだのは {account} です。
        </p>
        <div className={s.actions}>
          <button className={s.solid} onClick={() => void connect(true)}>
            アカウントを選び直す
          </button>
          <button
            className={s.quiet}
            onClick={async () => {
              const ok = await confirm({ title: "このアカウントに切り替えますか", body: "この端末の写しと、まだ送っていない記録を消します。台帳は消えません。", action: "切り替える" });
              if (ok) await engine.forget().then(() => engine.connect());
            }}
          >
            {account} に切り替える
          </button>
        </div>
      </section>
    );
  if (phase === "missing")
    return (
      <section className={s.card}>
        <h2>台帳が見つかりません</h2>
        <p>Google ドライブのごみ箱を確かめてください。戻したら「もう一度探す」を押します。ほかの人から共有された台帳なら、共有をやめられたのかもしれません。</p>
        {alert}
        <div className={s.actions}>
          <button className={s.solid} onClick={() => void (connected ? engine.searchAgain() : connect())}>
            もう一度探す
          </button>
          <button
            className={s.quiet}
            disabled={!connected}
            onClick={async () => {
              const ok = await confirm({ title: "台帳を新しく作りますか", body: "見つからない台帳の代わりに、空の台帳を作ります。前の台帳の記録は引き継ぎません。", action: "新しく作る" });
              if (ok) await engine.recreate();
            }}
          >
            新しく作る
          </button>
        </div>
      </section>
    );
  return (
    <section className={s.card}>
      <h2>Google ドライブにつなぐ</h2>
      <p className={s.lead}>
        あなたの Google ドライブに「ラボ台帳」のフォルダと、2つのスプレッドシートを作ります。アプリが触れるのは、アプリが作ったファイルと、あなたが選んだ台帳だけです。
      </p>
      {alert}
      <button className={s.solid} onClick={() => void connect()}>
        Google ドライブにつなぐ
      </button>
      {link && (
        <button className={s.text} onClick={() => void disconnect()}>
          接続をやめる
        </button>
      )}
    </section>
  );
}

function Choose() {
  const { candidates } = useEngine();
  const [picked, setPicked] = useState<Partial<Record<LedgerKind, string>>>({});
  const files = Object.fromEntries(LEDGER_KINDS.map((k) => [k, picked[k] ?? (candidates[k]?.length === 1 ? candidates[k][0]!.id : undefined)]));
  const waiting = LEDGER_KINDS.some((k) => (candidates[k]?.length ?? 0) > 1 && !files[k]);
  return (
    <section className={s.card}>
      <h2>どの台帳を使いますか</h2>
      <p>同じ種類の台帳が2つ以上ありました。使わないほうは、あとで Google ドライブで消せます。</p>
      {LEDGER_KINDS.filter((k) => (candidates[k]?.length ?? 0) > 1).map((k) => (
        <fieldset key={k} className={s.pick}>
          <legend>{KIND_NAMES[k]}</legend>
          {candidates[k]!.map((f) => (
            <label key={f.id} className={s.option}>
              <input type="radio" name={k} checked={files[k] === f.id} onChange={() => setPicked({ ...picked, [k]: f.id })} />
              <span>
                {f.name}
                {f.ownedByMe === false && "（共有されたもの）"}
                <br />
                <span className={s.sub}>{isoJst(Date.parse(f.modifiedTime)).slice(0, 16).replace("T", " ").replaceAll("-", "/")} に更新</span>
              </span>
            </label>
          ))}
        </fieldset>
      ))}
      <button className={s.solid} disabled={waiting} onClick={() => void engine.choose(files)}>
        この台帳を使う
      </button>
    </section>
  );
}
