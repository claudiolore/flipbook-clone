import type { ReactNode } from "react";
import styles from "./AppShell.module.css";

interface Props {
  top: ReactNode;
  rail: ReactNode;
  canvas: ReactNode;
  bar: ReactNode;
  banner: ReactNode;
}

export function AppShell({ top, rail, canvas, bar, banner }: Props) {
  return (
    <div className={styles.shell} data-rail={rail ? "on" : "off"}>
      <header className={styles.top}>{top}</header>
      {rail ? <aside className={styles.rail}>{rail}</aside> : null}
      <main className={styles.canvas}>{canvas}</main>
      <div className={styles.bar}>
        {banner}
        {bar}
      </div>
    </div>
  );
}
