import { describe, expect, it } from "vitest";
import type { Clip, TourJob } from "../types";
import { initialTourState, playbackView, tourReducer } from "./tourReducer";

const clip = (index: number, status: Clip["status"], url: string | null = null): Clip => ({
  index,
  status,
  url,
  error: status === "error" ? "Veo said no." : null,
});

const job = (clips: Clip[], status: TourJob["status"] = "running"): TourJob => ({
  tourId: "t".repeat(24),
  status,
  clips,
});

describe("tourReducer", () => {
  it("started records the job and the id and restarts from the top", () => {
    const state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "pending"), clip(1, "pending")]),
    });
    expect(state.tourId).toBe("t".repeat(24));
    expect(state.index).toBe(0);
    expect(state.clips).toHaveLength(2);
    expect(state.gone).toBe(false);
  });

  it("polled refreshes clips and status without touching the playback index", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "clip-ended" });
    const advanced = state.index;
    state = tourReducer(state, { type: "polled", job: job([clip(0, "ready", "/api/asset/x")], "done") });
    expect(state.index).toBe(advanced);
    expect(state.status).toBe("done");
    expect(state.clips[0].status).toBe("ready");
  });

  it("gone raises the flag and does not lose it on the next poll", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "gone" });
    expect(state.gone).toBe(true);
    state = tourReducer(state, { type: "polled", job: job([clip(0, "pending")]) });
    expect(state.gone).toBe(true);
  });

  it("clip-broken marks only the playing clip as failed, leaving the others intact", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/api/asset/a"), clip(1, "ready", "/api/asset/b")]),
    });
    state = tourReducer(state, { type: "clip-ended" }); // clip 1 is playing now
    state = tourReducer(state, { type: "clip-broken" });

    expect(state.clips[0]).toEqual(clip(0, "ready", "/api/asset/a"));
    expect(state.clips[1].status).toBe("error");
    expect(state.clips[1].error).toBe("the clip is no longer in the server's memory");

    const view = playbackView(state);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toBe(
      "Generation stopped: the clip is no longer in the server's memory",
    );
  });

  it("clip-broken does not raise the gone flag: it stays distinct from a vanished poll", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/api/asset/a")]),
    });
    state = tourReducer(state, { type: "clip-broken" });
    expect(state.gone).toBe(false);
  });

  it("closed returns to the initial state", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "ready", "/x")]) });
    state = tourReducer(state, { type: "closed" });
    expect(state).toEqual(initialTourState);
  });

  it("speed stays within the slider bounds", () => {
    let state = tourReducer(initialTourState, { type: "speed", value: 9 });
    expect(state.speed).toBe(4);
    state = tourReducer(state, { type: "speed", value: 0.2 });
    expect(state.speed).toBe(1);
  });
});

describe("playbackView", () => {
  const base = tourReducer(initialTourState, {
    type: "started",
    job: job([clip(0, "ready", "/api/asset/a"), clip(1, "pending")]),
  });

  it("plays the current clip and announces the next one once it is ready", () => {
    const ready = tourReducer(base, {
      type: "polled",
      job: job([clip(0, "ready", "/api/asset/a"), clip(1, "ready", "/api/asset/b")]),
    });
    const view = playbackView(ready);
    expect(view).toEqual({
      kind: "playing",
      clip: expect.objectContaining({ url: "/api/asset/a" }),
      next: expect.objectContaining({ url: "/api/asset/b" }),
    });
  });

  it("waits when the current clip is not ready", () => {
    const waiting = tourReducer(base, { type: "clip-ended" });
    expect(playbackView(waiting)).toEqual({
      kind: "waiting",
      message: "Generating clip 2 of 2…",
    });
  });

  it("a next clip that is not ready yet is not announced", () => {
    const view = playbackView(base);
    expect(view).toEqual({
      kind: "playing",
      clip: expect.objectContaining({ url: "/api/asset/a" }),
      next: null,
    });
  });

  it("a vanished tour with no clip at all waits with the right message", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([]) });
    state = tourReducer(state, { type: "gone" });
    const view = playbackView(state);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/no longer available/);
  });

  it("a vanished tour is not covered up by the waiting message", () => {
    const gone = tourReducer(tourReducer(base, { type: "clip-ended" }), { type: "gone" });
    const view = playbackView(gone);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/no longer available/);
  });

  it("a failed clip stops the chain and reports the message", () => {
    const failed = tourReducer(base, {
      type: "polled",
      job: job([clip(0, "error")], "error"),
    });
    const view = playbackView(failed);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/Veo said no/);
  });

  it("past the last clip the chain is over", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/a")], "done"),
    });
    state = tourReducer(state, { type: "clip-ended" });
    expect(playbackView(state)).toEqual({ kind: "ended" });
  });
});
