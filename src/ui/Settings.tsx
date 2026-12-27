import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import { parseMonths, trashList, yen } from "../core/book";
import { allTables, toXlsx } from "../core/export";
import { MINUTES } from "../core/lock";
import { parseYen } from "../core/money";
import { clockJst, dateJst } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { confirm, say } from "./dialog";
import { addPasskey, changePassword, hasPasskey, lockMinutes, lockNow, removePasskey, setLockMinutes } from "./lock";
import { checkNew, reason } from "./LockScreen";
import { nav } from "./nav";
import { canUsePasskey, passkeyName } from "./passkey";
import { connect, disconnect, drive, engine, useConnection, useEngine } from "./services";
import { saveFile, todayJst, useBook } from "./parts";
import { PlacesSection } from "./Places";
import { ShareSection } from "./Share";
import { XLSX } from "./Spend";
import { StudentSection } from "./StudentSetup";
import l from "./ledger.module.css";
import s from "./ui.module.css";
import { applyUpdate, checkUpdate, useUpdateReady } from "./update";

const days = (v: string) => (/^[1-9]\d{0,2}$/.test(v.normalize("NFKC").trim()) && Number(v.normalize("NFKC")) <= 365 ? v.normalize("NFKC").trim() : null);
const sheetUrl = (id: string) => `https://docs.google.com/spreadsheets/d/${encodeURIComponent(id)}/edit`;

export function Settings() {
  const { phase, link, ops, syncedAt, copies } = useEngine();
  const { rules, vendors } = useBook();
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
        {phase === "ready" && (
          <>
            <section className={s.section}>
              <h2>法人カード</h2>
              <SettingRow name="使えない月" setting="カード_使えない月" example="2,3" shown={rules.cardMonths.length ? rules.cardMonths.map((m) => `${m}月`).join("、") : "なし"} check={(v) => parseMonths(v)?.join(",") ?? null} hint="1〜12 の数字を、カンマで区切って入れてください。" />
              <SettingRow name="書類の期限の日数" setting="カード_書類の期限日数" example="14" shown={`届いた日から ${rules.cardDays}日以内`} check={days} hint="1〜365 の数字で入れてください。" />
            </section>
            <section className={s.section}>
              <h2>立替払い</h2>
              <SettingRow name="請求書の期限の日数" setting="立替_期限日数" example="14" shown={`支払った日の翌日から ${rules.claimDays}日以内`} check={days} hint="1〜365 の数字で入れてください。" />
              <SettingRow name="事前の承認が要る額" setting="立替_事前承認の額" example="500,000" shown={`1件 ${yen(rules.approvalFrom)}以上`} check={(v) => ((parseYen(v) ?? 0) > 0 ? String(parseYen(v)) : null)} hint="金額を数字で入れてください。" />
            </section>
          </>
        )}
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
        {phase === "ready" && (
          <section className={s.section}>
            <div className={l.sectionHead}>
              <h2>業者</h2>
              <button className={s.line} onClick={() => void nav.push({ page: "vendor" })}>
                業者を追加
              </button>
            </div>
            <ul className={l.vendors}>
              {vendors.map((v) => (
                <li key={v.id}>
                  <button onClick={() => void nav.push({ page: "vendor", id: v.id })}>
                    <strong>{v.cells["名前"]}</strong>
                    <span>{v.cells["注文のしかた"]}</span>
                    <span>{v.cells["メールアドレス"] ?? v.cells["電話"] ?? v.cells["サイト"]}</span>
                    <span>{v.cells["請求書も要る"] === "はい" ? "カードは請求書も" : ""}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <LockSection />
        {phase === "ready" && link && <PlacesSection />}
        {phase === "ready" && link && <ShareSection />}
        {phase === "ready" && link && <StudentSection />}
        {phase === "ready" && (
          <section className={s.section}>
            <h2>記録</h2>
            <div className={s.row}>
              <span>ごみ箱</span>
              <span className={s.value}>
                {trashList(copies).length}件
                <button className={s.text} aria-label="ごみ箱を開く" onClick={() => void nav.push({ page: "trash" })}>
                  開く
                </button>
              </span>
            </div>
            <div className={s.row}>
              <span>手元の一覧をまとめて取り込む</span>
              <button className={s.line} onClick={() => void nav.push({ page: "import" })}>
                Excel から取り込む
              </button>
            </div>
            <div className={s.row}>
              <span>すべての記録を書き出す</span>
              <button className={s.line} onClick={() => void saveFile(`ラボ台帳_すべての記録_${todayJst()}.xlsx`, toXlsx(allTables(copies)), XLSX)}>
                Excel
              </button>
            </div>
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

/** check は、入れた文字を台帳に書く形に直す。直せなければ null を返し、hint を出す */
function SettingRow({ name, setting, example, multiline, shown, check, hint }: { name: string; setting: string; example: string; multiline?: boolean; shown?: string; check?: (v: string) => string | null; hint?: string }) {
  const [wrong, setWrong] = useState(false);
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
          {shown ?? (saved || <span className={s.sub}>まだ入れていません</span>)}
          <button className={s.text} aria-label={`${name}を変える`} onClick={() => setDraft(saved)}>
            変える
          </button>
        </span>
      </div>
    );
  const save = async () => {
    const typed = multiline ? draft.trim() : draft.replace(/\s*\n\s*/g, " ").trim();
    const value = check ? check(typed) : typed;
    setWrong(value === null);
    if (value === null) return;
    setDraft(null);
    if (value === saved) return;
    await engine.saveSetting("funds", setting, value, `設定の「${name}」を変える`);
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
      {wrong && (
        <p role="alert" className={s.warn}>
          {hint}
        </p>
      )}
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
