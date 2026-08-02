import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyState, SEEDS } from "./EmptyState";

describe("EmptyState", () => {
  it("mostra un bottone per ogni seme", () => {
    render(<EmptyState onSeedPicked={() => undefined} />);
    for (const seed of SEEDS) {
      expect(screen.getByRole("button", { name: seed })).toBeInTheDocument();
    }
  });

  it("cliccare un seme lo passa al chiamante", async () => {
    const onSeedPicked = vi.fn();
    render(<EmptyState onSeedPicked={onSeedPicked} />);
    await userEvent.click(screen.getByRole("button", { name: SEEDS[0] }));
    expect(onSeedPicked).toHaveBeenCalledWith(SEEDS[0]);
  });

  it("elenca i tre passi", () => {
    render(<EmptyState onSeedPicked={() => undefined} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });
});
