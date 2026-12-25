import { useState } from "react";
import { advise, type Advice } from "../core/advise";
import { addRow, balance, BASIC_ITEMS, editRow, GOODS, itemsOf, yen, type Book, type Fund } from "../core/book";
import { CATEGORIES } from "../core/categories";
import { parseYen } from "../core/money";
import type { Row } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { confirm } from "./dialog";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Check, Choice, comma, Field, FundName, Money, save, TextField, todayJst, useBook, useGuard } from "./parts";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const cell = (r: Row, c: string) => String(r.cells[c] ?? "");
const priceOf = (r: Row) => Number(r.cells["特別価格"] ?? r.cells["見積額"] ?? 0);
const fundsOf = (r: Row) => cell(r, "合う研究費").split(",").filter(Boolean);
export const wishAdvice = (book: Book, r: Row, today: string): Advice => advise(book, { amount: priceOf(r), item: cell(r, "費目"), funds: fundsOf(r), month: cell(r, "時期") || null, fixed: cell(r, "時期の決まり") === "その月" }, today);
function monthText(r: Row, today: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(cell(r, "時期"));
  if (!m) return "決めていない";
  const far = Number(m[1]) * 12 + Number(m[2]) - Number(today.slice(0, 4)) * 12 - Number(today.slice(5, 7)) >= 12;
  return `${far ? `${m[1]}年` : ""}${Number(m[2])}月${cell(r, "時期の決まり") === "その月" ? "" : "まで"}`;
}

export function Wish() {
  const { phase } = useEngine();
  const book = useBook();
  const wide = useWide();
  const { id } = useView();
  const [old, setOld] = useState(false);
  const today = todayJst();
  if (phase !== "ready")
    return (
      <>
        <PageHead title="購入候補" back={!wide} />
        <ConnectPanel />
      </>
    );
  const open = book.wishes.filter((r) => r.cells["状態"] === "候補");
  const closed = book.wishes.filter((r) => r.cells["状態"] !== "候補");
  const month = (r: Row) => cell(r, "時期") || "9999";
  const list = (old ? closed : open).sort((a, b) => month(a).localeCompare(month(b)) || a.id.localeCompare(b.id));
  const selected = book.wishes.find((r) => r.id === id) ?? (wide ? list[0] : undefined);
  if (id && !wide)
    return (
      <>
        <PageHead title="購入候補" back />
        {selected ? <Detail key={selected.id} row={selected} book={book} /> : <p>この候補は、ごみ箱に入っているか、台帳にありません。</p>}
      </>
    );
  return (
    <>
      <PageHead title="購入候補" back={!wide}>
        <button className={s.solid} onClick={() => void nav.push({ page: "wish-edit" })}>
          候補を追加
        </button>
      </PageHead>
      {!book.wishes.length ? (
        <section className={s.card}>
          <p>まだ候補がありません。買いたいものを書き留めると、どの研究費で買えるかを出します。</p>
          <button className={s.solid} onClick={() => void nav.push({ page: "wish-edit" })}>
            はじめの候補を追加する
          </button>
        </section>
      ) : (
        <>
          <p className={s.sub}>
            候補 {open.length}件で {yen(open.reduce((a, r) => a + priceOf(r), 0))}。
            {closed.length > 0 && (
              <button className={s.text} onClick={() => setOld(!old)}>
                {old ? "いまの候補に戻る" : `終わった候補 ${closed.length}件`}
              </button>
            )}
          </p>
          <div className={l.wishSplit}>
            <ul className={l.wishes}>
              {list.map((r) => {
                const best = wishAdvice(book, r, today).ok[0]?.fund;
                const special = r.cells["特別価格"] !== null && r.cells["特別価格"] !== undefined;
                return (
                  <li key={r.id}>
                    <button aria-current={wide && r === selected ? "true" : undefined} onClick={() => void (wide ? nav.replace : nav.push)({ page: "wish", id: r.id })}>
                      <strong>{cell(r, "品名")}</strong>
                      <span>
                        {special && <s>{comma(Number(r.cells["見積額"]))}</s>} <Money n={priceOf(r)} />
                      </span>
                      {old ? (
                        <span>{cell(r, "状態")}</span>
                      ) : (
                        <span>
                          {best ? <FundName fund={best} small /> : ""}
                          {best ? `で${cell(r, "費目") === GOODS ? "買えます" : "払えます"}` : "買える研究費がありません"}
                        </span>
                      )}
                      <span>{monthText(r, today)}</span>
                    </button>
                  </li>
                );
              })}
              {!list.length && <li className={l.none}>いまの候補はありません。</li>}
            </ul>
            {wide && selected && <Detail key={selected.id} row={selected} book={book} />}
          </div>
        </>
      )}
    </>
  );
}

