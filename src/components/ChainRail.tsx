import type { Page } from "../types";
import styles from "./ChainRail.module.css";

interface Props {
  pages: Page[];
  currentIndex: number;
  disabled: boolean;
  onSelect: (index: number) => void;
}

export function ChainRail({ pages, currentIndex, disabled, onSelect }: Props) {
  return (
    <nav className={styles.rail} aria-label="Percorso delle pagine">
      <ol className={styles.list}>
        {pages.map((page, index) => {
          const active = index === currentIndex;
          return (
            <li key={page.id} className={styles.item}>
              <button
                type="button"
                className={styles.link}
                data-active={active ? "on" : "off"}
                aria-current={active ? "true" : undefined}
                disabled={disabled}
                onClick={() => onSelect(index)}
              >
                <span className={styles.number}>{String(index + 1).padStart(2, "0")}</span>
                <img className={styles.thumb} src={page.imageUrl} alt="" />
              </button>
            </li>
          );
        })}
      </ol>
      <p className={styles.colophon}>
        Infinite Book · Gemini + Veo ·{" "}
        <a className={styles.repo} href="https://github.com/claudiolore/flipbook-clone">
          codice
        </a>
      </p>
    </nav>
  );
}
