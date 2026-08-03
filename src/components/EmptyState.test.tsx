import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EmptyState, SEEDS } from "./EmptyState";

describe("EmptyState", () => {
  it("shows one button per seed", () => {
    const { getByRole } = render(<EmptyState onSeedPicked={() => undefined} />);
    expect(SEEDS).toHaveLength(3);
    for (const seed of SEEDS) {
      expect(getByRole("button", { name: seed })).toBeInTheDocument();
    }
  });

  it("clicking a seed passes it to the caller", async () => {
    const onSeedPicked = vi.fn();
    const { getByRole } = render(<EmptyState onSeedPicked={onSeedPicked} />);
    await userEvent.click(getByRole("button", { name: SEEDS[0] }));
    expect(onSeedPicked).toHaveBeenCalledWith(SEEDS[0]);
  });

  it("lists the three steps", () => {
    const { getAllByRole } = render(<EmptyState onSeedPicked={() => undefined} />);
    const items = getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Type a topic, or upload a photo.");
    expect(items[1]).toHaveTextContent("Click a point on the page: the AI digs into it.");
    expect(items[2]).toHaveTextContent("Turn the chain into a video.");
  });
});
