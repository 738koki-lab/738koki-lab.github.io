/** 画面の移動。アドレスは変えず、History API の state だけで管理する（OAuth の応答と衝突しないように）。 */
import { useSyncExternalStore } from "react";
import type { Method, State } from "../core/book";

export type Page = "home" | "funds" | "spend" | "wish" | "reorder" | "reagents" | "supplies" | "assets" | "stock" | "settings" | "menu" | "scan" | "test-label" | "sync" | "fund-edit" | "entry" | "vendor" | "trash";
export interface View {
  page: Page;
  /** 開く試薬か消耗品の番号 */
  number?: string;
  /** 開く行の ID。研究費、支出、業者で使う */
  id?: string;
  /** 購入・支出の、はじめの絞り込み */
  filter?: { fund?: string; year?: number; state?: State; method?: Method };
}
const HOME: View = { page: "home" };
const KEEP = "view";
let current: View = HOME;
let depth = 0;
let guard: (() => Promise<boolean>) | null = null;
const listeners = new Set<() => void>();
const write = (method: "pushState" | "replaceState") => {
  history[method]({ nav: current, depth }, "");
  listeners.forEach((fn) => fn());
};

window.addEventListener("popstate", (e) => {
  const state = e.state as { nav?: View; depth?: number } | null;
  if (guard) {
    const ask = guard;
    write("pushState"); // 入力中の画面に留まり、確かめてから戻る
    void ask().then((leave) => {
      if (!leave) return;
      guard = null;
      history.back();
    });
    return;
  }
  current = state?.nav ?? HOME;
  depth = state?.depth ?? 0;
  listeners.forEach((fn) => fn());
});

async function leave(go: () => void): Promise<void> {
  if (guard && !(await guard())) return;
  guard = null;
  go();
}
export const nav = {
  current: () => current,
  push: (view: View) =>
    leave(() => {
      current = view;
      depth += 1;
      write("pushState");
    }),
  replace: (view: View) =>
    leave(() => {
      current = view;
      write("replaceState");
    }),
  back: () =>
    leave(() => {
      if (depth > 0) history.back();
      else void nav.replace(HOME);
    }),
  /** 書きかけがあるときに、離れてよいかを確かめる関数を登録する */
  setGuard: (fn: (() => Promise<boolean>) | null) => void (guard = fn),
  guarded: () => !!guard,
  /** Google に移る前に、いまの画面を控える。戻ったら restore で元に戻す */
  keep: () => sessionStorage.setItem(KEEP, JSON.stringify(current)),
  restore(): void {
    const saved = sessionStorage.getItem(KEEP);
    sessionStorage.removeItem(KEEP);
    if (saved) current = JSON.parse(saved) as View;
    write("replaceState");
  },
};
export const useView = (): View =>
  useSyncExternalStore((fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, nav.current);
