import { useEffect, useState } from "react";
import { config } from "../config";
import { TEST_NUMBER } from "../core/numbers";
import { drawLabel, toPngUrl } from "../label/draw";
import { canShare, labelFile, printPage } from "../label/print";
import { PageHead } from "./PageHead";
import { isIPhone } from "./device";
import s from "./ui.module.css";

/** ラベルの試し刷り。PDF は、押した直後に共有の画面へ渡せるように、先に作っておく。 */
export function TestLabel() {
  const [made, setMade] = useState<{ url: string; file: File } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let url = "";
    let gone = false;
    void (async () => {
      try {
        const image = await drawLabel({ kind: "test", number: TEST_NUMBER, name: "ラボ台帳の試し刷り", detail: "62 × 29 mm" }, config.appOrigin);
        const file = await labelFile([image], TEST_NUMBER);
        url = await toPngUrl(image);
        if (gone) URL.revokeObjectURL(url);
        else setMade({ url, file });
      } catch {
        setError("ラベルを作れませんでした。画面を開き直してください。");
      }
    })();
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);
  const share = isIPhone && !!made && canShare(made.file);
  const print = async () => {
    if (!made) return;
    setError("");
    try {
      if (share) await navigator.share({ files: [made.file] });
      else await printPage([made.url]);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("印刷の画面を開けませんでした。もう一度押してください。");
    }
  };
  return (
    <>
      <PageHead title="ラベルの試し刷り" back />
      <section className={s.card}>
        <h2>
          ラベル 1枚 <span className={s.sub}>62 × 29 mm</span>
        </h2>
        {made ? <img className={s.sample} src={made.url} width={732} height={342} alt={`${TEST_NUMBER} のラベル`} /> : <div className={s.sampleBox} />}
      </section>
      <section className={s.section}>
        <h2>印刷のしかた</h2>
        <ol className={s.steps}>
          {share ? (
            <>
              <li>下の「印刷する」を押す</li>
              <li>開いた一覧で「プリント」を選ぶ</li>
              <li>プリンターが QL-820NWBc なのを確かめて、もう一度「プリント」を押す</li>
            </>
          ) : (
            <>
              <li>下の「印刷する」を押す</li>
              <li>送信先に QL-820NWBc を選び、用紙が 62 × 29 mm、倍率が 100% なのを確かめる</li>
              <li>「印刷」を押す</li>
            </>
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
      </div>
    </>
  );
}
