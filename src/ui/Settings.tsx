import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import { MINUTES } from "../core/lock";
import { clockJst, dateJst } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { confirm, say } from "./dialog";
import { addPasskey, changePassword, hasPasskey, lockMinutes, lockNow, removePasskey, setLockMinutes } from "./lock";
import { checkNew, reason } from "./LockScreen";
import { nav } from "./nav";
import { canUsePasskey, passkeyName } from "./passkey";
import { connect, disconnect, drive, engine, useConnection, useEngine } from "./services";
import s from "./ui.module.css";
import { applyUpdate, checkUpdate, useUpdateReady } from "./update";

const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

export function Settings() {
  const { phase, link, ops, syncedAt } = useEngine();
  const { connected } = useConnection();
  const updateReady = useUpdateReady();
  const forget = async () => {
    const waiting = ops.length ? `まだ送っていない記録が ${ops.length}件 あります。一緒に消えて、元に戻せません。\n` : "";
    if (await confirm({ title: "接続をやめますか", body: `${waiting}この端末の写しを消します。Google ドライブの台帳は残ります。`, action: "接続をやめる" })) await disconnect();
  };
  return (
    <div className={s.columns}>
      <div>
        <section className={s.section}>
          <h2>Google ドライブ</h2>
          {phase !== "ready" || !link ? (
            <ConnectPanel />
          ) : (
            <>
              <div className={s.row}>
                <span>アカウント</span>
                <span className={s.value}>
                  {link.account}
                  <button className={s.text} onClick={forget}>
                    接続をやめる
                  </button>
                </span>
              </div>
              {!connected && (
                <div className={s.row}>
                  <span>つながっていません</span>
                  <button className={s.solid} onClick={() => void connect()}>
                    つなぎ直す
                  </button>
                </div>
              )}
              <div className={s.row}>
                <span>研究費と備品</span>
                <a className={s.text} href={sheetUrl(link.files.funds)} target="_blank" rel="noreferrer">
                  台帳を開く
                </a>
              </div>
              <div className={s.row}>
                <span>試薬と消耗品</span>
                <a className={s.text} href={sheetUrl(link.files.stock)} target="_blank" rel="noreferrer">
                  台帳を開く
                </a>
              </div>
              <div className={s.row}>
                <span>この端末に残る写し</span>
                <span className={s.value}>
                  {syncedAt ? `${dateJst(syncedAt).slice(5).replace("-", "/")} ${clockJst(syncedAt)} のもの` : "なし"}
                  <button className={s.text} onClick={() => void engine.sync()} disabled={!connected}>
                    同期
                  </button>
                </span>
              </div>
            </>
          )}
        </section>
        <section className={s.section}>
          <h2>ラベル</h2>
          <div className={s.row}>
            <span>用紙</span>
            <span className={s.value}>62 × 29 mm（DK-1209）</span>
          </div>
          <div className={s.row}>
            <span>試し刷り</span>
            <button className={s.line} onClick={() => void nav.push({ page: "test-label" })}>
              試し刷りへ
            </button>
          </div>
        </section>
      </div>
      <div>
        {phase === "ready" && (
          <section className={s.section}>
            <h2>注文のメール</h2>
            <SettingRow name="名乗り" setting="メール_名乗り" example="〇〇大学の〇〇です。" />
            <SettingRow name="署名" setting="メール_署名" example={"〇〇大学 〇〇研究室\n〇〇"} multiline />
            <SettingRow name="納品先" setting="メール_納品先" example="〇〇研究室の実験室" multiline />
          </section>
        )}
        <LockSection />
        <section className={s.section}>
          <h2>アプリ</h2>
          <div className={s.row}>
            <span>アプリの版</span>
            <span className={s.value}>
              {__APP_VERSION__}（{__COMMIT__}）
              <button className={s.text} onClick={updateReady ? applyUpdate : () => void checkUpdate().then(say)}>
                {updateReady ? "更新する" : "更新を確かめる"}
              </button>
            </span>
          </div>
          <div className={s.row}>
            <span>使い方の手引き</span>
            <a className={s.text} href={config.guideUrl} target="_blank" rel="noreferrer">
              開く
            </a>
          </div>
        </section>
      </div>
    </div>
  );
}

