import { useState } from "react";
import { addRow, balance, BASIC_ITEMS, cardBlocked, editRow, GOODS, itemsOf, METHODS, payNotes, PRIOR, type Book, type Method, type Spend } from "../core/book";
import { parseYen } from "../core/money";
import { assetRows, noteOrder } from "../core/stock";
import type { Cells, Row } from "../core/sync/model";
import { fiscalYear } from "../core/time";
import { ulid } from "../core/ulid";
import { AssetQuestion, assetKind, type AssetAnswer } from "./AssetAsk";
import { useWide } from "./device";
import { say } from "./dialog";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Choice, comma, commit, context, FundName, Modal, Money, slash, TextField, todayJst, useBook, useGuard, useStock } from "./parts";
import l from "./ledger.module.css";
import s from "./ui.module.css";

interface Form {
  item: string;
  name: string;
  vendor: string;
  count: string;
  price: string;
  amount: string;
  /** 金額を手で直した。あとは数と単価から計算しない */
  fixed: boolean;
  date: string;
  /** 空なら、日付の年度 */
  year: string;
  fund: string | null;
  method: Method;
  goods: boolean;
  /** 品物かどうかを、手で切り替えた */
  goodsFixed: boolean;
  arrived: boolean;
  delivered: string;
  inspected: boolean;
  model: string;
  maker: string;
  unit: string;
  note: string;
  stock: string;
}
const text = (x: Spend, c: string) => String(x.row.cells[c] ?? "");
function initial(book: Book, x: Spend | undefined, wish: Row | undefined, fund: string | undefined): Form {
  if (wish) {
    const get = (c: string) => String(wish.cells[c] ?? "");
    const item = get("費目");
    return { ...initial(book, undefined, undefined, undefined), item, name: get("品名"), model: get("型番"), maker: get("メーカー"), amount: comma(Number(wish.cells["特別価格"] ?? wish.cells["見積額"] ?? 0)), fixed: true, fund: fund ?? null, goods: item === GOODS, note: get("メモ") };
  }
  if (x)
    return { item: x.item, name: x.name, vendor: x.vendor, count: String(x.count), price: x.price === null ? "" : comma(x.price), amount: comma(x.amount), fixed: true, date: x.date, year: x.year === fiscalYear(x.date) ? "" : String(x.year), fund: x.fund, method: x.method, goods: x.goods, goodsFixed: true, arrived: !!x.delivered, delivered: x.delivered ?? "", inspected: !!x.inspected, model: text(x, "型番"), maker: text(x, "メーカー"), unit: text(x, "単位"), note: text(x, "メモ"), stock: text(x, "品目ID") };
  const active = book.funds.filter((f) => f.active);
  return { item: GOODS, name: "", vendor: "", count: "1", price: "", amount: "", fixed: false, date: todayJst(), year: "", fund: active.length === 1 ? active[0]!.id : null, method: "公費払い", goods: true, goodsFixed: false, arrived: false, delivered: "", inspected: false, model: "", maker: "", unit: "", note: "", stock: "" };
}
const dateLabel: Record<Method, string> = { 公費払い: "注文した日", 立替払い: "支払った日", 法人カード: "使った日" };
const countOf = (f: Form) => (/^\d{1,6}$/.test(f.count.normalize("NFKC").trim()) ? Number(f.count.normalize("NFKC")) : null);

