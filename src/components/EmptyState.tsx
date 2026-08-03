import styles from "./EmptyState.module.css";

export const SEEDS = ["ancient Rome", "inside a mechanical watch", "the Silk Road"];

const STEPS = [
  "Type a topic, or upload a photo.",
  "Click a point on the page: the AI digs into it.",
  "Turn the chain into a video.",
];

interface Props {
  onSeedPicked: (seed: string) => void;
}

export function EmptyState({ onSeedPicked }: Props) {
  return (
    <section className={styles.empty}>
      <h1 className={styles.statement}>
        A book that opens wherever you point.
      </h1>
      <p className={styles.lede}>
        Every page is drawn on the spot. The point you pick becomes the next page.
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
