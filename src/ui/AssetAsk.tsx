import { useState } from "react";
import { assetAsk, assetClass } from "../core/stock";
import { Check, Choice, Modal } from "./parts";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export type AssetAnswer = "はい" | "いいえ" | null;
const YESNO = [
  { value: "はい" as const, label: "はい" },
  { value: "いいえ" as const, label: "いいえ" },
];
export interface AssetInput {
  price: number;
  name: string;
  item: string;
}
/** 答えから区分を決める。手で印を付けたものは「その他」。答えがまだなら undefined */
export function assetKind(i: AssetInput, answer: AssetAnswer): string | null | undefined {
  const ask = assetAsk(i.price, i.name, i.item);
  if (ask === "mark") return answer === "はい" ? "その他" : null;
  if (!answer) return undefined;
  return assetClass(i.price, answer === "はい", answer === "はい");
}
/** 備品として登録するかを尋ねる（仕様 7.8） */
export function AssetQuestion({ input, value, onChange, error }: { input: AssetInput; value: AssetAnswer; onChange: (v: AssetAnswer) => void; error?: string | undefined }) {
  const ask = assetAsk(input.price, input.name, input.item);
  if (ask === "mark") return <Check label="備品として登録する" checked={value === "はい"} onChange={(v) => onChange(v ? "はい" : null)} />;
  return (
    <div>
      <Choice label={ask === "keeps" ? "1年以上使いますか（10万円以上の品）" : "換金性の高い品ですか（PC、タブレット、カメラ、モニターなど）"} options={YESNO} value={value} onChange={onChange} error={error} />
      {value === "はい" && <p className={l.under}>備品に「{assetClass(input.price, true, true)}」として入れ、資産番号を待ちます。</p>}
    </div>
  );
}
/** 支出の「届いた」を押したときに尋ねる */
export function AssetModal({ input, onDone, onClose }: { input: AssetInput; onDone: (kind: string | null) => void; onClose: () => void }) {
  const [answer, setAnswer] = useState<AssetAnswer>(null);
  const kind = assetKind(input, answer);
  return (
    <Modal title="備品の登録" onClose={onClose}>
      <div className={l.modalBody}>
        <p>{input.name}</p>
        <AssetQuestion input={input} value={answer} onChange={setAnswer} />
        <button className={s.solid} disabled={kind === undefined} onClick={() => onDone(kind ?? null)}>
          記録する
        </button>
      </div>
    </Modal>
  );
}
