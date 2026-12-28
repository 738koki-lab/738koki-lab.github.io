/** 学生の画面（仕様 8.3）。Google アカウントもパスワードも使わず、受け口のスクリプトだけと話す。 */
import { useCallback, useEffect, useRef, useState } from "react";
import { takeOpened } from "../core/google/oauth";
import { TEST_NUMBER } from "../core/numbers";
import { monthDay } from "../core/book";
import type { StudentLink } from "../core/store";
import { ulid } from "../core/ulid";
import { talk, type Answer, type Ask, type Card } from "../script/talk";
import { confirm, DialogHost } from "../ui/dialog";
import { Icon, Logo } from "../ui/icons";
import { Stepper, TextField } from "../ui/parts";
import { withUnit } from "../core/stock";
import { Danger, NumberStepper, stateClass } from "../ui/Reagents";
import { Scan } from "../ui/Scan";
import { applyUpdate, useUpdateReady } from "../ui/update";
import { dropStudent, saveStudent } from "./link";
import l from "../ui/ledger.module.css";
import s from "../ui/ui.module.css";

type Doing = "open" | "finish" | "take" | "use" | "request" | "undo";
type Extra = { count: number; note?: string } | { target: string; was: Card["state"] } | object;
const DONE: Record<Exclude<Doing, "undo">, string> = { open: "開封を記録しました", finish: "使い切りを記録しました", take: "1つ取り出しました", use: "使った数を記録しました", request: "再発注を依頼しました" };
const LOST = "届きませんでした。通信を確かめて、もう一度押してください。二重には記録されません。";

export function Student({ link }: { link: StudentLink }) {
  const [name, setName] = useState(link.name);
  const [naming, setNaming] = useState(!link.name);
  const [scanning, setScanning] = useState(false);
  const [number, setNumber] = useState(() => takeOpened());
  const ready = useUpdateReady();
  useEffect(() => void (ready && !number && !scanning && applyUpdate()), [ready, number, scanning]);
  const read = (n: string) => {
    setScanning(false);
    setNumber(n);
  };
  if (scanning) return <Scan onNumber={read} onClose={() => setScanning(false)} />;
  return (
    <main className={l.student}>
      <div className={s.wrap}>
        {naming ? (
          <Name
            value={name}
            onSave={(next) => {
              setName(next);
              setNaming(false);
              void saveStudent({ ...link, name: next });
            }}
          />
        ) : number ? (
          <Item key={number} link={link} name={name} number={number} onScan={() => setScanning(true)} onClose={() => setNumber(null)} onName={() => setNaming(true)} />
        ) : (
          <>
            <h1 className={l.studentBrand}>
              <Logo />
              消耗品の記録
            </h1>
            <button className={`${s.solid} ${l.studentScan}`} onClick={() => setScanning(true)}>
              <Icon name="scan" size={32} />
              ラベルを読み取る
            </button>
            <p className={s.sub}>スマートフォンの標準のカメラでラベルを読んでも、ここに来ます。</p>
            <div className={s.row}>
              <span>記録に残す名前</span>
              <span className={s.value}>
                {name}
                <button className={s.text} onClick={() => setNaming(true)}>
                  変える
                </button>
              </span>
            </div>
            <button className={s.text} onClick={() => void leave()}>
              この端末の登録を消す
            </button>
          </>
        )}
      </div>
      <DialogHost />
    </main>
  );
}
async function leave(): Promise<void> {
  if (await confirm({ title: "登録を消しますか", body: "この端末から記録できなくなります。もう一度使うときは「はじめの QR」を読みます。これまでの記録は消えません。", action: "消す" })) await dropStudent();
}

function Name({ value, onSave }: { value: string; onSave: (name: string) => void }) {
  const [draft, setDraft] = useState(value);
  const next = draft.replace(/\s+/g, " ").trim().slice(0, 30);
  return (
    <>
      <h1 className={l.studentBrand}>
        <Logo />
        消耗品の記録
      </h1>
      <form
        className={s.edit}
        onSubmit={(e) => {
          e.preventDefault();
          if (next) onSave(next);
        }}
      >
        <TextField label="あなたの名前" value={draft} onChange={setDraft} />
        <p className={s.sub}>だれが記録したかを残すために使います。この端末に保存するので、入れるのは1回だけです。</p>
        <button className={`${s.solid} ${s.big}`} disabled={!next}>
          決める
        </button>
      </form>
    </>
  );
}