function AfterBar({ fund, book, amount }: { fund: Fund; book: Book; amount: number }) {
  const b = balance(book, fund, fiscalYear(todayJst()));
  const whole = Math.max(b.alloc, b.used + b.ordered + amount, 1);
  const width = (n: number) => ({ width: `${(Math.max(0, n) / whole) * 100}%` });
  return (
    <span className={l.bar} data-color={fund.color} aria-hidden="true">
      {b.used > 0 && <span className={l.used} style={width(b.used)} />}
      {b.ordered > 0 && <span className={l.ordered} style={width(b.ordered)} />}
      {amount > 0 && <span className={l.thisTime} style={width(amount)} />}
    </span>
  );
}

function Detail({ row, book }: { row: Row; book: Book }) {
  const today = todayJst();
  const advice = wishAdvice(book, row, today);
  const amount = priceOf(row);
  const now = fiscalYear(today);
  const fitting = fundsOf(row);
  const others = book.funds.filter((f) => f.active && !fitting.includes(f.id));
  const open = row.cells["状態"] === "候補";
  // 来年度の分を足した提案では、今年度の棒は出さない
  const later = cell(row, "時期の決まり") === "その月" && cell(row, "時期") && fiscalYear(`${cell(row, "時期")}-01`) > now;
  const category = CATEGORIES.find(([n]) => n === row.cells["機器の分類"])?.[1];
  const facts: [string, string][] = [
    ["費目", cell(row, "費目")],
    ["種類", cell(row, "備品") === "はい" ? "備品（要登録）" : ""],
    ["ほしい時期", monthText(row, today)],
    ["機器の分類", category ?? ""],
    ["メーカー", cell(row, "メーカー")],
    ["型番", cell(row, "型番")],
    ["メモ", cell(row, "メモ")],
  ];
  const order = (fund: Fund) => void nav.push({ page: "entry", wish: row.id, fund: fund.id });
  const setState = async (state: string) => {
    if (state === "やめた" && !(await confirm({ title: "候補をやめますか", body: `「${cell(row, "品名")}」を一覧から外します。「終わった候補」から戻せます。`, action: "やめにする", cancel: "残しておく" }))) return;
    await save(`購入候補の${cell(row, "品名")}を${state === "候補" ? "戻す" : "やめる"}`, [editRow("購入候補", row, { 状態: state })]);
  };
  return (
    <article className={l.detail}>
      <header className={l.wishHead}>
        <h2 className={l.itemName}>{cell(row, "品名")}</h2>
        <Money n={amount} big />
      </header>
      <dl className={l.wishFacts}>
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {open && (
        <section>
          <div className={l.sectionHead}>
            <h2>どの研究費で買えるか</h2>
            <p className={l.legend} aria-hidden="true">
              <span data-kind="used">使用済み</span>
              <span data-kind="ordered">発注中</span>
              <span data-kind="this">今回</span>
              <span data-kind="left">買った後の残り</span>
            </p>
          </div>
          <ul className={l.advice}>
            {advice.ok.map((r, i) => (
              <li key={r.fund.id}>
                <div>
                  <FundName fund={r.fund} />
                  <span>
                    {comma(r.left)} → <strong className={l.large}>{comma(r.after)}</strong>
                  </span>
                </div>
                {!later && <AfterBar fund={r.fund} book={book} amount={amount} />}
                <div>
                  <p className={r.over ? l.overText : s.sub}>{r.reason}</p>
                  <button className={i ? s.line : s.solid} aria-label={`${r.fund.name}で発注する`} onClick={() => order(r.fund)}>
                    {i ? "こちらを選ぶ" : "この研究費で発注する"}
                  </button>
                </div>
              </li>
            ))}
            {advice.short.map((r) => (
              <li key={r.fund.id}>
                <div>
                  <FundName fund={r.fund} />
                  <strong className={l.lack}>{yen(r.lack)} 足りません</strong>
                </div>
                {!later && <AfterBar fund={r.fund} book={book} amount={0} />}
                <p className={s.sub}>使える額は {yen(r.left)}です。</p>
              </li>
            ))}
            {advice.out.map((r) => (
              <li key={r.fund.id}>
                <div>
                  <FundName fund={r.fund} />
                  <span className={s.sub}>{r.reason}</span>
                </div>
              </li>
            ))}
          </ul>
          {!fitting.length && <p className={s.warn}>使いみちが合う研究費を、まだ選んでいません。「直す」で選ぶと、提案が出ます。</p>}
          {others.length > 0 && fitting.length > 0 && <p className={s.sub}>{others.map((f) => f.name).join("と")}は、使いみちに選ばれていないため外しています。</p>}
        </section>
      )}
      <div className={s.actions}>
        {cell(row, "リンク") && (
          <a className={s.line} href={cell(row, "リンク")} target="_blank" rel="noreferrer">
            ページを開く
          </a>
        )}
        <button className={s.line} onClick={() => void nav.push({ page: "wish-edit", id: row.id })}>
          直す
        </button>
        {open ? (
          <button className={s.quiet} onClick={() => void setState("やめた")}>
            候補をやめる
          </button>
        ) : (
          <button className={s.quiet} onClick={() => void setState("候補")}>
            候補に戻す
          </button>
        )}
        {row.cells["支出ID"] ? (
          <button className={s.text} onClick={() => void nav.push({ page: "spend", id: cell(row, "支出ID") })}>
            支出の記録を開く
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function WishEdit() {
  const { id } = useView();
  const row = useBook().wishes.find((r) => r.id === id);
  return <Editor key={row?.id ?? "new"} row={row} />;
}
function Editor({ row }: { row: Row | undefined }) {
  const book = useBook();
  const get = (c: string) => (row ? cell(row, c) : "");
  const [first] = useState(() => ({
    品名: get("品名"),
    メーカー: get("メーカー"),
    型番: get("型番"),
    見積額: row ? comma(Number(row.cells["見積額"])) : "",
    特別価格: row?.cells["特別価格"] ? comma(Number(row.cells["特別価格"])) : "",
    費目: get("費目") || GOODS,
    機器の分類: get("機器の分類"),
    時期: get("時期"),
    リンク: get("リンク"),
    メモ: get("メモ"),
    fixed: get("時期の決まり") === "その月",
    asset: get("備品") === "はい",
    funds: row ? fundsOf(row) : ([] as string[]),
  }));
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useGuard(f !== first);
  const set = (patch: Partial<typeof f>) => setForm({ ...f, ...patch });
  const funds = book.funds.filter((x) => x.active || f.funds.includes(x.id));
  const items = [...new Set([...BASIC_ITEMS, ...funds.flatMap((x) => itemsOf(book, x.id)), f.費目])];
  const field = (k: "品名" | "メーカー" | "型番" | "見積額" | "特別価格" | "リンク" | "メモ", label: string = k, more: { wide?: boolean; money?: boolean } = {}) => <TextField label={label} value={f[k]} onChange={(v) => set({ [k]: v })} error={errors[k]} {...more} />;
  const submit = async () => {
    const e: typeof errors = {};
    if (!f.品名.trim()) e["品名"] = "品名を入れてください。";
    if (!((parseYen(f.見積額) ?? -1) >= 0)) e["見積額"] = "金額を数字で入れてください。";
    if (f.特別価格.trim() && !((parseYen(f.特別価格) ?? -1) >= 0)) e["特別価格"] = "金額を数字で入れてください。";
    if (f.リンク.trim() && !/^https?:\/\/\S+$/i.test(f.リンク.trim())) e["リンク"] = "https:// から入れてください。";
    if (f.時期 && !/^20\d\d-(0[1-9]|1[0-2])$/.test(f.時期)) e["時期"] = "2027-02 の形で入れてください。";
    setErrors(e);
    if (Object.keys(e).length) return void setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    const cells = {
      品名: f.品名.trim(),
      メーカー: f.メーカー.trim(),
      型番: f.型番.trim(),
      機器の分類: f.機器の分類 ? Number(f.機器の分類) : null,
      見積額: parseYen(f.見積額),
      費目: f.費目,
      備品: f.asset ? "はい" : "いいえ",
      合う研究費: f.funds.join(","),
      時期: f.時期,
      時期の決まり: f.時期 ? (f.fixed ? "その月" : "まで") : null,
      リンク: f.リンク.trim(),
      メモ: f.メモ.trim(),
      特別価格: f.特別価格.trim() ? parseYen(f.特別価格) : null,
    };
    const id = row?.id ?? ulid(Date.now());
    nav.setGuard(null);
    await save(`購入候補の${cells.品名}を${row ? "直す" : "追加する"}`, [row ? editRow("購入候補", row, cells) : addRow("購入候補", id, { ...cells, 状態: "候補" })], row ? "記録しました" : "追加しました");
    if (row) void nav.back();
    else void nav.replace({ page: "wish", id });
  };
  const trash = async () => {
    if (!row || !(await confirm({ title: "ごみ箱に入れますか", body: `「${first.品名}」\n「設定」のごみ箱から戻せます。`, action: "ごみ箱に入れる" }))) return;
    nav.setGuard(null);
    await save(`購入候補の${first.品名}をごみ箱に入れる`, [editRow("購入候補", row, { 削除日時: isoJst(Date.now()) })], "ごみ箱に入れました");
    void nav.replace({ page: "wish" });
  };
  return (
    <>
      <PageHead title={row ? "候補を直す" : "候補を追加"} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={l.fields}>
          {field("品名", "品名", { wide: true })}
          {field("見積額", "見積額（税込）", { money: true })}
          {field("特別価格", "特別価格（税込、あれば）", { money: true })}
        </div>
        <Choice label="費目" select options={items.map((v) => ({ value: v, label: v }))} value={f.費目} onChange={(費目) => set({ 費目 })} />
        <fieldset className={l.choice}>
          <legend>使いみちが合う研究費（いくつでも）</legend>
          <div>
            {funds.map((x) => (
              <label key={x.id} className={l.chip}>
                <input type="checkbox" checked={f.funds.includes(x.id)} onChange={(e) => set({ funds: funds.map((y) => y.id).filter((y) => (y === x.id ? e.target.checked : f.funds.includes(y))) })} />
                <span className={l.swatch} data-color={x.color} />
                <span>{x.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className={l.fields}>
          <Field label="ほしい時期（決まっていなければ空）" error={errors["時期"]}>
            {(p) => <input {...p} className={s.input} type="month" placeholder="2027-02" value={f.時期} onChange={(e) => set({ 時期: e.target.value })} />}
          </Field>
          {f.時期 && (
            <Choice
              label="時期の決まり"
              options={[
                { value: "まで", label: "この月まで" },
                { value: "その月", label: "この月に動かせない" },
              ]}
              value={f.fixed ? "その月" : "まで"}
              onChange={(v) => set({ fixed: v === "その月" })}
            />
          )}
        </div>
        <div className={l.fields}>
          {field("メーカー")}
          {field("型番")}
          <Field label="機器の分類（機器のとき）">
            {(p) => (
              <select {...p} className={l.select} value={f.機器の分類} onChange={(e) => set({ 機器の分類: e.target.value })}>
                <option value="">選ばない</option>
                {CATEGORIES.map(([n, name]) => (
                  <option key={n} value={n}>
                    {name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {field("リンク", "ページのアドレス", { wide: true })}
          {field("メモ", "メモ", { wide: true })}
        </div>
        <Check label="備品として、資産番号の登録が要る見込み" checked={f.asset} onChange={(asset) => set({ asset })} />
        <div className={s.actions}>
          <button className={s.solid}>{row ? "保存する" : "追加する"}</button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
          {row && (
            <button type="button" className={s.text} onClick={() => void trash()}>
              ごみ箱に入れる
            </button>
          )}
        </div>
      </form>
    </>
  );
}
