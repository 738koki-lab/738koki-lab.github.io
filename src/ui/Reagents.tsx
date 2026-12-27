import { useState, type ReactNode } from "react";
import { editRow, isOrdered, monthDay } from "../core/book";
import { finishReagent, kucrsMissing, lastCount, onHand, orderCount, ordersOf, openOrder, openRequest, piecesOf, placeName, placeOf, reagentState, requestRow, setLeft, stockLeft, unopenedOf, withUnit, type Item, type Move, type Reagent, type Request, type Stock } from "../core/stock";
import type { Change, Part } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { useWide } from "./device";
import { confirm, say } from "./dialog";
import { PlaceField } from "./Fields";
import { Icon } from "./icons";
import { nav } from "./nav";
import { cancel, comma, commit, commitStock, context, FundName, itemSub, missingItem, Modal, nameOf, slash, Stepper, TextField, todayJst, undoOf, useBook, useStock } from "./parts";
import { DateRow } from "./Spend";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export const shortDay = (date: string | null) => (!date ? "" : fiscalYear(date) === fiscalYear(todayJst()) ? monthDay(date) : slash(date));
export const stateClass = l.reagentState;
export const StateMark = ({ r }: { r: Reagent }) => (
  <span className={l.reagentState} data-state={reagentState(r)}>
    <i aria-hidden="true" />
    {r.scrapped ? "廃棄" : reagentState(r)}
  </span>
);

/** 試薬の1つの行を直す操作を作る */
export const edit = (id: string, set: Record<string, string | null>): Part[] => {
  const r = context().stock.reagents.find((x) => x.id === id);
  const change = r && editRow("試薬", r.row, set);
  return change ? [{ ledger: "stock", changes: [change] }] : [];
};

/** 依頼か発注が、もうあることを伝える文 */
export const orderText = (item: Item, requested: Request | undefined, ordered: Request | undefined) =>
  requested
    ? `${shortDay(requested.at.slice(0, 10))}に、${nameOf(requested.by)}が${requested.count}${item.unit}の再発注を依頼しています。`
    : ordered
      ? `${shortDay(ordered.orderedOn)}に、${nameOf(ordered.orderedBy) || "だれか"}が${ordered.count}${item.unit}を発注しました。届くのを待っています。`
      : "";

