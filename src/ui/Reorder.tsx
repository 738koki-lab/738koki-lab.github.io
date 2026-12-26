import { useState } from "react";
import { balance, cardBlocked, editRow, METHODS, type Fund, type Method } from "../core/book";
import { suggestFund } from "../core/advise";
import { parseYen } from "../core/money";
import { estimate, lastKnown, mailto, orderMail, ordersOf, placeOrder, requestReason, type Item, type Request } from "../core/stock";
import { fiscalYear } from "../core/time";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { confirm, say } from "./dialog";
import { nav } from "./nav";
import { PageHead } from "./PageHead";
import { Choice, comma, commit, context, FundName, Modal, nameOf, Stepper, TextField, todayJst, useBook, useStock } from "./parts";
import { Orders, shortDay } from "./Reagents";
import { engine, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export interface Wanted {
  request: Request;
  item: Item;
  count: number;
  orders: ReturnType<typeof ordersOf>;
  amount: number | null;
  fund: Fund | null;
}
/** 依頼中のもの。古い順。counts は、画面で直した数 */
export function useWanted(counts: Record<string, number> = {}): Wanted[] {
  const stock = useStock();
  const book = useBook();
  const today = todayJst();
  return stock.requests
    .filter((r) => r.state === "依頼中")
    .reverse()
    .flatMap((request) => {
      const item = stock.items.get(request.item);
      if (!item) return [];
      const count = counts[request.id] ?? request.count;
      const orders = ordersOf(book, item);
      const amount = estimate(item, orders, count);
      return [{ request, item, count, orders, amount, fund: suggestFund(book, orders[0]?.fund ?? null, amount ?? 0, today) }];
    });
}

/** 自分の支出にないとき、試薬と消耗品の台帳から分かる前回の注文を出す */
function KnownOrder({ item }: { item: Item }) {
  const known = lastKnown(useStock(), item);
  if (!known) return <span className={s.sub}>まだありません</span>;
  return (
    <span className={s.sub}>
      {shortDay(known.date)}　{known.vendor}　{known.count}
      {item.unit}
      {item.price !== null && `　単価 ${comma(item.price)}円`}
    </span>
  );
}

export function Reorder() {
  const { phase } = useEngine();
  const wide = useWide();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const list = useWanted(counts);
  if (phase !== "ready")
    return (
      <>
        <PageHead title="再発注" back={!wide} />
        <ConnectPanel />
      </>
    );
  const groups = [...Map.groupBy(list, (w) => w.item.vendor).entries()].sort(([a], [b]) => Number(!a) - Number(!b));
  return (
    <>
      <PageHead title="再発注" back={!wide} />
      {list.length ? (
        groups.map(([vendor, rows]) => <Group key={vendor} vendor={vendor} rows={rows} setCount={(id, n) => setCounts({ ...counts, [id]: n })} />)
      ) : (
        <section className={s.card}>
          <p>再発注の依頼はありません。試薬を使い切ったときや、消耗品が下限を下回ったときに出ます。</p>
        </section>
      )}
    </>
  );
}

function Group({ vendor, rows, setCount }: { vendor: string; rows: Wanted[]; setCount: (id: string, n: number) => void }) {
  const stock = useStock();
  const budget = useBook().funds.some((f) => f.active);
  const known = rows.every((r) => r.amount !== null);
  const total = rows.reduce((a, r) => a + (r.amount ?? 0), 0);
  const today = todayJst();
  const skip = (w: Wanted) =>
    void commit(`${w.item.name}の依頼を見送る`, [{ ledger: "stock", changes: [editRow("再発注の依頼", w.request.row, { 状態: "見送り" })!] }], "見送りにしました", () => {
      const now = context().stock.requests.find((r) => r.id === w.request.id);
      return now ? [{ ledger: "stock", changes: [editRow("再発注の依頼", now.row, { 状態: "依頼中" })!] }] : [];
    });
  return (
    <section className={l.home}>
      <div>
        <div className={l.sectionHead}>
          <h2>{vendor || "業者が決まっていない品"}</h2>
          <span className={s.sub}>
            {rows.length}件{known ? <>で <strong>{comma(total)}円</strong></> : ""}
          </span>
        </div>
        <ul className={l.wanted}>
          {rows.map((w) => (
            <li key={w.request.id}>
              <div className={l.wantedHead}>
                <div>
                  <strong>
                    {w.item.name} <span className={l.mono}>{w.item.model}</span>
                  </strong>
                  <span className={l.under}>{requestReason(w.request, w.item, { stock, today })}</span>
                  <span className={l.under}>依頼した人：{nameOf(w.request.by)}</span>
                  {w.request.note && <span className={l.under}>メモ：{w.request.note}</span>}
                </div>
                <Stepper label={`${w.item.name}の数`} value={w.count} unit={w.item.unit} onChange={(n) => setCount(w.request.id, n)} />
              </div>
              <div className={l.wantedBody}>
                <div>
                  <h3 className={l.label}>これまでの注文</h3>
                  {w.orders.length ? <Orders list={w.orders} unit={w.item.unit} now={vendor} /> : <KnownOrder item={w.item} />}
                </div>
                <div>
                  <h3 className={l.label}>{budget ? "今回の研究費と金額" : "金額の見込み"}</h3>
                  {w.fund ? <FundName fund={w.fund} /> : budget && <span className={s.sub}>足りる研究費がありません</span>}
                  <strong className={l.large}>{w.amount === null ? "金額はあとで入れる" : `${comma(w.amount)}円`}</strong>
                </div>
              </div>
              <div className={s.actions}>
                {w.item.link && (
                  <a className={s.line} href={w.item.link} target="_blank" rel="noreferrer">
                    商品ページを開く
                  </a>
                )}
                <button className={s.text} onClick={() => void nav.push({ page: "item", id: w.item.id })}>
                  品目を直す
                </button>
                <button className={s.text} onClick={() => skip(w)}>
                  見送る
                </button>
              </div>
            </li>
          ))}
        </ul>
      </div>
      {vendor ? <Order vendor={vendor} rows={rows} /> : <PickVendor rows={rows} />}
    </section>
  );
}

function PickVendor({ rows }: { rows: Wanted[] }) {
  const book = useBook();
  const [name, setName] = useState<string | null>(null);
  const save = () =>
    void commit(
      "いつも頼む業者を決める",
      [{ ledger: "stock", changes: [...new Map(rows.map((w) => [w.item.id, w.item])).values()].map((i) => editRow("品目", i.row, { 業者: name })!) }],
      "業者を決めました",
    );
  return (
    <aside className={l.panel}>
      <h2>どの業者に頼みますか</h2>
      <Choice label="業者" options={book.vendors.map((v) => ({ value: String(v.cells["名前"]), label: String(v.cells["名前"]) }))} value={name} onChange={setName} />
      <div className={s.actions}>
        <button className={s.solid} disabled={!name} onClick={save}>
          この業者にする
        </button>
        <button className={s.text} onClick={() => void nav.push({ page: "vendor" })}>
          業者を追加
        </button>
      </div>
      <p className={s.sub}>次からも、同じ業者にまとめます。</p>
    </aside>
  );
}

/** 前回と同じ支払い方法。なければ公費払い */
const methodOf = (w: Wanted): Method => w.orders[0]?.method ?? "公費払い";
function Order({ vendor, rows }: { vendor: string; rows: Wanted[] }) {
  const book = useBook();
  const [placing, setPlacing] = useState(false);
  const active = book.funds.filter((f) => f.active);
  const row = book.vendors.find((v) => v.cells["名前"] === vendor);
  const cell = (c: string) => String(row?.cells[c] ?? "");
  const way = row ? cell("注文のしかた") : "";
  const methods = new Set(rows.map(methodOf));
  const mail = orderMail({
    vendor,
    contact: cell("担当者"),
    intro: engine.setting("funds", "メール_名乗り"),
    sign: engine.setting("funds", "メール_署名"),
    place: engine.setting("funds", "メール_納品先"),
    method: methods.size === 1 ? [...methods][0]! : null,
    lines: rows.map((w) => ({ name: w.item.name, model: w.item.model, count: w.count, unit: w.item.unit })),
  });
  const [body, setBody] = useState<string | null>(null);
  const text = body ?? mail.body;
  const url = mailto(cell("メールアドレス"), mail.subject, text);
  const copy = () => navigator.clipboard.writeText(text).then(() => say("本文をコピーしました"), () => say("コピーできませんでした。本文を選んでコピーしてください"));
  const done = (
    <>
      <p className={s.sub}>注文したあとに「発注済みにする」を押すと、{rows.length}件が{active.length ? "購入・支出に「発注中」で入り" : "「発注済み」にな"}{active.length ? "ます" : "ります"}。共有している人にも知らせます。</p>
      <button className={s.line} onClick={() => (active.length ? setPlacing(true) : void plainOrder(vendor, rows))}>
        発注済みにする
      </button>
    </>
  );
  return (
    <aside className={l.panel}>
      {!row ? (
        <>
          <h2>{vendor}</h2>
          <p>この業者は、まだ「設定」の業者の一覧にありません。追加すると、注文のメールを作れます。</p>
          <button className={s.line} onClick={() => void nav.push({ page: "vendor", tab: vendor })}>
            業者を追加
          </button>
        </>
      ) : way === "メール" ? (
        <>
          <h2>{vendor} へのメール</h2>
          <dl className={l.mailHead}>
            <dt>宛先</dt>
            <dd>
              {cell("メールアドレス") || (
                <button className={s.text} onClick={() => void nav.push({ page: "vendor", id: row.id })}>
                  メールアドレスを入れる
                </button>
              )}
            </dd>
            <dt>件名</dt>
            <dd>{mail.subject}</dd>
          </dl>
          <textarea className={l.mailBody} aria-label="本文" value={text} rows={Math.min(24, text.split("\n").length + 1)} onChange={(e) => setBody(e.target.value)} />
          {body !== null && body !== mail.body && (
            <button className={s.text} onClick={() => setBody(null)}>
              はじめの文に戻す
            </button>
          )}
          {!engine.setting("funds", "メール_名乗り") && <p className={s.sub}>名乗り、署名、納品先は「設定」の「注文のメール」で入れられます。</p>}
          <div className={s.actions}>
            {url ? (
              <a className={s.solid} href={url}>
                メールソフトで開く
              </a>
            ) : (
              cell("メールアドレス") && <p className={s.sub}>本文が長いので、コピーして貼り付けてください。</p>
            )}
            <button className={s.line} onClick={() => void copy()}>
              本文をコピー
            </button>
          </div>
        </>
      ) : (
        <>
          <h2>{vendor}</h2>
          {way === "サイト" ? (
            cell("サイト") && (
              <a className={s.solid} href={cell("サイト")} target="_blank" rel="noreferrer">
                {vendor}のサイトを開く
              </a>
            )
          ) : (
            <p>
              {way === "電話" ? "電話" : "店頭"}で頼みます。{" "}
              {cell("電話") && (
                <a className={s.text} href={`tel:${cell("電話").replace(/[^\d+]/g, "")}`}>
                  {cell("電話")}
                </a>
              )}
            </p>
          )}
          <ul className={l.readOut}>
            {rows.map((w) => (
              <li key={w.request.id}>
                {w.item.name}　{w.item.model}　
                <strong>
                  {w.count}
                  {w.item.unit}
                </strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {done}
      {placing && <Place vendor={vendor} rows={rows} onClose={() => setPlacing(false)} />}
    </aside>
  );
}

/** 研究費を使わない人の発注。研究費の台帳には書かない */
async function plainOrder(vendor: string, rows: Wanted[]): Promise<void> {
  const list = rows.map((w) => `${w.item.name}　${w.count}${w.item.unit}`).join("\n");
  if (!(await confirm({ title: "発注済みにしますか", body: `${list}\n届いたら「届いた品を登録する」から登録します。`, action: "発注済みにする" }))) return;
  const c = context();
  await commit(`${vendor}に発注する`, placeOrder(c, vendor, rows.map((w) => ({ request: c.stock.requests.find((r) => r.id === w.request.id)!, item: w.item, count: w.count, amount: 0, fund: "", method: "公費払い" }))), `${rows.length}件を発注済みにしました`);
}

function Place({ vendor, rows, onClose }: { vendor: string; rows: Wanted[]; onClose: () => void }) {
  const book = useBook();
  const today = todayJst();
  const blocked = cardBlocked(today, book.rules);
  const [lines, setLines] = useState(() =>
    rows.map((w) => ({ w, amount: w.amount === null ? "" : comma(w.amount), fund: w.fund?.id ?? "", method: (blocked && methodOf(w) === "法人カード" ? null : methodOf(w)) as Method | null })),
  );
  const [tried, setTried] = useState(false);
  const active = book.funds.filter((f) => f.active);
  const set = (i: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const left = (f: Fund) => balance(book, f, fiscalYear(today)).left;
  const submit = async () => {
    setTried(true);
    if (lines.some((x) => parseYen(x.amount) === null || !x.fund || !x.method)) return;
    const c = context();
    await commit(
      `${vendor}に発注する`,
      placeOrder(c, vendor, lines.map((x) => ({ request: c.stock.requests.find((r) => r.id === x.w.request.id)!, item: x.w.item, count: x.w.count, amount: parseYen(x.amount)!, fund: x.fund, method: x.method! }))),
      `${lines.length}件を発注中にしました`,
    );
    onClose();
  };
  return (
    <Modal title="発注済みにする" onClose={onClose}>
      <div className={l.modalBody}>
        <p>この内容で、購入・支出に「発注中」で入れます。</p>
        {lines.map((x, i) => {
          const fund = active.find((f) => f.id === x.fund);
          const over = fund && left(fund) < lines.filter((y) => y.fund === x.fund).reduce((a, y) => a + (parseYen(y.amount) ?? 0), 0);
          return (
            <section key={x.w.request.id}>
              <h3>
                {x.w.item.name}　{x.w.count}
                {x.w.item.unit}
              </h3>
              <TextField label="金額（税込）" money value={x.amount} onChange={(amount) => set(i, { amount })} error={tried && parseYen(x.amount) === null ? "金額を数字で入れてください。" : undefined} />
              <label className={l.filterBox}>
                <span>研究費</span>
                <select value={x.fund} aria-invalid={tried && !x.fund ? true : undefined} onChange={(e) => set(i, { fund: e.target.value })}>
                  <option value="">選んでください</option>
                  {active.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}　{comma(left(f))}
                    </option>
                  ))}
                </select>
              </label>
              {tried && !x.fund && <p className={l.error}>研究費を選んでください。</p>}
              {over && <p className={l.error}>使える額を超えます。このまま入れることもできます。</p>}
              <Choice
                label="支払い方法"
                options={METHODS.filter((m) => !(blocked && m === "法人カード")).map((m) => ({ value: m, label: m }))}
                value={x.method}
                onChange={(method) => set(i, { method })}
                error={tried && !x.method ? "支払い方法を選んでください。" : undefined}
              />
              {blocked && methodOf(x.w) === "法人カード" && <p className={s.sub}>いまの月は、法人カードを使えません。</p>}
            </section>
          );
        })}
        <button className={s.solid} onClick={() => void submit()}>
          発注済みにする
        </button>
      </div>
    </Modal>
  );
}

/** ホームの、再発注の依頼 */
export function HomeRequests() {
  const budget = useBook().funds.some((f) => f.active);
  const list = useWanted();
  const stock = useStock();
  const today = todayJst();
  if (!list.length) return <p className={l.noRequests}>再発注の依頼はありません</p>;
  return (
    <section className={l.requests}>
      <div>
        <h2>再発注の依頼 {list.length}件</h2>
        <button onClick={() => void nav.push({ page: "reorder" })}>業者ごとにまとめる</button>
      </div>
      <table>
        <thead>
          <tr>
            <th scope="col">品名</th>
            <th scope="col">数</th>
            <th scope="col">前回の注文</th>
            {budget && <th scope="col">研究費の候補</th>}
            <th>
              <span className={l.hiddenText}>注文</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((w) => {
            const last = w.orders[0];
            return (
              <tr key={w.request.id}>
                <th scope="row">
                  {w.item.name}
                  <span>{requestReason(w.request, w.item, { stock, today })}</span>
                </th>
                <td>
                  {w.count}
                  {w.item.unit}
                </td>
                <td>
                  {last ? (
                    <>
                      {shortDay(last.date)}　{last.vendor}
                      <span>
                        {last.count}
                        {w.item.unit}で {comma(last.amount)}円
                      </span>
                    </>
                  ) : (
                    <KnownOrder item={w.item} />
                  )}
                </td>
                {budget && <td>{w.fund ? <FundName fund={w.fund} /> : "足りる研究費がありません"}</td>}
                <td>
                  <button className={l.toOrder} aria-label={`${w.item.name}の注文へ`} onClick={() => void nav.push({ page: "reorder" })}>
                    注文へ
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
