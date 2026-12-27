import { useEffect, useRef, useState } from "react";
import { decodeQR } from "qr/decode.js";
import { frameLoop, QRCanvas, rearCamera, type QRCamera } from "qr/dom.js";
import { config } from "../config";
import { parseScanned, parseTyped } from "../core/numbers";
import { dateJst, fiscalYear } from "../core/time";
import { Icon } from "./icons";
import { nav } from "./nav";
import { openNumber } from "./open-number";
import s from "./ui.module.css";

const STALL_MS = 2000;
const NOT_OURS = "ラボ台帳のラベルではありません";
const STOPPED = "カメラが止まりました。写真を撮って読み取ってください";

/** 学生の画面では、番号の開き方と閉じ方だけを替える */
export function Scan({ onNumber = (n) => void openNumber(n), onClose = () => void nav.back() }: { onNumber?: (number: string) => void; onClose?: () => void }) {
  const send = useRef(onNumber);
  send.current = onNumber;
  const video = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("");
  const [typing, setTyping] = useState(false);

  useEffect(() => {
    let gone = false;
    let camera: QRCamera | null = null;
    let stopLoop: (() => void) | null = null;
    let watch: ReturnType<typeof setInterval> | undefined;
    let reopened = false;
    const stop = () => {
      stopLoop?.();
      camera?.stop();
      clearInterval(watch);
      stopLoop = camera = null;
    };
    const open = async () => {
      const player = video.current!;
      try {
        const opened = await rearCamera(player);
        if (gone) return opened.stop();
        camera = opened;
      } catch (e) {
        if (gone) return;
        setMessage(
          (e as Error).name === "NotAllowedError"
            ? "カメラの使用が許可されていません。端末の設定で許可するか、下の2つの方法を使ってください"
            : "カメラを開けませんでした。下の2つの方法を使ってください",
        );
        return;
      }
      const canvas = new QRCanvas({}, { cropToSquare: false });
      let busy = false;
      let movedAt = performance.now();
      let time = -1;
      stopLoop = frameLoop(() => {
        if (busy || !camera) return;
        busy = true;
        void camera
          .readFrame(canvas, true)
          .then((text) => {
            if (gone || typeof text !== "string") return;
            const number = parseScanned(text, config.appOrigin);
            if (!number) return setMessage(NOT_OURS);
            gone = true;
            stop();
            navigator.vibrate?.(60);
            send.current(number);
          })
          .catch(() => {})
          .finally(() => (busy = false));
      });
      // 映像が進まなければ、1度だけ開き直す
      watch = setInterval(() => {
        if (document.visibilityState !== "visible") return void (movedAt = performance.now());
        if (player.currentTime !== time) {
          time = player.currentTime;
          movedAt = performance.now();
        } else if (performance.now() - movedAt > STALL_MS) {
          stop();
          if (reopened) return setMessage(STOPPED);
          reopened = true;
          void open();
        }
      }, 500);
    };
    void open();
    return () => {
      gone = true;
      stop();
    };
  }, []);

  const photo = async (file: File | undefined) => {
    if (!file) return;
    setMessage("読み取っています");
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const text = decodeQR(ctx.getImageData(0, 0, canvas.width, canvas.height), { effort: Infinity, timeLimit: 3000 });
      const number = parseScanned(text, config.appOrigin);
      if (number) onNumber(number);
      else setMessage(NOT_OURS);
    } catch {
      setMessage("QR コードが見つかりませんでした。ラベルに近づけて、もう一度撮ってください");
    }
  };

  return (
    <div className={s.scan}>
      <video ref={video} muted playsInline autoPlay aria-label="カメラの映像" />
      <header className={s.scanHead}>
        <h1>ラベルを読み取る</h1>
        <button className={s.round} aria-label="閉じる" onClick={onClose}>
          <Icon name="close" size={24} />
        </button>
      </header>
      {!typing && <div className={s.frame} aria-hidden="true" />}
      <div className={s.scanFoot}>
        {message ? <p role="alert">{message}</p> : <p>ラベルに向けると、自動で開きます。</p>}
        {typing ? (
          <form
            className={s.number}
            onSubmit={(e) => {
              e.preventDefault();
              const typed = String(new FormData(e.currentTarget).get("number") ?? "");
              const number = parseTyped(typed, fiscalYear(dateJst(Date.now())));
              if (number) onNumber(number);
              else setMessage("番号の形が違います。例：51、R26-0051、C-0007");
            }}
          >
            <input name="number" aria-label="番号" placeholder="例：51" autoCapitalize="characters" autoComplete="off" autoFocus />
            <button className={s.go}>開く</button>
          </form>
        ) : (
          <button onClick={() => setTyping(true)}>番号を入力する</button>
        )}
        <label className={s.file}>
          写真を撮って読み取る
          <input type="file" accept="image/*" capture="environment" onChange={(e) => void photo(e.target.files?.[0])} />
        </label>
      </div>
    </div>
  );
}
