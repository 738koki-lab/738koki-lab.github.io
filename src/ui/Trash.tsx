import { editRow, restoreFund, trashList, type Trashed } from "../core/book";
import { say } from "./dialog";
import { PageHead } from "./PageHead";
import { commit, save, slash, useBook } from "./parts";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export function Trash() {
  const { copies } = useEngine();
  const book = useBook();
  const list = trashList(copies);
  const restore = async (t: Trashed) => {
    const same = (names: string[]) => names.includes(t.name);
    if (t.sheet === "研究費" && t.row.cells["状態"] === "使用中" && same(book.funds.filter((f) => f.active).map((f) => f.name))) return say("同じ名前の研究費があります。先に、そちらの名前を変えてください");
    if (t.sheet === "業者" && same(book.vendors.map((v) => String(v.cells["名前"])))) return say("同じ名前の業者があります。先に、そちらの名前を変えてください");
    if (t.ledger === "stock") return void (await commit(`${t.name}をごみ箱から戻す`, [{ ledger: "stock", changes: [editRow(t.sheet, t.row, { 削除日時: null })!] }], "戻しました"));
    await save(`${t.name}をごみ箱から戻す`, t.sheet === "研究費" ? restoreFund(copies.funds, t.row) : [editRow(t.sheet, t.row, { 削除日時: null })], "戻しました");
  };
  return (
    <>
      <PageHead title="ごみ箱" back />
      {list.length ? (
        <ul className={l.trash}>
          {list.map((t) => (
            <li key={`${t.sheet}/${t.row.id}`}>
              <span>
                <strong>{t.name}</strong>
                <span className={l.under}>
                  {t.sheet}
                  {t.with ? `と、支出 ${t.with}件` : ""}　{slash(t.at.slice(0, 10))} に入れた
                  {t.blocked ? `。先に${t.sheet === "試薬" ? "品目" : "研究費"}を戻してください` : ""}
                </span>
              </span>
              <button className={s.line} disabled={t.blocked} aria-label={`${t.name}を戻す`} onClick={() => void restore(t)}>
                戻す
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>ごみ箱は空です。</p>
      )}
    </>
  );
}
