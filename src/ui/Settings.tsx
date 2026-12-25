import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import { clockJst, dateJst } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { confirm, say } from "./dialog";
import { nav } from "./nav";
import { connect, disconnect, engine, useConnection, useEngine } from "./services";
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
