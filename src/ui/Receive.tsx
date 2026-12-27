import { useState } from "react";
import { isOrdered, type Spend } from "../core/book";
import { parseYen } from "../core/money";
import { nextNumber } from "../core/numbers";
import { openOrder, receive, splitAmount, unitPrice, type Arrival, type Manage } from "../core/stock";
import { fiscalYear } from "../core/time";
import { AssetQuestion, assetKind, type AssetAnswer } from "./AssetAsk";
import { useWide } from "./device";
import { confirm, say } from "./dialog";
import { PlaceField, UnitField } from "./Fields";
import { MANAGE_HELP } from "./ItemForm";
import { LabelImage } from "./Labels";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Check, Choice, comma, commit, context, FundName, NEEDS_LINE, slash, Stepper, TextField, todayJst, useBook, useCanNumber, useGuard, useStock } from "./parts";
import { engine } from "./services";
import { recordMove } from "./Supplies";
import l from "./ledger.module.css";
import s from "./ui.module.css";

interface Line {
  got: number;
  amount: string;
  rest: "later" | "never" | null;
  inspected: boolean;
  label: boolean;
  kucrs: boolean;
  manage: string | null;
  /** 新しい品目の KUCRS、単位、中身、場所 */
  needs: boolean;
  unit: string;
  inner: string;
  innerUnit: string;
  place: string;
  asset: AssetAnswer;
}

