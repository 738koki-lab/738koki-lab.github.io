import { useEffect, useState } from "react";
import { isOrdered } from "../core/book";
import { isLow, itemPlaces, kucrsMissing, leftUnit, moveStock, onHand, openOrder, openRequest, ordersOf, piecesOf, placeName, placeOf, stockLeft, withUnit, type Item, type Reagent, type Stock } from "../core/stock";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { say } from "./dialog";
import { Icon } from "./icons";
import { Hazards } from "./ItemForm";
import { LabelImage, labelOf } from "./Labels";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Chips, commitStock, context, itemSub, matches, SearchBox, useBook, useStock } from "./parts";
import { AskRequest, CountDialog, Danger, Moves, Orders, orderText, PieceDetail, shortDay, StateMark, stockText } from "./Reagents";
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

const TABS = ["すべて", "下限を下回った", "開封中", "在庫なし", "KUCRS 未登録"] as const;
const inTab = (stock: Stock, item: Item, tab: string) => {
  const left = stockLeft(stock, item);
  if (tab === "下限を下回った") return isLow(item, left);
  if (tab === "開封中") return piecesOf(stock, item.id).some((r) => r.opened);
  if (tab === "在庫なし") return left <= 0;
  if (tab === "KUCRS 未登録") return stock.reagents.some((r) => r.item === item.id && kucrsMissing(r, stock).length > 0);
  return true;
};
/** 詳しい画面から戻っても残す */
const kept = { tab: "すべて", query: "" };
const SHOW = 300;

