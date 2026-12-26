/** 再発注の依頼と発注のお知らせ。共同で運営する人のそれぞれに、確かめるまで出す。 */
import { noticesOf, SEEN_KEY, seenAfter, whenText, type Notice } from "../core/stock";
import { nav } from "./nav";
import { context, missingItem, nameOf, useStock } from "./parts";
import { engine, useEngine } from "./services";
import l from "./ledger.module.css";
import s from "./ui.module.css";

export function useNotices(): Notice[] {
  const { link, copies } = useEngine();
  return link && copies.stock["設定"] ? noticesOf(context(), engine.setting("stock", SEEN_KEY + link.account), link.account) : [];
}
export function Notices() {
  const list = useNotices();
  const stock = useStock();
  const { link } = useEngine();
  const { today } = context();
  if (!list.length) return null;
  const key = SEEN_KEY + link!.account;
  return (
    <section className={l.notices} aria-label="お知らせ">
      <div className={l.sectionHead}>
        <h2>お知らせ {list.length}件</h2>
        <button className={s.text} onClick={() => void engine.saveSetting("stock", key, seenAfter(context(), engine.setting("stock", key), list), "お知らせを確かめた")}>
          確かめた
        </button>
      </div>
      <ul className={l.todos}>
        {list.slice(0, 10).map((n) => {
          const item = stock.items.get(n.item);
          const open = () => void nav.push(n.kind === "依頼" ? { page: "reorder" } : { page: item?.kind === "消耗品" ? "supplies" : "reorder", ...(item?.kind === "消耗品" ? { id: n.item } : {}) });
          return (
            <li key={n.id}>
              <button onClick={open}>
                <span>
                  <strong>
                    {item?.name ?? missingItem}　{n.count}
                    {item?.unit}
                  </strong>
                  <span className={l.under}>
                    {nameOf(n.who) || "だれか"}が{n.kind === "依頼" ? "再発注を依頼しました" : "発注しました"}
                  </span>
                </span>
                <span className={l.remain}>{whenText(n.at, today)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {list.length > 10 && <p className={s.sub}>ほかに {list.length - 10}件あります。</p>}
    </section>
  );
}
