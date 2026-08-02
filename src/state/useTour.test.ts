import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { ApiError } from "../api/client";
import { initialTourState } from "./tourReducer";
import { useTour } from "./useTour";

vi.mock("../api/client", async () => {
  const actual = await vi.importActual<typeof import("../api/client")>("../api/client");
  return { ...actual, startTour: vi.fn(), fetchTour: vi.fn() };
});

const api = await import("../api/client");
const startTour = vi.mocked(api.startTour);
const fetchTour = vi.mocked(api.fetchTour);

const ID = "t".repeat(24);
const job = (status: "running" | "done" | "error", clipStatus: "pending" | "ready") => ({
  tourId: ID,
  status,
  clips: [{ index: 0, status: clipStatus, url: clipStatus === "ready" ? "/api/asset/c" : null, error: null }],
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useTour", () => {
  it("start apre il player e avvia il polling", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });

    expect(result.current.open).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.state.clips[0].status).toBe("ready");
  });

  it("il polling si ferma quando il job è finito", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    const callsAfterDone = fetchTour.mock.calls.length;
    expect(callsAfterDone).toBeGreaterThan(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(callsAfterDone);
  });

  it("una risposta non-ok segna il tour come sparito e smette di interrogare", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValue(new ApiError("tour non trovato", 404));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.state.gone).toBe(true);

    const calls = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(calls);
  });

  it("un errore di rete non ferma il polling: si riprova al giro dopo", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValueOnce(new ApiError("Il server non risponde.", 0));
    fetchTour.mockResolvedValue(job("done", "ready"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.state.gone).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(result.current.state.status).toBe("done");
  });

  it("close azzera lo stato e interrompe il polling", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockResolvedValue(job("running", "pending"));

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    act(() => result.current.close());
    expect(result.current.open).toBe(false);

    const calls = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(calls);
  });

  it("chiudere mentre una risposta è in volo non la lascia atterrare sullo stato azzerato", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    let resolveFetch!: (value: Awaited<ReturnType<typeof fetchTour>>) => void;
    fetchTour.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const { result } = renderHook(() => useTour());
    await act(async () => {
      await result.current.start(["a".repeat(24), "b".repeat(24)]);
    });
    await act(async () => {
      // fa scattare il poll: fetchTour è stata chiamata e resta in sospeso
      await vi.advanceTimersByTimeAsync(3000);
    });

    act(() => result.current.close());
    expect(result.current.state).toEqual(initialTourState);

    await act(async () => {
      // la risposta arriva solo ora, a chiusura già avvenuta
      resolveFetch(job("done", "ready"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state).toEqual(initialTourState);

    const calls = fetchTour.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(fetchTour.mock.calls.length).toBe(calls);
  });
});