/** 消耗品の一覧。品目ごとに1行にまとめる。右には、選んだ品目か、その中の1本を出す */
export function Supplies() {
  const { phase } = useEngine();
  const stock = useStock();
  const wide = useWide();
  const view = useView();
  const { id } = view;
  const [tab, setTab] = useState(view.tab ?? kept.tab);
  const [query, setQuery] = useState(view.tab ? "" : kept.query);
  useEffect(() => void Object.assign(kept, { tab, query }), [tab, query]);
  if (phase !== "ready")
    return (
      <>
        <PageHead title="消耗品" />
        <ConnectPanel />
      </>
    );
  const piece = view.page === "reagents" ? stock.reagents.find((r) => r.id === id) : undefined;
  const selected = stock.items.get(piece?.item ?? id ?? "");
  const detail = piece ? <PieceDetail key={piece.id} r={piece} /> : selected && <Detail key={selected.id} item={selected} />;
  if (id && !wide)
    return (
      detail || (
        <>
          <PageHead title="消耗品" back />
          <p>この消耗品は、ごみ箱に入っているか、台帳にありません。</p>
        </>
      )
    );
  const items = [...stock.items.values()].sort((a, b) => Number(isLow(b, stockLeft(stock, b))) - Number(isLow(a, stockLeft(stock, a))) || a.name.localeCompare(b.name, "ja"));
  const list = items.filter((i) => (query.trim() ? matches(query, i.shelf, i.name, i.model, i.maker, ...itemPlaces(stock, i), ...stock.reagents.filter((r) => r.item === i.id).flatMap((r) => [r.number, r.buyer])) : inTab(stock, i, tab)));
  const add = (
    <button className={s.line} onClick={() => void nav.push({ page: "own" })}>
      手元の品を登録
    </button>
  );
  const receive = (
    <button className={s.solid} onClick={() => void nav.push({ page: "receive" })}>
      届いた品を登録する
    </button>
  );
  const open = (i: Item) => void (id && wide ? nav.replace : nav.push)({ page: "supplies", id: i.id });
  return (
    <>
      <PageHead title="消耗品">
        {wide && items.some((i) => i.shelf) && (
          <button className={s.line} onClick={() => void nav.push({ page: "labels", tab: "shelf" })}>
            棚のラベルを印刷
          </button>
        )}
        {wide && add}
        {wide && receive}
      </PageHead>
      {!items.length ? (
        <section className={s.card}>
          <p>まだ消耗品がありません。試薬、チップ、手袋など、手元にある品を登録すると、番号とラベルを作り、在庫を管理できます。</p>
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
            <SearchBox label="消耗品を探す" placeholder="品名・番号・場所で探す" value={query} onChange={setQuery} />
            <Chips label="在庫" tabs={TABS.map((t) => [t, items.filter((i) => inTab(stock, i, t)).length])} value={query.trim() ? "" : tab} onChange={(t) => (setTab(t), setQuery(""))} />
          </div>
          <div className={l.split} data-open={!!detail}>
            {wide ? (
              <table className={`${l.table} ${l.stockTable}`}>
                <thead>
                  <tr>
                    {["品名", "在庫", "場所", "注意", "状態"].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.slice(0, SHOW).map((i) => (
                    <tr key={i.id} aria-selected={i.id === selected?.id}>
                      <th scope="row">
                        <button className={l.open} onClick={() => open(i)}>
                          {i.name}
                        </button>
                        <span className={l.under}>{[i.shelf, itemSub(i)].filter(Boolean).join("　")}</span>
                      </th>
                      <td>
                        <OnHand item={i} blocks />
                      </td>
                      <td>{itemPlaces(stock, i).join("、")}</td>
                      <td>
                        <span className={l.tags}>
                          <Hazards item={i} />
                          {inTab(stock, i, "KUCRS 未登録") && <span className={l.quietTag}>KUCRS 未登録</span>}
                        </span>
                      </td>
                      <td>
                        <OrderMark item={i} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <ul className={l.phoneSpends}>
                {list.slice(0, SHOW).map((i) => (
                  <li key={i.id}>
                    <button onClick={() => open(i)}>
                      <strong>{i.name}</strong>
                      <OnHand item={i} />
                      <span>{itemPlaces(stock, i).join("、") || itemSub(i)}</span>
                      <span className={l.phoneState}>
                        <OrderMark item={i} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {wide && detail && (
              <aside className={`${l.panel} ${l.sticky}`} aria-label="選んだ消耗品">
                {detail}
              </aside>
            )}
          </div>
          {!list.length && <p className={l.none}>当てはまる消耗品はありません。</p>}
          {list.length > SHOW && <p className={l.none}>はじめの {SHOW}件だけを出しています。検索で絞り込んでください。</p>}
          {!wide && (
            <div className={s.stack}>
              <button className={`${s.line} ${s.big}`} onClick={() => void nav.push({ page: "receive" })}>
                届いた品を登録する
              </button>
              <button className={s.text} onClick={() => void nav.push({ page: "own" })}>
                手元の品を登録
              </button>
              {items.some((i) => i.shelf) && (
                <button className={s.text} onClick={() => void nav.push({ page: "labels", tab: "shelf" })}>
                  棚のラベルを印刷
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}
/** 一覧に出す在庫。1本ずつ管理するものは、本数のあとに、残りか状態の内訳を出す */
function OnHand({ item, blocks }: { item: Item; blocks?: boolean }) {
  const stock = useStock();
  const left = stockLeft(stock, item);
  const pieces = piecesOf(stock, item.id);
  const opened = pieces.filter((r) => r.opened).length;
  const count = item.kind === "消耗品" ? left : pieces.length;
  const detail = item.kind === "消耗品" || !count ? "" : item.inner !== null ? `残り ${withUnit(left, item.innerUnit)}` : [count - opened && `未開封 ${count - opened}`, opened && `開封中 ${opened}`].filter(Boolean).join("・");
  return (
    <span className={l.onHand} data-low={isLow(item, left)}>
      <strong>{withUnit(count, item.unit)}</strong>
      {blocks && item.kind === "消耗品" && <Blocks n={left} low={item.low} max={20} />}
      {detail && <span className={l.under}>{detail}</span>}
    </span>
  );
}
function OrderMark({ item }: { item: Item }) {
  const stock = useStock();
  const book = useBook();
  if (openRequest(stock, item.id))
    return (
      <span className={l.tag} data-tone="warn">
        依頼中
      </span>
    );
  if (ordersOf(book, item).some(isOrdered) || openOrder(context(), item.id)) return "発注中";
  return isLow(item, stockLeft(stock, item)) ? "下限を下回った" : null;
}

type Reason = "取り出した" | "届いた" | "数え直した";
/** 在庫の増減を記録する。spend は、届いた品の発注と結ぶ番号 */
export async function recordMove(item: Item, delta: number, reason: Reason, text: string, spend = ""): Promise<void> {
  const c = context();
  await commitStock(item, `${item.name}を${reason}`, moveStock(c, c.stock.items.get(item.id)!, delta, reason, spend), text);
}

/** 品目の詳しい画面 */
function Detail({ item }: { item: Item }) {
  return item.kind === "試薬" ? <PiecesDetail item={item} /> : <CountDetail item={item} />;
}
const itemLine = (item: Item, wide: boolean) => [item.maker, itemSub(item), wide && item.vendor, wide && item.price !== null && `${item.price.toLocaleString("en-US")}円`].filter(Boolean).join("　");
/** 1本ずつ管理する品目。中の1本ずつを並べる */
function PiecesDetail({ item }: { item: Item }) {
  const wide = useWide();
  const stock = useStock();
  const book = useBook();
  const [asking, setAsking] = useState(false);
  const pieces = piecesOf(stock, item.id);
  const done = stock.reagents.filter((r) => r.item === item.id && r.finished);
  const orders = ordersOf(book, item);
  const requested = openRequest(stock, item.id);
  const ordered = openOrder(context(), item.id);
  const left = stockLeft(stock, item);
  const unit = leftUnit(item);
  const opened = pieces.filter((r) => r.opened).length;
  const note = orderText(item, requested, ordered) || (item.low === null ? "" : isLow(item, left) ? `下限の ${withUnit(item.low, unit)} を下回っています。` : `下限は ${withUnit(item.low, unit)} です。`);
  const row = (r: Reagent) => {
    const missing = kucrsMissing(r, stock).length > 0;
    return (
      <li key={r.id}>
        <button onClick={() => void nav.push({ page: "reagents", id: r.id })}>
          <span className={l.mono}>{r.number || "番号待ち"}</span>
          <StateMark r={r} />
          <span className={l.under}>
            {[r.left !== null && !r.finished && `残り ${r.left} / ${withUnit(r.full!, item.innerUnit)}`, r.finished ? shortDay(r.finished) : placeOf(stock, r), missing && "KUCRS 未登録"].filter(Boolean).join("　")}
          </span>
        </button>
      </li>
    );
  };
  return (
    <>
      {!wide && (
        <header className={l.cardHead}>
          <button className={s.round} aria-label="戻る" onClick={() => void nav.back()}>
            <Icon name="back" />
          </button>
          <span>消耗品</span>
          <span />
        </header>
      )}
      <article className={l.detail}>
        <header>
          {wide && (
            <div className={l.panelHead}>
              <span />
              <button className={s.round} aria-label="閉じる" onClick={() => void nav.back()}>
                <Icon name="close" size={18} />
              </button>
            </div>
          )}
          <h2 className={l.itemName}>{item.name}</h2>
          <span className={s.sub}>{itemLine(item, wide)}</span>
        </header>
        {item.hazards.length > 0 && <Danger item={item} />}
        <div className={l.countBox} data-low={isLow(item, left)}>
          <span>在庫</span>
          <strong>
            {pieces.length}
            <small> {item.unit}</small>
          </strong>
          <p>
            {[item.inner !== null && pieces.length > 0 && `残りは合わせて ${withUnit(left, item.innerUnit)} です。`, pieces.length > 0 && `${[pieces.length > opened && `未開封 ${pieces.length - opened}`, opened && `開封中 ${opened}`].filter(Boolean).join("・")}。`, note].filter(Boolean).join("")}
          </p>
        </div>
        {pieces.length > 0 && <ul className={l.pieces}>{pieces.map(row)}</ul>}
        <div className={s.actions}>
          {!requested && (
            <button className={pieces.length ? s.line : s.solid} onClick={() => setAsking(true)}>
              再発注を依頼する
            </button>
          )}
          <button className={s.line} onClick={() => void nav.push({ page: "own", ids: [item.id] })}>
            手元の品を足す
          </button>
        </div>
        {orders.length > 0 && (
          <section>
            <h3 className={l.formHeading}>これまでの注文</h3>
            <Orders list={orders} unit={item.unit} />
          </section>
        )}
        {done.length > 0 && (
          <details className={l.more}>
            <summary>使い切ったもの {done.length}</summary>
            <ul className={l.pieces}>{done.slice(0, 50).map(row)}</ul>
          </details>
        )}
        <div className={s.actions}>
          <button className={s.quiet} onClick={() => void nav.push({ page: "item", id: item.id })}>
            品目を直す
          </button>
        </div>
      </article>
      {asking && <AskRequest item={item} title="再発注を依頼する" lead={`在庫は ${stockText(stock, item)}です。`} cause="手で" number="" onClose={() => setAsking(false)} />}
    </>
  );
}

/** 数だけ管理する品目 */
function CountDetail({ item }: { item: Item }) {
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
          <span className={s.sub}>{itemLine(item, wide)}</span>
        </header>
        {item.hazards.length > 0 && <Danger item={item} />}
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
        {(placeName(stock, item.place) || !wide) && (
          <dl className={l.facts}>
            {placeName(stock, item.place) && (
              <div>
                <dt>保管場所</dt>
                <dd>{placeName(stock, item.place)}</dd>
              </div>
            )}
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
        {moves.length > 0 && <Moves list={moves} unit={item.unit} max={wide ? 6 : 4} />}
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
      {asking === "add" && <CountDialog title="届いた数を足す" lead="注文の記録がない分を、在庫に足します。" unit={item.unit} first={item.usual ?? 1} min={1} action="足す" onClose={() => setAsking(null)} onDone={(v) => void move(v, "届いた", `${v}${item.unit}足しました。`)} />}
      {asking === "count" && (
        <CountDialog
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
