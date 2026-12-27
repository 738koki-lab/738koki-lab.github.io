/** 試薬の台帳の共有（設定の画面と、共有された側が使い始めるところ）。 */
import { useEffect, useState } from "react";
import { config } from "../config";
import type { Sharing } from "../core/google/drive";
import { ApiError } from "../core/google/http";
import { MAIL, NAME_KEY } from "../core/stock";
import { confirm, say } from "./dialog";
import { API_MESSAGES, AUTH_MESSAGES } from "./messages";
import { TextField } from "./parts";
import { connect, drive, engine, useConnection, useEngine } from "./services";
import s from "./ui.module.css";

const failed = (e: unknown) => (e instanceof ApiError ? (e.code === "missing" ? "台帳が見つかりません。" : e.detail ? `Google に断られました（${e.detail}）。` : API_MESSAGES[e.code]) : "うまくいきませんでした。もう一度試してください。");
const linkOf = (file: string) => `${config.appOrigin}/#join=${file}`;

export function ShareSection() {
  const { link } = useEngine();
  const { connected } = useConnection();
  const [stock, setStock] = useState<Sharing | null>(null);
  const [leak, setLeak] = useState<string[]>([]);
  const [mail, setMail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const files = link!.files;
  const load = async () => {
    try {
      setStock(await drive.sharing(files.stock));
      setLeak((await drive.sharing(files.funds)).people.map((p) => p.emailAddress ?? "リンクを知っている人"));
    } catch (e) {
      setError(failed(e));
    }
  };
  useEffect(() => void (connected && load()), [connected, files.stock]);
  const run = async (job: () => Promise<void>, done: string) => {
    setBusy(true);
    setError("");
    try {
      await job();
      await load();
      say(done);
    } catch (e) {
      setError(failed(e));
    }
    setBusy(false);
  };
  const add = async () => {
    const address = mail.normalize("NFKC").trim();
    if (!MAIL.test(address)) return setError("メールアドレスを確かめてください。");
    const ok = await confirm({
      title: "消耗品の台帳を共有しますか",
      body: `${address}\n「試薬と消耗品」の台帳だけを、編集できる人として共有します。単価、業者、注文日、メモも見えます。研究費、支出、備品は見えません。\nGoogle から相手に、使い始めるためのリンクが入ったメールが届きます。`,
      action: "共有する",
    });
    if (!ok) return;
    const message = `ラボ台帳の「試薬と消耗品」を共有します。次のリンクから使い始めてください。\n${linkOf(files.stock)}`;
    await run(async () => {
      await drive.share(files.stock, address, message);
      setMail("");
    }, "共有しました");
  };
  const remove = async (id: string, name: string) => {
    if (await confirm({ title: "共有をやめますか", body: `${name} は、この台帳を開けなくなります。これまでの記録は残ります。`, action: "共有をやめる" })) await run(() => drive.unshare(files.stock, id), "共有をやめました");
  };
  const copy = () => navigator.clipboard.writeText(linkOf(files.stock)).then(() => say("リンクをコピーしました"), () => say(linkOf(files.stock)));
  return (
    <section className={s.section}>
      <h2>消耗品の共有</h2>
      <MyName />
      {leak.length > 0 && (
        <p role="alert" className={s.warn}>
          「研究費と備品」の台帳も、{leak.join("、")} に見える状態です。Google ドライブで、このファイルか「ラボ台帳」フォルダの共有を外してください。
        </p>
      )}
      {!connected ? (
        <p className={s.sub}>共有は、Google につながっているときに変えられます。</p>
      ) : !stock ? (
        <p className={s.sub}>{error || "確かめています。"}</p>
      ) : !stock.mine ? (
        <div className={s.row}>
          <span>消耗品の台帳</span>
          <span className={s.value}>{stock.owner || "ほかの人"} から共有されています</span>
        </div>
      ) : (
        <>
          {stock.people.map((p) => (
            <div key={p.id} className={s.row}>
              <span>共有している人</span>
              <span className={s.value}>
                {p.emailAddress ?? "リンクを知っている人"}
                <button className={s.text} disabled={busy} aria-label={`${p.emailAddress ?? "リンク"}の共有をやめる`} onClick={() => void remove(p.id, p.emailAddress ?? "リンクを知っている人")}>
                  やめる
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
            <TextField label="共有する人の Google アカウント" type="email" value={mail} onChange={setMail} />
            {error && (
              <p role="alert" className={s.warn}>
                {error}
              </p>
            )}
            <div className={s.actions}>
              <button className={s.solid} disabled={busy || !mail.trim()}>
                消耗品の台帳を共有する
              </button>
              {stock.people.length > 0 && (
                <button type="button" className={s.text} onClick={() => void copy()}>
                  使い始めるリンクをコピー
                </button>
              )}
            </div>
            <p className={s.sub}>共同で運営する人を、ここで足します。学生は足さず、下の「学生の記録とメール」を使います。</p>
          </form>
        </>
      )}
    </section>
  );
}

function MyName() {
  const { link, readOnly } = useEngine();
  const key = NAME_KEY + link!.account;
  const saved = engine.setting("stock", key);
  const [draft, setDraft] = useState<string | null>(null);
  const save = async () => {
    const name = draft!.trim();
    setDraft(null);
    if (name === saved) return;
    await engine.saveSetting("stock", key, name, "記録に残す名前を変える");
    say("保存しました");
  };
  return draft === null ? (
    <div className={s.row}>
      <span>記録に残す自分の名前</span>
      <span className={s.value}>
        {saved || <span className={s.sub}>決めていません（メールアドレスを残します）</span>}
        <button className={s.text} aria-label="自分の名前を変える" disabled={readOnly} onClick={() => setDraft(saved)}>
          変える
        </button>
      </span>
    </div>
  ) : (
    <form
      className={s.edit}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <TextField label="記録に残す自分の名前" value={draft} onChange={setDraft} />
      <div className={s.actions}>
        <button className={s.solid}>保存する</button>
        <button type="button" className={s.quiet} onClick={() => setDraft(null)}>
          やめる
        </button>
      </div>
    </form>
  );
}

/** 共有のリンクから開いたとき */
export function JoinPanel() {
  const { invite, account, ops, link } = useEngine();
  const { error } = useConnection();
  const waiting = ops.length > 0;
  return (
    <section className={s.card}>
      <h2>共有された消耗品の台帳を使う</h2>
      <p>
        {account} で、共有された「試薬と消耗品」の台帳を使います。研究費と備品の台帳は、あなたの Google ドライブに別に作り、相手には見えません。
        {link && "いままでの消耗品の台帳は、Google ドライブに残ります。"}
      </p>
      {!invite!.open && <p>次の画面で「ラボ台帳 試薬と消耗品」を選んでください。出てこなければ、共有されたアカウントでつないでいるかを確かめてください。</p>}
      {error && (
        <p role="alert" className={s.warn}>
          {AUTH_MESSAGES[error]}
        </p>
      )}
      {waiting && <p className={s.warn}>まだ送っていない記録が {ops.length}件あります。送り終わってから切り替えてください。</p>}
      <div className={s.actions}>
        {invite!.open ? (
          <button className={s.solid} disabled={waiting} onClick={() => void engine.join()}>
            この台帳を使う
          </button>
        ) : (
          <button className={s.solid} onClick={() => void connect(false, { file: invite!.file, account })}>
            Google の画面で台帳を選ぶ
          </button>
        )}
        <button className={s.text} onClick={() => void connect(true)}>
          別のアカウントでつなぐ
        </button>
        <button className={s.quiet} onClick={() => void engine.decline()}>
          使わない
        </button>
      </div>
    </section>
  );
}
