import { useState } from "react";
import { addRow, balance, BASIC_ITEMS, deadlineOf, editRow, itemsOf, PRIOR, shiftRule, type Book, type Fund } from "../core/book";
import { parseYen } from "../core/money";
import type { Cells, Change, Row } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Choice, comma, Money, save, TextField, todayJst, useBook, useGuard } from "./parts";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const KINDS = ["科研費（基金）", "科研費（補助金）", "科研費以外"] as const;
const REMAINS = ["続けて使える", "使えなくなる"] as const;
const SHIFTS = ["上限額", "制限なし", "できない"] as const;
/** 年度と費目ごとの欄。計画額のほかは、必要なときだけ出す */
const GRIDS = { plan: "計画額", carry: "繰越額", give: "分担者へ渡す額", givenUsed: "分担者が使った額" } as const;
type Grid = keyof typeof GRIDS;
const MAX_YEARS = 20;
const key = (grid: Grid | "prior", year: number, item: string) => `${grid}/${year}/${item}`;
const options = <T extends string>(list: readonly T[]) => list.map((value) => ({ value, label: value }));

interface Form {
  name: string;
  number: string;
  color: string;
  kind: (typeof KINDS)[number];
  role: "代表" | "分担";
  shared: "いる" | "いない";
  start: string;
  end: string;
  remains: (typeof REMAINS)[number];
  shift: (typeof SHIFTS)[number];
  limit: string;
  closing: string;
  total: string;
  report: string;
  reportDue: string;
  note: string;
  items: string[];
  cells: Record<string, string>;
}
const show = (n: unknown) => (typeof n === "number" ? comma(n) : "");
const cell = (r: Row, c: string) => String(r.cells[c] ?? "");
const priorOf = (book: Book, fund: string) => book.spends.filter((x) => x.fund === fund && x.name === PRIOR);

function initial(book: Book, fund: Fund | undefined): Form {
  if (!fund) {
    const used = new Set(book.funds.map((f) => f.color));
    const free = [1, 2, 3, 4, 5, 6, 7, 8].find((c) => !used.has(c)) ?? 1;
    const year = fiscalYear(todayJst());
    return { name: "", number: "", color: String(free), kind: "科研費（基金）", role: "代表", shared: "いない", start: `${year}-04-01`, end: "", remains: "使えなくなる", shift: "制限なし", limit: "", closing: "", total: "", report: "", reportDue: "", note: "", items: [...BASIC_ITEMS], cells: {} };
  }
  const r = fund.row;
  const cells: Record<string, string> = {};
  for (const a of book.allocs.filter((x) => x.fund === fund.id))
    for (const [g, column] of Object.entries(GRIDS)) {
      const v = show(a.row.cells[column]);
      if (v) cells[key(g as Grid, a.year, a.item)] = v;
    }
  for (const p of priorOf(book, fund.id)) cells[key("prior", p.year, p.item)] = show(p.amount);
  return {
    name: fund.name,
    number: cell(r, "課題番号"),
    color: String(fund.color),
    kind: fund.kind as Form["kind"],
    role: cell(r, "立場") === "分担" ? "分担" : "代表",
    shared: cell(r, "研究分担者") === "はい" ? "いる" : "いない",
    start: fund.start,
    end: fund.end,
    remains: fund.carries ? "続けて使える" : "使えなくなる",
    shift: SHIFTS.find((x) => x === fund.shift) ?? "制限なし",
    limit: show(fund.shiftLimit),
    closing: fund.closing ?? "",
    total: show(fund.total),
    report: cell(r, "次の報告"),
    reportDue: cell(r, "次の報告の期限"),
    note: cell(r, "使いみち"),
    items: [...new Set([...BASIC_ITEMS, ...itemsOf(book, fund.id)])],
    cells,
  };
}
const kaken = (f: Form) => f.kind !== "科研費以外";
const carries = (f: Form) => (kaken(f) ? f.kind === "科研費（基金）" : f.remains === "続けて使える");
const sharing = (f: Form) => kaken(f) && f.role === "代表" && f.shared === "いる";
function yearsOf(f: Form): number[] {
  if (!f.start || !f.end || f.end < f.start) return [];
  const [a, b] = [fiscalYear(f.start), fiscalYear(f.end)];
  return b - a < MAX_YEARS ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
}
const amount = (text: string | undefined) => (text?.trim() ? parseYen(text) : 0);

