import { useState } from "react";
import type { Value } from "../core/cells";
import type { Operation } from "../core/sync/model";
import { clockJst, dateJst } from "../core/time";
import { PageHead } from "./PageHead";
import { confirm } from "./dialog";
import { API_MESSAGES, problemText } from "./messages";
import { nav } from "./nav";
import { connect, engine, useConnection, useEngine } from "./services";
import s from "./ui.module.css";

/** 仕様 6.6 の表示。確認が要るものを先に出す。 */
export function useSyncState(): { text: string; tone: "good" | "wait" | "warn"; act: () => void } {
  const { phase, ops, problems, busy, syncedAt } = useEngine();
  const { connected } = useConnection();
  const queue = ops.length ? `送信待ち ${ops.length}件` : "";
  if (ops.some((o) => o.conflict || o.refused) || problems.length)
    return { text: "確認が必要です", tone: "warn", act: () => void nav.push({ page: "sync" }) };
  if (busy) return { text: "同期しています", tone: "wait", act: () => {} };
  if (!connected) return { text: ["つながっていません", queue].filter(Boolean).join("　"), tone: "warn", act: () => void connect() };
  if (phase !== "ready") return { text: "台帳を選んでください", tone: "warn", act: () => void nav.push({ page: "home" }) };
  if (queue || !syncedAt) return { text: queue || "まだ同期していません", tone: "wait", act: () => void engine.sync() };
  const day = dateJst(syncedAt) === dateJst(Date.now()) ? "" : `${dateJst(syncedAt).slice(5).replace("-", "/")} `;
  return { text: `${day}${clockJst(syncedAt)} に同期しました`, tone: "good", act: () => void engine.sync() };
}

export function SyncStatus() {
  const { text, tone, act } = useSyncState();
  const { error } = useEngine();
  return (
    <button className={s.status} onClick={act} title={error ? API_MESSAGES[error] : "押すと同期します"}>
      <span className={s.dot} data-tone={tone} />
      {text}
    </button>
  );
}

export function SyncPage() {
  const { ops, problems, error } = useEngine();
  const stuck = ops.filter((o) => o.conflict || o.refused);
  return (
    <>
      <PageHead title="確認が必要です" back />
      {error && <p className={s.warn}>{API_MESSAGES[error]}</p>}
      {stuck.map((op) => (op.conflict ? <ConflictCard key={op.id} op={op} /> : <RefusedCard key={op.id} op={op} />))}
      {problems.length > 0 && (
        <section className={s.section}>
          <h2>台帳の読めない値</h2>
          {problems.map((p) => (
            <div key={`${p.sheet}/${p.row}/${p.column}/${p.kind}`} className={s.row}>
              <span>{problemText(p)}</span>
            </div>
          ))}
          <p className={s.sub}>スプレッドシートで直すと、次の同期で消えます。</p>
        </section>
      )}
      {!stuck.length && !problems.length && <p>確認することはありません。</p>}
    </>
  );
}

const show = (v: Value) => (v === null || v === "" ? "（空）" : typeof v === "number" ? v.toLocaleString("ja-JP") : v);

function ConflictCard({ op }: { op: Operation }) {
  const c = op.conflict!;
  const [choice, setChoice] = useState<Record<string, "mine" | "theirs">>({});
  const at = c.at.slice(0, 16).replace("T", " ").replaceAll("-", "/");
  if (c.trashed)
    return (
      <section className={s.card}>
        <h2>{op.label}</h2>
        <p>
          この記録は、{at} にごみ箱に入れられています（{c.by}）。
        </p>
        <div className={s.actions}>
          <button className={s.solid} onClick={() => void engine.resolve(op.id, {}, true)}>
            戻して書く
          </button>
          <button className={s.quiet} onClick={() => void engine.resolve(op.id, {}, false)}>
            やめる
          </button>
        </div>
      </section>
    );
  return (
    <section className={s.card}>
      <h2>{op.label}</h2>
      <p>
        同じ項目が、{at} に別の値に変わっていました（{c.by}）。残すほうを選んでください。
      </p>
      {c.columns.map(({ name, mine, theirs }) => (
        <fieldset key={name} className={s.pick}>
          <legend>{name}</legend>
          {(["mine", "theirs"] as const).map((side) => (
            <label key={side} className={s.option}>
              <input type="radio" name={`${op.id}/${name}`} checked={choice[name] === side} onChange={() => setChoice({ ...choice, [name]: side })} />
              <span>
                <span className={s.sub}>{side === "mine" ? "この端末で入れた値" : "台帳の値"}</span>
                <br />
                {show(side === "mine" ? mine : theirs)}
              </span>
            </label>
          ))}
        </fieldset>
      ))}
      <button className={s.solid} disabled={c.columns.some((x) => !choice[x.name])} onClick={() => void engine.resolve(op.id, choice, false)}>
        選んだ値にする
      </button>
    </section>
  );
}

const RefusedCard = ({ op }: { op: Operation }) => (
  <section className={s.card}>
    <h2>送れませんでした：{op.label}</h2>
    <p>{op.refused}</p>
    <div className={s.actions}>
      <button className={s.solid} onClick={() => void engine.retry(op.id)}>
        もう一度送る
      </button>
      <button
        className={s.quiet}
        onClick={async () => {
          if (await confirm({ title: "この記録をやめますか", body: `「${op.label}」のうち、まだ台帳に書いていない分を消します。元に戻せません。`, action: "記録をやめる" })) await engine.discard(op.id);
        }}
      >
        記録をやめる
      </button>
    </div>
  </section>
);
