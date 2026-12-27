/** 設定の「学生の記録とメール」。受け口のスクリプトを渡し、はじめの QR と、知らせる先を決める。 */
import { useEffect, useState } from "react";
import { config } from "../config";
import { DOOR_KEY, MAIL, MAIL_KEY, splitLines, STUDENT_KEY } from "../core/stock";
import { drawPoster } from "../label/draw";
import { printPage } from "../label/print";
import { deployId, SCRIPT_VERSION, talk } from "../script/talk";
import { confirm, say } from "./dialog";
import { isIPhone } from "./device";
import { saveFile, TextField } from "./parts";
import { engine, useConnection, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const MANIFEST = JSON.stringify(
  {
    timeZone: "Asia/Tokyo",
    dependencies: { enabledAdvancedServices: [{ userSymbol: "Sheets", serviceId: "sheets", version: "v4" }] },
    oauthScopes: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/script.send_mail", "https://www.googleapis.com/auth/script.scriptapp"],
    webapp: { executeAs: "USER_DEPLOYING", access: "ANYONE_ANONYMOUS" },
    exceptionLogging: "STACKDRIVER",
    runtimeVersion: "V8",
  },
  null,
  2,
);
const newKey = () => [...crypto.getRandomValues(new Uint8Array(18))].map((b) => b.toString(36).padStart(2, "0")).join("");
const linkOf = (door: string, key: string) => `${config.appOrigin}/#lab=${door}.${key}`;
const put = (key: string, value: string, label: string) => engine.saveSetting("stock", key, value, label);

export function StudentSection() {
  const { readOnly } = useEngine();
  const door = engine.setting("stock", DOOR_KEY);
  const key = engine.setting("stock", STUDENT_KEY);
  const [open, setOpen] = useState(false);
  return (
    <section className={s.section}>
      <h2>学生の記録とメール</h2>
      <Mails />
      {door && key && !open ? (
        <>
          <Door door={door} code={key} />
          <div className={s.row}>
            <span>受け口のスクリプト</span>
            <button className={s.text} onClick={() => setOpen(true)}>
              貼り直す・アドレスを変える
            </button>
          </div>
        </>
      ) : open ? (
        <Setup door={door} code={key} onClose={() => setOpen(false)} />
      ) : (
        <div className={s.row}>
          <span>受け口</span>
          <span className={s.value}>
            <span className={s.sub}>まだありません</span>
            <button className={s.line} disabled={readOnly} onClick={() => setOpen(true)}>
              準備する
            </button>
          </span>
        </div>
      )}
    </section>
  );
}

function Mails() {
  const { link, readOnly } = useEngine();
  const list = splitLines(engine.setting("stock", MAIL_KEY));
  const [draft, setDraft] = useState(list.length ? "" : link!.account);
  const [error, setError] = useState("");
  const add = async () => {
    const address = draft.normalize("NFKC").trim();
    if (!MAIL.test(address) || /[,\s]/.test(address)) return setError("メールアドレスを確かめてください。");
    setError("");
    setDraft("");
    if (!list.includes(address)) await put(MAIL_KEY, [...list, address].join("\n"), "依頼を知らせるメールを足す");
  };
  return (
    <>
      {list.map((m) => (
        <div key={m} className={s.row}>
          <span>知らせるメール</span>
          <span className={s.value}>
            {m}
            <button className={s.text} disabled={readOnly} aria-label={`${m}に知らせるのをやめる`} onClick={() => void put(MAIL_KEY, list.filter((x) => x !== m).join("\n"), "依頼を知らせるメールを外す")}>
              外す
            </button>
          </span>
        </div>
      ))}
      <form
        className={s.edit}
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <TextField label="依頼と発注を知らせるメールアドレス" type="email" value={draft} onChange={setDraft} error={error || undefined} />
        <div className={s.actions}>
          <button className={s.line} disabled={readOnly || !draft.trim()}>
            足す
          </button>
        </div>
        <p className={s.sub}>再発注の依頼と発注があると、5分ほどでメールが届きます。下の受け口の準備が要ります。</p>
      </form>
    </>
  );
}

/** 受け口を呼んで、結果を文にする */
async function check(door: string, code: string): Promise<{ good: boolean; text: string }> {
  try {
    const got = await talk(door, { do: "ping", key: code, number: "" });
    if (!got.ok) return { good: false, text: got.stale ? "受け口にはつながりましたが、鍵が合いません。同期が終わってから、もう一度確かめてください。" : got.error };
    if (!("version" in got)) return { good: false, text: "受け口の返事が読めません。" };
    if (got.version < SCRIPT_VERSION) return { good: false, text: "受け口のスクリプトが古くなっています。「貼り直す」から新しくしてください。" };
    return got.notifying ? { good: true, text: "つながりました。メールの知らせも動いています。" } : { good: false, text: "つながりましたが、メールの知らせが始まっていません。スクリプトの画面で「start」を1回実行してください。" };
  } catch {
    return { good: false, text: "受け口につながりません。デプロイの「アクセスできるユーザー」が「全員」になっているかを確かめてください。" };
  }
}
const Result = ({ result }: { result: { good: boolean; text: string } | null }) =>
  result && (
    <p role={result.good ? "status" : "alert"} className={result.good ? s.sub : s.warn}>
      {result.text}
    </p>
  );

function Door({ door, code }: { door: string; code: string }) {
  const { readOnly } = useEngine();
  const { connected } = useConnection();
  const [result, setResult] = useState<{ good: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [poster, setPoster] = useState<{ url: string; blob: Blob } | null>(null);
  useEffect(() => {
    let own = "";
    let gone = false;
    setPoster(null);
    void drawPoster(linkOf(door, code))
      .then((blob) => {
        if (!gone) setPoster({ url: (own = URL.createObjectURL(blob)), blob });
      })
      .catch(() => setResult({ good: false, text: "QR を作れませんでした。画面を開き直してください。" }));
    return () => {
      gone = true;
      if (own) URL.revokeObjectURL(own);
    };
  }, [door, code]);
  const renew = async () => {
    const ok = await confirm({ title: "QR を作り直しますか", body: "いままでの「はじめの QR」と、登録した学生の端末は使えなくなります。新しい QR を貼り、もう一度読んでもらってください。\n卒業した人の端末を止めたいときや、QR が外に出てしまったときに使います。", action: "作り直す" });
    if (!ok) return;
    await put(STUDENT_KEY, newKey(), "学生用の QR を作り直す");
    setResult(null);
    say("作り直しました");
  };
  return (
    <div className={s.edit}>
      <h3>はじめの QR</h3>
      <p className={s.sub}>実験室の中に貼ります。学生は、これを1回だけ読んで名前を入れると、ラベルの読み取りと記録ができるようになります。この QR を持つ人はだれでも記録できるので、部屋の外や、サイト、SNS には出さないでください。</p>
      {poster ? <img className={l.poster} src={poster.url} alt="学生用の「はじめの QR」" /> : <p className={s.sub}>作っています。</p>}
      <div className={s.actions}>
        {isIPhone ? (
          <button className={s.solid} disabled={!poster} onClick={() => void saveFile("ラボ台帳_はじめのQR.png", poster!.blob, "image/png")}>
            画像を保存・印刷
          </button>
        ) : (
          <button className={s.solid} disabled={!poster} onClick={() => void printPage([poster!.url], "A5")}>
            A5 で印刷する
          </button>
        )}
        <button
          className={s.line}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setResult(await check(door, code));
            setBusy(false);
          }}
        >
          {busy ? "確かめています" : "つながるか確かめる"}
        </button>
        <button className={s.text} disabled={readOnly || !connected} onClick={() => void renew()}>
          QR を作り直す
        </button>
      </div>
      <Result result={result} />
    </div>
  );
}