type Errors = Partial<Record<string, string>>;
function check(f: Form, book: Book, id: string | undefined): Errors {
  const e: Errors = {};
  if (!f.name.trim()) e["name"] = "名前を入れてください。";
  else if (book.funds.some((x) => x.active && x.id !== id && x.name === f.name.trim())) e["name"] = "同じ名前の研究費があります。";
  if (!f.start) e["start"] = "日付を入れてください。";
  if (!f.end) e["end"] = "日付を入れてください。";
  else if (f.start && f.end < f.start) e["end"] = "はじめの日より後にしてください。";
  else if (f.start && !yearsOf(f).length) e["end"] = `期間は${MAX_YEARS}年度までにしてください。`;
  if (!kaken(f) && f.shift === "上限額" && !((parseYen(f.limit) ?? 0) > 0)) e["limit"] = "上限の額を入れてください。";
  if (f.total.trim() && !((parseYen(f.total) ?? -1) >= 0)) e["total"] = "金額を数字で入れてください。";
  for (const [k, v] of Object.entries(f.cells)) if (amount(v) === null) e[k] = "数字で入れてください。";
  return e;
}

/** 入力の内容から、台帳への変更を作る */
function changesOf(f: Form, book: Book, fund: Fund | undefined): Change[] {
  const id = fund?.id ?? ulid(Date.now());
  const at = isoJst(Date.now());
  const years = yearsOf(f);
  const cells: Cells = {
    名前: f.name.trim(),
    課題番号: f.number.trim(),
    種類: f.kind,
    立場: kaken(f) ? f.role : null,
    研究分担者: kaken(f) && f.role === "代表" ? (f.shared === "いる" ? "はい" : "いいえ") : null,
    開始日: f.start,
    終了日: f.end,
    年度末の残り: carries(f) ? "続けて使える" : "使えなくなる",
    直接経費の総額: f.total.trim() ? parseYen(f.total) : null,
    流用の決まり: kaken(f) ? "科研費の決まり" : f.shift,
    流用の上限額: !kaken(f) && f.shift === "上限額" ? parseYen(f.limit) : null,
    学内の締切: f.closing || null,
    次の報告: f.report.trim(),
    次の報告の期限: f.reportDue || null,
    使いみち: f.note.trim(),
    色: Number(f.color),
  };
  const out: (Change | null)[] = [
    fund ? editRow("研究費", fund.row, cells) : addRow("研究費", id, { ...cells, 並び順: Math.max(0, ...book.funds.map((x) => Number(x.row.cells["並び順"] ?? 0))) + 1, 状態: "使用中" }),
  ];
  const left = new Map(book.allocs.filter((a) => a.fund === id).map((a) => [`${a.year}/${a.item}`, a.row]));
  const priors = new Map(priorOf(book, id).map((p) => [`${p.year}/${p.item}`, p.row]));
  const now = fiscalYear(todayJst());
  for (const year of years)
    for (const item of f.items) {
      const text = (g: Grid | "prior") => f.cells[key(g, year, item)]?.trim() ?? "";
      const own = left.get(`${year}/${item}`);
      left.delete(`${year}/${item}`);
      const given = (g: Grid) => (sharing(f) && text(g) ? parseYen(text(g)) : null);
      const set: Cells = { 計画額: parseYen(text("plan")) ?? 0, 繰越額: text("carry") ? parseYen(text("carry")) : null, 分担者へ渡す額: given("give"), 分担者が使った額: given("givenUsed") };
      if (own) out.push(editRow("配分", own, set));
      else if (text("plan") || text("carry") || given("give") !== null || given("givenUsed") !== null) out.push(addRow("配分", ulid(Date.now()), { 研究費ID: id, 年度: year, 費目: item, ...set }));

      const prior = priors.get(`${year}/${item}`);
      const used = amount(text("prior"));
      priors.delete(`${year}/${item}`);
      if (prior) out.push(editRow("購入・支出", prior, used ? { 金額: used } : { 削除日時: at }));
      else if (used && year <= now) {
        const first = `${year}-04-01`;
        out.push(addRow("購入・支出", ulid(Date.now()), { 日付: f.start > first ? f.start : first, 年度: year, 品名: PRIOR, 研究費ID: id, 費目: item, 数: 1, 金額: used, 支払い方法: "公費払い", 品物: "いいえ" }));
      }
    }
  // 期間の外になった年度と、外した費目
  for (const row of left.values()) out.push(editRow("配分", row, { 削除日時: at }));
  for (const row of priors.values()) out.push(editRow("購入・支出", row, { 削除日時: at }));
  return out.filter((c) => c !== null);
}

