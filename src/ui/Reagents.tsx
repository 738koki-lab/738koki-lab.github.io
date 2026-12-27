import { useEffect, useState, type ReactNode } from "react";
import { editRow, isOrdered, monthDay } from "../core/book";
import { kucrsMissing, lastCount, orderCount, ordersOf, openOrder, openRequest, reagentState, requestRow, unopenedOf, type Item, type Reagent, type Request, type Stock } from "../core/stock";
import type { Part } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { confirm } from "./dialog";
import { Icon } from "./icons";
import { Hazards } from "./ItemForm";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { cancel, Chips, Choice, comma, commit, context, FundName, itemSub, matches, missingItem, Modal, nameOf, SearchBox, slash, Stepper, TextField, todayJst, useBook, useStock } from "./parts";
import { useEngine } from "./services";
import { DateRow } from "./Spend";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export const shortDay = (date: string | null) => (!date ? "" : fiscalYear(date) === fiscalYear(todayJst()) ? monthDay(date) : slash(date));
const TABS = ["在庫", "未開封", "開封中", "KUCRS 未登録", "使い切り"] as const;
const inTab = (r: Reagent, tab: string, stock: Stock) => (tab === "KUCRS 未登録" ? kucrsMissing(r, stock).length > 0 : tab === "在庫" ? !r.finished : reagentState(r) === tab);
/** 詳しい画面から戻っても残す */
const kept = { tab: "在庫", query: "" };
const SHOW = 300;

export function StockTabs({ page }: { page: "reagents" | "supplies" }) {
  return (
    <div className={l.tabsOnly}>
    <Choice
      label="在庫の種類"
      look="segment"
      options={[
        { value: "reagents", label: "試薬" },
        { value: "supplies", label: "消耗品" },
      ]}
      value={page}
      onChange={(p) => void nav.replace({ page: p })}
    />
    </div>
  );
}
export const stateClass = l.reagentState;
export const StateMark = ({ r }: { r: Reagent }) => (
  <span className={l.reagentState} data-state={reagentState(r)}>
    <i aria-hidden="true" />
    {r.scrapped ? "廃棄" : reagentState(r)}
  </span>
);

