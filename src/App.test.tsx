import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "./App";
import type { Page, TourJob, VideoConfig } from "./types";

vi.mock("./api/client", async () => {
  const actual = await vi.importActual<typeof import("./api/client")>("./api/client");
  return {
    ...actual,
    createPage: vi.fn(),
    fetchVideoConfig: vi.fn(),
    startTour: vi.fn(),
    fetchTour: vi.fn(),
  };
});

const api = await import("./api/client");
const createPage = vi.mocked(api.createPage);
const fetchVideoConfig = vi.mocked(api.fetchVideoConfig);
const startTour = vi.mocked(api.startTour);
const fetchTour = vi.mocked(api.fetchTour);

const PAGE_1: Page = {
  id: "page-1",
  imageUrl: "https://example.com/page-1.png",
  parentId: null,
  parentClick: null,
  initialQuery: "l'antica Roma",
  style: "illustration",
  sourcePhoto: null,
  width: 512,
  height: 512,
};

const PAGE_2: Page = {
  ...PAGE_1,
  id: "page-2",
  parentId: PAGE_1.id,
  parentClick: { x: 0.5, y: 0.5 },
  imageUrl: "https://example.com/page-2.png",
};

// costPerSecondUsd numerico: esercita il ramo di startTourFlow che calcola
// un prezzo, non quello "prezzo sconosciuto"
const VIDEO_CONFIG: VideoConfig = {
  model: "veo-3.0-fast-generate-001",
  durationSeconds: 4,
  resolution: "720p",
  costPerSecondUsd: 0.4,
};

const TOUR_JOB: TourJob = {
  tourId: "tour-1",
  status: "done",
  clips: [{ index: 0, status: "ready", url: "/api/asset/clip-0", error: null }],
};

const PAGE_ALT = "Pagina generata. Clicca un punto per scavarci dentro.";

beforeEach(() => {
  createPage.mockReset();
  fetchVideoConfig.mockReset();
  startTour.mockReset();
  fetchTour.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Porta l'app in stato "tour possibile": due pagine nella catena. */
async function reachTourableState() {
  const user = userEvent.setup();
  createPage.mockResolvedValueOnce(PAGE_1).mockResolvedValueOnce(PAGE_2);

  render(<App />);

  await user.type(screen.getByRole("textbox"), "l'antica Roma");
  await user.click(screen.getByRole("button", { name: "Genera" }));
  const firstImage = await screen.findByAltText(PAGE_ALT);

  await user.click(firstImage);
  // la seconda pagina è caricata quando il bottone Video torna cliccabile
  await waitFor(() => expect(screen.getByRole("button", { name: "Video" })).not.toBeDisabled());
  expect(createPage).toHaveBeenCalledTimes(2);

  return user;
}

describe("App - startTourFlow (il cancello sui soldi)", () => {
  it("la modale mostra il prezzo e tiene il bottone spento finché non risponde", async () => {
    const user = await reachTourableState();
    fetchVideoConfig.mockResolvedValueOnce(VIDEO_CONFIG);

    await user.click(screen.getByRole("button", { name: "Video" }));

    const dialog = await screen.findByRole("dialog", { name: "Genero il video?" });
    // 1 transizione × 4s × $0.40
    expect(dialog).toHaveTextContent("1 transizione × 4s ≈ $1.60");
    expect(screen.getByRole("button", { name: "Video" })).toBeDisabled();
    expect(startTour).not.toHaveBeenCalled();
  });

  it("annullare la conferma non avvia il tour e riabilita il bottone", async () => {
    const user = await reachTourableState();
    fetchVideoConfig.mockResolvedValueOnce(VIDEO_CONFIG);

    await user.click(screen.getByRole("button", { name: "Video" }));
    await user.click(await screen.findByRole("button", { name: "Annulla" }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(startTour).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Video" })).not.toBeDisabled());
  });

  it("confermare avvia il tour esattamente una volta con gli id della catena", async () => {
    const user = await reachTourableState();
    fetchVideoConfig.mockResolvedValueOnce(VIDEO_CONFIG);
    startTour.mockResolvedValueOnce(TOUR_JOB);

    await user.click(screen.getByRole("button", { name: "Video" }));
    await user.click(await screen.findByRole("button", { name: "Genera il video" }));

    await waitFor(() => expect(startTour).toHaveBeenCalledTimes(1));
    expect(startTour).toHaveBeenCalledWith([PAGE_1.id, PAGE_2.id]);
  });
});
