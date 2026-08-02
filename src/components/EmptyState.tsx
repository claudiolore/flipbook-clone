import styles from "./EmptyState.module.css";

export const SEEDS = ["l'antica Roma", "dentro un orologio meccanico", "la Via della Seta"];

const STEPS = [
  "Scrivi un tema, oppure carica una foto.",
  "Clicca un punto della pagina: l'AI ci scava dentro.",
  "Trasforma il percorso in un video.",
];

interface Props {
  onSeedPicked: (seed: string) => void;
}

export function EmptyState({ onSeedPicked }: Props) {
  return (
    <section className={styles.empty}>
      <h1 className={styles.statement}>
        Un libro che si apre dove punti il dito.
      </h1>
      <p className={styles.lede}>
        Ogni pagina è disegnata al momento. Il punto che scegli diventa la pagina dopo.
      </p>

      <div className={styles.seeds}>
        {SEEDS.map((seed) => (
          <button key={seed} type="button" className={styles.seed} onClick={() => onSeedPicked(seed)}>
            {seed}
          </button>
        ))}
      </div>

      <ol className={styles.steps}>
        {STEPS.map((step, index) => (
          <li key={step} className={styles.step}>
            <span className={styles.stepNumber}>{String(index + 1).padStart(2, "0")}</span>
            {step}
          </li>
        ))}
      </ol>
    </section>
  );
}
