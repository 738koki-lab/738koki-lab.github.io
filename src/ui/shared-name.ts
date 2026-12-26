/** 共用の端末で、いま記録している人の名前。しばらくたつと忘れて、選び直してもらう。 */
import { useSyncExternalStore } from "react";

const KEY = "shared-name";
const KEEP_MS = 3 * 60_000;
const listeners = new Set<() => void>();
export function chosenName(): string {
  const [name, at] = JSON.parse(sessionStorage.getItem(KEY) ?? '["",0]') as [string, number];
  return Math.abs(Date.now() - at) < KEEP_MS ? name : "";
}
export function chooseName(name: string): void {
  sessionStorage.setItem(KEY, JSON.stringify([name, Date.now()]));
  listeners.forEach((fn) => fn());
}
export const useChosenName = (): string =>
  useSyncExternalStore((fn) => {
    listeners.add(fn);
    const timer = setInterval(fn, 10_000);
    return () => {
      listeners.delete(fn);
      clearInterval(timer);
    };
  }, chosenName);
