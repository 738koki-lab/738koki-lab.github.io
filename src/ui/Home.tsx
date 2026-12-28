import { useState } from "react";
import { balance, deadlineOf, deadlineText, remainText, todosOf, toSpend, type Todo } from "../core/book";
import { itemPlaces, reagentState, stockTodos } from "../core/stock";
import { daysBetween, fiscalYear } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { Icon } from "./icons";
import { problemText } from "./messages";
import { stockText } from "./Reagents";
import { nav } from "./nav";
import { PageHead } from "./PageHead";
import { Notices } from "./Notices";
import { HomeRequests } from "./Reorder";
import { FundName, matches, missingItem, Money, slash, todayJst, useBook, useStock } from "./parts";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const WEEK = "日月火水木金土";

export function Home() {
  const { phase, problems } = useEngine();
  const book = useBook();
  const stock = useStock();
  const wide = useWide();
  const [query, setQuery] = useState("");
  const today = todayJst();
  const year = fiscalYear(today);
  const [, m, d] = today.split("-").map(Number);
  const title = `${m}月${d}日 ${WEEK[new Date(`${today}T00:00:00Z`).getUTCDay()]}曜日`;
  const menu = !wide && (
    <button className={s.round} aria-label="メニュー" onClick={() => void nav.push({ page: "menu" })}>
      <Icon name="menu" />
    </button>
  );
  if (phase !== "ready")
    return (
      <>
        <PageHead title={title}>{menu}</PageHead>
        <ConnectPanel />
      </>
    );
  const funds = book.funds.filter((f) => f.active).map((f) => ({ f, b: balance(book, f, year) }));
  const total = funds.reduce((a, x) => a + x.b.left, 0);
  const todos = todosOf(book, today, problems.map(problemText), stockTodos(stock));
  const mine = stock.requests.filter((r) => r.state !== "見送り" && r.cause !== "下限" && r.at.slice(0, 10) === today);
  const received = (
    <button className={l.goRow} onClick={() => void nav.push({ page: "receive" })}>
      届いた品を登録する
      <Icon name="next" />
    </button>
  );
  if (!funds.length)
    return (
      <>
        <PageHead title={title}>{menu}</PageHead>
        <Notices />
        {stock.items.size > 0 && (wide ? <HomeRequests /> : <Wanted />)}
        {stock.items.size > 0 && received}
        <section className={s.card}>
          <h2>まだ研究費がありません</h2>
          <p>{stock.items.size > 0 ? "消耗品だけを使うなら、このままでかまいません。" : "はじめに研究費を追加します。"}名前と期間、年度ごとの計画額を入れると、使える額が出ます。</p>
          <button className={s.solid} onClick={() => void nav.push({ page: "fund-edit" })}>
            研究費を追加する
          </button>
        </section>
        <Todos list={todos} today={today} />
      </>
    );
  if (!wide)
    return (
      <>
        <header className={l.phoneHead}>
          <div>
            <h1 className={l.label}>使える額の合計</h1>
            <Money n={total} big />
          </div>
          {menu}
        </header>
        <Notices />
        <Wanted />
        <ul className={l.phoneFunds}>
          {funds.map(({ f, b }) => (
            <li key={f.id}>
              <button onClick={() => void nav.push({ page: "funds", id: f.id })}>
                <FundName fund={f} />
                <Money n={b.left} />
                <Bar color={f.color} alloc={b.alloc} used={b.used} ordered={b.ordered} thin />
              </button>
            </li>
          ))}
        </ul>
        {mine.length > 0 && (
          <section>
            <h2 className={l.heading}>今日出した依頼 {mine.length}件</h2>
            <ul className={l.moves}>
              {mine.map((r) => (
                <li key={r.id}>
                  <span>{stock.items.get(r.item)?.name ?? missingItem}</span>
                  <strong>
                    {r.count}
                    {stock.items.get(r.item)?.unit}
                  </strong>
                </li>
              ))}
            </ul>
          </section>
        )}
        {received}
        <button className={`${s.line} ${s.big}`} onClick={() => void nav.push({ page: "entry" })}>
          支出を記録
        </button>
        <Todos list={todos} today={today} />
      </>
    );
  const spend = toSpend(book, today);
  return (
    <>
      <PageHead title={title}>
        <label className={l.search}>
          <Icon name="search" size={16} />
          <input id="search" type="search" aria-label="探す" placeholder="品名・管理番号・資産番号で探す" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <button className={s.solid} onClick={() => void nav.push({ page: "entry" })}>
          支出を記録
        </button>
      </PageHead>
      {query.trim() ? (
        <Results query={query} />
      ) : (
        <>
          <Notices />
          <HomeRequests />
          <div className={l.home}>
          <section>
            <div className={l.sectionHead}>
              <h2>研究費</h2>
              <p className={l.legend} aria-hidden="true">
                <span data-kind="used">使用済み</span>
                <span data-kind="ordered">発注中</span>
                <span data-kind="left">使える額</span>
              </p>
            </div>
            <table className={l.table}>
              <thead>
                <tr>
                  <th scope="col">名前</th>
                  <th scope="col">使用状況</th>
                  <th scope="col" className={l.right}>
                    使える額（円）
                  </th>
                  <th scope="col" className={l.right}>
                    期限
                  </th>
                </tr>
              </thead>
              <tbody>
                {funds.map(({ f, b }) => {
                  const deadline = deadlineOf(f, today);
                  const t = deadlineText(deadline, today);
                  return (
                    <tr key={f.id} className={l.tall}>
                      <th scope="row">
                        <button className={l.open} onClick={() => void nav.push({ page: "funds", id: f.id })}>
                          <FundName fund={f} />
                        </button>
                        <span className={l.under}>{f.kind === "科研費以外" ? f.kind : `${f.kind.slice(4, -1)}・${f.lead ? "代表" : "分担"}`}</span>
                      </th>
                      <td className={l.barCell}>
                        <Bar color={f.color} alloc={b.alloc} used={b.used} ordered={b.ordered} />
                      </td>
                      <td className={`${l.right} ${l.large}`}>
                        <Money n={b.left} />
                      </td>
                      <td className={l.right}>
                        {slash(deadline)}
                        <br />
                        <span className={l.due} data-warn={t.warn}>
                          {t.text}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>
                    合計
                  </th>
                  <td className={`${l.right} ${l.large}`}>
                    <Money n={total} />
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </section>
          <div className={l.sideColumn}>
            <Todos list={todos} today={today} />
            {spend.funds.length > 0 && (
              <section className={l.panel}>
                <p className={l.label}>3月31日までに使う額</p>
                <Money n={spend.amount} big />
                <p className={s.sub}>
                  {spend.funds.map((f) => f.name).join("、")}の{spend.funds.length}件です。
                </p>
              </section>
            )}
          </div>
          </div>
        </>
      )}
    </>
  );
}

/** iPhone のホームに出す、再発注の依頼の数 */
function Wanted() {
  const n = useStock().requests.filter((r) => r.state === "依頼中").length;
  if (!n) return null;
  return (
    <button className={l.goRow} onClick={() => void nav.push({ page: "reorder" })}>
      再発注の依頼 {n}件
      <Icon name="next" />
    </button>
  );
}
export function Bar({ color, alloc, used, ordered, thin }: { color: number; alloc: number; used: number; ordered: number; thin?: boolean }) {
  const whole = Math.max(alloc, used + ordered, 1);
  const width = (n: number) => ({ width: `${(Math.max(0, n) / whole) * 100}%` });
  return (
    <span className={l.bar} data-thin={thin} data-color={color}>
      {used > 0 && <span className={l.used} style={width(used)} />}
      {ordered > 0 && <span className={l.ordered} style={width(ordered)} />}
    </span>
  );
}

function openTodo({ open }: Todo): void {
  if (open === "sync") void nav.push({ page: "sync" });
  else if ("spend" in open) void nav.push({ page: "spend", id: open.spend });
  else if ("page" in open) void nav.push(open.page === "reagents" ? { page: "supplies", tab: "KUCRS 未登録" } : { page: "assets" });
  else if ("fund" in open) void nav.push({ page: "funds", id: open.fund });
  else void nav.push({ page: "spend", filter: open });
}
function Todos({ list, today }: { list: Todo[]; today: string }) {
  return (
    <section>
      <h2 className={l.heading}>やること</h2>
      {list.length ? (
        <ul className={l.todos}>
          {list.map((t, i) => {
            const right = t.due ? remainText(daysBetween(today, t.due)) : { text: `${t.count}件`, warn: false };
            return (
              <li key={i}>
                <button onClick={() => openTodo(t)}>
                  <span>
                    <strong>{t.name}</strong>
                    <span className={l.under}>{t.detail}</span>
                  </span>
                  <span className={l.remain} data-warn={right.warn}>
                    {right.text}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={l.none}>いまは、することがありません。</p>
      )}
    </section>
  );
}

function Results({ query }: { query: string }) {
  const book = useBook();
  const stock = useStock();
  const has = (...values: unknown[]) => matches(query, ...values);
  const name = (id: string) => stock.items.get(id)?.name ?? missingItem;
  const funds = book.funds.filter((f) => has(f.name, f.row.cells["課題番号"]));
  const spends = book.spends.filter((x) => has(x.name, x.vendor, x.row.cells["型番"], x.row.cells["メーカー"], x.row.cells["メモ"]));
  const vendors = book.vendors.filter((v) => has(v.cells["名前"], v.cells["担当者"]));
  const items = [...stock.items.values()].filter((i) => has(i.shelf, i.name, i.model, i.maker, ...itemPlaces(stock, i)));
  // 番号や買った人で当たったものは、その1本を直に開けるようにする
  const reagents = stock.reagents.filter((r) => has(r.number, r.buyer));
  const assets = book.assets.filter((r) => has(r.cells["資産番号"], r.cells["名称／規格"], r.cells["場所"]));
  const wishes = book.wishes.filter((r) => r.cells["状態"] === "候補" && has(r.cells["品名"], r.cells["型番"], r.cells["メーカー"]));
  const group = (name: string, rows: { id: string; main: string; sub: string; open: () => void }[]) =>
    rows.length > 0 && (
      <section>
        <h2 className={l.heading}>
          {name} {rows.length}件
        </h2>
        <ul className={l.todos}>
          {rows.slice(0, 50).map((r) => (
            <li key={r.id}>
              <button onClick={r.open}>
                <span>
                  <strong>{r.main}</strong>
                  <span className={l.under}>{r.sub}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  if (![funds, spends, vendors, items, reagents, assets, wishes].some((x) => x.length)) return <p>「{query.trim()}」に当てはまる記録はありません。</p>;
  return (
    <>
      {group("購入・支出", spends.map((x) => ({ id: x.id, main: x.name, sub: [slash(x.date), x.vendor, `${x.amount.toLocaleString("en-US")}円`].filter(Boolean).join("　"), open: () => void nav.push({ page: "spend", id: x.id }) })))}
      {group("消耗品", [
        ...reagents.map((r) => ({ id: r.id, main: name(r.item), sub: `${r.number || "番号待ち"}　${reagentState(r)}`, open: () => void nav.push({ page: "reagents", id: r.id }) })),
        ...items.map((i) => ({ id: i.id, main: i.name, sub: [i.shelf, `在庫 ${stockText(stock, i)}`, itemPlaces(stock, i).join("、")].filter(Boolean).join("　"), open: () => void nav.push({ page: "supplies", id: i.id }) })),
      ])}
      {group("備品", assets.map((r) => ({ id: r.id, main: String(r.cells["名称／規格"]), sub: String(r.cells["資産番号"] ?? "番号待ち"), open: () => void nav.push({ page: "assets", id: r.id }) })))}
      {group("購入候補", wishes.map((r) => ({ id: r.id, main: String(r.cells["品名"]), sub: `${Number(r.cells["見積額"]).toLocaleString("en-US")}円`, open: () => void nav.push({ page: "wish", id: r.id }) })))}
      {group("研究費", funds.map((f) => ({ id: f.id, main: f.name, sub: f.kind, open: () => void nav.push({ page: "funds", id: f.id }) })))}
      {group("業者", vendors.map((v) => ({ id: v.id, main: String(v.cells["名前"]), sub: String(v.cells["注文のしかた"]), open: () => void nav.push({ page: "vendor", id: v.id }) })))}
    </>
  );
}
