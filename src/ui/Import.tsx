import { useState } from "react";
import { templateTables, toXlsx } from "../core/export";
import { IMPORT_KINDS, IMPORT_TITLES, importParts, readImport, type ImportPlan } from "../core/import";
import { readXlsx, XlsxError } from "../core/xlsx-read";
import { say } from "./dialog";
import { nav } from "./nav";
import { PageHead } from "./PageHead";
import { bookOf, commit, context, NEEDS_LINE, saveFile, stockOf, useCanNumber } from "./parts";
import { engine } from "./services";
import { XLSX } from "./Spend";
import l from "./ledger.module.css";
import s from "./ui.module.css";

/** 手元の一覧をまとめて取り込む。直すところが1つでもあれば、何も取り込まない */
export function Import() {
  const canNumber = useCanNumber();
  const [name, setName] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ reagents: string[]; supplies: string[] } | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setPlan(null);
    setError("");
    setName(file.name);
    try {
      if (file.size > 10_000_000) throw new XlsxError("ファイルが大きすぎます。10 MB までにしてください。");
      const sheets = await readXlsx(new Uint8Array(await file.arrayBuffer()));
      const { copies } = engine.getSnapshot();
      setPlan(readImport(sheets, stockOf(copies.stock), bookOf(copies.funds)));
    } catch (e) {
      setError(e instanceof XlsxError ? e.message : "ファイルを読めませんでした。Excel で開き、.xlsx の形で保存し直してください。");
    }
  };
  const total = plan ? IMPORT_KINDS.reduce((a, k) => a + plan.rows[k].length, 0) : 0;
  const run = async () => {
    if (!plan) return;
    setBusy(true);
    const { parts, reagents, supplies } = importParts(plan, context());
    if (!parts.length) {
      setBusy(false);
      return say("変わるところはありません");
    }
    const op = await commit(`Excel から取り込む（${name}）`, parts, "取り込んでいます");
    const ok = await engine.sent(op);
    setBusy(false);
    setPlan(null);
    if (ok) {
      say("取り込みました");
      setDone({ reagents, supplies });
    } else say("まだ送れていません。つながったあとに、続きから送ります");
  };
  return (
    <>
      <PageHead title="まとめて取り込む" back />
      <div className={l.form}>
        {done && (
          <section className={s.card}>
            <h2>取り込みました</h2>
            <p>続けて、ラベルを印刷できます。あとからでも、それぞれの画面から印刷できます。</p>
            <div className={s.actions}>
              {done.reagents.length > 0 && (
                <button className={s.solid} onClick={() => void nav.push({ page: "labels", ids: done.reagents })}>
                  1本ずつのラベル {done.reagents.length}枚
                </button>
              )}
              {done.supplies.length > 0 && (
                <button className={s.line} onClick={() => void nav.push({ page: "labels", ids: done.supplies })}>
                  棚のラベル {done.supplies.length}枚
                </button>
              )}
              <button className={s.quiet} onClick={() => void nav.back()}>
                閉じる
              </button>
            </div>
          </section>
        )}
        <section className={s.stack}>
          <h2 className={l.formHeading}>1. ひな形に書く</h2>
          <p>手元の消耗品（試薬を含む）と備品を、Excel のひな形に書きます。列の説明と例は「使い方」のシートにあります。</p>
          <button className={s.line} onClick={() => void saveFile("ラボ台帳_取り込みのひな形.xlsx", toXlsx(templateTables()), XLSX)}>
            ひな形をダウンロード
          </button>
        </section>
        <section className={s.stack}>
          <h2 className={l.formHeading}>2. ファイルを選ぶ</h2>
          <label className={`${s.line} ${l.filePick}`}>
            {name || "Excel のファイルを選ぶ"}
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(e) => {
                void pick(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
          <p className={s.sub}>ファイルは、この端末の中だけで読みます。</p>
          {error && (
            <p role="alert" className={s.warn}>
              {error}
            </p>
          )}
        </section>
        {plan && (
          <section className={s.stack}>
            <h2 className={l.formHeading}>3. 確かめて取り込む</h2>
            {plan.problems.length > 0 ? (
              <>
                <p role="alert" className={s.warn}>
                  直すところが {plan.problems.length}か所あります。Excel で直して保存し、もう一度選んでください。まだ何も取り込んでいません。
                </p>
                <ul className={l.problems}>
                  {plan.problems.slice(0, 100).map((p, i) => (
                    <li key={i}>
                      <strong>
                        {p.sheet}
                        {p.row ? ` ${p.row}行目` : ""}
                      </strong>
                      {p.text}
                    </li>
                  ))}
                </ul>
              </>
            ) : total ? (
              <>
                <ul className={l.moves}>
                  {IMPORT_KINDS.filter((k) => plan.rows[k].length).map((k) => (
                    <li key={k}>
                      <span>{IMPORT_TITLES[k]}</span>
                      <span>{k === "試薬" ? `管理番号とラベルを ${plan.rows[k].reduce((a, r) => a + Number(r.cells["未開封の数"] ?? 0) + Number(r.cells["開封中の数"] ?? 0), 0)}本分作ります` : k === "消耗品" ? "棚番号を付けます" : ""}</span>
                      <strong>{plan.rows[k].length}行</strong>
                    </li>
                  ))}
                </ul>
                {plan.notes.map((n) => (
                  <p key={n} className={s.warn}>
                    {n}
                  </p>
                ))}
                {!canNumber && <p className={s.warn}>{NEEDS_LINE}</p>}
                <button className={s.solid} disabled={busy || !canNumber} onClick={() => void run()}>
                  {busy ? "取り込んでいます" : `${total}行を取り込む`}
                </button>
              </>
            ) : (
              <p>書かれている行がありません。</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}
