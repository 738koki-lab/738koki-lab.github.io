/** 単位と保管場所を、プルダウンから選ぶ欄。 */
import { useState } from "react";
import { addRow } from "../core/book";
import { INNER_UNITS, UNITS } from "../core/stock";
import { ulid } from "../core/ulid";
import { commit, context, Field, plain, TextField, useStock } from "./parts";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const OTHER = "\u0000other";
/** 一覧にない単位は、その場で入れる。前に使った単位は、次から一覧に出る */
export function UnitField({ label, value, onChange, inner, error }: { label: string; value: string; onChange: (v: string) => void; inner?: boolean; error?: string | undefined }) {
  const stock = useStock();
  const [typing, setTyping] = useState(false);
  const base = inner ? INNER_UNITS : UNITS;
  const list = [...new Set([...base, ...[...stock.items.values()].map((i) => (inner ? i.innerUnit : i.unit)), ...(typing ? [] : [value])])].filter(Boolean);
  if (typing)
    return (
      <div className={l.typed}>
        <TextField label={label} value={value} onChange={onChange} error={error} />
        <button
          type="button"
          className={s.text}
          onClick={() => {
            setTyping(false);
            if (!list.includes(value)) onChange(value.trim());
          }}
        >
          一覧から選ぶ
        </button>
      </div>
    );
  return (
    <Field label={label} error={error}>
      {(p) => (
        <select
          {...p}
          className={l.select}
          value={value}
          onChange={(e) => {
            if (e.target.value !== OTHER) return onChange(e.target.value);
            setTyping(true);
            onChange("");
          }}
        >
          <option value="">{inner ? "選んでください" : "選んでください"}</option>
          {list.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
          <option value={OTHER}>そのほか（入力する）</option>
        </select>
      )}
    </Field>
  );
}

/** 場所を足して、その ID を返す。同じ名前があれば、それを使う */
export async function addPlace(typed: string): Promise<string> {
  const name = typed.replace(/\s+/g, " ").trim().slice(0, 60);
  if (!name) return "";
  const c = context();
  const same = c.stock.places.find((p) => plain(p.name) === plain(name));
  if (same) return same.id;
  const id = ulid(c.now);
  await commit(`保管場所「${name}」を足す`, [{ ledger: "stock", changes: [addRow("保管場所", id, { 名前: name, 並び順: Math.max(0, ...c.stock.places.map((p) => p.order)) + 1 })] }], "保管場所を足しました");
  return id;
}
export function PlaceField({ label = "保管場所", none = "決めない", value, onChange }: { label?: string; none?: string; value: string; onChange: (id: string) => void }) {
  const { places } = useStock();
  const [typed, setTyped] = useState<string | null>(null);
  const add = async () => {
    const id = await addPlace(typed ?? "");
    if (!id) return;
    onChange(id);
    setTyped(null);
  };
  if (typed !== null)
    return (
      <div className={l.typed}>
        <TextField label="新しい保管場所の名前" value={typed} onChange={setTyped} />
        <button type="button" className={s.line} disabled={!typed.trim()} onClick={() => void add()}>
          足す
        </button>
        <button type="button" className={s.text} onClick={() => setTyped(null)}>
          やめる
        </button>
      </div>
    );
  return (
    <Field label={label}>
      {(p) => (
        <select {...p} className={l.select} value={places.some((x) => x.id === value) ? value : ""} onChange={(e) => (e.target.value === OTHER ? setTyped("") : onChange(e.target.value))}>
          <option value="">{none}</option>
          {places.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
          <option value={OTHER}>新しい場所を足す</option>
        </select>
      )}
    </Field>
  );
}
