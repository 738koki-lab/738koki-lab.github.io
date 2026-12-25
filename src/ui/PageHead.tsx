import type { ReactNode } from "react";
import { Icon } from "./icons";
import { nav } from "./nav";
import s from "./ui.module.css";

export const PageHead = ({ title, back, children }: { title: string; back?: boolean; children?: ReactNode }) => (
  <header className={s.pageHead}>
    {back && (
      <button className={s.round} aria-label="戻る" onClick={() => void nav.back()}>
        <Icon name="back" />
      </button>
    )}
    <h1>{title}</h1>
    {children}
  </header>
);