export function Receive() {
  const book = useBook();
  const stock = useStock();
  const wide = useWide();
  const canNumber = useCanNumber();
  const { ids } = useView();
  const [day, setDay] = useState(todayJst());
  const [lines, setLines] = useState<Record<string, Line>>(() => Object.fromEntries((ids ?? []).flatMap((id) => (book.spends.some((x) => x.id === id) ? [[id, first(book.spends.find((x) => x.id === id)!)]] : []))));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  useGuard(touched && !busy);

  function first(x: Spend): Line {
    const linked = stock.items.get(String(x.row.cells["品目ID"] ?? ""));
    const model = String(x.row.cells["型番"] ?? "");
    const same = linked ?? [...stock.items.values()].find((i) => model && i.model === model);
    return { got: x.count, amount: comma(x.amount), rest: null, inspected: false, label: true, kucrs: false, manage: same ? `item:${same.id}` : null, needs: true, unit: String(x.row.cells["単位"] ?? ""), inner: "", innerUnit: "", place: "", asset: null };
  }
  const waiting = book.spends.filter((x) => isOrdered(x) || ids?.includes(x.id));
  const groups = [...Map.groupBy(waiting, (x) => `${x.vendor}/${x.date}`).values()];
  const chosen = waiting.filter((x) => lines[x.id]);
  const set = (id: string, patch: Partial<Line>) => {
    setTouched(true);
    setLines({ ...lines, [id]: { ...lines[id]!, ...patch } });
  };
  const toggle = (x: Spend) => {
    setTouched(true);
    const next = { ...lines };
    if (next[x.id]) delete next[x.id];
    else next[x.id] = first(x);
    setLines(next);
  };
  const kindOf = (n: Line) => (n.manage?.startsWith("item:") ? (stock.items.get(n.manage.slice(5))?.kind ?? null) : n.manage === "試薬" || n.manage === "消耗品" ? n.manage : null);
  const labels = chosen.reduce((a, x) => a + (kindOf(lines[x.id]!) === "試薬" && lines[x.id]!.label ? lines[x.id]!.got : 0), 0);
  const numbered = labels > 0 || chosen.some((x) => lines[x.id]!.manage === "消耗品");
  const sample = chosen.find((x) => kindOf(lines[x.id]!) === "試薬" && lines[x.id]!.label);

  const submit = async (print: boolean) => {
    const e: typeof errors = {};
    const list = chosen.map((x): Arrival => {
      const n = lines[x.id]!;
      const amount = n.got < x.count ? parseYen(n.amount) : x.amount;
      if (n.manage === null) e[`${x.id}/manage`] = "どれかを選んでください。";
      if (n.got < x.count && !n.rest) e[`${x.id}/rest`] = "どちらかを選んでください。";
      if (amount === null) e[`${x.id}/amount`] = "金額を数字で入れてください。";
      const kind = n.manage === "なし" ? assetKind({ price: unitPrice(x), name: x.name, item: x.item }, n.asset) : null;
      if (kind === undefined) e[`${x.id}/asset`] = "どちらかを選んでください。";
      const fresh = n.manage === "試薬" || n.manage === "消耗品";
      const inner = n.inner.trim() ? Number(n.inner.normalize("NFKC")) : null;
      if (fresh && !n.unit.trim()) e[`${x.id}/unit`] = "単位を選んでください。";
      if (fresh && inner !== null && !(Number.isInteger(inner) && inner > 0 && inner < 1e6)) e[`${x.id}/inner`] = "1以上の数を入れてください。";
      if (fresh && (inner === null) !== !n.innerUnit.trim()) e[`${x.id}/${inner === null ? "inner" : "innerUnit"}`] = inner === null ? "中身の数を入れてください。" : "中身の単位を選んでください。";
      const manage: Manage = n.manage?.startsWith("item:") ? { to: "item", id: n.manage.slice(5) } : n.manage === "試薬" || n.manage === "消耗品" ? { to: "new", kind: n.manage, kucrs: n.manage === "試薬" && n.needs, unit: n.unit.trim(), inner, innerUnit: n.innerUnit.trim(), place: n.place } : { to: "none" };
      return { spend: x, got: n.got, amount: amount ?? 0, rest: n.got < x.count ? n.rest : null, inspected: n.inspected, label: n.label, kucrs: n.kucrs, manage, asset: kind ?? null };
    });
    setErrors(e);
    if (Object.keys(e).length) return;
    let year: number | null = null;
    const moved = list.filter((a) => !a.spend.delivered && fiscalYear(day) !== a.spend.year);
    if (moved.length) {
      const to = fiscalYear(day);
      const hard = moved.some((a) => !book.funds.find((f) => f.id === a.spend.fund)?.carries);
      const ok = await confirm({
        title: "どちらの年度に数えますか",
        body: `届いた日は${to}年度で、前の年度に数えている支出があります。\n${moved.map((a) => a.spend.name).join("、")}${hard ? "\n3月31日までに届かなかった品を、前の年度の配分で払えるかは、事務に確かめてください。" : ""}`,
        action: `${to}年度に数える`,
        cancel: "いまの年度のまま",
      });
      if (ok) year = to;
    }
    setBusy(true);
    // 年度を変えるのは、年度をまたいだ品だけ
    const c = context();
    const still = receive(c, list.filter((a) => !moved.includes(a)), day, null);
    const late = receive(c, moved, day, year);
    const join = (ledger: "stock" | "funds") => ({ ledger, changes: [...still.parts, ...late.parts].filter((p) => p.ledger === ledger).flatMap((p) => p.changes) });
    const reagents = [...still.reagents, ...late.reagents];
    nav.setGuard(null);
    const op = await commit(
      `届いた品を登録する（${list[0]!.spend.name}${list.length > 1 ? ` ほか${list.length - 1}件` : ""}）`,
      [join("stock"), join("funds")].filter((p) => p.changes.length),
      `${list.length}件を登録しました`,
    );
    if (!reagents.length) return void nav.back();
    if (await engine.sent(op)) return void (print ? nav.replace({ page: "labels", ids: reagents, auto: true }) : nav.back());
    say("まだ送れていません。つながったあとに番号が付き、ラベルを作れます");
    void nav.replace({ page: "supplies" });
  };

  const card = (x: Spend) => {
    const n = lines[x.id];
    const item = n?.manage?.startsWith("item:") ? stock.items.get(n.manage.slice(5)) : undefined;
    const linked = stock.items.get(String(x.row.cells["品目ID"] ?? ""));
    const kind = n && kindOf(n);
    const unit = String(x.row.cells["単位"] ?? "") || item?.unit || "";
    const model = String(x.row.cells["型番"] ?? "");
    return (
      <li key={x.id} data-on={!!n}>
        <label className={l.arrivalHead}>
          <input type="checkbox" checked={!!n} onChange={() => toggle(x)} />
          <span>
            <strong>
              {x.name} <span className={l.mono}>{model}</span>
            </strong>
            <span className={l.under}>
              {x.count}
              {unit}　{comma(x.amount)}円　
              <FundName fund={book.funds.find((f) => f.id === x.fund)} small />
            </span>
          </span>
        </label>
        {n && (
          <div className={l.arrival}>
            {!x.delivered && x.count > 1 && (
              <div className={l.ask}>
                <strong>届いた数</strong>
                <Stepper label={`${x.name}の届いた数`} value={n.got} unit={unit} max={x.count} onChange={(got) => set(x.id, { got, amount: comma(splitAmount(x.amount, x.count, got)) })} />
              </div>
            )}
            {n.got < x.count && (
              <>
                <Choice
                  label={`残りの ${x.count - n.got}${unit}`}
                  options={[
                    { value: "later", label: "あとで届く" },
                    { value: "never", label: "来ない" },
                  ]}
                  value={n.rest}
                  onChange={(rest) => set(x.id, { rest })}
                  error={errors[`${x.id}/rest`]}
                />
                <TextField label="届いた分の金額（税込）" money value={n.amount} onChange={(amount) => set(x.id, { amount })} error={errors[`${x.id}/amount`]} />
              </>
            )}
            {!linked && (
              <Choice
                label="この品の管理"
                options={[...(item ? [{ value: `item:${item.id}`, label: `「${item.name}」に足す` }] : []), { value: "試薬", label: "1本ずつ管理する" }, { value: "消耗品", label: "数だけ管理する" }, { value: "なし", label: "管理しない" }]}
                value={n.manage}
                onChange={(manage) => set(x.id, { manage })}
                error={errors[`${x.id}/manage`]}
              />
            )}
            {(n.manage === "試薬" || n.manage === "消耗品") && (
              <>
                <p className={s.sub}>{MANAGE_HELP[n.manage]}</p>
                <div className={l.fields}>
                  <UnitField label="数える単位" value={n.unit} onChange={(v) => set(x.id, { unit: v })} error={errors[`${x.id}/unit`]} />
                  <TextField label={`1${n.unit || "つ"}に入っている数（なければ空）`} money value={n.inner} onChange={(inner) => set(x.id, { inner })} error={errors[`${x.id}/inner`]} />
                  <UnitField inner label="中身の単位" value={n.innerUnit} onChange={(innerUnit) => set(x.id, { innerUnit })} error={errors[`${x.id}/innerUnit`]} />
                  <PlaceField label="いつもの保管場所" value={n.place} onChange={(place) => set(x.id, { place })} />
                </div>
              </>
            )}
            {n.manage === "試薬" && (
              <Choice
                label="KUCRS への登録"
                options={[
                  { value: "要る", label: "要る" },
                  { value: "要らない", label: "要らない" },
                ]}
                value={n.needs ? "要る" : "要らない"}
                onChange={(v) => set(x.id, { needs: v === "要る" })}
              />
            )}
            <div className={l.checkRow}>
              {!x.inspected && <Check label="検収を受けた" checked={n.inspected} onChange={(inspected) => set(x.id, { inspected })} />}
              {kind === "試薬" && <Check label="ラベルを作る" checked={n.label} onChange={(label) => set(x.id, { label })} />}
              {kind === "試薬" && n.label && (item ? item.kucrs : n.needs) && <Check label="KUCRS に登録した" checked={n.kucrs} onChange={(kucrs) => set(x.id, { kucrs })} />}
            </div>
            {n.manage === "なし" && !book.assets.some((a) => a.cells["支出ID"] === x.id) && (
              <AssetQuestion input={{ price: unitPrice(x), name: x.name, item: x.item }} value={n.asset} onChange={(asset) => set(x.id, { asset })} error={errors[`${x.id}/asset`]} />
            )}
          </div>
        )}
      </li>
    );
  };
  // 研究費の記録なしで、自分が発注した品
  const { who, today } = context();
  const { link } = engine.getSnapshot();
  const plain = stock.requests.flatMap((r) => {
    const item = stock.items.get(r.item);
    return item && [who, link?.account].includes(r.orderedBy) && !book.spends.some((x) => x.id === r.spend) && openOrder({ stock: { ...stock, requests: [r] }, book, today }, r.item) ? [{ r, item }] : [];
  });
  const blocked = numbered && !canNumber;
  const buttons = (
    <>
      {Object.keys(errors).length > 0 && (
        <p role="alert" className={s.warn}>
          まだ選んでいないところがあります。
        </p>
      )}
      {blocked && <p className={s.warn}>{NEEDS_LINE}</p>}
      <div className={wide ? s.actions : s.stack}>
        <button className={`${s.solid} ${wide ? "" : s.big}`} disabled={!chosen.length || busy || blocked} onClick={() => void submit(true)}>
          {labels ? (wide ? "登録してラベルを印刷" : "登録してラベルへ") : "登録する"}
        </button>
        {labels > 0 && (
          <button className={wide ? s.line : s.quiet} disabled={busy || blocked} onClick={() => void submit(false)}>
            登録だけする
          </button>
        )}
      </div>
    </>
  );
  const year = fiscalYear(day || todayJst());
  return (
    <>
      <PageHead title="届いた品を登録する" back />
      {plain.length > 0 && (
        <section>
          <h2 className={l.heading}>発注した品</h2>
          <ul className={l.moves}>
            {plain.map(({ r, item }) => (
              <li key={r.id}>
                <span>
                  {item.name}　{r.count}
                  {item.unit}
                  <span className={l.under}>{slash(r.orderedOn!)} に発注</span>
                </span>
                <strong>
                  <button className={s.line} aria-label={`${item.name}が届いた`} onClick={() => (item.kind === "試薬" ? void nav.push({ page: "own", id: r.id }) : void recordMove(item, r.count, "届いた", `${r.count}${item.unit}を在庫に足しました。`, r.spend))}>
                    届いた
                  </button>
                </strong>
              </li>
            ))}
          </ul>
        </section>
      )}
      {!waiting.length && plain.length ? null : !waiting.length ? (
        <section className={s.card}>
          <p>届くのを待っている品はありません。注文を記録すると、ここに出ます。</p>
          <div className={s.actions}>
            <button className={s.solid} onClick={() => void nav.replace({ page: "entry" })}>
              支出を記録
            </button>
            <button className={s.line} onClick={() => void nav.replace({ page: "own" })}>
              手元の品を登録
            </button>
          </div>
        </section>
      ) : (
        <div className={l.formColumns}>
          <div className={l.form}>
            {chosen.some((x) => !x.delivered) && <TextField label="届いた日" type="date" value={day} onChange={(v) => setDay(v || todayJst())} />}
            {groups.map((g) => (
              <section key={g[0]!.id}>
                <h2 className={l.heading}>
                  {g[0]!.vendor || "業者なし"} <small>{slash(g[0]!.date)} の注文</small>
                </h2>
                <ul className={l.arrivals}>{g.map(card)}</ul>
              </section>
            ))}
            {wide && buttons}
          </div>
          {chosen.length > 0 && (
            <aside className={l.panel}>
              <h2>{labels ? `ラベル ${labels}枚` : "ラベルなし"}</h2>
              {sample && (
                <LabelImage
                  content={{
                    kind: "reagent",
                    number: nextNumber("reagent", year, stock.reagents.map((r) => r.number)),
                    name: stock.items.get(lines[sample.id]!.manage?.slice(5) ?? "")?.name ?? sample.name,
                    detail: String(sample.row.cells["型番"] ?? ""),
                    delivered: sample.delivered ?? day,
                  }}
                />
              )}
              <p className={s.sub}>{labels ? "同じ品が2つ届いたときは、1つごとに番号とラベルを作ります。番号は、登録したときに決まります。" : "1本ずつ管理する品だけ、ラベルを作ります。"}</p>
            </aside>
          )}
          {!wide && buttons}
        </div>
      )}
    </>
  );
}
