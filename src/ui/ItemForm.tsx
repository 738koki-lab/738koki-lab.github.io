import { useState } from "react";
import { addRow, editRow, liveRows } from "../core/book";
import { parseYen } from "../core/money";
import { HAZARDS, placeName, WARN_HAZARDS, type Item, type ItemKind } from "../core/stock";
import type { Cells } from "../core/sync/model";
import { fiscalYear, isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { confirm, say } from "./dialog";
import { PlaceField, UnitField } from "./Fields";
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
  中身の数: string;
  中身の単位: string;
  場所ID: string;
  kucrs: boolean;
  hazards: string[];
}
export const itemState = (kind: ItemKind, item?: Item): ItemState => ({
  ...(Object.fromEntries(TEXTS.map((t) => [t, String(item?.row.cells[t] ?? "")])) as Record<TextKey, string>),
  単価: item?.price?.toLocaleString("en-US") ?? "",
  下限: String(item?.low ?? ""),
  いつもの数: String(item?.usual ?? ""),
  中身の数: String(item?.inner ?? ""),
  中身の単位: item?.innerUnit ?? "",
  場所ID: item?.place ?? "",
  kucrs: item ? item.kucrs : kind === "試薬",
  hazards: item?.hazards ?? [],
});
type Errors = Partial<Record<string, string>>;
const count = (v: string) => (/^\d{1,6}$/.test(v.normalize("NFKC").trim()) ? Number(v.normalize("NFKC")) : null);
export function checkItem(f: ItemState): Errors {
  const e: Errors = {};
  if (!f.品名.trim()) e["品名"] = "品名を入れてください。";
  if (!f.単位.trim()) e["単位"] = "単位を選んでください。";
  if (f.単価.trim() && !((parseYen(f.単価) ?? -1) >= 0)) e["単価"] = "金額を数字で入れてください。";
  for (const k of ["下限", "いつもの数", "中身の数"] as const) if (f[k].trim() && count(f[k]) === null) e[k] = "数字で入れてください。";
  for (const k of ["いつもの数", "中身の数"] as const) if (count(f[k]) === 0) e[k] = "1以上を入れてください。";
  if (f.中身の数.trim() && !f.中身の単位.trim()) e["中身の単位"] = "中身の単位を選んでください。";
  if (!f.中身の数.trim() && f.中身の単位.trim()) e["中身の数"] = "中身の数を入れてください。";
  for (const k of ["リンク", "SDS"] as const) if (f[k].trim() && !/^https?:\/\/\S+$/i.test(f[k].trim())) e[k] = "https:// から入れてください。";
  return e;
}
export const itemCells = (kind: ItemKind, f: ItemState): Cells => ({
  種類: kind,
  ...Object.fromEntries(TEXTS.map((t) => [t, f[t].trim()])),
  単価: f.単価.trim() ? parseYen(f.単価) : null,
  有害性: f.hazards.join(","),
  KUCRS: kind === "試薬" && f.kucrs ? "要る" : "要らない",
  下限: f.下限.trim() ? count(f.下限) : null,
  中身の数: f.中身の数.trim() ? count(f.中身の数) : null,
  中身の単位: f.中身の数.trim() ? f.中身の単位.trim() : "",
  場所ID: f.場所ID,
  いつもの数: f.いつもの数.trim() ? count(f.いつもの数) : null,
});
export function ItemFields({ kind, f, set, errors }: { kind: ItemKind; f: ItemState; set: (patch: Partial<ItemState>) => void; errors: Errors }) {
  const book = useBook();
  const one = f.単位.trim() || "つ";
  const lowIn = kind === "試薬" && f.中身の数.trim() ? f.中身の単位 : f.単位;
  const field = (k: TextKey | "単価" | "下限" | "いつもの数" | "中身の数", label: string = k, more: { wide?: boolean; money?: boolean; list?: string[] } = {}) => <TextField label={label} value={f[k]} onChange={(v) => set({ [k]: v })} error={errors[k]} {...more} />;
  return (
    <>
      <div className={l.fields}>
        {field("品名", "品名", { wide: true })}
        {field("メーカー")}
        {field("型番")}
        {field("内容量", "内容量（500 mL、96本 × 10ラック など）")}
      </div>
      <div className={l.fields}>
        <UnitField label="数える単位" value={f.単位} onChange={(v) => set({ 単位: v })} error={errors["単位"]} />
        {field("中身の数", `1${one}に入っている数（なければ空）`, { money: true })}
        <UnitField inner label="中身の単位" value={f.中身の単位} onChange={(v) => set({ 中身の単位: v })} error={errors["中身の単位"]} />
      </div>
      <p className={s.sub}>
        {kind === "試薬" ? `例：1箱に 96 prep、1箱に 5本。入れておくと、使った数を記録でき、残りが分かります。` : `例：1箱に 100枚、1袋に 5本。${f.単位 || "箱や袋"}の数だけを数えます。中身の残りも数えたいときは「1本ずつ管理」にします。`}
      </p>
      <div className={l.fields}>
        <PlaceField label="いつもの保管場所" value={f.場所ID} onChange={(id) => set({ 場所ID: id })} />
        {field("業者", "いつも頼む業者", { list: book.vendors.map((v) => String(v.cells["名前"])) })}
        {field("単価", "単価（税込）", { money: true })}
        {field("下限", `下限${lowIn ? `（${lowIn}）` : ""}。これより少なくなると依頼`, { money: true })}
        {field("いつもの数", `再発注するいつもの数${f.単位 ? `（${f.単位}）` : ""}`, { money: true })}
        {field("リンク", "商品ページのアドレス", { wide: true })}
      </div>
      {kind === "試薬" && (
          <Choice
            label="KUCRS への登録"
            options={[
              { value: "要る", label: "要る" },
              { value: "要らない", label: "要らない" },
            ]}
            value={f.kucrs ? "要る" : "要らない"}
            onChange={(v) => set({ kucrs: v === "要る" })}
          />
      )}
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

export const MANAGE: Record<ItemKind, string> = { 試薬: "1本ずつ管理", 消耗品: "数だけ管理" };
export const MANAGE_HELP: Record<ItemKind, string> = {
  試薬: "1本、1箱ごとに番号とラベルを付け、開封、使った数、使い切りを記録します。試薬、酵素、キットなど。",
  消耗品: "棚に1枚ラベルを貼り、残りの数だけを数えます。チップ、手袋、チューブなど。",
};
/** 品目の編集。追加は OwnItem で行う */
export function ItemPage() {
  const { id } = useView();
  const item = useStock().items.get(id ?? "");
  return item ? (
    <ItemEditor key={item.id} item={item} />
  ) : (
    <>
      <PageHead title="品目を直す" back />
      <p>この品目は、ごみ箱に入っているか、台帳にありません。</p>
    </>
  );
}
function ItemEditor({ item }: { item: Item }) {
  const stock = useStock();
  const { kind } = item;
  const [first] = useState(() => itemState(kind, item));
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Errors>({});
  useGuard(f !== first);
  const submit = async () => {
    const e = checkItem(f);
    setErrors(e);
    if (Object.keys(e).length) return void focusError();
    const now = context().stock;
    const change = editRow("品目", item.row, itemCells(kind, f));
    // 中身の数を変えても、もう登録してあるものの残りは変えない
    const keep = kind === "試薬" && item.inner !== null && count(f.中身の数) !== null && count(f.中身の数) !== item.inner ? now.reagents.filter((r) => r.item === item.id && r.row.cells["中身の数"] == null).map((r) => editRow("試薬", r.row, { 中身の数: item.inner })!) : [];
    nav.setGuard(null);
    if (change) await commit(`${f.品名.trim()}を直す`, [{ ledger: "stock", changes: [change, ...keep] }]);
    else say("変わったところはありません");
    void nav.back();
  };
  const trash = async () => {
    if (stock.reagents.some((r) => r.item === item.id && !r.finished)) return say("使い切っていないものがあります。先に、使い切りか廃棄を記録してください");
    if (!(await confirm({ title: "ごみ箱に入れますか", body: `「${item.name}」を、品目の一覧から外します。これまでの支出は変わりません。`, action: "ごみ箱に入れる" }))) return;
    nav.setGuard(null);
    const open = liveRows(engine.getSnapshot().copies.stock, "再発注の依頼").filter((r) => r.cells["品目ID"] === item.id && r.cells["状態"] === "依頼中");
    await commit(`${item.name}をごみ箱に入れる`, [{ ledger: "stock", changes: [editRow("品目", item.row, { 削除日時: isoJst(Date.now()) })!, ...open.map((r) => editRow("再発注の依頼", r, { 状態: "見送り" })!)] }], "ごみ箱に入れました");
    void nav.replace({ page: "supplies" });
  };
  return (
    <>
      <PageHead title="品目を直す" back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p className={s.sub}>
          {MANAGE[kind]}：{MANAGE_HELP[kind]}
        </p>
        <ItemFields kind={kind} f={f} set={(p) => setForm({ ...f, ...p })} errors={errors} />
        <div className={s.actions}>
          <button className={s.solid}>保存する</button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
          <button type="button" className={s.text} onClick={() => void trash()}>
            ごみ箱に入れる
          </button>
        </div>
      </form>
    </>
  );
}

/** 手元の品の登録。支出とは結び付けない。発注した品が届いたときは、依頼の ID を受け取る */
export function OwnItem() {
  const stock = useStock();
  const canNumber = useCanNumber();
  const view = useView();
  const order = stock.requests.find((r) => r.id === view.id);
  const items = [...stock.items.values()].sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const [mode, setMode] = useState<"old" | "new">(items.length ? "old" : "new");
  const [buyer, setBuyer] = useState(() => context().who);
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState(order?.item ?? view.ids?.[0] ?? "");
  const [made, setMade] = useState<ItemKind>("試薬");
  const [f, setForm] = useState(() => itemState("試薬"));
  const [n, setN] = useState(order?.count ?? 1);
  const [opened, setOpened] = useState("");
  const [left, setLeft] = useState("");
  const [place, setPlace] = useState("");
  const [delivered, setDelivered] = useState(order ? todayJst() : "");
  const [registered, setRegistered] = useState(!order);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  useGuard(!!(picked || f.品名) && !busy);
  const item = mode === "old" ? stock.items.get(picked) : undefined;
  const kind = mode === "old" ? (item?.kind ?? "試薬") : made;
  const kucrs = kind === "試薬" && (mode === "old" ? !!item?.kucrs : f.kucrs);
  const unit = (mode === "old" ? item?.unit : f.単位) || "";
  const inner = mode === "old" ? (item?.inner ?? null) : count(f.中身の数);
  const innerUnit = mode === "old" ? (item?.innerUnit ?? "") : f.中身の単位;
  const shown = items.filter((i) => matches(query, i.name, i.model, i.maker, i.shelf));
  // 登録済みの品目の在庫を足すだけなら、番号は要らない
  const numbered = kind === "試薬" || mode === "new";
  const submit = async () => {
    const e: Errors = mode === "new" ? checkItem(f) : item ? {} : { item: "品目を選んでください。" };
    const rest = opened && inner !== null && left.trim() ? count(left) : inner;
    if (kind === "試薬" && inner !== null && (rest === null || rest < 1 || rest > inner)) e["left"] = `1 から ${inner} までの数を入れてください。`;
    setErrors(e);
    if (Object.keys(e).length) return void focusError();
    setBusy(true);
    nav.setGuard(null);
    const c = context();
    const own = mode === "old" ? picked : ulid(c.now);
    const name = mode === "old" ? item!.name : f.品名.trim();
    const add = mode === "new" ? [addRow("品目", own, itemCells(kind, f), kind === "消耗品" ? { kind: "shelf", year: 0 } : undefined)] : [];
    if (kind === "消耗品") {
      const start = n ? [addRow("消耗品の出入り", ulid(c.now), { 品目ID: own, 増減: n, 日時: c.at, 理由: mode === "new" ? "数え直した" : "届いた", 記録した人: c.who })] : [];
      const op = await commit(`${name}を登録する`, [{ ledger: "stock", changes: [...add, ...start] }]);
      if (mode === "new" && (await engine.sent(op))) return void nav.replace({ page: "labels", ids: [own] });
      return void nav.replace({ page: "supplies", id: own });
    }
    const ids = Array.from({ length: n }, () => ulid(c.now));
    const cells = { 品目ID: own, 業者: mode === "old" ? (item?.vendor ?? "") : f.業者.trim(), 納品日: delivered || null, 開封日: opened || null, "KUCRS 入庫の登録日": kucrs && registered ? c.today : null, 買った人: buyer.trim(), 中身の数: inner, 場所ID: place, ...(order ? { 注文日: order.orderedOn, 支出ID: order.spend } : {}) };
    const used = inner !== null && rest !== inner ? ids.map((id) => addRow("消耗品の出入り", ulid(c.now), { 品目ID: own, 試薬ID: id, 増減: rest! - inner, 日時: c.at, 理由: "数え直した", 記録した人: c.who })) : [];
    const op = await commit(`${name}を登録する`, [{ ledger: "stock", changes: [...add, ...ids.map((id) => addRow("試薬", id, cells, { kind: "reagent", year: fiscalYear(delivered || todayJst()) })), ...used] }]);
    if (await engine.sent(op)) return void nav.replace({ page: "labels", ids });
    say("まだ送れていません。つながったあとに、番号が付きます");
    void nav.replace({ page: "supplies" });
  };
  return (
    <>
      <PageHead title={order ? "届いた品を登録" : "手元の品を登録"} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {items.length > 0 && !order && (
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
          <>
            <div>
              <Choice label="管理のしかた" options={(["試薬", "消耗品"] as const).map((value) => ({ value, label: MANAGE[value] }))} value={made} onChange={setMade} />
              <p className={`${s.sub} ${l.hint}`}>{MANAGE_HELP[made]} あとから変えることはできません。</p>
            </div>
            <ItemFields kind={made} f={f} set={(p) => setForm({ ...f, ...p })} errors={errors} />
          </>
        ) : (
          <>
            {!order && <SearchBox label="品目を探す" placeholder="品名や型番で探す" value={query} onChange={setQuery} />}
            <div className={l.pickList} role="radiogroup" aria-label="品目">
              {(order ? items.filter((i) => i.id === order.item) : shown).map((i) => (
                <label key={i.id}>
                  <input type="radio" name="item" checked={picked === i.id} onChange={() => setPicked(i.id)} />
                  <span>
                    {i.name}
                    <span className={l.under}>{[i.shelf, itemSub(i)].filter(Boolean).join("　")}</span>
                  </span>
                </label>
              ))}
              {!shown.length && <p>当てはまる品目はありません。</p>}
            </div>
            {errors["item"] && <p className={l.error}>{errors["item"]}</p>}
          </>
        )}
        <Field label={kind === "消耗品" ? (mode === "new" ? "いまの在庫" : "足す数") : "数"}>{() => <Stepper label="数" value={n} unit={unit} min={kind === "消耗品" && mode === "new" ? 0 : 1} max={kind === "消耗品" ? 9999 : 100} onChange={setN} />}</Field>
        {kind === "試薬" && (
          <>
            <div className={l.fields}>
              <TextField label="開封日（開封していれば）" type="date" value={opened} onChange={setOpened} />
              {opened && inner !== null && <TextField label={`残り（${innerUnit}。減っていれば）`} money value={left} onChange={setLeft} error={errors["left"]} />}
              <TextField label="納品日（分かれば）" type="date" value={delivered} onChange={setDelivered} />
              <TextField label="買った人" value={buyer} onChange={setBuyer} list={buyers()} />
              {mode === "old" && <PlaceField none={`いつもの場所${item && placeName(stock, item.place) ? `（${placeName(stock, item.place)}）` : ""}`} value={place} onChange={setPlace} />}
            </div>
            {kucrs && <Check label="KUCRS に入庫を登録してある" checked={registered} onChange={setRegistered} />}
            <p className={s.sub}>1{unit || "つ"}ごとに、番号とラベルを作ります。</p>
          </>
        )}
        {numbered && !canNumber && <p className={s.warn}>{NEEDS_LINE}</p>}
        <div className={s.actions}>
          <button className={s.solid} disabled={busy || (numbered && !canNumber)}>
            {numbered ? "登録してラベルへ" : "登録する"}
          </button>
          <button type="button" className={s.quiet} onClick={() => void nav.back()}>
            やめる
          </button>
        </div>
      </form>
    </>
  );
}