function SettingRow({ name, setting, example, multiline }: { name: string; setting: string; example: string; multiline?: boolean }) {
  useEngine();
  const saved = engine.setting("funds", setting);
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const dirty = draft !== null && draft !== saved;
  const editing = draft !== null;
  useEffect(() => {
    if (!dirty) return;
    nav.setGuard(() => confirm({ title: "入力をやめますか", body: "まだ保存していない内容は消えます。", action: "入力をやめる" }));
    return () => nav.setGuard(null);
  }, [dirty]);
  useEffect(() => {
    if (editing) field.current?.focus();
  }, [editing]);
  if (draft === null)
    return (
      <div className={s.row}>
        <span>{name}</span>
        <span className={s.value}>
          {saved || <span className={s.sub}>まだ入れていません</span>}
          <button className={s.text} aria-label={`${name}を変える`} onClick={() => setDraft(saved)}>
            変える
          </button>
        </span>
      </div>
    );
  const save = async () => {
    const value = multiline ? draft.trim() : draft.replace(/\s*\n\s*/g, " ").trim();
    setDraft(null);
    if (value === saved) return;
    await engine.saveSetting("funds", setting, value, `注文のメールの${name}を変える`);
    say("保存しました");
  };
  return (
    <form
      className={s.edit}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label>
        {name}
        <textarea ref={field} className={s.input} rows={multiline ? 3 : 1} value={draft} placeholder={`例：${example}`} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <div className={s.actions}>
        <button className={s.solid}>保存する</button>
        <button type="button" className={s.quiet} onClick={() => setDraft(null)}>
          やめる
        </button>
      </div>
    </form>
  );
}

const duration = (minutes: number) => (minutes < 60 ? `${minutes}分` : `${minutes / 60}時間`);

type LockForm = "password" | "passkey" | null;
function LockSection() {
  const [minutes, setMinutes] = useState(lockMinutes);
  const [open, setOpen] = useState<LockForm>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [passkey, setPasskey] = useState<boolean | null>(null);
  const { connected } = useConnection();
  useEffect(() => {
    void Promise.all([hasPasskey(), canUsePasskey()]).then(([has, can]) => setPasskey(has || can ? has : null));
  }, []);
  const show = (form: LockForm) => {
    setError("");
    setOpen(form);
  };
  const submit = async (form: HTMLFormElement) => {
    const data = new FormData(form);
    const current = String(data.get("current"));
    const next = String(data.get("next"));
    const wrong = open === "password" ? checkNew(next, String(data.get("again"))) : "";
    setError(wrong);
    if (wrong) return;
    setBusy(true);
    try {
      if (!(open === "password" ? await changePassword(drive, current, next) : await addPasskey(current))) setError("いまのパスワードが違います。");
      else {
        if (open === "passkey") setPasskey(true);
        say(open === "password" ? "マスターパスワードを変えました" : `${passkeyName} で開けるようにしました`);
        setOpen(null);
      }
    } catch (e) {
      setError(reason(e));
    }
    setBusy(false);
  };
  const stop = async () => {
    if (!(await confirm({ title: `${passkeyName} で開くのをやめますか`, body: "この端末では、マスターパスワードで開くようになります。", action: "使うのをやめる" }))) return;
    await removePasskey();
    setPasskey(false);
  };
  const field = (name: string, label: string, kind: "current-password" | "new-password") => (
    <label>
      {label}
      <input name={name} type="password" className={s.input} autoComplete={kind} autoFocus={name === "current"} required />
    </label>
  );
  return (
    <section className={s.section}>
      <h2>ロック</h2>
      <label className={s.row}>
        <span>さわらないときにロックするまで</span>
        <select
          className={s.select}
          value={minutes}
          onChange={(e) => {
            const next = Number(e.target.value);
            setMinutes(next);
            void setLockMinutes(next);
          }}
        >
          {MINUTES.map((m) => (
            <option key={m} value={m}>
              {duration(m)}
            </option>
          ))}
        </select>
      </label>
      {passkey !== null && (
        <div className={s.row}>
          <span>{passkeyName} で開く</span>
          <button className={s.text} onClick={() => (passkey ? void stop() : show("passkey"))}>
            {passkey ? "使うのをやめる" : "使う"}
          </button>
        </div>
      )}
      <div className={s.row}>
        <span>マスターパスワード</span>
        <span className={s.value}>
          {connected ? null : "つながっているときに変えられます"}
          <button className={s.text} disabled={!connected} onClick={() => show("password")}>
            パスワードを変える
          </button>
        </span>
      </div>
      {open && (
        <form
          key={open}
          className={s.edit}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          {field("current", "いまのパスワード", "current-password")}
          {open === "password" && field("next", "新しいパスワード", "new-password")}
          {open === "password" && field("again", "もう一度", "new-password")}
          {error && (
            <p role="alert" className={s.warn}>
              {error}
            </p>
          )}
          <div className={s.actions}>
            <button className={s.solid} disabled={busy}>
              {open === "password" ? "変える" : `${passkeyName} を使う`}
            </button>
            <button type="button" className={s.quiet} onClick={() => setOpen(null)}>
              やめる
            </button>
          </div>
        </form>
      )}
      <div className={s.row}>
        <span>席を離れるとき</span>
        <button className={s.line} onClick={() => void lockNow()}>
          いまロックする
        </button>
      </div>
    </section>
  );
}