function Setup({ door, code, onClose }: { door: string; code: string; onClose: () => void }) {
  const { link } = useEngine();
  const { connected } = useConnection();
  const [script, setScript] = useState("");
  const [address, setAddress] = useState(door ? `https://script.google.com/macros/s/${door}/exec` : "");
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ good: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // コピーは押した直後でないとできないので、先に読んでおく
    void fetch("/student-script.txt")
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error())))
      .then((t) => setScript(t.replace("__LEDGER_ID__", link!.files.stock).replace("__APP_URL__", `${config.appOrigin}/`)))
      .catch(() => setError("スクリプトを読めませんでした。つながっているときに、画面を開き直してください。"));
  }, [link]);
  const copy = (text: string, done: string) => navigator.clipboard.writeText(text).then(() => say(done), () => setError("コピーできませんでした。もう一度押してください。"));
  const register = async () => {
    const id = deployId(address);
    if (!id) return setError("アドレスの形が違います。https://script.google.com/macros/s/ で始まり、/exec で終わるものを貼ってください。");
    setError("");
    setBusy(true);
    const secret = code || newKey();
    const ops = [...(code ? [] : [await put(STUDENT_KEY, secret, "学生用の鍵を作る")]), ...(id === door ? [] : [await put(DOOR_KEY, id, "学生用の受け口を登録する")])];
    for (const op of ops) await engine.sent(op);
    const got = await check(id, secret);
    setBusy(false);
    setResult(got);
    if (got.good) {
      say("つながりました");
      onClose();
    }
  };
  return (
    <form
      className={s.edit}
      onSubmit={(e) => {
        e.preventDefault();
        void register();
      }}
    >
      <h3>受け口を準備する</h3>
      <p className={s.sub}>PC で行います。10分ほどかかり、はじめの1回だけです。</p>
      <ol className={s.steps}>
        <li>
          <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">
            Google Apps Script の新しいプロジェクト
          </a>
          を、{link!.account} で開き、左上の名前を「ラボ台帳の受け口」に変える{door && "（貼り直すときは、前に作ったプロジェクトを開く）"}
        </li>
        <li>
          <span>「コード.gs」の中身を全部消し、これを貼る</span>
          <div className={s.actions}>
            <button type="button" className={s.line} disabled={!script} onClick={() => void copy(script, "スクリプトをコピーしました")}>
              スクリプトをコピー
            </button>
          </div>
        </li>
        <li>
          <span>左の歯車（プロジェクトの設定）で「appsscript.json」を表示する印を付け、エディタに戻って開き、中身をこれに置き換える</span>
          <div className={s.actions}>
            <button type="button" className={s.line} onClick={() => void copy(MANIFEST, "設定をコピーしました")}>
              設定をコピー
            </button>
          </div>
        </li>
        <li>保存して「コード.gs」に戻り、上の一覧で「start」を選んで「実行」を押し、許可する。「このアプリは確認されていません」と出たら、自分で作ったスクリプトなので「詳細」から進む</li>
        <li>{door ? "「デプロイ」→「デプロイを管理」→ 鉛筆 → バージョン「新バージョン」→「デプロイ」を押す（アドレスは変わらない）" : "「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」を選ぶ。「次のユーザーとして実行」は自分、「アクセスできるユーザー」は「全員」にして「デプロイ」を押す"}</li>
        <li>出てきた「ウェブアプリ」の URL をここに貼り、「登録して確かめる」を押す</li>
      </ol>
      <TextField label="ウェブアプリの URL" value={address} onChange={setAddress} error={error || undefined} />
      <Result result={result} />
      <div className={s.actions}>
        <button className={s.solid} disabled={busy || !connected || !address.trim()}>
          {busy ? "確かめています" : "登録して確かめる"}
        </button>
        <button type="button" className={s.quiet} onClick={onClose}>
          閉じる
        </button>
      </div>
      <p className={s.sub}>Google の許可の画面には「すべてのスプレッドシート」と出ますが、このスクリプトが読み書きするのは「試薬と消耗品」の台帳だけです。</p>
    </form>
  );
}
