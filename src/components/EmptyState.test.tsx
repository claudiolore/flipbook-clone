import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyState, SEEDS } from "./EmptyState";

describe("EmptyState", () => {
  it("mostra un bottone per ogni seme", () => {
    const { getByRole } = render(<EmptyState onSeedPicked={() => undefined} />);
    expect(SEEDS).toHaveLength(3);
    for (const seed of SEEDS) {
      expect(getByRole("button", { name: seed })).toBeInTheDocument();
    }
  });

  it("cliccare un seme lo passa al chiamante", async () => {
    const onSeedPicked = vi.fn();
    const { getByRole } = render(<EmptyState onSeedPicked={onSeedPicked} />);
    await userEvent.click(getByRole("button", { name: SEEDS[0] }));
    expect(onSeedPicked).toHaveBeenCalledWith(SEEDS[0]);
  });

  it("elenca i tre passi", () => {
    const { getAllByRole } = render(<EmptyState onSeedPicked={() => undefined} />);
    const items = getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Scrivi un tema, oppure carica una foto.");
    expect(items[1]).toHaveTextContent("Clicca un punto della pagina: l'AI ci scava dentro.");
    expect(items[2]).toHaveTextContent("Trasforma il percorso in un video.");
  });
});
