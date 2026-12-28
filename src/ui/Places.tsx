/** 設定の「保管場所」。ここで足した場所を、登録の画面のプルダウンから選ぶ。 */
import { useState } from "react";
import { editRow } from "../core/book";
import type { Place } from "../core/stock";
import type { Change } from "../core/sync/model";
import { isoJst } from "../core/time";
import { confirm, say } from "./dialog";
import { addPlace } from "./Fields";
import { commit, context, plain, TextField, useStock } from "./parts";
import { useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

const write = (label: string, changes: (Change | null)[], done: string) => {
  const real = changes.filter((c) => c !== null);
  return real.length ? commit(label, [{ ledger: "stock", changes: real }], done) : Promise.resolve("");
};
export function PlacesSection() {
  const { readOnly } = useEngine();
  const stock = useStock();
  const [typed, setTyped] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const inUse = (id: string) => [...stock.items.values()].filter((i) => i.place === id).length + stock.reagents.filter((r) => r.place === id && !r.finished).length;
  const move = (p: Place, by: number) => {
    const list = [...context().stock.places];
    const at = list.findIndex((x) => x.id === p.id);
    [list[at], list[at + by]] = [list[at + by]!, list[at]!];
    void write("保管場所を並べ替える", list.map((x, i) => editRow("保管場所", x.row, { 並び順: i + 1 })), "並べ替えました");
  };
  const rename = async () => {
    const name = editing!.name.replace(/\s+/g, " ").trim().slice(0, 60);
    const p = context().stock.places.find((x) => x.id === editing!.id);
    if (!name || !p) return;
    if (stock.places.some((x) => x.id !== p.id && plain(x.name) === plain(name))) return say("同じ名前の場所があります");
    setEditing(null);
    await write(`保管場所を「${name}」に変える`, [editRow("保管場所", p.row, { 名前: name })], "名前を変えました");
  };
  const remove = async (p: Place) => {
    const n = inUse(p.id);
    if (n) return say(`「${p.name}」には ${n}件の消耗品があります。先に、別の場所へ移してください`);
    if (await confirm({ title: `「${p.name}」を消しますか`, body: "一覧から選べなくなります。", action: "消す" })) await write(`保管場所「${p.name}」を消す`, [editRow("保管場所", p.row, { 削除日時: isoJst(Date.now()) })], "消しました");
  };
  return (
    <section className={s.section}>
      <h2>保管場所</h2>
      {stock.places.map((p, i) =>
        editing?.id === p.id ? (
          <form
            key={p.id}
            className={s.edit}
            onSubmit={(e) => {
              e.preventDefault();
              void rename();
            }}
          >
            <TextField label="保管場所の名前" value={editing.name} onChange={(name) => setEditing({ ...editing, name })} />
            <div className={s.actions}>
              <button className={s.solid} disabled={!editing.name.trim()}>
                保存する
              </button>
              <button type="button" className={s.quiet} onClick={() => setEditing(null)}>
                やめる
              </button>
            </div>
          </form>
        ) : (
          <div key={p.id} className={s.row}>
            <span>
              {p.name}
              <span className={l.under}>{inUse(p.id) ? `${inUse(p.id)}件` : "まだ使っていません"}</span>
            </span>
            <span className={s.value}>
              <button className={s.text} disabled={readOnly || i === 0} aria-label={`${p.name}を上へ`} onClick={() => move(p, -1)}>
                上へ
              </button>
              <button className={s.text} disabled={readOnly || i === stock.places.length - 1} aria-label={`${p.name}を下へ`} onClick={() => move(p, 1)}>
                下へ
              </button>
              <button className={s.text} disabled={readOnly} aria-label={`${p.name}の名前を変える`} onClick={() => setEditing({ id: p.id, name: p.name })}>
                変える
              </button>
              <button className={s.text} disabled={readOnly} aria-label={`${p.name}を消す`} onClick={() => void remove(p)}>
                消す
              </button>
            </span>
          </div>
        ),
      )}
      <form
        className={s.edit}
        onSubmit={(e) => {
          e.preventDefault();
          void addPlace(typed).then(() => setTyped(""));
        }}
      >
        <TextField label="足す場所（−20℃ 冷凍庫A 2段目、など）" value={typed} onChange={setTyped} />
        <div className={s.actions}>
          <button className={s.line} disabled={readOnly || !typed.trim()}>
            足す
          </button>
        </div>
        <p className={s.sub}>消耗品を登録するときに、ここから選びます。台帳を共有している人とも共通です。</p>
      </form>
    </section>
  );
}
