import { useState } from "react";
import { editRow, isOrdered, monthDay } from "../core/book";
import { isLow, moveStock, onHand, openOrder, openRequest, ordersOf, type Item } from "../core/stock";
import type { Change, Part } from "../core/sync/model";
import { isoJst } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { say } from "./dialog";
import { Icon } from "./icons";
import { LabelImage, labelOf } from "./Labels";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Chips, commit, context, matches, Modal, nameOf, SearchBox, Stepper, useBook, useStock } from "./parts";
import { AskRequest, Orders, orderText, shortDay, StockTabs } from "./Reagents";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

/** 1つを1個の四角で出す。20個を超えたら数字だけ */
function Blocks({ n, low, max }: { n: number; low: number | null; max: number }) {
  if (n > max || n < 0) return null;
  return (
    <span className={l.blocks} aria-hidden="true">
      {Array.from({ length: Math.max(n, low ?? 0) }, (_, i) => (
        <i key={i} data-off={i >= n} data-line={low !== null && i === low && n > low} />
      ))}
    </span>
  );
}

export function Supplies() {
  const { phase } = useEngine();
  const stock = useStock();
  const book = useBook();
  const wide = useWide();
  const { id } = useView();
  const [tab, setTab] = useState("すべて");
  const [query, setQuery] = useState("");
  const title = wide ? "消耗品" : "在庫";
  if (phase !== "ready")
    return (
      <>
        <PageHead title={title} />
        <ConnectPanel />
      </>
    );
  const items = [...stock.items.values()].filter((i) => i.kind === "消耗品");
  const selected = items.find((i) => i.id === id);
  if (id && !wide)
    return selected ? (
      <Detail key={selected.id} item={selected} />
    ) : (
      <>
        <PageHead title="消耗品" back />
        <p>この消耗品は、ごみ箱に入っているか、台帳にありません。</p>
      </>
    );
  const rows = items.map((item) => ({ item, n: onHand(stock, item.id) })).sort((a, b) => Number(isLow(b.item, b.n)) - Number(isLow(a.item, a.n)) || a.item.shelf.localeCompare(b.item.shelf));
  const low = rows.filter((r) => isLow(r.item, r.n));
  const list = (tab === "すべて" || query.trim() ? rows : low).filter((r) => matches(query, r.item.shelf, r.item.name, r.item.model, r.item.maker));
  const add = (
    <button className={s.solid} onClick={() => void nav.push({ page: "item", tab: "消耗品" })}>
      品目を追加
    </button>
  );
  return (
    <>
      <PageHead title={title}>
        {wide && items.length > 0 && (
          <button className={s.line} onClick={() => void nav.push({ page: "labels", tab: "shelf" })}>
            棚のラベルを印刷
          </button>
        )}
        {wide && add}
      </PageHead>
      {!wide && <StockTabs page="supplies" />}
      {!items.length ? (
        <section className={s.card}>
          <p>まだ消耗品がありません。品目を追加すると、棚に貼るラベルと、在庫の数を管理できます。</p>
          <div className={s.actions}>
            {add}
            <button className={s.line} onClick={() => void nav.push({ page: "import" })}>
              Excel からまとめて取り込む
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className={l.tools}>
            <SearchBox label="消耗品を探す" placeholder="品名や番号の一部でも探せます" value={query} onChange={setQuery} />
            <Chips
              label="在庫"
              tabs={[
                ["すべて", rows.length],
                ["下限を下回った", low.length],
              ]}
              value={query.trim() ? "" : tab}
              onChange={(t) => (setTab(t), setQuery(""))}
            />
          </div>
          <div className={l.split} data-open={!!selected}>
            {wide ? (
              <table className={`${l.table} ${l.stockTable}`}>
                <thead>
                  <tr>
                    {["番号", "品名", "在庫（線が下限）", "下限", "前回の注文", "状態"].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map(({ item, n }) => {
                    const last = ordersOf(book, item)[0];
                    return (
                      <tr key={item.id} aria-selected={item.id === id}>
                        <td className={l.mono}>{item.shelf || "番号待ち"}</td>
                        <th scope="row">
                          <button className={l.open} onClick={() => void (id ? nav.replace : nav.push)({ page: "supplies", id: item.id })}>
                            {item.name}
                          </button>
                        </th>
                        <td>
                          <span className={l.onHand} data-low={isLow(item, n)}>
                            <strong>
                              {n}
                              {item.unit}
                            </strong>
                            <Blocks n={n} low={item.low} max={20} />
                          </span>
                        </td>
                        <td>{item.low === null ? "" : `${item.low}${item.unit}`}</td>
                        <td>{last && `${shortDay(last.date)}　${last.count}${item.unit}`}</td>
                        <td>{openRequest(stock, item.id) ? <span className={l.tag} data-tone="warn">依頼中</span> : (last && isOrdered(last)) || openOrder(context(), item.id) ? "発注中" : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : (
              <ul className={l.phoneSpends}>
                {list.map(({ item, n }) => (
                  <li key={item.id}>
                    <button onClick={() => void nav.push({ page: "supplies", id: item.id })}>
                      <strong>{item.name}</strong>
                      <span className={l.onHand} data-low={isLow(item, n)}>
                        <strong>
                          {n}
                          {item.unit}
                        </strong>
                      </span>
                      <span className={l.mono}>{item.shelf || "番号待ち"}</span>
                      <span className={l.phoneState} data-tone={isLow(item, n) ? "warn" : ""}>
                        {openRequest(stock, item.id) ? "依頼中" : isLow(item, n) ? "下限を下回った" : ""}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {wide && selected && (
              <aside className={`${l.panel} ${l.sticky}`} aria-label="選んだ消耗品">
                <Detail key={selected.id} item={selected} />
              </aside>
            )}
          </div>
          {!list.length && <p className={l.none}>当てはまる消耗品はありません。</p>}
          {!wide && (
            <div className={s.stack}>
              <button className={`${s.line} ${s.big}`} onClick={() => void nav.push({ page: "item", tab: "消耗品" })}>
                品目を追加
              </button>
              <button className={s.text} onClick={() => void nav.push({ page: "labels", tab: "shelf" })}>
                棚のラベルを印刷
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

type Reason = "取り出した" | "届いた" | "数え直した";
/** 在庫の増減を記録する。spend は、届いた品の発注と結ぶ番号 */
export async function recordMove(item: Item, delta: number, reason: Reason, text: string, spend = ""): Promise<void> {
  const c = context();
  const changes = moveStock(c, c.stock.items.get(item.id)!, delta, reason, spend);
  const ids = changes.flatMap((x) => (x.type === "add" ? [x.id] : []));
  const undo = (): Part[] => {
    const now = context().stock;
    const at = isoJst(Date.now());
    const gone = (sheet: string, row: Parameters<typeof editRow>[1] | undefined): Change[] => (row ? [editRow(sheet, row, { 削除日時: at })!] : []);
    const request = now.requests.find((r) => ids.includes(r.id) && r.state === "依頼中");
    return [{ ledger: "stock", changes: [...gone("消耗品の出入り", now.moves.find((m) => ids.includes(m.id))?.row), ...gone("再発注の依頼", request?.row)] }];
  };
  await commit(`${item.name}を${reason}`, [{ ledger: "stock", changes }], text, undo);
  const made = context().stock.requests.find((r) => ids.includes(r.id));
  if (made) say(`${text} 下限を下回ったので、${made.count}${item.unit}の再発注を依頼しました`, () => void commit(`${item.name}の取り消し`, undo(), "取り消しました"));
}

function Detail({ item }: { item: Item }) {
  const wide = useWide();
  const stock = useStock();
  const book = useBook();
  const [asking, setAsking] = useState<"add" | "count" | "request" | null>(null);
  const n = onHand(stock, item.id);
  const moves = stock.moves.filter((m) => m.item === item.id);
  const orders = ordersOf(book, item);
  const waiting = orders.filter(isOrdered);
  const requested = openRequest(stock, item.id);
  const ordered = openOrder(context(), item.id);
  const low = isLow(item, n);
  const label = labelOf(stock, item.id);

  const move = (delta: number, reason: Reason, text: string) => recordMove(item, delta, reason, text);
  const note = requested
    ? orderText(item, requested, undefined)
    : waiting.length
      ? `${shortDay(waiting[0]!.date)}に注文した${waiting[0]!.count}${item.unit}が、届くのを待っています。`
      : ordered
        ? orderText(item, undefined, ordered)
      : item.low === null
        ? "下限を決めると、少なくなったときに再発注を依頼します。"
        : low
          ? `下限の${item.low}${item.unit}を下回っています。`
          : n === item.low
            ? `下限は${item.low}${item.unit}です。次に取り出すと、再発注の依頼を自動で出します。`
            : `下限は${item.low}${item.unit}です。`;
  const last = moves.find((m) => m.reason === "取り出した");
  return (
    <>
      {!wide && (
        <header className={l.cardHead}>
          <button className={s.round} aria-label="戻る" onClick={() => void nav.back()}>
            <Icon name="back" />
          </button>
          <span className={l.mono}>{item.shelf || "番号待ち"}</span>
          <span className={l.tag}>消耗品</span>
        </header>
      )}
      <article className={l.detail}>
        <header>
          {wide && (
            <div className={l.panelHead}>
              <span className={l.mono}>{item.shelf || "番号待ち"}</span>
              <button className={s.round} aria-label="閉じる" onClick={() => void nav.back()}>
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          <h2 className={l.itemName}>{item.name}</h2>
          <span className={s.sub}>{[item.size, wide && item.vendor, wide && item.price !== null && `${item.price.toLocaleString("en-US")}円`].filter(Boolean).join("　")}</span>
        </header>
        <div className={l.countBox} data-low={low}>
          <span>残り</span>
          <strong>
            {n}
            <small> {item.unit}</small>
          </strong>
          <Blocks n={n} low={item.low} max={20} />
          <p>{note}</p>
        </div>
        <div className={wide ? s.actions : s.stack}>
          <button className={`${s.solid} ${wide ? "" : s.big}`} disabled={n <= 0} onClick={() => void move(-1, "取り出した", `1${item.unit}取り出しました。残り${n - 1}${item.unit}。`)}>
            1つ取り出した
          </button>
          <div className={s.actions}>
          <button className={wide ? s.line : s.quiet} onClick={() => (waiting.length ? void nav.push({ page: "receive", ids: waiting.map((w) => w.id) }) : setAsking("add"))}>
            届いた数を足す
          </button>
          <button className={wide ? s.line : s.quiet} onClick={() => setAsking("count")}>
            数え直す
          </button>
          </div>
        </div>
        {!wide && (
          <dl className={l.facts}>
            <div>
              <dt>前に取り出した日</dt>
              <dd>{last ? shortDay(last.at.slice(0, 10)) : "まだありません"}</dd>
            </div>
          </dl>
        )}
        {orders.length > 0 && (
          <section>
            <h3 className={l.formHeading}>これまでの注文</h3>
            <Orders list={orders} unit={item.unit} />
          </section>
        )}
        {moves.length > 0 && (
          <section>
            <h3 className={l.formHeading}>出入り</h3>
            <ul className={l.moves}>
              {moves.slice(0, wide ? 6 : 4).map((m) => (
                <li key={m.id}>
                  <span>
                    {monthDay(m.at.slice(0, 10))} {m.at.slice(11, 16)}
                  </span>
                  <span>
                    {m.reason}
                    {m.by && <span className={l.under}>{nameOf(m.by)}</span>}
                  </span>
                  <strong>{m.delta > 0 ? `+${m.delta}` : `−${-m.delta}`}</strong>
                </li>
              ))}
            </ul>
          </section>
        )}
        {wide && label && (
          <section>
            <h3 className={l.formHeading}>棚に貼るラベル</h3>
            <LabelImage content={label} />
          </section>
        )}
        <div className={s.actions}>
          <button className={s.quiet} onClick={() => void nav.push({ page: "item", id: item.id })}>
            品目を直す
          </button>
          <button className={s.quiet} disabled={!item.shelf} onClick={() => void nav.push({ page: "labels", ids: [item.id] })}>
            ラベルを印刷
          </button>
          {!requested && (
            <button className={s.quiet} onClick={() => setAsking("request")}>
              再発注する
            </button>
          )}
        </div>
      </article>
      {asking === "request" && <AskRequest item={item} title="再発注を依頼する" lead={`残りは ${n}${item.unit}です。`} cause="手で" number="" onClose={() => setAsking(null)} />}
      {asking === "add" && <Count title="届いた数を足す" lead="注文の記録がない分を、在庫に足します。" unit={item.unit} first={item.usual ?? 1} min={1} action="足す" onClose={() => setAsking(null)} onDone={(v) => void move(v, "届いた", `${v}${item.unit}足しました。`)} />}
      {asking === "count" && (
        <Count
          title="数え直す"
          lead={`アプリの数は ${n}${item.unit}です。実際に数えた数にします。`}
          unit={item.unit}
          first={Math.max(0, n)}
          min={0}
          action="この数にする"
          onClose={() => setAsking(null)}
          onDone={(v) => (v === n ? say("数は合っています") : void move(v - n, "数え直した", `${v}${item.unit}に直しました。`))}
        />
      )}
    </>
  );
}
function Count({ title, lead, unit, first, min, action, onDone, onClose }: { title: string; lead: string; unit: string; first: number; min: number; action: string; onDone: (n: number) => void; onClose: () => void }) {
  const [n, setN] = useState(first);
  return (
    <Modal title={title} onClose={onClose}>
      <div className={l.modalBody}>
        <p>{lead}</p>
        <div className={l.ask}>
          <strong>数</strong>
          <Stepper label="数" value={n} unit={unit} min={min} onChange={setN} />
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
