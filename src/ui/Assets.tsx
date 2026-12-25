import { useEffect, useState } from "react";
import { addRow, editRow, yen } from "../core/book";
import { assetTable, toCsv, toXlsx } from "../core/export";
import { parseYen } from "../core/money";
import { ASSET_KINDS, ASSET_STATES, assetNumber, SEAL } from "../core/stock";
import type { Cells, Row } from "../core/sync/model";
import { isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { ConnectPanel } from "./ConnectPanel";
import { useWide } from "./device";
import { confirm } from "./dialog";
import { Icon } from "./icons";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Chips, Choice, Field, matches, Modal, save, saveFile, SearchBox, slash, TextField, todayJst, useBook, useGuard } from "./parts";
import { useEngine } from "./services";
import { XLSX } from "./Spend";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const cell = (r: Row, c: string) => String(r.cells[c] ?? "");
const waiting = (r: Row) => !r.cells["資産番号"] && r.cells["状態"] !== "廃棄済み";
const kept = { tab: "すべて", query: "" };

export function Assets() {
  const { phase } = useEngine();
  const book = useBook();
  const wide = useWide();
  const { id } = useView();
  const [tab, setTab] = useState(kept.tab);
  const [query, setQuery] = useState(kept.query);
  const [exporting, setExporting] = useState(false);
  useEffect(() => void Object.assign(kept, { tab, query }), [tab, query]);
  if (phase !== "ready")
    return (
      <>
        <PageHead title="備品" />
        <ConnectPanel />
      </>
    );
  const selected = book.assets.find((r) => r.id === id);
  if (id && !wide)
    return (
      <>
        <PageHead title="備品" back />
        {selected ? <Detail key={selected.id} row={selected} /> : <p>この備品は、ごみ箱に入っているか、台帳にありません。</p>}
      </>
    );
  const inTab = (r: Row, t: string) => (t === "廃棄済み" ? r.cells["状態"] === t : r.cells["状態"] !== "廃棄済み" && (t === "すべて" || (t === "番号待ち" ? waiting(r) : r.cells["区分"] === t)));
  const count = (t: string) => book.assets.filter((r) => inTab(r, t)).length;
  const tabs = ["すべて", "番号待ち", ...ASSET_KINDS, "廃棄済み"].map((t): [string, number] => [t, count(t)]).filter(([t, n]) => n > 0 || t === "すべて" || t === "番号待ち");
  const list = book.assets
    .filter((r) => (query.trim() || inTab(r, tab)) && matches(query, ...SEAL.map((c) => r.cells[c]), r.cells["場所"], r.cells["メモ"]))
    .sort((a, b) => Number(waiting(b)) - Number(waiting(a)) || cell(b, "取得日").localeCompare(cell(a, "取得日")) || b.id.localeCompare(a.id));
  const go = async (kind: "xlsx" | "csv") => {
    const name = `ラボ台帳_備品_${todayJst()}`;
    const table = assetTable(book, list);
    if (kind === "csv") await saveFile(`${name}.csv`, toCsv(table), "text/csv");
    else await saveFile(`${name}.xlsx`, toXlsx([table]), XLSX);
    setExporting(false);
  };
  return (
    <>
      <PageHead title="備品">
        {list.length > 0 && (
          <button className={s.line} onClick={() => setExporting(true)}>
            {wide ? "Excel・CSV に書き出す" : "書き出す"}
          </button>
        )}
        {book.assets.length > 0 && (
          <button className={s.solid} onClick={() => void nav.push({ page: "asset-edit" })}>
            {wide ? "備品を追加" : "追加"}
          </button>
        )}
      </PageHead>
      {!book.assets.length ? (
        <section className={s.card}>
          <p>まだ備品がありません。自分が管理しているものを入れると、資産番号の一部で探せます。</p>
          <div className={s.actions}>
            <button className={s.solid} onClick={() => void nav.push({ page: "asset-edit" })}>
              はじめの備品を追加する
            </button>
            <button className={s.line} onClick={() => void nav.push({ page: "import" })}>
              Excel からまとめて取り込む
            </button>
          </div>
        </section>
      ) : (
        <>
          <div className={l.tools}>
            <SearchBox label="備品を探す" placeholder="シールの番号の一部でも探せます" value={query} onChange={setQuery} />
            <Chips label="区分" tabs={tabs} value={query.trim() ? "" : tab} onChange={(t) => (setTab(t), setQuery(""))} />
          </div>
          <div className={l.split} data-open={!!selected}>
            {wide ? (
              <table className={`${l.table} ${l.stockTable}`}>
                <thead>
                  <tr>
                    {["資産番号", "名称／規格", "区分", "取得日", "場所", "状態"].map((h) => (
                      <th key={h} scope="col">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} aria-selected={r.id === id}>
                      <td className={l.mono}>
                        {cell(r, "資産番号") || (
                          <button className={l.askNumber} aria-label={`${cell(r, "名称／規格")}の番号を入れる`} onClick={() => void nav.push({ page: "asset-edit", id: r.id, tab: "number" })}>
                            番号を入れる
                          </button>
                        )}
                      </td>
                      <th scope="row">
                        <button className={l.open} onClick={() => void (id ? nav.replace : nav.push)({ page: "assets", id: r.id })}>
                          {cell(r, "名称／規格")}
                        </button>
                      </th>
                      <td>{cell(r, "区分")}</td>
                      <td>{r.cells["取得日"] ? slash(cell(r, "取得日")) : ""}</td>
                      <td>{cell(r, "場所")}</td>
                      <td className={cell(r, "状態") === "使用中" ? undefined : l.strong}>{cell(r, "状態")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <ul className={l.phoneSpends}>
                {list.map((r) =>
                  waiting(r) ? (
                    <li key={r.id} className={l.danger}>
                      <span>
                        <strong>{cell(r, "名称／規格")}</strong>
                        <span className={l.under}>資産シール待ち</span>
                      </span>
                      <button className={s.line} aria-label={`${cell(r, "名称／規格")}の番号を入れる`} onClick={() => void nav.push({ page: "asset-edit", id: r.id, tab: "number" })}>
                        番号を入れる
                      </button>
                    </li>
                  ) : (
                    <li key={r.id}>
                      <button onClick={() => void nav.push({ page: "assets", id: r.id })}>
                        <strong>{cell(r, "名称／規格")}</strong>
                        <span className={l.phoneState}>{cell(r, "状態") === "使用中" ? cell(r, "場所") : cell(r, "状態")}</span>
                        <span className={l.mono}>{cell(r, "資産番号") || "番号なし"}</span>
                      </button>
                    </li>
                  ),
                )}
              </ul>
            )}
            {wide && selected && (
              <aside className={`${l.panel} ${l.sticky}`} aria-label="選んだ備品">
                <div className={l.panelHead}>
                  <h2>資産シールの内容</h2>
                  <button className={s.round} aria-label="閉じる" onClick={() => void nav.back()}>
                    <Icon name="close" size={18} />
                  </button>
                </div>
                <Detail key={selected.id} row={selected} />
              </aside>
            )}
          </div>
          {!list.length && <p className={l.none}>当てはまる備品はありません。</p>}
        </>
      )}
      {exporting && (
        <Modal title="書き出す" onClose={() => setExporting(false)}>
          <div className={l.modalBody}>
            <p>いま絞り込んでいる {list.length}件を書き出します。</p>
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
      )}
    </>
  );
}

function Detail({ row }: { row: Row }) {
  const book = useBook();
  const show = (c: string) => (c === "取得日" && row.cells[c] ? slash(cell(row, c)) : cell(row, c));
  const own: [string, string][] = [
    ["区分", cell(row, "区分")],
    ["取得価額", row.cells["取得価額"] === null || row.cells["取得価額"] === undefined ? "" : yen(Number(row.cells["取得価額"]))],
    ["研究費", book.funds.find((f) => f.id === row.cells["研究費ID"])?.name ?? ""],
    ["場所", cell(row, "場所")],
    ["状態", cell(row, "状態")],
    ["メモ", cell(row, "メモ")],
  ];
  return (
    <article className={l.detail}>
      <section className={l.seal} aria-label="資産シールの内容">
        <strong className={l.mono}>{cell(row, "資産番号") || "番号待ち"}</strong>
        <dl className={l.facts}>
          {SEAL.slice(1).map((c) => (
            <div key={c}>
              <dt>{c}</dt>
              <dd>{show(c)}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section>
        <h3 className={l.formHeading}>アプリで管理する項目</h3>
        <dl className={l.facts}>
          {own.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      </section>
      <div className={s.actions}>
        {!row.cells["資産番号"] && (
          <button className={s.solid} onClick={() => void nav.push({ page: "asset-edit", id: row.id, tab: "number" })}>
            番号を入れる
          </button>
        )}
        <button className={s.line} onClick={() => void nav.push({ page: "asset-edit", id: row.id })}>
          直す
        </button>
        {row.cells["支出ID"] ? (
          <button className={s.text} onClick={() => void nav.push({ page: "spend", id: cell(row, "支出ID") })}>
            支出の記録を開く
          </button>
        ) : null}
      </div>
    </article>
  );
}

const TEXTS = ["資産番号", "管理部局", "保有部署", "名称／規格", "プロジェクト", "購入財源", "取得日", "勘定科目", "耐用月数", "取得価額", "場所", "メモ"] as const;
type Key = (typeof TEXTS)[number];
export function AssetEdit() {
  const { id } = useView();
  const row = useBook().assets.find((r) => r.id === id);
  return <Editor key={row?.id ?? "new"} row={row} />;
}
function Editor({ row }: { row: Row | undefined }) {
  const book = useBook();
  const { tab } = useView();
  const only = tab === "number" && !!row;
  const [first] = useState(() => ({
    ...(Object.fromEntries(TEXTS.map((t) => [t, row ? (t === "取得価額" && row.cells[t] !== null && row.cells[t] !== undefined ? Number(row.cells[t]).toLocaleString("en-US") : cell(row, t)) : ""])) as Record<Key, string>),
    kind: (row ? cell(row, "区分") : "") as (typeof ASSET_KINDS)[number] | "",
    state: (row ? cell(row, "状態") : "使用中") as (typeof ASSET_STATES)[number],
    fund: row ? cell(row, "研究費ID") : "",
  }));
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useGuard(f !== first);
  const set = (patch: Partial<typeof f>) => setForm({ ...f, ...patch });
  const number = assetNumber(f.資産番号);
  const field = (k: Key, more: { wide?: boolean; money?: boolean; type?: "date" } = {}) => <TextField label={k} value={f[k]} onChange={(v) => set({ [k]: v })} error={errors[k]} {...more} />;
  const submit = async () => {
    const e: typeof errors = {};
    if (!f["名称／規格"].trim()) e["名称／規格"] = "名称を入れてください。";
    if (f.耐用月数.trim() && !/^\d{1,4}$/.test(f.耐用月数.normalize("NFKC").trim())) e["耐用月数"] = "数字で入れてください。";
    if (f.取得価額.trim() && parseYen(f.取得価額) === null) e["取得価額"] = "金額を数字で入れてください。";
    const same = number.value && book.assets.find((r) => r.id !== row?.id && r.cells["資産番号"] === number.value);
    if (same) e["資産番号"] = `${number.value} は、「${cell(same, "名称／規格")}」に付いています。`;
    if (only && !number.value) e["資産番号"] = "シールの番号を入れてください。";
    setErrors(e);
    if (Object.keys(e).length) return void setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
    if (number.value && !number.ok && !(await confirm({ title: "番号の形が違います", body: `「${number.value}」は、英字1文字と数字9桁の形ではありません。シールを見直してください。`, action: "このまま保存する", cancel: "直す" }))) return;
    const cells: Cells = {
      ...Object.fromEntries(TEXTS.map((t) => [t, f[t].trim()])),
      資産番号: number.value,
      取得日: f.取得日 || null,
      耐用月数: f.耐用月数.trim() ? Number(f.耐用月数.normalize("NFKC")) : null,
      取得価額: f.取得価額.trim() ? parseYen(f.取得価額) : null,
      区分: f.kind || null,
      状態: f.state,
      研究費ID: f.fund,
    };
    const id = row?.id ?? ulid(Date.now());
    const name = f["名称／規格"].trim();
    nav.setGuard(null);
    await save(`備品の${name}を${row ? "直す" : "追加する"}`, [row ? editRow("備品", row, cells) : addRow("備品", id, cells)], row ? "記録しました" : "追加しました");
    if (row) void nav.back();
    else void nav.replace({ page: "assets", id });
  };
  const trash = async () => {
    if (!row || !(await confirm({ title: "ごみ箱に入れますか", body: `「${first["名称／規格"]}」\nまちがえて入れたときに使います。捨てた備品は、状態を「廃棄済み」にしてください。`, action: "ごみ箱に入れる" }))) return;
    nav.setGuard(null);
    await save(`備品の${first["名称／規格"]}をごみ箱に入れる`, [editRow("備品", row, { 削除日時: isoJst(Date.now()) })], "ごみ箱に入れました");
    void nav.replace({ page: "assets" });
  };
  return (
    <>
      <PageHead title={only ? "資産番号を入れる" : row ? "備品を直す" : "備品を追加"} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {only && (
          <div>
            <h2 className={l.itemName}>{first["名称／規格"]}</h2>
            <p className={s.sub}>{[first.取得日 && `${slash(first.取得日)} 取得`, first.取得価額 && `${first.取得価額}円`, first.kind].filter(Boolean).join("　")}</p>
          </div>
        )}
        <Field label="資産番号（シールがまだなら空）" error={errors["資産番号"]}>
          {(p) => (
            <>
              <input {...p} className={`${s.input} ${l.numberInput}`} autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus={only} value={f.資産番号} onChange={(e) => set({ 資産番号: e.target.value })} />
              {number.value && (number.ok ? <p className={l.good}>英字1文字と数字9桁の形に合っています</p> : <p className={l.under}>英字1文字と数字9桁で入れます。例 Z000012345</p>)}
            </>
          )}
        </Field>
        <p className={s.sub}>iPhone では、入力欄を長押しすると、シールの文字をカメラで読み取れます。</p>
        <h2 className={l.formHeading}>資産シールの内容</h2>
        <div className={l.fields}>
          {field("管理部局")}
          {field("保有部署")}
          {!only && field("名称／規格", { wide: true })}
          {field("プロジェクト")}
          {field("購入財源")}
          {field("取得日", { type: "date" })}
          {field("勘定科目")}
          {field("耐用月数", { money: true })}
        </div>
        {!only && (
          <>
            <h2 className={l.formHeading}>アプリで管理する項目</h2>
            <Choice label="区分" options={ASSET_KINDS.map((v) => ({ value: v, label: v }))} value={f.kind || null} onChange={(kind) => set({ kind })} />
            <Choice label="状態" options={ASSET_STATES.map((v) => ({ value: v, label: v }))} value={f.state} onChange={(state) => set({ state })} />
            <div className={l.fields}>
              {field("取得価額", { money: true })}
              {field("場所")}
              <Field label="研究費">
                {(p) => (
                  <select {...p} className={l.select} value={f.fund} onChange={(e) => set({ fund: e.target.value })}>
                    <option value="">なし</option>
                    {book.funds.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              {field("メモ", { wide: true })}
            </div>
          </>
        )}
        <div className={s.actions}>
          <button className={s.solid}>{row ? "保存する" : "追加する"}</button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
          {row && !only && (
            <button type="button" className={s.text} onClick={() => void trash()}>
              ごみ箱に入れる
            </button>
          )}
        </div>
      </form>
    </>
  );
}