/** 1本ずつ管理するものの、1本の詳しい画面 */
export function PieceDetail({ r }: { r: Reagent }) {
  const wide = useWide();
  const stock = useStock();
  const book = useBook();
  const item = stock.items.get(r.item);
  const [finished, setFinished] = useState<{ op: string; scrapped: boolean; changes: Change[] } | null>(null);
  const [asking, setAsking] = useState(false);
  const [counting, setCounting] = useState(false);
  const [used, setUsed] = useState(1);
  const state = reagentState(r);
  const spend = book.spends.find((x) => x.id === r.spend);
  const orders = item ? ordersOf(book, item) : [];
  const moves = stock.moves.filter((m) => m.reagent === r.id);
  const missing = kucrsMissing(r, stock);
  const same = unopenedOf(stock, r.item);
  const requested = item && openRequest(stock, item.id);
  const ordered = item && openOrder(context(), item.id);
  const name = `${item?.name ?? "消耗品"}（${r.number || "番号待ち"}）`;
  const set = (label: string, column: string, value: string | null, undo = false, person?: string) => {
    const before = (r.row.cells[column] ?? null) as string | null;
    const who = person ? { [person]: context().who } : {};
    const parts = edit(r.id, { [column]: value, ...who });
    return parts.length ? commit(`${name}の${label}`, parts, `${label}を記録しました`, undo ? () => edit(r.id, { [column]: before, ...(person ? { [person]: null } : {}) }) : undefined) : Promise.resolve("");
  };
  const finish = async (scrapped: boolean) => {
    if (scrapped && !(await confirm({ title: "廃棄を記録しますか", body: `${name}を、在庫から外します。`, action: "廃棄した" }))) return;
    await close(`${name}の${scrapped ? "廃棄" : "使い切り"}`, finishReagent(context(), r, scrapped), scrapped);
  };
  /** 使い切ったあとは、再発注を尋ねる */
  const close = async (label: string, changes: Change[], scrapped: boolean) => {
    const op = await commit(label, [{ ledger: "stock", changes }]);
    setFinished({ op, scrapped, changes });
  };
  const change = async (left: number, reason: "使った" | "数え直した") => {
    const changes = setLeft(context(), r, left, reason);
    if (!item || !changes.length) return say("数は合っています");
    const label = `${name}を${reason}`;
    setUsed(1);
    if (left === 0) return close(label, changes, false);
    await commitStock(item, label, changes, reason === "使った" ? `${withUnit(r.left! - left, item.innerUnit)} 使いました。残り ${withUnit(left, item.innerUnit)}。` : `残りを ${withUnit(left, item.innerUnit)} に直しました。`);
  };
  const trash = async () => {
    if (!(await confirm({ title: "ごみ箱に入れますか", body: `${name}\nまちがえて登録したときに使います。使い終わったものは「使い切り」か「廃棄」を記録してください。`, action: "ごみ箱に入れる" }))) return;
    await commit(`${name}をごみ箱に入れる`, edit(r.id, { 削除日時: isoJst(Date.now()) }), "ごみ箱に入れました");
    void nav.back();
  };
  const steps: [string, string | null, string?][] = [
    ["注文", r.ordered, wide && spend ? `${spend.count}${item?.unit ?? ""}` : undefined],
    ["納品", r.delivered, wide && spend?.inspected ? "検収済み" : undefined],
    ["開封", r.opened, nameOf(r.openedBy)],
    [r.scrapped ? "廃棄" : "使い切り", r.finished, nameOf(r.finishedBy)],
  ];
  const facts: [string, ReactNode][] = [
    ["保管場所", placeOf(stock, r)],
    ["買った人", nameOf(r.buyer)],
    ["業者", r.vendor || item?.vendor],
    ["金額", spend && `${comma(spend.amount)}円${spend.count > 1 ? `（${spend.count}${item?.unit ?? ""}）` : ""}`],
    ["研究費", spend && <FundName fund={book.funds.find((f) => f.id === spend.fund)} />],
    ["同じ品の在庫", item && stockText(stock, item)],
    ["KUCRS", !item?.kucrs ? "登録は要りません" : missing.length ? `${missing.join("と")}の登録がまだです` : "登録済み"],
    ["メモ", r.row.cells["メモ"] as string | null],
  ];
  const counted = item && r.left !== null && !r.finished;
  const main = counted ? (
    <section className={l.useBox}>
      <div className={l.countBox}>
        <span>残り</span>
        <strong>
          {r.left}
          <small>
            {" "}
            / {r.full} {item.innerUnit}
          </small>
        </strong>
        <span className={l.gauge} aria-hidden="true">
          <i style={{ width: `${Math.min(100, (r.left! / Math.max(r.full!, 1)) * 100)}%` }} />
        </span>
      </div>
      {r.left! > 0 ? (
        <>
          <div className={l.ask}>
            <strong>使った数</strong>
            <NumberStepper label="使った数" value={Math.min(used, r.left!)} unit={item.innerUnit} max={r.left!} onChange={setUsed} />
          </div>
          <button className={`${s.solid} ${wide ? "" : s.big}`} onClick={() => void change(r.left! - Math.min(used, r.left!), "使った")}>
            使った数を記録する
          </button>
        </>
      ) : (
        <button className={`${s.solid} ${wide ? "" : s.big}`} onClick={() => void finish(false)}>
          使い切りを記録する
        </button>
      )}
      <div className={s.actions}>
        <button className={wide ? s.line : s.quiet} onClick={() => setCounting(true)}>
          数え直す
        </button>
        {state === "未開封" ? (
          <button className={wide ? s.line : s.quiet} onClick={() => void set("開封", "開封日", todayJst(), true, "開封した人")}>
            開封だけ記録する
          </button>
        ) : (
          r.left! > 0 && (
            <button className={wide ? s.line : s.quiet} onClick={() => void finish(false)}>
              使い切った
            </button>
          )
        )}
      </div>
    </section>
  ) : state === "未開封" ? (
      <button className={`${s.solid} ${wide ? "" : s.big}`} onClick={() => void set("開封", "開封日", todayJst(), true, "開封した人")}>
        開封を記録する
      </button>
    ) : state === "開封中" ? (
      <button className={`${s.solid} ${wide ? "" : s.big}`} onClick={() => void finish(false)}>
        使い切りを記録する
      </button>
    ) : item && !requested ? (
      <button className={`${s.solid} ${wide ? "" : s.big}`} onClick={() => setAsking(true)}>
        再発注を依頼する
      </button>
    ) : null;
  return (
    <>
      {!wide && (
        <header className={l.cardHead}>
          <button className={s.round} aria-label="戻る" onClick={() => void nav.back()}>
            <Icon name="back" />
          </button>
          <span className={l.mono}>{r.number || "番号待ち"}</span>
          <span className={l.tag}>{r.scrapped ? "廃棄" : state}</span>
        </header>
      )}
      <article className={l.detail}>
        <header>
          {wide && (
            <div className={l.panelHead}>
              <span className={l.mono}>{r.number || "番号待ち"}</span>
              <button className={s.round} aria-label="閉じる" onClick={() => void nav.back()}>
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          <h2 className={l.itemName}>{item?.name ?? missingItem}</h2>
          <span className={s.sub}>{item && [item.maker, itemSub(item)].filter(Boolean).join("　")}</span>
        </header>
        {item && item.hazards.length > 0 && <Danger item={item} />}
        <ol className={l.timeline}>
          {steps.map(([label, date, sub]) => (
            <li key={label} data-done={!!date}>
              <strong>{label}</strong>
              {sub && <span className={l.under}>{sub}</span>}
              <span>{shortDay(date)}</span>
            </li>
          ))}
        </ol>
        {missing.map((m) => (
          <div key={m} className={l.ask}>
            <span>
              <strong>KUCRS に{m}を登録する</strong>
              <span className={l.under}>KUCRS で登録したら押します</span>
            </span>
            <button className={s.line} aria-label={`KUCRS に${m}を登録した`} onClick={() => void set(`KUCRS の${m}の登録`, `KUCRS ${m}の登録日`, todayJst(), true)}>
              登録した
            </button>
          </div>
        ))}
        {main}
        {item && (requested || ordered) && <p className={s.sub}>{orderText(item, requested, ordered)}</p>}
        {moves.length > 0 && item && <Moves list={moves} unit={item.innerUnit} />}
        <dl className={l.facts}>
          {facts.map(([k, v]) =>
            v ? (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ) : null,
          )}
        </dl>
        {orders.length > 0 && item && (
          <section>
            <h3 className={l.formHeading}>これまでの注文</h3>
            <Orders list={orders} unit={item.unit} />
          </section>
        )}
        <div className={s.actions}>
          <button className={s.line} disabled={!r.number} onClick={() => void nav.push({ page: "labels", ids: [r.id] })}>
            ラベルを印刷し直す
          </button>
          {item && state !== "使い切り" && !requested && (
            <button className={s.line} onClick={() => setAsking(true)}>
              再発注する
            </button>
          )}
        </div>
        <details className={l.more}>
          <summary>場所と日付を直す・そのほか</summary>
          <PlaceField label="この1本の保管場所" none={`いつもの場所${item && placeName(stock, item.place) ? `（${placeName(stock, item.place)}）` : ""}`} value={r.place} onChange={(id) => void set("保管場所", "場所ID", id || null, true)} />
          <ul className={l.dates}>
            {[
              ["納品日", "納品"],
              ["開封日", "開封"],
              ["使い切り日", "使い切り"],
              ...(item?.kucrs
                ? [
                    ["KUCRS 入庫の登録日", "KUCRS 入庫"],
                    ["KUCRS 使い切りの登録日", "KUCRS 使い切り"],
                  ]
                : []),
            ].map(([column, label]) => (
              <DateRow
                key={column}
                label={label!}
                action="入れる"
                value={(r.row.cells[column!] ?? null) as string | null}
                onSave={async (v) => {
                  const parts = edit(r.id, column === "使い切り日" ? { 使い切り日: v, 終わり方: v ? (r.scrapped ? "廃棄" : "使い切り") : null, 使い切った人: v ? r.finishedBy || context().who : null } : column === "開封日" ? { 開封日: v, 開封した人: v ? r.openedBy || context().who : null } : { [column!]: v });
                  if (parts.length) await commit(`${name}の${label}の日付`, parts);
                }}
              />
            ))}
          </ul>
          <div className={s.actions}>
            {item && (
              <button className={s.quiet} onClick={() => void nav.push({ page: "item", id: item.id })}>
                品目を直す
              </button>
            )}
            {!r.finished && (
              <button className={s.quiet} onClick={() => void finish(true)}>
                廃棄した
              </button>
            )}
            <button className={s.quiet} onClick={() => void trash()}>
              ごみ箱に入れる
            </button>
          </div>
        </details>
      </article>
      {finished && item && (
        <AskRequest
          item={item}
          title={finished.scrapped ? "廃棄を記録しました" : "使い切りを記録しました"}
          lead={same ? `未開封の在庫が ${same}${item.unit}あります。` : "未開封の在庫はありません。"}
          cause={finished.scrapped ? "手で" : "使い切り"}
          number={r.number}
          requested={requested}
          ordered={ordered}
          onUndo={() => {
            setFinished(null);
            void cancel(finished.op, `${name}の使い切り`, () => undoOf(finished.changes));
          }}
          onClose={() => setFinished(null)}
        />
      )}
      {counting && item && (
        <CountDialog
          title="数え直す"
          lead={`アプリの残りは ${withUnit(r.left ?? 0, item.innerUnit)} です。実際に残っている数にします。`}
          unit={item.innerUnit}
          first={r.left ?? 0}
          min={0}
          max={99_999}
          action="この数にする"
          onClose={() => setCounting(false)}
          onDone={(n) => void change(n, "数え直した")}
        />
      )}
      {asking && item && <AskRequest item={item} title="再発注を依頼する" lead={same ? `未開封の在庫が ${same}${item.unit}あります。` : "未開封の在庫はありません。"} cause="手で" number="" onClose={() => setAsking(false)} />}
    </>
  );
}
export const Danger = ({ item }: { item: Pick<Item, "hazards" | "sds"> }) => (
  <div className={l.danger}>
    <span>有害性あり（{item.hazards.join("、")}）</span>
    {item.sds && (
      <a className={s.line} href={item.sds} target="_blank" rel="noreferrer">
        SDS を開く
      </a>
    )}
  </div>
);
export const Orders = ({ list, unit, now }: { list: ReturnType<typeof ordersOf>; unit: string; now?: string }) => {
  const book = useBook();
  return (
    <ul className={l.orders}>
      {list.slice(0, 3).map((o) => (
        <li key={o.id}>
          <span>{slash(o.date)}</span>
          <span>
            {o.count}
            {unit}
            {isOrdered(o) ? "（発注中）" : ""}
          </span>
          <span>{comma(o.amount)}</span>
          <FundName fund={book.funds.find((f) => f.id === o.fund)} small />
          {now !== undefined && o.vendor !== now && o.vendor && <span className={l.otherVendor}>{o.vendor}</span>}
        </li>
      ))}
    </ul>
  );
};

/** 在庫の数を1行で書く。例 2箱（残り 184 prep） */
export function stockText(stock: Stock, item: Item): string {
  if (item.kind === "消耗品") return withUnit(onHand(stock, item.id), item.unit);
  const n = piecesOf(stock, item.id).length;
  return `${withUnit(n, item.unit)}${item.inner !== null && n ? `（残り ${withUnit(stockLeft(stock, item), item.innerUnit)}）` : ""}`;
}
/** 出入りの記録。新しい順 */
export function Moves({ list, unit, max = 6 }: { list: Move[]; unit: string; max?: number }) {
  return (
    <section>
      <h3 className={l.formHeading}>出入り</h3>
      <ul className={l.moves}>
        {list.slice(0, max).map((m) => (
          <li key={m.id}>
            <span>
              {monthDay(m.at.slice(0, 10))} {m.at.slice(11, 16)}
            </span>
            <span>
              {m.reason}
              {m.by && <span className={l.under}>{nameOf(m.by)}</span>}
            </span>
            <strong>
              {m.delta > 0 ? "+" : "−"}
              {withUnit(Math.abs(m.delta), unit)}
            </strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
/** 数を直に打ち込める。96 prep のように、1つずつ増やすには多い数のため */
export function NumberStepper({ label, value, unit, min = 1, max, onChange }: { label: string; value: number; unit: string; min?: number; max: number; onChange: (n: number) => void }) {
  const [typed, setTyped] = useState<string | null>(null);
  const put = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <span className={l.stepper} role="group" aria-label={label}>
      <button type="button" aria-label="1つ減らす" disabled={value <= min} onClick={() => put(value - 1)}>
        −
      </button>
      <label className={l.stepInput}>
        <input
          aria-label={`${label}（${unit}）`}
          inputMode="numeric"
          value={typed ?? String(value)}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const v = e.target.value.normalize("NFKC").replace(/\D/g, "").slice(0, 5);
            setTyped(v);
            if (v) put(Number(v));
          }}
          onBlur={() => setTyped(null)}
        />
        {unit}
      </label>
      <button type="button" aria-label="1つ増やす" disabled={value >= max} onClick={() => put(value + 1)}>
        ＋
      </button>
    </span>
  );
}
export function CountDialog({ title, lead, unit, first, min, max = 9999, action, onDone, onClose }: { title: string; lead: string; unit: string; first: number; min: number; max?: number; action: string; onDone: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState(first);
  return (
    <Modal title={title} onClose={onClose}>
      <div className={l.modalBody}>
        <p>{lead}</p>
        <div className={l.ask}>
          <strong>数</strong>
          <NumberStepper label="数" value={n} unit={unit} min={min} max={max} onChange={setN} />
        </div>
        <button
          className={s.solid}
          onClick={() => {
            onClose();
            onDone(n);
          }}
        >
          {action}
        </button>
      </div>
    </Modal>
  );
}

/** 再発注の数を決めて、依頼を出す */
export function AskRequest({ item, title, lead, cause, number, requested, ordered, onUndo, onClose }: { item: Item; title: string; lead: string; cause: Request["cause"]; number: string; requested?: Request | undefined; ordered?: Request | undefined; onUndo?: () => void; onClose: () => void }) {
  const book = useBook();
  const stock = useStock();
  const last = lastCount(book, stock, item);
  const [n, setN] = useState(() => orderCount(item, last));
  const [note, setNote] = useState("");
  const send = async () => {
    const c = context();
    await commit(`${item.name}の再発注を依頼する`, [{ ledger: "stock", changes: [requestRow(c, item.id, n, cause, { 管理番号: number, メモ: note.trim() })] }], "再発注を依頼しました");
    onClose();
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className={l.modalBody}>
        <div className={l.finishHead}>
          <span>{lead}</span>
          {onUndo && (
            <button className={s.text} onClick={onUndo}>
              取り消す
            </button>
          )}
        </div>
        {requested ? (
          <p>{orderText(item, requested, undefined)}</p>
        ) : (
          <>
            {ordered && <p>{orderText(item, undefined, ordered)}</p>}
            <div className={l.ask}>
              <span>
                <strong>再発注する数</strong>
                {last && (
                  <span className={l.under}>
                    前回は{last}
                    {item.unit}
                  </span>
                )}
              </span>
              <Stepper label="再発注する数" value={n} unit={item.unit} onChange={setN} />
            </div>
            <TextField label="メモ（来週の実験で使う、など）" value={note} onChange={setNote} />
            <button className={`${s.solid} ${s.big}`} onClick={() => void send()}>
              再発注を依頼する
            </button>
          </>
        )}
        <button className={s.quiet} onClick={onClose}>
          {requested ? "閉じる" : "今回は依頼しない"}
        </button>
        {!requested && <p className={s.sub}>台帳を共有している人のホームに出ます。</p>}
      </div>
    </Modal>
  );
}
