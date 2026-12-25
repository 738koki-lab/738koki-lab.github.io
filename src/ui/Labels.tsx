import { useEffect, useRef, useState } from "react";
import { config } from "../config";
import type { Stock } from "../core/stock";
import { drawLabel, toPngUrl, type LabelContent } from "../label/draw";
import { canShare, labelFile, printPage } from "../label/print";
import { isIPhone } from "./device";
import { nav, useView } from "./nav";
import { PageHead } from "./PageHead";
import { missingItem, useStock } from "./parts";
import l from "./ledger.module.css";
import s from "./ui.module.css";

/** 一度に刷る枚数。多すぎると、端末のメモリーが足りなくなる */
const BATCH = 40;

export function labelOf(stock: Stock, id: string): LabelContent | null {
  const item = stock.items.get(id);
  if (item) return item.shelf ? { kind: "shelf", number: item.shelf, name: item.name, detail: item.size } : null;
  const r = stock.reagents.find((x) => x.id === id);
  if (!r?.number) return null;
  const own = stock.items.get(r.item);
  return { kind: "reagent", number: r.number, name: own?.name ?? missingItem, detail: own?.model || own?.size || "", delivered: r.delivered };
}

/** ラベルの見本。中身が変わったら描き直す */
export function LabelImage({ content }: { content: LabelContent }) {
  const [url, setUrl] = useState("");
  const key = JSON.stringify(content);
  useEffect(() => {
    let own = "";
    let gone = false;
    void drawLabel(JSON.parse(key) as LabelContent, config.appOrigin)
      .then(toPngUrl)
      .then((made) => {
        own = made;
        if (gone) URL.revokeObjectURL(made);
        else setUrl(made);
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (own) URL.revokeObjectURL(own);
    };
  }, [key]);
  return url ? <img className={s.sample} src={url} width={732} height={342} alt={`${content.number} のラベル`} /> : <div className={s.sampleBox} />;
}

export function Labels() {
  const stock = useStock();
  const { ids, auto } = useView();
  const shelves = [...stock.items.values()].filter((i) => i.shelf).sort((a, b) => a.shelf.localeCompare(b.shelf));
  const all = ids ?? shelves.map((i) => i.id);
  const [picked, setPicked] = useState(() => new Set(ids ?? []));
  const [part, setPart] = useState(0);
  const [made, setMade] = useState<{ urls: string[]; file: File } | null>(null);
  const [error, setError] = useState("");
  const printed = useRef(false);
  const chosen = all.filter((id) => picked.has(id)).flatMap((id) => labelOf(stock, id) ?? []);
  const parts = Math.max(1, Math.ceil(chosen.length / BATCH));
  const now = chosen.slice(part * BATCH, (part + 1) * BATCH);
  const key = JSON.stringify(now);

  // 共有の画面は、押した直後でないと開けない。先に作っておく
  useEffect(() => {
    const contents = JSON.parse(key) as LabelContent[];
    setMade(null);
    if (!contents.length) return;
    const urls: string[] = [];
    let gone = false;
    void (async () => {
      try {
        const images: ImageData[] = [];
        for (const c of contents) {
          const image = await drawLabel(c, config.appOrigin);
          if (gone) return;
          images.push(image);
          urls.push(await toPngUrl(image));
        }
        const file = await labelFile(images, contents.length === 1 ? contents[0]!.number : `${contents[0]!.number}-${contents.length}`);
        if (!gone) setMade({ urls, file });
      } catch {
        if (!gone) setError("ラベルを作れませんでした。画面を開き直してください。");
      }
    })();
    return () => {
      gone = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [key]);

  const share = isIPhone && !!made && canShare(made.file);
  const print = async () => {
    if (!made) return;
    setError("");
    try {
      if (share) await navigator.share({ files: [made.file] });
      else await printPage(made.urls);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("印刷の画面を開けませんでした。もう一度押してください。");
    }
  };
  useEffect(() => {
    if (!auto || !made || printed.current || isIPhone) return;
    printed.current = true;
    void nav.replace({ page: "labels", ids: ids ?? [] });
    void print();
  });
  const toggle = (id: string) => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
    setPart(0);
  };
  return (
    <>
      <PageHead title={ids ? "ラベルを印刷" : "棚のラベルを印刷"} back />
      {all.length > 1 && (
        <section>
          <div className={l.sectionHead}>
            <h2>印刷するもの</h2>
            <button className={s.text} onClick={() => setPicked(new Set(picked.size === all.length ? [] : all))}>
              {picked.size === all.length ? "すべて外す" : "すべて選ぶ"}
            </button>
          </div>
          <ul className={l.checks}>
            {all.map((id) => {
              const c = labelOf(stock, id);
              return (
                <li key={id}>
                  <label>
                    <input type="checkbox" disabled={!c} checked={!!c && picked.has(id)} onChange={() => toggle(id)} />
                    <span>
                      <span className={l.mono}>{c?.number ?? "番号待ち"}</span>　{c?.name}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {!all.length && <p>棚のラベルを作る消耗品がありません。</p>}
      {now[0] && (
        <section className={s.card}>
          <h2>
            ラベル {chosen.length}枚 <span className={s.sub}>62 × 29 mm</span>
          </h2>
          {made ? <img className={s.sample} src={made.urls[0]} width={732} height={342} alt={`${now[0].number} のラベル`} /> : <div className={s.sampleBox} />}
          {parts > 1 && (
            <p>
              {BATCH}枚ずつ印刷します。いまは {part * BATCH + 1}〜{part * BATCH + now.length}枚目です。
            </p>
          )}
        </section>
      )}
      <section className={s.section}>
        <h2>印刷のしかた</h2>
        <ol className={s.steps}>
          <li>下の「印刷する」を押す</li>
          {share ? (
            <>
              <li>開いた一覧で「プリント」を選ぶ</li>
              <li>プリンターが QL-820NWBc なのを確かめて、もう一度「プリント」を押す</li>
            </>
          ) : (
            <li>送信先が QL-820NWBc、用紙が 62 × 29 mm、倍率が 100% なのを確かめて、「印刷」を押す</li>
          )}
        </ol>
      </section>
      {error && (
        <p role="alert" className={s.warn}>
          {error}
        </p>
      )}
      <div className={s.stack}>
        <button className={`${s.solid} ${isIPhone ? s.big : ""}`} disabled={!made} onClick={() => void print()}>
          印刷する
        </button>
        {parts > 1 && (
          <button className={s.line} disabled={part + 1 >= parts} onClick={() => setPart(part + 1)}>
            次の{BATCH}枚へ
          </button>
        )}
        <button className={s.text} onClick={() => void nav.back()}>
          {ids ? "あとで印刷する" : "戻る"}
        </button>
      </div>
    </>
  );
}