export function Entry() {
  const view = useView();
  const book = useBook();
  const spend = book.spends.find((x) => x.id === view.id);
  const wish = book.wishes.find((r) => r.id === view.wish);
  return <Editor key={spend?.id ?? wish?.id ?? "new"} spend={spend} wish={wish} wishFund={view.fund} />;
}
function Editor({ spend, wish, wishFund }: { spend: Spend | undefined; wish: Row | undefined; wishFund: string | undefined }) {
  const book = useBook();
  const wide = useWide();
  const [first] = useState(() => initial(book, spend, wish, wishFund));
  const [asset, setAsset] = useState<AssetAnswer>(null);
  const stock = useStock();
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [past, setPast] = useState(false);
  useGuard(f !== first);
  const set = (patch: Partial<Form>) => {
    const next = { ...f, ...patch };
    if ("item" in patch && !next.goodsFixed) next.goods = next.item === GOODS;
    if (!next.fixed && ("count" in patch || "price" in patch)) {
      const [n, p] = [countOf(next), parseYen(next.price)];
      next.amount = n !== null && p !== null && next.price.trim() ? comma(n * p) : next.amount;
    }
    setForm(next);
  };
  const funds = book.funds.filter((x) => x.active || x.id === spend?.fund);
  const fund = funds.find((x) => x.id === f.fund);
  const every = new Set(funds.flatMap((x) => itemsOf(book, x.id)));
  // 選んだ研究費にない費目は、選び直してもらう
  const allowed = fund ? itemsOf(book, fund.id) : null;
  const wrongItem = !!allowed && !allowed.includes(f.item);
  const shown = [...BASIC_ITEMS.filter((i) => every.has(i)), ...[...every].filter((i) => !BASIC_ITEMS.includes(i as never))].filter((i) => !wrongItem || allowed.includes(i) || i === f.item);
  const year = /^\d{4}$/.test(f.year) ? Number(f.year) : f.date ? fiscalYear(f.date) : fiscalYear(todayJst());
  const amount = f.amount.trim() ? parseYen(f.amount) : null;
  // 試薬と消耗品は、届いた品の登録で番号と在庫を作るので、ここでは「発注中」のまま記録する
  const managed = !spend?.delivered && f.goods && stock.items.has(f.stock);
  const delivered = f.goods && f.arrived && !managed ? f.delivered || f.date : null;
  const unit = f.price.trim() ? (parseYen(f.price) ?? 0) : Math.floor((amount ?? 0) / Math.max(1, countOf(f) ?? 1));
  const assetInput = { price: unit, name: f.name, item: f.item };
  const asksAsset = !!delivered && !stock.items.has(f.stock) && !!f.name.trim() && amount !== null && !book.assets.some((r) => r.cells["支出ID"] === spend?.id) && !(spend?.delivered && f.name === spend.name);
  const own = (fundId: string, y: number) => (spend && spend.fund === fundId && spend.year === y ? spend.amount : 0);
  const left = (x: (typeof funds)[number]) => balance(book, x, year).left + own(x.id, year);
  const notes = f.date ? payNotes({ method: f.method, date: f.date, item: f.item, goods: f.goods, delivered, vendor: f.vendor.trim(), amount }, book) : [];
  const blocked = f.method === "法人カード" && !!f.date && cardBlocked(f.date, book.rules);
  const names = [...new Set(book.spends.filter((x) => x.name !== PRIOR).map((x) => x.name))].slice(0, 200);
  const vendors = [...new Set([...book.vendors.map((v) => String(v.cells["名前"])), ...book.spends.map((x) => x.vendor)])].filter(Boolean);

  const submit = async () => {
    const e: typeof errors = {};
    if (!f.name.trim()) e["name"] = "品名を入れてください。";
    if (!f.date) e["date"] = "日付を入れてください。";
    if (countOf(f) === null) e["count"] = "数を数字で入れてください。";
    if (f.price.trim() && parseYen(f.price) === null) e["price"] = "金額を数字で入れてください。";
    if (amount === null) e["amount"] = f.amount.trim() ? "金額を数字で入れてください。" : "金額を入れてください。";
    if (!fund) e["fund"] = "研究費を選んでください。";
    if (wrongItem) e["item"] = `${fund!.name}の費目から選び直してください。`;
    const kind = asksAsset ? assetKind(assetInput, asset) : null;
    if (kind === undefined) e["asset"] = "どちらかを選んでください。";
    if (f.year.trim() && !/^20\d\d$/.test(f.year)) e["year"] = "2026 のように入れてください。";
    setErrors(e);
    if (Object.keys(e).length) {
      setTimeout(() => (document.querySelector<HTMLElement>('[aria-invalid="true"]') ?? document.querySelector<HTMLElement>("[data-error]"))?.focus());
      return;
    }
    const cells: Cells = {
      日付: f.date,
      年度: year,
      品名: f.name.trim(),
      型番: f.model.trim(),
      メーカー: f.maker.trim(),
      業者: f.vendor.trim(),
      研究費ID: f.fund,
      費目: f.item,
      数: countOf(f),
      単位: f.unit.trim(),
      単価: f.price.trim() ? parseYen(f.price) : null,
      金額: amount,
      支払い方法: f.method,
      品物: f.goods ? "はい" : "いいえ",
      納品日: delivered,
      検収日: delivered && f.inspected ? (spend?.inspected ?? delivered) : null,
      メモ: f.note.trim(),
      品目ID: f.stock,
      ...(wish ? { 候補ID: wish.id } : {}),
    };
    const id = spend?.id ?? ulid(Date.now());
    const changes = [
      spend ? editRow("購入・支出", spend.row, cells) : addRow("購入・支出", id, cells),
      ...(kind ? assetRows({ now: Date.now() }, { id, name: f.name.trim(), price: f.price.trim() ? parseYen(f.price) : null, amount: amount!, count: Math.max(1, countOf(f)!), fund: f.fund!, delivered }, kind) : []),
      ...(wish ? [editRow("購入候補", wish, { 状態: "発注した", 支出ID: id })] : []),
    ].filter((c) => c !== null);
    // 試薬と消耗品の発注は、台帳を共有している人にも分かるように残す
    const told = !spend && managed && !f.arrived ? [noteOrder(context(), f.stock, countOf(f)!, id)] : [];
    const parts = [{ ledger: "stock" as const, changes: told }, { ledger: "funds" as const, changes }].filter((p) => p.changes.length);
    if (parts.length) await commit(spend ? `${f.name.trim()}を直す` : `${f.name.trim()}を記録する`, parts);
    else say("変わったところはありません");
    nav.setGuard(null);
    if (managed && f.arrived) void nav.replace({ page: "receive", ids: [id] });
    else void nav.back();
  };
  const choose = (x: Spend) => {
    const active = funds.some((y) => y.id === x.fund);
    const next = { ...f, name: x.name, model: text(x, "型番"), maker: text(x, "メーカー"), unit: text(x, "単位"), vendor: x.vendor, item: x.item, price: x.price === null ? "" : comma(x.price), stock: text(x, "品目ID"), goods: x.goods, goodsFixed: true, fund: f.fund ?? (active ? x.fund : null) };
    const n = countOf(next);
    setForm({ ...next, fixed: false, amount: x.price !== null && n !== null ? comma(x.price * n) : "" });
    setPast(false);
  };
  const extra = (
    <div className={l.fields}>
      {!wide && <TextField label="数" value={f.count} onChange={(count) => set({ count })} error={errors["count"]} money />}
      {!wide && <TextField label="単価（税込）" value={f.price} onChange={(price) => set({ price })} error={errors["price"]} money />}
      <TextField label="単位" value={f.unit} onChange={(unit) => set({ unit })} list={["個", "箱", "本", "袋", "巻", "式"]} />
      <TextField label="型番" value={f.model} onChange={(model) => set({ model })} />
      <TextField label="メーカー" value={f.maker} onChange={(maker) => set({ maker })} />
      <TextField label={`数える年度（空なら ${f.date ? fiscalYear(f.date) : ""}年度）`} value={f.year} onChange={(v) => set({ year: v.normalize("NFKC").trim() })} error={errors["year"]} money />
    </div>
  );
  const amountField = <TextField label="金額（税込）" value={f.amount} onChange={(v) => set({ amount: v, fixed: !!v.trim() })} error={errors["amount"]} money />;
  const dateField = <TextField label={dateLabel[f.method]} type="date" value={f.date} onChange={(date) => set({ date })} error={errors["date"]} />;
  const vendorField = <TextField label="業者" value={f.vendor} onChange={(vendor) => set({ vendor })} list={vendors} />;
  const itemField = <Choice label="費目" select options={shown.map((v) => ({ value: v, label: v }))} value={f.item} onChange={(item) => set({ item })} error={errors["item"] ?? (wrongItem ? `${fund!.name}の費目から選び直してください。` : undefined)} />;
  const deliveredYear = delivered && fiscalYear(delivered) !== year;
  return (
    <>
      <PageHead title={spend ? "支出を直す" : "支出を記録"} back={!wide}>
        {!spend && book.spends.some((x) => x.name !== PRIOR) && (
          <button className={wide ? s.line : s.text} onClick={() => setPast(true)}>
            過去の注文から選ぶ
          </button>
        )}
      </PageHead>
      <form
        className={l.formColumns}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={l.form}>
          {wide && itemField}
          <div className={l.fields} data-shape="name">
            <TextField label="品名" value={f.name} onChange={(name) => set({ name })} error={errors["name"]} list={names} wide={!wide} />
            {wide && vendorField}
          </div>
          {wide ? (
            <div className={l.fields} data-shape="amount">
              <TextField label="数" value={f.count} onChange={(count) => set({ count })} error={errors["count"]} money />
              <TextField label="単価（税込）" value={f.price} onChange={(price) => set({ price })} error={errors["price"]} money />
              {amountField}
              {dateField}
            </div>
          ) : (
            <div className={l.fields} data-shape="two">
              {amountField}
              {dateField}
              {vendorField}
              {itemField}
            </div>
          )}
          <Choice label={wide ? "研究費（使える額）" : "研究費"} select options={funds.map((x) => ({ value: x.id, label: x.name, color: x.color, extra: comma(left(x)) }))} value={f.fund} onChange={(v) => set({ fund: v || null })} error={errors["fund"]} />
          <Choice label="支払い方法" look={wide ? "chip" : "segment"} options={METHODS.map((v) => ({ value: v, label: v }))} value={f.method} onChange={(method) => set({ method })} />
          {f.goods ? (
            <div className={l.goods}>
              <Choice
                label="品物"
                look={wide ? "chip" : "segment"}
                options={[
                  { value: "arrived", label: "届いている" },
                  { value: "waiting", label: "これから届く" },
                ]}
                value={f.arrived ? "arrived" : "waiting"}
                onChange={(v) => set({ arrived: v === "arrived" })}
              />
              <button type="button" className={s.text} onClick={() => set({ goods: false, goodsFixed: true })}>
                品物ではない
              </button>
              {f.arrived && managed && <p className={s.sub}>記録したあと、届いた品の登録を開きます。そこで、番号とラベル、在庫を作ります。</p>}
              {f.arrived && !managed && (
                <div className={l.arrived}>
                  <TextField label="届いた日" type="date" value={f.delivered || f.date} onChange={(v) => set({ delivered: v })} />
                  <label className={l.check}>
                    <input type="checkbox" checked={f.inspected} onChange={(e) => set({ inspected: e.target.checked })} />
                    検収を受けた
                  </label>
                </div>
              )}
              {asksAsset && (
                <div className={l.arrived}>
                  <AssetQuestion input={assetInput} value={asset} onChange={setAsset} error={errors["asset"]} />
                </div>
              )}
            </div>
          ) : (
            <p className={s.sub}>
              届くのを待たない支出として記録します。{" "}
              <button type="button" className={s.text} onClick={() => set({ goods: true, goodsFixed: true })}>
                品物として扱う
              </button>
            </p>
          )}
          <TextField label="メモ" wide value={f.note} onChange={(note) => set({ note })} />
          <details className={l.more} open={!!(first.model || first.maker || first.unit || first.year || errors["year"] || (!wide && (errors["count"] || errors["price"]))) || undefined}>
            <summary>{wide ? "型番・メーカー・年度" : "数・単価・型番・年度"}</summary>
            {extra}
          </details>
          {!wide && result()}
          <div className={s.actions}>
            <button className={`${s.solid} ${wide ? "" : s.big}`}>{blocked ? "それでも記録する" : spend ? "保存する" : "記録する"}</button>
            <button type="button" className={`${s.quiet} ${wide ? "" : s.big}`} onClick={() => void nav.back()}>
              やめる
            </button>
          </div>
        </div>
        {wide && result()}
      </form>
      {past && <Past book={book} onChoose={choose} onClose={() => setPast(false)} />}
    </>
  );

  function result() {
    const before = fund ? left(fund) : 0;
    const after = before - (amount ?? 0);
    return (
      <aside className={l.panel} aria-label="記録したあと">
        {wide && <h2>記録したあと</h2>}
        {fund ? (
          <div>
            <FundName fund={fund} />
            <p className={l.after} data-warn={after < 0}>
              {comma(before)} → <Money n={after} big />
            </p>
            {after < 0 && <p className={l.error}>使える額を超えます。このまま記録することもできます。</p>}
            {year !== fiscalYear(todayJst()) && <p className={s.sub}>{year}年度の額です。</p>}
          </div>
        ) : (
          <p className={s.sub}>研究費を選ぶと、使える額が出ます。</p>
        )}
        {deliveredYear && (
          <p className={s.warn}>
            届いた日は{fiscalYear(delivered)}年度で、{year}年度に数えます。違うときは「数える年度」を直してください。
            {fund && !fund.carries ? "3月31日までに届かなかった品を、前の年度の配分で払えるかは、事務に確かめてください。" : ""}
          </p>
        )}
        {notes.map((n) => (
          <div key={n.title} className={s.warn}>
            <strong>{n.title}</strong>
            <br />
            {n.body}
          </div>
        ))}
      </aside>
    );
  }
}

function Past({ book, onChoose, onClose }: { book: Book; onChoose: (x: Spend) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const plain = (v: string) => v.normalize("NFKC").toLowerCase();
  const seen = new Set<string>();
  const list = book.spends.filter((x) => {
    const key = `${x.name}/${text(x, "型番")}/${x.vendor}`;
    if (x.name === PRIOR || seen.has(key)) return false;
    seen.add(key);
    return plain(`${x.name} ${text(x, "型番")} ${text(x, "メーカー")} ${x.vendor}`).includes(plain(query).trim());
  });
  return (
    <Modal title="過去の注文から選ぶ" onClose={onClose}>
      <div className={l.modalBody}>
        <input type="search" className={s.input} aria-label="過去の注文を探す" placeholder="品名・型番・業者で探す" value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className={l.todos}>
          {list.slice(0, 50).map((x) => (
            <li key={x.id}>
              <button onClick={() => onChoose(x)}>
                <span>
                  <strong>{x.name}</strong>
                  <span className={l.under}>{[slash(x.date), x.vendor, x.price === null ? "" : `単価 ${comma(x.price)}円`].filter(Boolean).join("　")}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {!list.length && <p>当てはまる注文はありません。</p>}
      </div>
    </Modal>
  );
}
