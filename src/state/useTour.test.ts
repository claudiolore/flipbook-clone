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
  it("start opens the player and begins polling", async () => {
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

  it("the polling stops once the job is finished", async () => {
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

  it("a non-ok response marks the tour as gone and stops asking", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValue(new ApiError("tour not found", 404));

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

  it("a network error does not stop the polling: it retries on the next round", async () => {
    startTour.mockResolvedValue(job("running", "pending"));
    fetchTour.mockRejectedValueOnce(new ApiError("The server is not responding.", 0));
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

  it("close wipes the state and interrupts the polling", async () => {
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

  it("closing while a response is in flight does not let it land on the wiped state", async () => {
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
      // fires the poll: fetchTour has been called and stays pending
      await vi.advanceTimersByTimeAsync(3000);
    });

    act(() => result.current.close());
    expect(result.current.state).toEqual(initialTourState);

    await act(async () => {
      // the response arrives only now, after the close already happened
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
