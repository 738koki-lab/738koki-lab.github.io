import { useState } from "react";
import { addRow, editRow, liveRows } from "../core/book";
import type { Change, Row } from "../core/sync/model";
import { isoJst } from "../core/time";
import { ulid } from "../core/ulid";
import { confirm, say } from "./dialog";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { Choice, save, TextField, useBook, useGuard } from "./parts";
import { engine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const WAYS = ["メール", "電話", "サイト", "店頭"] as const;
const FIELDS = [
  ["メールアドレス", "email"],
  ["担当者", "text"],
  ["電話", "tel"],
  ["サイト", "url"],
  ["メモ", "text"],
] as const;

export function Vendor() {
  const { id, tab } = useView();
  const row = useBook().vendors.find((v) => v.id === id);
  return <Editor key={row?.id ?? "new"} row={row} name={tab} />;
}
function Editor({ row, name: initialName }: { row: Row | undefined; name: string | undefined }) {
  const book = useBook();
  const cell = (c: string) => String(row?.cells[c] ?? "");
  const [first] = useState(() => ({ name: cell("名前") || (initialName ?? ""), way: (cell("注文のしかた") || "メール") as (typeof WAYS)[number], invoice: cell("請求書も要る") === "はい", ...Object.fromEntries(FIELDS.map(([c]) => [c, cell(c)])) }) as { name: string; way: (typeof WAYS)[number]; invoice: boolean } & Record<string, string | boolean>);
  const [f, setForm] = useState(first);
  const [errors, setErrors] = useState<Record<string, string>>({});
  useGuard(f !== first);
  const set = (patch: Record<string, string | boolean>) => setForm({ ...f, ...patch } as typeof f);
  const submit = async () => {
    const e: Record<string, string> = {};
    const name = f.name.trim();
    if (!name) e["name"] = "名前を入れてください。";
    else if (book.vendors.some((v) => v.id !== row?.id && v.cells["名前"] === name)) e["name"] = "同じ名前の業者があります。";
    const mail = String(f["メールアドレス"]).trim();
    if (mail && !/^[^\s@,;?&]+@[^\s@,;?&]+\.[^\s@,;?&]+$/.test(mail)) e["メールアドレス"] = "メールアドレスの形を確かめてください。";
    const site = String(f["サイト"]).trim();
    if (site && !/^https?:\/\/\S+$/i.test(site)) e["サイト"] = "https:// から入れてください。";
    setErrors(e);
    if (Object.keys(e).length) return;
    const cells = { 名前: name, 注文のしかた: f.way, 請求書も要る: f.invoice ? "はい" : "いいえ", ...Object.fromEntries(FIELDS.map(([c]) => [c, String(f[c]).trim()])) };
    const change = row ? editRow("業者", row, cells) : addRow("業者", ulid(Date.now()), cells);
    // 名前を変えたら、品目の「業者」も一緒に直す（仕様 5.2）
    const items: Change[] = row && first.name !== name ? liveRows(engine.getSnapshot().copies.stock, "品目").flatMap((r) => (r.cells["業者"] === first.name ? [editRow("品目", r, { 業者: name })!] : [])) : [];
    if (change && items.length) {
      await engine.enqueue(`業者の${name}を直す`, [
        { ledger: "stock", changes: items },
        { ledger: "funds", changes: [change] },
      ]);
      say("記録しました");
    } else await save(row ? `業者の${name}を直す` : `業者の${name}を追加する`, [change], row ? "記録しました" : "追加しました");
    nav.setGuard(null);
    void nav.back();
  };
  const trash = async () => {
    if (!row || !(await confirm({ title: "ごみ箱に入れますか", body: `「${first.name}」を、業者の一覧から外します。これまでの支出の記録は変わりません。`, action: "ごみ箱に入れる" }))) return;
    await save(`業者の${first.name}をごみ箱に入れる`, [editRow("業者", row, { 削除日時: isoJst(Date.now()) })], "ごみ箱に入れました");
    nav.setGuard(null);
    void nav.back();
  };
  return (
    <>
      <PageHead title={row ? "業者を編集" : "業者を追加"} back />
      <form
        className={l.form}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <TextField label="名前" value={f.name} onChange={(name) => set({ name })} error={errors["name"]} />
        <Choice label="注文のしかた" options={WAYS.map((v) => ({ value: v, label: v }))} value={f.way} onChange={(way) => set({ way })} />
        <div className={l.fields}>
          {FIELDS.map(([c, type]) => (
            <TextField key={c} label={c} type={type} value={String(f[c])} onChange={(v) => set({ [c]: v })} error={errors[c]} />
          ))}
        </div>
        <label className={l.check}>
          <input type="checkbox" checked={f.invoice} onChange={(e) => set({ invoice: e.target.checked })} />
          法人カードで買ったとき、領収書のほかに請求書も出す
        </label>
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