function Item({ link, name, number, onScan, onClose, onName }: { link: StudentLink; name: string; number: string; onScan: () => void; onClose: () => void; onName: () => void }) {
  const test = number === TEST_NUMBER;
  const [card, setCard] = useState<Card | null>(null);
  const [error, setError] = useState(test ? "試しのラベルです。" : "");
  const [busy, setBusy] = useState(!test);
  const [last, setLast] = useState<{ what: Exclude<Doing, "undo">; op: string; was: Card["state"] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [used, setUsed] = useState(1);
  /** 返事が届かなかった操作。同じ操作を押し直したら、同じ番号で送る */
  const retry = useRef<{ what: string; op: string } | null>(null);

  const send = useCallback(
    async (ask: Ask): Promise<Card | null> => {
      setBusy(true);
      setError("");
      let got: Answer | null = null;
      try {
        got = await talk(link.id, ask);
      } catch {
        setError(ask.do === "look" ? "台帳に届きませんでした。通信を確かめて、もう一度試してください。" : LOST);
      }
      setBusy(false);
      if (!got) return null;
      if (!got.ok) {
        retry.current = null;
        setError(got.error);
        return null;
      }
      if (!("card" in got)) return null;
      setCard(got.card);
      return got.card;
    },
    [link.id],
  );
  const look = useCallback(() => void send({ do: "look", key: link.key, number }), [send, link.key, number]);
  useEffect(() => void (test || look()), [test, look]);

  const record = async (what: Doing, extra: Extra = {}) => {
    const mark = JSON.stringify([what, extra]);
    const op = retry.current?.what === mark ? retry.current.op : ulid();
    retry.current = { what: mark, op };
    const was = card?.state ?? null;
    const next = await send({ do: what, key: link.key, number, name, op, ...extra } as Ask);
    if (!next) return;
    retry.current = null;
    setLast(what === "undo" ? null : { what, op, was });
    setUsed(1);
    setAsking((what === "finish" || (what === "use" && next.state === "使い切り")) && !next.requested && !next.ordered);
  };
  const inner = card?.state === "未開封" || card?.state === "開封中" ? card.inner : null;
  const told = card?.requested ? `${monthDay(card.requested.day)}に、${card.requested.by}が${card.requested.count}${card.unit}の再発注を依頼しています。` : card?.ordered ? `${monthDay(card.ordered.day)}に、${card.ordered.by}が${card.ordered.count}${card.unit}を発注しました。届くのを待っています。` : "";
  return (
    <>
      <header className={l.cardHead}>
        <button className={s.round} aria-label="はじめの画面に戻る" onClick={onClose}>
          <Icon name="back" />
        </button>
        <span className={l.mono}>{number}</span>
      </header>
      {!card && busy && <p aria-busy="true">台帳を確かめています。</p>}
      {last && !busy && (
        <div className={l.studentDone} role="status">
          <span>{DONE[last.what]}</span>
          <button className={s.text} onClick={() => void record("undo", { target: last.op, was: last.was })}>
            取り消す
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className={s.warn}>
          {error}
        </p>
      )}
      {!card && !busy && !test && (
        <button className={s.line} onClick={look}>
          もう一度試す
        </button>
      )}
      {card && (
        <article className={l.detail}>
          <header>
            <h1 className={l.itemName}>{card.name}</h1>
            <span className={s.sub}>{card.sub}</span>
          </header>
          {card.hazards.length > 0 && <Danger item={{ hazards: card.hazards, sds: /^https?:\/\//i.test(card.sds) ? card.sds : "" }} />}
          {card.state ? (
            <div className={s.row}>
              <span className={stateClass} data-state={card.state}>
                <i aria-hidden="true" />
                {card.state}
              </span>
              <span className={s.sub}>未開封の在庫 {withUnit(card.left, card.unit)}</span>
            </div>
          ) : (
            <p className={l.large}>
              残り {withUnit(card.left, card.unit)}
            </p>
          )}
          {card.place && (
            <div className={s.row}>
              <span>保管場所</span>
              <span>{card.place}</span>
            </div>
          )}
          {inner && (
            <section className={l.studentAsk} aria-label="使った数">
              <div>
                <strong>残り</strong>
                <strong className={l.large}>
                  {inner.left} / {withUnit(inner.full, inner.unit)}
                </strong>
              </div>
              {inner.left > 0 && (
                <>
                  <div className={l.ask}>
                    <strong>使った数</strong>
                    <NumberStepper label="使った数" value={Math.min(used, inner.left)} unit={inner.unit} max={inner.left} onChange={setUsed} />
                  </div>
                  <button className={`${s.solid} ${s.big}`} disabled={busy} onClick={() => void record("use", { count: Math.min(used, inner.left) })}>
                    使った数を記録する
                  </button>
                </>
              )}
            </section>
          )}
          {card.state === "未開封" && (
            <button className={`${inner ? s.line : s.solid} ${s.big}`} disabled={busy} onClick={() => void record("open")}>
              開封を記録する
            </button>
          )}
          {card.state === "開封中" && (
            <button className={`${inner?.left ? s.line : s.solid} ${s.big}`} disabled={busy} onClick={() => void record("finish")}>
              使い切りを記録する
            </button>
          )}
          {card.kind === "消耗品" && (
            <button className={`${s.solid} ${s.big}`} disabled={busy || card.left <= 0} onClick={() => void record("take")}>
              1つ取り出した
            </button>
          )}
          {told ? (
            <p className={s.sub}>{told}</p>
          ) : asking ? (
            <Request card={card} busy={busy} onSend={(count, note) => void record("request", { count, note })} onClose={() => setAsking(false)} />
          ) : (
            <button className={`${s.line} ${s.big}`} disabled={busy} onClick={() => setAsking(true)}>
              再発注を依頼する
            </button>
          )}
          <p className={s.sub}>
            {name} として記録します。
            <button className={s.text} onClick={onName}>
              名前を変える
            </button>
          </p>
        </article>
      )}
      <button className={s.quiet} onClick={onScan}>
        ほかのラベルを読み取る
      </button>
    </>
  );
}
function Request({ card, busy, onSend, onClose }: { card: Card; busy: boolean; onSend: (count: number, note: string) => void; onClose: () => void }) {
  const [count, setCount] = useState(card.count);
  const [note, setNote] = useState("");
  return (
    <section className={l.studentAsk} aria-label="再発注の依頼">
      <div>
        <strong>再発注する数</strong>
        <Stepper label="再発注する数" value={count} unit={card.unit} max={99} onChange={setCount} />
      </div>
      <TextField label="メモ（なくてもよい）" value={note} onChange={setNote} />
      <button className={`${s.solid} ${s.big}`} disabled={busy} onClick={() => onSend(count, note.trim().slice(0, 200))}>
        この数で依頼する
      </button>
      <button className={s.quiet} onClick={onClose}>
        依頼しない
      </button>
    </section>
  );
}
