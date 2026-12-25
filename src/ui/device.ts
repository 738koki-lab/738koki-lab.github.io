import { useSyncExternalStore } from "react";

export const isIPhone = /iPhone|iPad/.test(navigator.userAgent);
const wide = window.matchMedia("(min-width: 900px)");
/** 左にメニューを置く形か。狭ければ下にタブを置く */
export const isWide = (): boolean => wide.matches;
export const useWide = (): boolean =>
  useSyncExternalStore((fn) => {
    wide.addEventListener("change", fn);
    return () => wide.removeEventListener("change", fn);
  }, isWide);