export function Reagents() {
  const { phase } = useEngine();
  const stock = useStock();
  const wide = useWide();
  const view = useView();
  const [tab, setTab] = useState(view.tab ?? kept.tab);
  const [query, setQuery] = useState(view.tab ? "" : kept.query);
  useEffect(() => void Object.assign(kept, { tab, query }), [tab, query]);
  const selected = stock.reagents.find((r) => r.id === view.id);
  if (phase !== "ready")
    return (
      <>
        <PageHead title={wide ? "試薬" : "在庫"} />
        <ConnectPanel />
      </>
    );
  if (view.id && !wide) return selected ? <Detail key={selected.id} r={selected} /> : <Gone />;
  const count = (t: string) => stock.reagents.filter((r) => inTab(r, t, stock)).length;
  const list = stock.reagents.filter((r) => {
    const item = stock.items.get(r.item);
    return (query.trim() || inTab(r, tab, stock)) && matches(query, r.number, item?.name, item?.model, item?.maker, r.buyer);
  });
  const empty = !stock.reagents.length;
  return (
    <>
      <PageHead title={wide ? "試薬" : "在庫"}>
        {wide && (
          <>
            <button className={s.line} onClick={() => void nav.push({ page: "own" })}>
              手元の試薬を登録
            </button>
            <button className={s.solid} onClick={() => void nav.push({ page: "receive" })}>
              届いた品を登録する
            </button>
          </>
        )}
      </PageHead>
      {!wide && <StockTabs page="reagents" />}
      {empty ? (
        <section className={s.card}>
          <p>まだ試薬がありません。手元にある試薬を登録すると、管理番号とラベルを作ります。</p>
          <div className={s.actions}>
            <button className={s.solid} onClick={() => void nav.push({ page: "own" })}>
              手元の試薬を登録
            </button>
            <button className={s.line} onClick={() => void nav.push({ page: "import" })}>
              Excel からまとめて取り込む
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className={l.tools}>
            <SearchBox label="試薬を探す" placeholder="品名・型番・管理番号の一部でも探せます" value={query} onChange={setQuery} />
            <Chips label="状態" tabs={TABS.map((t) => [t, count(t)])} value={query.trim() ? "" : tab} onChange={(t) => (setTab(t), setQuery(""))} />
          </div>
          <div className={l.split} data-open={!!selected}>
            {wide ? (
              <table className={`${l.table} ${l.stockTable}`}>
                <thead>
                  <tr>
                    {["管理番号", "品名", "状態", "納品", "開封", "注意"].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, SHOW).map((r) => {
                    const item = stock.items.get(r.item);
                    return (
                      <tr key={r.id} aria-selected={r.id === view.id}>
                        <td className={l.mono}>{r.number || "番号待ち"}</td>
                        <th scope="row">
                          <button className={l.open} onClick={() => void (view.id ? nav.replace : nav.push)({ page: "reagents", id: r.id })}>
                            {item?.name ?? missingItem}
                          </button>
                          <span className={l.under}>{item && itemSub(item)}</span>
                        </th>
                        <td>
                          <StateMark r={r} />
                        </td>
                        <td>{shortDay(r.delivered)}</td>
                        <td>{shortDay(r.opened)}</td>
                        <td>
                          <span className={l.tags}>
                            {item && <Hazards item={item} />}
                            {kucrsMissing(r, stock).length > 0 && <span className={l.quietTag}>KUCRS 未登録</span>}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <ul className={l.phoneSpends}>
                {list.slice(0, SHOW).map((r) => {
                  const item = stock.items.get(r.item);
                  return (
                    <li key={r.id}>
                      <button onClick={() => void nav.push({ page: "reagents", id: r.id })}>
                        <strong>{item?.name ?? missingItem}</strong>
                        <StateMark r={r} />
                        <span className={l.mono}>{r.number || "番号待ち"}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {wide && selected && (
              <aside className={`${l.panel} ${l.sticky}`} aria-label="選んだ試薬">
                <Detail key={selected.id} r={selected} />
              </aside>
            )}
          </div>
          {!list.length && <p className={l.none}>当てはまる試薬はありません。</p>}
          {list.length > SHOW && <p className={l.none}>はじめの {SHOW}件だけを出しています。検索で絞り込んでください。</p>}
        </>
      )}
      {!wide && !empty && (
        <div className={s.stack}>
          <button className={`${s.line} ${s.big}`} onClick={() => void nav.push({ page: "receive" })}>
            届いた品を登録する
          </button>
          <button className={s.text} onClick={() => void nav.push({ page: "own" })}>
            手元の試薬を登録
          </button>
        </div>
      )}
    </>
  );
}
const Gone = () => (
  <>
    <PageHead title="試薬" back />
    <p>この試薬は、ごみ箱に入っているか、台帳にありません。</p>
  </>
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

function Detail({ r }: { r: Reagent }) {
  const wide = useWide();
  const stock = useStock();
  const book = useBook();
  const item = stock.items.get(r.item);
  const [finished, setFinished] = useState<{ op: string; scrapped: boolean } | null>(null);
  const [asking, setAsking] = useState(false);
  const state = reagentState(r);
  const spend = book.spends.find((x) => x.id === r.spend);
  const orders = item ? ordersOf(book, item) : [];
  const missing = kucrsMissing(r, stock);
  const same = unopenedOf(stock, r.item);
  const requested = item && openRequest(stock, item.id);
  const ordered = item && openOrder(context(), item.id);
  const name = `${item?.name ?? "試薬"}（${r.number || "番号待ち"}）`;
  const set = (label: string, column: string, value: string | null, undo = false, person?: string) => {
    const before = (r.row.cells[column] ?? null) as string | null;
    const who = person ? { [person]: context().who } : {};
    const parts = edit(r.id, { [column]: value, ...who });
    return parts.length ? commit(`${name}の${label}`, parts, `${label}を記録しました`, undo ? () => edit(r.id, { [column]: before, ...(person ? { [person]: null } : {}) }) : undefined) : Promise.resolve("");
  };
  const finish = async (scrapped: boolean) => {
    if (scrapped && !(await confirm({ title: "廃棄を記録しますか", body: `${name}を、在庫から外します。`, action: "廃棄した" }))) return;
    const op = await commit(`${name}の${scrapped ? "廃棄" : "使い切り"}`, edit(r.id, { 使い切り日: todayJst(), 終わり方: scrapped ? "廃棄" : "使い切り", 使い切った人: context().who }));
    setFinished({ op, scrapped });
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
    ["買った人", nameOf(r.buyer)],
    ["業者", r.vendor || item?.vendor],
    ["金額", spend && `${comma(spend.amount)}円${spend.count > 1 ? `（${spend.count}${item?.unit ?? ""}）` : ""}`],
    ["研究費", spend && <FundName fund={book.funds.find((f) => f.id === spend.fund)} />],
    ["同じ品の在庫", `未開封 ${same}${item?.unit ?? ""}`],
    ["KUCRS", !item?.kucrs ? "登録は要りません" : missing.length ? `${missing.join("と")}の登録がまだです` : "登録済み"],
    ["メモ", r.row.cells["メモ"] as string | null],
  ];
  const main =
    state === "未開封" ? (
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
          <summary>日付を直す・そのほか</summary>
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
            void cancel(finished.op, `${name}の使い切り`, () => edit(r.id, { 使い切り日: null, 終わり方: null, 使い切った人: null }));
          }}
          onClose={() => setFinished(null)}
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