export function FundEdit() {
  const { id } = useView();
  const book = useBook();
  const fund = book.funds.find((x) => x.id === id);
  return <Editor key={fund?.id ?? "new"} fund={fund} />;
}
function Editor({ fund }: { fund: Fund | undefined }) {
  const book = useBook();
  const [first] = useState(() => initial(book, fund));
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Errors>({});
  const [item, setItem] = useState("");
  const today = todayJst();
  const now = fiscalYear(today);
  const years = yearsOf(f);
  const [picked, setPicked] = useState(now);
  const year = years.includes(picked) ? picked : years[0];
  useGuard(f !== first);
  const set = (patch: Partial<Form>) => setForm({ ...f, ...patch });
  const put = (k: string, v: string) => set({ cells: { ...f.cells, [k]: v } });
  const sum = (g: Grid | "prior", ys: number[], items: string[]) => ys.reduce((a, y) => a + items.reduce((b, i) => b + (amount(f.cells[key(g, y, i)]) ?? 0), 0), 0);
  const planned = sum("plan", years, f.items);
  const total = f.total.trim() ? (parseYen(f.total) ?? 0) : planned;
  const outside = fund ? [...new Set(book.allocs.filter((a) => a.fund === fund.id && years.length && !years.includes(a.year)).map((a) => a.year))] : [];
  const priorYears = years.filter((y) => y <= now);
  const auto = fund && year !== undefined && carries(f) && year > fiscalYear(fund.start) ? balance(book, fund, year - 1) : null;

  const submit = async () => {
    const e = check(f, book, fund?.id);
    setErrors(e);
    if (Object.keys(e).length) {
      setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const changes = changesOf(f, book, fund);
    const target = fund?.id ?? (changes[0]!.type === "add" ? changes[0]!.id : "");
    await save(fund ? `${f.name.trim()}を直す` : `${f.name.trim()}を追加する`, changes, fund ? "記録しました" : "追加しました");
    nav.setGuard(null);
    void nav.replace({ page: "funds", id: target });
  };
  const input = (k: string, label: string) => (
    <input className={l.cell} inputMode="decimal" autoComplete="off" aria-label={label} aria-invalid={errors[k] ? true : undefined} title={errors[k]} value={f.cells[k] ?? ""} onChange={(e) => put(k, e.target.value)} onBlur={() => put(k, amount(f.cells[k]) === null || !f.cells[k]?.trim() ? (f.cells[k] ?? "") : comma(amount(f.cells[k])!))} />
  );
  const gridError = Object.keys(errors).some((k) => k.includes("/"));
  const table = (g: "plan" | "prior", ys: number[], title: string) => (
    <div className={l.scroll}>
      <table className={l.grid} aria-label={title}>
        <thead>
          <tr>
            <th scope="col">費目</th>
            {ys.map((y) => (
              <th key={y} scope="col" className={l.right}>
                {y}年度
              </th>
            ))}
            <th scope="col" className={l.right}>
              合計
            </th>
          </tr>
        </thead>
        <tbody>
          {f.items.map((i) => (
            <tr key={i}>
              <th scope="row">{i}</th>
              {ys.map((y) => (
                <td key={y}>{input(key(g, y, i), `${title} ${y}年度 ${i}`)}</td>
              ))}
              <td className={l.right}>{comma(sum(g, ys, [i]))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">合計</th>
            {ys.map((y) => (
              <td key={y} className={l.right}>
                {comma(sum(g, [y], f.items))}
              </td>
            ))}
            <td className={l.right}>{comma(sum(g, ys, f.items))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
  const removable = (i: string) => !BASIC_ITEMS.includes(i as never) && !book.spends.some((x) => x.fund === fund?.id && x.item === i);
  const addItem = () => {
    const name = item.trim();
    if (!name || name.includes("/") || f.items.includes(name)) return;
    set({ items: [...f.items, name] });
    setItem("");
  };
  return (
    <>
      <PageHead title={fund ? "研究費を編集" : "研究費を追加"} back />
      <form
        className={l.formColumns}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={l.form}>
          <div className={l.fields}>
            <TextField label="名前" value={f.name} onChange={(name) => set({ name })} error={errors["name"]} />
            <TextField label="課題番号（なくてもよい）" value={f.number} onChange={(number) => set({ number })} />
          </div>
          <fieldset className={l.colors}>
            <legend>色</legend>
            {[1, 2, 3, 4, 5, 6, 7, 8].map((c) => (
              <label key={c}>
                <input type="radio" name="color" aria-label={`色${c}`} checked={f.color === String(c)} onChange={() => set({ color: String(c) })} />
                <span className={l.swatch} data-color={c} />
              </label>
            ))}
          </fieldset>
          <Choice label="種類" options={options(KINDS)} value={f.kind} onChange={(kind) => set({ kind })} />
          {kaken(f) ? (
            <div className={l.pair}>
              <Choice label="立場" options={options(["代表", "分担"] as const)} value={f.role} onChange={(role) => set({ role })} />
              {f.role === "代表" && <Choice label="研究分担者" options={options(["いない", "いる"] as const)} value={f.shared} onChange={(shared) => set({ shared })} />}
            </div>
          ) : (
            <>
              <Choice label="年度末の残り" options={options(REMAINS)} value={f.remains} onChange={(remains) => set({ remains })} />
              <Choice label="費目間の流用" options={options(SHIFTS)} value={f.shift} onChange={(shift) => set({ shift })} />
              {f.shift === "上限額" && <TextField label="1費目につき、承認なしで変えられる額" money value={f.limit} onChange={(limit) => set({ limit })} error={errors["limit"]} />}
            </>
          )}
          <div className={l.fields}>
            <TextField label="使える期間のはじめ" type="date" value={f.start} onChange={(start) => set({ start })} error={errors["start"]} />
            <TextField label="使える期間のおわり" type="date" value={f.end} onChange={(end) => set({ end })} error={errors["end"]} />
            <TextField label="今年度の学内の締切（なくてもよい）" type="date" value={f.closing} onChange={(closing) => set({ closing })} />
          </div>
          <section>
            <h2 className={l.formHeading}>年度と費目ごとの計画（直接経費）</h2>
            {years.length ? table("plan", years, "計画") : <p className={s.sub}>使える期間を入れると、年度の欄が出ます。</p>}
            {outside.length > 0 && <p className={s.warn}>期間の外になる {outside.join("、")}年度の計画は、保存するとごみ箱に入ります。</p>}
          </section>
          <div className={l.addItem}>
            <TextField label="費目を足す" value={item} onChange={setItem} />
            <button type="button" className={s.line} onClick={addItem} disabled={!item.trim()}>
              足す
            </button>
            {f.items.filter(removable).map((i) => (
              <button key={i} type="button" className={s.text} onClick={() => set({ items: f.items.filter((x) => x !== i), cells: Object.fromEntries(Object.entries(f.cells).filter(([k]) => !k.endsWith(`/${i}`))) })}>
                「{i}」を外す
              </button>
            ))}
          </div>
          {priorYears.length > 0 && (
            <details className={l.more} open={Object.keys(f.cells).some((k) => k.startsWith("prior/")) || undefined}>
              <summary>これまでに使った額</summary>
              <p className={s.sub}>アプリを使い始める前に使った額を、年度と費目ごとに入れます。発注して届いていない品は、ここに含めず、支出として記録してください。</p>
              {table("prior", priorYears, "これまでに使った額")}
            </details>
          )}
          {year !== undefined && (
            <details className={l.more} open={sharing(f) || Object.keys(f.cells).some((k) => k.startsWith("carry/")) || undefined}>
              <summary>{sharing(f) ? "繰越と、研究分担者の額" : "繰越の額"}</summary>
              <p className={s.sub}>{carries(f) ? "繰越額は、空なら前の年度の残りを自動で入れます。1つでも入れると、その年度は入れた額を使います。" : "正式な繰越の手続きをしたときだけ、入れてください。"}</p>
              <select className={l.select} aria-label="入れる年度" value={year} onChange={(e) => setPicked(Number(e.target.value))}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}年度
                  </option>
                ))}
              </select>
              <div className={l.scroll}>
                <table className={l.grid} aria-label={`${year}年度のくわしい額`}>
                  <thead>
                    <tr>
                      <th scope="col">費目</th>
                      {auto && (
                        <th scope="col" className={l.right}>
                          自動の繰越額
                        </th>
                      )}
                      {(sharing(f) ? (["carry", "give", "givenUsed"] as const) : (["carry"] as const)).map((g) => (
                        <th key={g} scope="col" className={l.right}>
                          {GRIDS[g]}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {f.items.map((i) => (
                      <tr key={i}>
                        <th scope="row">{i}</th>
                        {auto && <td className={l.right}>{comma(auto.items.find((x) => x.item === i)?.left ?? 0)}</td>}
                        {(sharing(f) ? (["carry", "give", "givenUsed"] as const) : (["carry"] as const)).map((g) => (
                          <td key={g}>{input(key(g, year, i), `${GRIDS[g]} ${year}年度 ${i}`)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
          <details className={l.more} open={!!(first.total || first.report || first.reportDue || first.note) || undefined}>
            <summary>そのほか（総額、次の報告、使いみち）</summary>
            <div className={l.fields}>
              <TextField label="直接経費の総額（空なら計画の合計）" money value={f.total} onChange={(v) => set({ total: v })} error={errors["total"]} />
              <TextField label="次の報告" value={f.report} onChange={(report) => set({ report })} />
              <TextField label="次の報告の期限" type="date" value={f.reportDue} onChange={(reportDue) => set({ reportDue })} />
              <TextField label="使いみち" wide value={f.note} onChange={(note) => set({ note })} />
            </div>
          </details>
          {gridError && (
            <p role="alert" className={s.warn}>
              表に、金額として読めない欄があります。数字で入れてください。
            </p>
          )}
          <div className={s.actions}>
            <button className={s.solid}>{fund ? "保存する" : "追加する"}</button>
            <button type="button" className={s.quiet} onClick={() => void nav.back()}>
              やめる
            </button>
          </div>
        </div>
        <aside className={l.panel}>
          <h2>この内容で決まること</h2>
          <p className={l.label}>直接経費の総額</p>
          <Money n={total} big />
          <dl className={l.facts}>
            <div>
              <dt>年度末の残り</dt>
              <dd>{carries(f) ? "翌年度に続けて使える" : "使えなくなる"}</dd>
            </div>
            <div>
              <dt>流用</dt>
              <dd>{shiftRule({ kind: f.kind, lead: f.role === "代表", shift: f.shift, shiftLimit: parseYen(f.limit) }, f.kind === "科研費（補助金）" ? sum("plan", years.includes(now) ? [now] : years.slice(0, 1), f.items) : total)}</dd>
            </div>
            {f.end && (
              <div>
                <dt>提案の順番</dt>
                <dd>期限は {deadlineOf({ carries: carries(f), end: f.end, closing: f.closing || null }, f.start > today ? f.start : today).replace(/^(\d+)-0?(\d+)-0?(\d+)$/, "$1年$2月$3日")}。近いものから先に出す</dd>
              </div>
            )}
            <div>
              <dt>旅費</dt>
              <dd>旅費システムで精算するので、立替の期限は出さない</dd>
            </div>
          </dl>
        </aside>
      </form>
    </>
  );
}
