import { useState } from "react";
import { addRow, editRow, liveRows } from "../core/book";
import { parseYen } from "../core/money";
import { HAZARDS, WARN_HAZARDS, type Item, type ItemKind } from "../core/stock";
import type { Cells } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { confirm, say } from "./dialog";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { buyers, Check, Choice, commit, context, Field, itemSub, matches, NEEDS_LINE, SearchBox, Stepper, TextField, todayJst, useBook, useCanNumber, useGuard, useStock } from "./parts";
import { engine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const TEXTS = ["品名", "メーカー", "型番", "内容量", "単位", "業者", "リンク", "SDS", "メモ"] as const;
type TextKey = (typeof TEXTS)[number];
export interface ItemState extends Record<TextKey, string> {
  単価: string;
  下限: string;
  いつもの数: string;
  kucrs: boolean;
  hazards: string[];
}
export const itemState = (kind: ItemKind, item?: Item): ItemState => ({
  ...(Object.fromEntries(TEXTS.map((t) => [t, String(item?.row.cells[t] ?? "")])) as Record<TextKey, string>),
  単価: item?.price?.toLocaleString("en-US") ?? "",
  下限: String(item?.low ?? ""),
  いつもの数: String(item?.usual ?? ""),
  kucrs: item ? item.kucrs : kind === "試薬",
  hazards: item?.hazards ?? [],
});
type Errors = Partial<Record<string, string>>;
const count = (v: string) => (/^\d{1,6}$/.test(v.normalize("NFKC").trim()) ? Number(v.normalize("NFKC")) : null);
export function checkItem(f: ItemState): Errors {
  const e: Errors = {};
  if (!f.品名.trim()) e["品名"] = "品名を入れてください。";
  if (!f.単位.trim()) e["単位"] = "単位を入れてください。本、箱、袋など。";
  if (f.単価.trim() && !((parseYen(f.単価) ?? -1) >= 0)) e["単価"] = "金額を数字で入れてください。";
  for (const k of ["下限", "いつもの数"] as const) if (f[k].trim() && count(f[k]) === null) e[k] = "数字で入れてください。";
  if (count(f.いつもの数) === 0) e["いつもの数"] = "1以上を入れてください。";
  for (const k of ["リンク", "SDS"] as const) if (f[k].trim() && !/^https?:\/\/\S+$/i.test(f[k].trim())) e[k] = "https:// から入れてください。";
  return e;
}
export const itemCells = (kind: ItemKind, f: ItemState): Cells => ({
  種類: kind,
  ...Object.fromEntries(TEXTS.map((t) => [t, f[t].trim()])),
  単価: f.単価.trim() ? parseYen(f.単価) : null,
  有害性: f.hazards.join(","),
  KUCRS: f.kucrs ? "要る" : "要らない",
  下限: kind === "消耗品" && f.下限.trim() ? count(f.下限) : null,
  いつもの数: f.いつもの数.trim() ? count(f.いつもの数) : null,
});
export function ItemFields({ kind, f, set, errors }: { kind: ItemKind; f: ItemState; set: (patch: Partial<ItemState>) => void; errors: Errors }) {
  const book = useBook();
  const field = (k: TextKey | "単価" | "下限" | "いつもの数", label: string = k, more: { wide?: boolean; money?: boolean; list?: string[] } = {}) => <TextField label={label} value={f[k]} onChange={(v) => set({ [k]: v })} error={errors[k]} {...more} />;
  return (
    <>
      <div className={l.fields}>
        {field("品名", "品名", { wide: true })}
        {field("メーカー")}
        {field("型番")}
        {field("内容量", "内容量（500 mL など）")}
        {field("単位", "単位", { list: ["本", "箱", "袋", "個", "巻", "瓶"] })}
        {field("業者", "いつも頼む業者", { list: book.vendors.map((v) => String(v.cells["名前"])) })}
        {field("単価", "単価（税込）", { money: true })}
        {kind === "消耗品" && field("下限", "下限（これより少なくなると依頼）", { money: true })}
        {field("いつもの数", "再発注するいつもの数", { money: true })}
        {field("リンク", "商品ページのアドレス", { wide: true })}
      </div>
      {kind === "試薬" && (
        <>
          <Choice
            label="KUCRS への登録"
            options={[
              { value: "要る", label: "要る" },
              { value: "要らない", label: "要らない" },
            ]}
            value={f.kucrs ? "要る" : "要らない"}
            onChange={(v) => set({ kucrs: v === "要る" })}
          />
          <fieldset className={l.choice}>
            <legend>有害性（SDS を見て選ぶ）</legend>
            <div>
              {HAZARDS.map((h) => (
                <label key={h} className={l.chip}>
                  <input type="checkbox" checked={f.hazards.includes(h)} onChange={(e) => set({ hazards: HAZARDS.filter((x) => (x === h ? e.target.checked : f.hazards.includes(x))) })} />
                  <span>{h}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {field("SDS", "SDS のアドレス", { wide: true })}
        </>
      )}
      {field("メモ", "メモ", { wide: true })}
    </>
  );
}
export const Hazards = ({ item }: { item: Item }) => (
  <>
    {item.hazards.map((h) => (
      <span key={h} className={l.tag} data-tone={WARN_HAZARDS.includes(h) ? "warn" : "plain"}>
        {h}
      </span>
    ))}
  </>
);
const focusError = () => setTimeout(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());

/** 品目の追加と編集 */
export function ItemPage() {
  const { id, tab } = useView();
  const stock = useStock();
  const item = stock.items.get(id ?? "");
  return <ItemEditor key={item?.id ?? "new"} item={item} kind={item?.kind ?? (tab === "試薬" ? "試薬" : "消耗品")} />;
}
function ItemEditor({ item, kind }: { item: Item | undefined; kind: ItemKind }) {
  const stock = useStock();
  const canNumber = useCanNumber();
  const [first] = useState(() => itemState(kind, item));
  const [f, setForm] = useState(first);
  const [now, setNow] = useState("0");
  const [errors, setErrors] = useState<Errors>({});
  useGuard(f !== first);
  const submit = async () => {
    const e = checkItem(f);
    if (!item && kind === "消耗品" && count(now) === null) e["now"] = "数を数字で入れてください。";
    setErrors(e);
    if (Object.keys(e).length) return void focusError();
    const c = context();
    const own = item?.id ?? ulid(c.now);
    const change = item ? editRow("品目", item.row, itemCells(kind, f)) : addRow("品目", own, itemCells(kind, f), kind === "消耗品" ? { kind: "shelf", year: 0 } : undefined);
    const start = item || !count(now) ? [] : [addRow("消耗品の出入り", ulid(c.now), { 品目ID: own, 増減: count(now), 日時: c.at, 理由: "数え直した", 記録した人: c.who })];
    nav.setGuard(null);
    if (change) await commit(`${f.品名.trim()}を${item ? "直す" : "追加する"}`, [{ ledger: "stock", changes: [change, ...start] }], item ? "記録しました" : "追加しました");
    else say("変わったところはありません");
    if (item) void nav.back();
    else void nav.replace({ page: kind === "消耗品" ? "supplies" : "reagents", id: own });
  };
  const trash = async () => {
    if (!item) return;
    if (stock.reagents.some((r) => r.item === item.id && !r.finished)) return say("使い切っていない試薬があります。先に、使い切りか廃棄を記録してください");
    if (!(await confirm({ title: "ごみ箱に入れますか", body: `「${item.name}」を、品目の一覧から外します。これまでの支出は変わりません。`, action: "ごみ箱に入れる" }))) return;
    nav.setGuard(null);
    const open = liveRows(engine.getSnapshot().copies.stock, "再発注の依頼").filter((r) => r.cells["品目ID"] === item.id && r.cells["状態"] === "依頼中");
    await commit(`${item.name}をごみ箱に入れる`, [{ ledger: "stock", changes: [editRow("品目", item.row, { 削除日時: isoJst(Date.now()) })!, ...open.map((r) => editRow("再発注の依頼", r, { 状態: "見送り" })!)] }], "ごみ箱に入れました");
    void nav.replace({ page: kind === "消耗品" ? "supplies" : "reagents" });
  };
  const blocked = !item && kind === "消耗品" && !canNumber;
  return (
    <>
      <PageHead title={item ? "品目を直す" : `${kind}の品目を追加`} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {!item && kind === "消耗品" && <TextField label="いまの在庫" value={now} money onChange={setNow} error={errors["now"]} />}
        <ItemFields kind={kind} f={f} set={(p) => setForm({ ...f, ...p })} errors={errors} />
        {blocked && <p className={s.warn}>{NEEDS_LINE}</p>}
        <div className={s.actions}>
          <button className={s.solid} disabled={blocked}>
            {item ? "保存する" : "追加する"}
          </button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
          {item && (
            <button type="button" className={s.text} onClick={() => void trash()}>
              ごみ箱に入れる
            </button>
          )}
        </div>
      </form>
    </>
  );
}

/** 手元の試薬の登録。支出とは結び付けない */
export function OwnReagent() {
  const stock = useStock();
  const canNumber = useCanNumber();
  const items = [...stock.items.values()].filter((i) => i.kind === "試薬").sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const view = useView();
  const order = stock.requests.find((r) => r.id === view.id); // 発注した品が届いたとき
  const [mode, setMode] = useState<"old" | "new">(items.length ? "old" : "new");
  const [buyer, setBuyer] = useState(() => context().who);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(order?.item ?? "");
  const [f, setForm] = useState(() => itemState("試薬"));
  const [n, setN] = useState(order?.count ?? 1);
  const [opened, setOpened] = useState("");
  const [delivered, setDelivered] = useState(order ? todayJst() : "");
  const [registered, setRegistered] = useState(!order);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  useGuard(!!(picked || f.品名));
  const item = stock.items.get(picked);
  const kucrs = mode === "old" ? !!item?.kucrs : f.kucrs;
  const shown = items.filter((i) => matches(query, i.name, i.model, i.maker));
  const submit = async () => {
    const e = mode === "new" ? checkItem(f) : picked ? {} : { item: "品目を選んでください。" };
    setErrors(e);
    if (Object.keys(e).length) return void focusError();
    setBusy(true);
    const c = context();
    const own = mode === "old" ? picked : ulid(c.now);
    const ids = Array.from({ length: n }, () => ulid(c.now));
    const cells = { 品目ID: own, 業者: mode === "old" ? (item?.vendor ?? "") : f.業者.trim(), 納品日: delivered || null, 開封日: opened || null, "KUCRS 入庫の登録日": kucrs && registered ? c.today : null, 買った人: buyer.trim(), ...(order ? { 注文日: order.orderedOn, 支出ID: order.spend } : {}) };
    const op = await commit(`${mode === "old" ? item!.name : f.品名.trim()}を登録する`, [
      { ledger: "stock", changes: [...(mode === "new" ? [addRow("品目", own, itemCells("試薬", f))] : []), ...ids.map((id) => addRow("試薬", id, cells, { kind: "reagent", year: fiscalYear(delivered || todayJst()) }))] },
    ]);
    nav.setGuard(null);
    if (await engine.sent(op)) return void nav.replace({ page: "labels", ids });
    say("まだ送れていません。つながったあとに、番号が付きます");
    void nav.replace({ page: "reagents" });
  };
  return (
    <>
      <PageHead title={order ? "届いた試薬を登録" : "手元の試薬を登録"} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {items.length > 0 && (
          <Choice
            label="品目"
            options={[
              { value: "old", label: "登録済みの品目から選ぶ" },
              { value: "new", label: "新しい品目" },
            ]}
            value={mode}
            onChange={setMode}
          />
        )}
        {mode === "new" ? (
          <ItemFields kind="試薬" f={f} set={(p) => setForm({ ...f, ...p })} errors={errors} />
        ) : (
          <>
            <SearchBox label="品目を探す" placeholder="品名や型番で探す" value={query} onChange={setQuery} />
            <div className={l.pickList} role="radiogroup" aria-label="品目">
              {shown.map((i) => (
                <label key={i.id}>
                  <input type="radio" name="item" checked={picked === i.id} onChange={() => setPicked(i.id)} />
                  <span>
                    {i.name}
                    <span className={l.under}>{itemSub(i)}</span>
                  </span>
                </label>
              ))}
              {!shown.length && <p>当てはまる品目はありません。</p>}
            </div>
            {errors["item"] && <p className={l.error}>{errors["item"]}</p>}
          </>
        )}
        <Field label="数">{() => <Stepper label="数" value={n} unit={(mode === "old" ? item?.unit : f.単位) || ""} max={100} onChange={setN} />}</Field>
        <div className={l.fields}>
          <TextField label="開封日（開封していれば）" type="date" value={opened} onChange={setOpened} />
          <TextField label="納品日（分かれば）" type="date" value={delivered} onChange={setDelivered} />
          <TextField label="買った人" value={buyer} onChange={setBuyer} list={buyers()} />
        </div>
        {kucrs && <Check label="KUCRS に入庫を登録してある" checked={registered} onChange={setRegistered} />}
        <p className={s.sub}>1{(mode === "old" ? item?.unit : f.単位) || "つ"}ごとに、管理番号とラベルを作ります。</p>
        {!canNumber && <p className={s.warn}>{NEEDS_LINE}</p>}
        <div className={s.actions}>
          <button className={s.solid} disabled={busy || !canNumber}>
            登録してラベルへ
          </button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
        </div>
      </form>
    </>
  );
}
