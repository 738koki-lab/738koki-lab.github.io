import { useEffect, useState, type ReactNode } from "react";
import { cardDue, editRow, inState, isOrdered, METHODS, missingPapers, monthDay, STATES, statusOf, yen, type Book, type Spend, type State } from "../core/book";
import { detailTable, summaryTable, toCsv, toXlsx } from "../core/export";
import { dateJst, fiscalYear, isoJst } from "../core/time";
import { assetAsk, assetRows, dropOrder, unitPrice } from "../core/stock";
import { AssetModal } from "./AssetAsk";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { confirm } from "./dialog";
import { Icon } from "./icons";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Choice, comma, commit, context, FundName, Modal, Money, type Option, save, saveFile, slash, StatusTags, todayJst, useBook, useStock } from "./parts";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const ALL = "すべて";
interface Filter {
  fund: string;
  method: string;
  year: string;
  item: string;
  state: string;
}
/** 詳しい内容を開いて戻っても、絞り込みを残す */
let kept: Filter | null = null;

export function SpendPage() {
  const { phase } = useEngine();
  const book = useBook();
  const view = useView();
  const wide = useWide();
  const thisYear = fiscalYear(todayJst());
  const [filter, setFilter] = useState<Filter>(() => {
    const from = view.filter;
    if (!from && kept) return kept;
    return { fund: from?.fund ?? ALL, method: from?.method ?? ALL, year: from?.year ? String(from.year) : from?.state ? ALL : String(thisYear), item: ALL, state: from?.state ?? ALL };
  });
  const [open, setOpen] = useState<"export" | "papers" | "filter" | null>(null);
  useEffect(() => void (kept = filter), [filter]);
  const selected = view.id ? book.spends.find((x) => x.id === view.id) : undefined;
  if (phase !== "ready")
    return (
      <>
        <PageHead title="購入・支出" />
        <ConnectPanel />
      </>
    );
  if (view.id && !wide)
    return (
      <>
        <PageHead title="支出の記録" back />
        {selected ? <Detail key={selected.id} spend={selected} book={book} /> : <Gone />}
      </>
    );
  const set = (patch: Partial<Filter>) => setFilter({ ...filter, ...patch });
  const match = (x: Spend, f: Filter) =>
    (f.fund === ALL || x.fund === f.fund) && (f.method === ALL || x.method === f.method) && (f.year === ALL || x.year === Number(f.year)) && (f.item === ALL || x.item === f.item) && (f.state === ALL || inState(x, f.state as State, book));
  const list = book.spends.filter((x) => match(x, filter));
  const funds = book.funds.filter((f) => f.active || book.spends.some((x) => x.fund === f.id && (filter.year === ALL || x.year === Number(filter.year))));
  const years = [...new Set([thisYear, ...book.spends.map((x) => x.year)])].sort((a, b) => b - a);
  const items = [...new Set(book.spends.map((x) => x.item))];
  const opt = (values: (string | number)[], name = (v: string) => v): Option<string>[] => [ALL, ...values.map(String)].map((value) => ({ value, label: value === ALL ? ALL : name(value) }));
  const select = (label: string, key: keyof Filter, options: Option<string>[]) => (
    <label className={l.filterBox}>
      <span>{label}</span>
      <select value={filter[key]} onChange={(e) => set({ [key]: e.target.value })}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const yearSelect = select("年度", "year", opt(years, (v) => `${v}年度`));
  const itemSelect = select("費目", "item", opt(items));
  const fundOptions: Option<string>[] = [{ value: ALL, label: ALL }, ...funds.map((f) => ({ value: f.id, label: f.name, color: f.color }))];
  // iPhone の札は、状態と支払い方法を1列にまとめる
  const chip = filter.state !== ALL ? filter.state : filter.method;
  const count = (state: State) => book.spends.filter((x) => match(x, { ...filter, method: ALL, state })).length;
  const chips: Option<string>[] = [{ value: ALL, label: ALL }, ...STATES.slice(0, 2).map((v) => ({ value: v, label: `${v} ${count(v)}` })), ...[METHODS[1], METHODS[2], METHODS[0]].map((v) => ({ value: v, label: v })), { value: "完了", label: "完了" }];
  const narrowed = filter.fund !== ALL || filter.item !== ALL || filter.year !== String(thisYear);

  const claims = book.spends.filter((x) => x.method === "立替払い" && !x.repaid);
  const unclaimed = claims.filter((x) => !x.claimed);
  const claimed = claims.filter((x) => x.claimed);
  const sum = (rows: Spend[]) => rows.reduce((a, x) => a + x.amount, 0);
  const papers = book.spends.filter((x) => missingPapers(x, book).length);
  const dues = papers.map((x) => cardDue(x, book.rules)).filter((d) => d !== null).sort();
  const totals = (
    <div className={l.totals}>
      <section>
        <h2>立替払いの精算</h2>
        <p>
          未申請 {unclaimed.length}件 <strong>{comma(sum(unclaimed))}</strong>
        </p>
        <p>
          申請済み {claimed.length}件 <strong>{comma(sum(claimed))}</strong>
        </p>
        <p>
          戻っていない額 <strong>{comma(sum(claims))}</strong>
        </p>
      </section>
      <section>
        <h2>法人カードの書類</h2>
        <p>
          未提出 {papers.length}件 {papers.length > 0 && <b>{dues[0] ? `${monthDay(dues[0])}まで` : "届いてから"}</b>}
        </p>
        {papers.length > 0 && (
          <button className={s.line} onClick={() => setOpen("papers")}>
            提出した
          </button>
        )}
      </section>
    </div>
  );
  return (
    <>
      <PageHead title={wide ? "購入・支出" : "支出"}>
        {wide && (
          <button className={s.line} disabled={!list.length} onClick={() => setOpen("export")}>
            Excel・CSV に書き出す
          </button>
        )}
        <button className={s.solid} disabled={!book.funds.some((f) => f.active)} onClick={() => void nav.push({ page: "entry" })}>
          {wide ? "支出を記録" : "記録する"}
        </button>
      </PageHead>
      {!book.spends.length ? (
        <section className={s.card}>
          {book.funds.some((f) => f.active) ? (
            <>
              <p>まだ支出がありません。買ったものを記録すると、使える額に反映します。</p>
              <button className={s.solid} onClick={() => void nav.push({ page: "entry" })}>
                はじめの支出を記録する
              </button>
            </>
          ) : (
            <>
              <p>まだ研究費がありません。はじめに研究費を追加します。</p>
              <button className={s.solid} onClick={() => void nav.push({ page: "fund-edit" })}>
                研究費を追加する
              </button>
            </>
          )}
        </section>
      ) : wide ? (
        <>
          <div className={l.filters}>
            <Choice label="研究費" look="pill" options={fundOptions} value={filter.fund} onChange={(fund) => set({ fund })} />
            <Choice label="支払い方法" look="segment" options={opt([...METHODS])} value={filter.method} onChange={(method) => set({ method })} />
            {yearSelect}
            {itemSelect}
            {select("状態", "state", opt([...STATES]))}
          </div>
          {totals}
          <table className={`${l.table} ${l.spends}`}>
            <thead>
              <tr>
                {["日付", "品名", "業者", "研究費", "費目", "支払い方法", "状態"].map((h) => (
                  <th key={h} scope="col" data-col={h}>
                    {h}
                  </th>
                ))}
                <th scope="col" className={l.right}>
                  金額
                </th>
              </tr>
            </thead>
            <tbody>
              {list.map((x) => (
                <tr key={x.id} aria-selected={x.id === view.id}>
                  <td>{x.year === fiscalYear(x.date) && x.year === thisYear ? monthDay(x.date) : slash(x.date)}</td>
                  <th scope="row">
                    <button className={l.open} onClick={() => void (view.id ? nav.replace : nav.push)({ page: "spend", id: x.id })}>
                      {x.name}
                    </button>
                  </th>
                  <td data-col="業者">{x.vendor}</td>
                  <td>
                    <FundName fund={book.funds.find((f) => f.id === x.fund)} small />
                  </td>
                  <td>{x.item}</td>
                  <td>
                    <span className={l.method} data-method={x.method}>
                      {x.method}
                    </span>
                  </td>
                  <td>
                    <StatusTags list={statusOf(x, book)} />
                  </td>
                  <td className={`${l.right} ${l.strong}`}>{comma(x.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <>
          <div className={l.chipRow}>
            <Choice label="絞り込み" look="pill" options={chips} value={chip} onChange={(v) => set({ state: (STATES as readonly string[]).includes(v) ? v : ALL, method: (METHODS as readonly string[]).includes(v) ? v : ALL })} />
          </div>
          <div className={l.phoneTools}>
            <button className={s.text} onClick={() => setOpen("filter")}>
              {narrowed ? "研究費・年度・費目（絞り込み中）" : "研究費・年度・費目"}
            </button>
            <button className={s.text} disabled={!list.length} onClick={() => setOpen("export")}>
              書き出す
            </button>
          </div>
          {(METHODS as readonly string[]).slice(1).includes(chip) && totals}
          <ul className={l.phoneSpends}>
            {list.map((x) => {
              const [state] = statusOf(x, book);
              return (
                <li key={x.id}>
                  <button onClick={() => void nav.push({ page: "spend", id: x.id })}>
                    <strong>{x.name}</strong>
                    <Money n={x.amount} />
                    <span>
                      {x.year === thisYear ? monthDay(x.date) : slash(x.date)}　<FundName fund={book.funds.find((f) => f.id === x.fund)} small />
                    </span>
                    <span className={l.phoneState} data-tone={state!.tone}>
                      {state!.text}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {book.spends.length > 0 && !list.length && <p className={l.none}>当てはまる支出はありません。</p>}
      {view.id && wide && (
        <Panel onClose={() => void nav.back()}>{selected ? <Detail key={selected.id} spend={selected} book={book} /> : <Gone />}</Panel>
      )}
      {open === "export" && <Export book={book} list={list} onClose={() => setOpen(null)} />}
      {open === "papers" && <Papers book={book} list={papers} onClose={() => setOpen(null)} />}
      {open === "filter" && (
        <Modal title="絞り込み" onClose={() => setOpen(null)}>
          <div className={l.modalBody}>
            {select("研究費", "fund", fundOptions)}
            {yearSelect}
            {itemSelect}
            <button className={s.solid} onClick={() => setOpen(null)}>
              {list.length}件を見る
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
const Gone = () => <p>この記録は、ごみ箱に入っているか、台帳にありません。</p>;

export function Panel({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector("dialog[open]")) onClose();
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  return (
    <aside className={l.drawer} aria-label="支出の記録">
      <button className={s.round} aria-label="閉じる" onClick={onClose}>
        <Icon name="close" />
      </button>
      {children}
    </aside>
  );
}

const DATES = [
  { column: "納品日", action: "届いた", label: "納品" },
  { column: "検収日", action: "検収を受けた", label: "検収" },
  { column: "立替の申請日", action: "申請した", label: "立替の申請" },
  { column: "立替の入金日", action: "入金された", label: "立替の入金" },
  { column: "領収書の提出日", action: "領収書を提出した", label: "領収書の提出" },
  { column: "請求書の提出日", action: "請求書を提出した", label: "請求書の提出" },
] as const;

function Detail({ spend: x, book }: { spend: Spend; book: Book }) {
  const cell = (c: string) => x.row.cells[c] ?? null;
  const papers = x.method === "法人カード" ? ["領収書の提出日", ...(book.invoiceVendors.has(x.vendor) || x.invoice ? ["請求書の提出日"] : [])] : [];
  const columns: string[] = [...(x.goods ? ["納品日", ...(x.delivered || x.inspected ? ["検収日"] : [])] : []), ...(x.method === "立替払い" ? ["立替の申請日", "立替の入金日"] : []), ...papers];
  const stock = useStock();
  const [asking, setAsking] = useState<string | null>(null);
  const managed = stock.items.has(String(cell("品目ID") ?? ""));
  const input = { price: unitPrice(x), name: x.name, item: x.item };
  const setDate = async (column: string, value: string | null, asset?: string | null) => {
    // 備品にするかを、届いたときに一度だけ尋ねる（仕様 7.8）
    const ask = column === "納品日" && value && !x.delivered && !managed && !book.assets.some((r) => r.cells["支出ID"] === x.id) && assetAsk(input.price, input.name, input.item) !== "mark";
    if (ask && asset === undefined) return setAsking(value);
    setAsking(null);
    const set: Record<string, string | number | null> = { [column]: value };
    // 届いた日が、数えている年度と違えば、どちらに数えるかを尋ねる（仕様 7.2）
    const year = value && column === "納品日" ? fiscalYear(value) : x.year;
    if (year !== x.year) {
      const fund = book.funds.find((f) => f.id === x.fund);
      const note = fund && !fund.carries ? "\n3月31日までに届かなかった品を、前の年度の配分で払えるかは、事務に確かめてください。" : "";
      if (await confirm({ title: "どちらの年度に数えますか", body: `届いた日は${year}年度で、この支出は${x.year}年度に数えています。${note}`, action: `${year}年度に数える`, cancel: `${x.year}年度のまま` })) set["年度"] = year;
    }
    await save(`${x.name}の${column}`, [editRow("購入・支出", x.row, set), ...(asset ? assetRows({ now: Date.now() }, { ...x, delivered: value }, asset) : [])]);
  };
  const trash = async () => {
    if (!(await confirm({ title: "ごみ箱に入れますか", body: `「${x.name}」${yen(x.amount)}\n「設定」のごみ箱から戻せます。`, action: "ごみ箱に入れる" }))) return;
    const dropped = dropOrder(context(), x.id);
    await commit(`${x.name}をごみ箱に入れる`, [...(dropped.length ? [{ ledger: "stock" as const, changes: dropped }] : []), { ledger: "funds", changes: [editRow("購入・支出", x.row, { 削除日時: isoJst(Date.now()) })!] }], "ごみ箱に入れました");
    void nav.back();
  };
  const facts: [string, ReactNode][] = [
    ["研究費", <FundName key="f" fund={book.funds.find((f) => f.id === x.fund)} />],
    ["費目", x.item],
    [x.method === "公費払い" ? "注文した日" : x.method === "立替払い" ? "支払った日" : "使った日", slash(x.date)],
    ["数える年度", `${x.year}年度`],
    ["支払い方法", x.method],
    ["業者", x.vendor],
    ["メーカー", cell("メーカー")],
    ["型番", cell("型番")],
    ["数", `${comma(x.count)}${cell("単位") ?? ""}`],
    ["単価", x.price === null ? null : yen(x.price)],
    ["メモ", cell("メモ")],
    ["記録した人", `${cell("更新者") ?? "この端末（まだ送っていません）"}`],
  ];
  return (
    <article className={l.detail}>
      <header>
        <h2>{x.name}</h2>
        <Money n={x.amount} big />
        <StatusTags list={statusOf(x, book)} />
      </header>
      {columns.length > 0 && (
        <ul className={l.dates}>
          {managed && isOrdered(x) && (
            <li>
              <span>納品</span>
              <button className={s.line} onClick={() => void nav.push({ page: "receive", ids: [x.id] })}>
                届いた品を登録する
              </button>
            </li>
          )}
          {DATES.filter((d) => columns.includes(d.column) && !(managed && isOrdered(x) && d.column === "納品日")).map((d) => (
            <DateRow key={d.column} {...d} value={cell(d.column) as string | null} onSave={(v) => setDate(d.column, v)} />
          ))}
        </ul>
      )}
      <dl className={l.facts}>
        {facts
          .filter(([, v]) => v !== null && v !== "")
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      <div className={s.actions}>
        <button className={s.line} onClick={() => void nav.push({ page: "entry", id: x.id })}>
          直す
        </button>
        {x.goods && !managed && x.item === "物品費" && (
          <button className={s.line} onClick={() => void nav.push({ page: "receive", ids: [x.id] })}>
            試薬か消耗品として登録
          </button>
        )}
        <button className={s.quiet} onClick={() => void trash()}>
          ごみ箱に入れる
        </button>
      </div>
      {asking && <AssetModal input={input} onClose={() => setAsking(null)} onDone={(kind) => void setDate("納品日", asking, kind)} />}
    </article>
  );
}
export function DateRow({ label, action, value, onSave }: { label: string; action: string; value: string | null; onSave: (v: string | null) => Promise<void> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const keep = async (v: string | null) => {
    await onSave(v);
    setDraft(null);
  };
  if (draft === null)
    return (
      <li>
        <span>{label}</span>
        {value ? (
          <span>
            {slash(value)}
            <button className={s.text} aria-label={`${label}の日付を直す`} onClick={() => setDraft(value)}>
              直す
            </button>
          </span>
        ) : (
          <button className={s.line} onClick={() => setDraft(todayJst())}>
            {action}
          </button>
        )}
      </li>
    );
  return (
    <li data-edit>
      <label>
        {label}の日付
        <input type="date" className={s.input} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <span className={s.actions}>
        <button className={s.solid} disabled={!draft} onClick={() => void keep(draft)}>
          {value ? "保存する" : action}
        </button>
        {value && (
          <button className={s.quiet} onClick={() => void keep(null)}>
            日付を消す
          </button>
        )}
        <button className={s.quiet} onClick={() => setDraft(null)}>
          やめる
        </button>
      </span>
    </li>
  );
}

function Export({ book, list, onClose }: { book: Book; list: Spend[]; onClose: () => void }) {
  const name = `ラボ台帳_購入支出_${dateJst(Date.now())}`;
  const go = async (kind: "xlsx" | "csv") => {
    const detail = detailTable(book, list);
    if (kind === "csv") await saveFile(`${name}.csv`, toCsv(detail), "text/csv");
    else await saveFile(`${name}.xlsx`, toXlsx([detail, summaryTable(book, list)]), XLSX);
    onClose();
  };
  return (
    <Modal title="書き出す" onClose={onClose}>
      <div className={l.modalBody}>
        <p>いま絞り込んでいる {list.length}件を書き出します。Excel には、研究費と費目ごとの集計も入ります。</p>
        <div className={s.actions}>
          <button className={s.solid} onClick={() => void go("xlsx")}>
            Excel
          </button>
          <button className={s.line} onClick={() => void go("csv")}>
            CSV
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Papers({ book, list, onClose }: { book: Book; list: Spend[]; onClose: () => void }) {
  const rows = list.flatMap((x) => missingPapers(x, book).map((paper) => ({ x, paper, key: `${x.id}/${paper}` })));
  const [picked, setPicked] = useState<Set<string>>(() => new Set(list.length === 1 ? rows.map((r) => r.key) : []));
  const toggle = (key: string) => {
    const next = new Set(picked);
    if (!next.delete(key)) next.add(key);
    setPicked(next);
  };
  const submit = async () => {
    const today = todayJst();
    const changes = list.map((x) => editRow("購入・支出", x.row, Object.fromEntries(rows.filter((r) => r.x === x && picked.has(r.key)).map((r) => [`${r.paper}の提出日`, today]))));
    await save("法人カードの書類の提出", changes);
    onClose();
  };
  return (
    <Modal title="提出した書類" onClose={onClose}>
      <div className={l.modalBody}>
        <ul className={l.checks}>
          {rows.map(({ x, paper, key }) => (
            <li key={key}>
              <label>
                <input type="checkbox" checked={picked.has(key)} onChange={() => toggle(key)} />
                <span>
                  {paper}
                  <span className={l.under}>
                    {x.name}　{yen(x.amount)}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        <button className={s.solid} disabled={!picked.size} onClick={() => void submit()}>
          今日の日付で記録する
        </button>
      </div>
    </Modal>
  );
}
