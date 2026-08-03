import { describe, expect, it } from "vitest";
import type { Clip, TourJob } from "../types";
import { initialTourState, playbackView, tourReducer } from "./tourReducer";

const clip = (index: number, status: Clip["status"], url: string | null = null): Clip => ({
  index,
  status,
  url,
  error: status === "error" ? "Veo ha detto no." : null,
});

const job = (clips: Clip[], status: TourJob["status"] = "running"): TourJob => ({
  tourId: "t".repeat(24),
  status,
  clips,
});

describe("tourReducer", () => {
  it("started registra job, id e riparte da capo", () => {
    const state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "pending"), clip(1, "pending")]),
    });
    expect(state.tourId).toBe("t".repeat(24));
    expect(state.index).toBe(0);
    expect(state.clips).toHaveLength(2);
    expect(state.gone).toBe(false);
  });

  it("polled aggiorna clip e stato senza toccare l'indice di riproduzione", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "clip-ended" });
    const advanced = state.index;
    state = tourReducer(state, { type: "polled", job: job([clip(0, "ready", "/api/asset/x")], "done") });
    expect(state.index).toBe(advanced);
    expect(state.status).toBe("done");
    expect(state.clips[0].status).toBe("ready");
  });

  it("gone alza il flag e non si perde al polling successivo", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "pending")]) });
    state = tourReducer(state, { type: "gone" });
    expect(state.gone).toBe(true);
    state = tourReducer(state, { type: "polled", job: job([clip(0, "pending")]) });
    expect(state.gone).toBe(true);
  });

  it("clip-broken segna in errore solo la clip in corso, lasciando le altre intatte", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/api/asset/a"), clip(1, "ready", "/api/asset/b")]),
    });
    state = tourReducer(state, { type: "clip-ended" }); // ora in riproduzione la clip 1
    state = tourReducer(state, { type: "clip-broken" });

    expect(state.clips[0]).toEqual(clip(0, "ready", "/api/asset/a"));
    expect(state.clips[1].status).toBe("error");
    expect(state.clips[1].error).toBe("la clip non è più in memoria del server");

    const view = playbackView(state);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toBe(
      "Generazione interrotta: la clip non è più in memoria del server",
    );
  });

  it("clip-broken non alza il flag gone: resta distinguibile dal polling sparito", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/api/asset/a")]),
    });
    state = tourReducer(state, { type: "clip-broken" });
    expect(state.gone).toBe(false);
  });

  it("closed torna allo stato iniziale", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([clip(0, "ready", "/x")]) });
    state = tourReducer(state, { type: "closed" });
    expect(state).toEqual(initialTourState);
  });

  it("speed resta nei limiti dello slider", () => {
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

  it("riproduce la clip corrente e annuncia la successiva quando è pronta", () => {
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

  it("aspetta quando la clip corrente non è pronta", () => {
    const waiting = tourReducer(base, { type: "clip-ended" });
    expect(playbackView(waiting)).toEqual({
      kind: "waiting",
      message: "Genero la clip 2 di 2…",
    });
  });

  it("la clip successiva non ancora pronta non viene annunciata", () => {
    const view = playbackView(base);
    expect(view).toEqual({
      kind: "playing",
      clip: expect.objectContaining({ url: "/api/asset/a" }),
      next: null,
    });
  });

  it("un tour sparito senza nessuna clip aspetta con il messaggio giusto", () => {
    let state = tourReducer(initialTourState, { type: "started", job: job([]) });
    state = tourReducer(state, { type: "gone" });
    const view = playbackView(state);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/non è più disponibile/);
  });

  it("un tour sparito non viene coperto dal messaggio d'attesa", () => {
    const gone = tourReducer(tourReducer(base, { type: "clip-ended" }), { type: "gone" });
    const view = playbackView(gone);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/non è più disponibile/);
  });

  it("una clip in errore ferma il percorso e riporta il messaggio", () => {
    const failed = tourReducer(base, {
      type: "polled",
      job: job([clip(0, "error")], "error"),
    });
    const view = playbackView(failed);
    expect(view.kind).toBe("waiting");
    expect(view.kind === "waiting" && view.message).toMatch(/Veo ha detto no/);
  });

  it("oltre l'ultima clip il percorso è finito", () => {
    let state = tourReducer(initialTourState, {
      type: "started",
      job: job([clip(0, "ready", "/a")], "done"),
    });
    state = tourReducer(state, { type: "clip-ended" });
    expect(playbackView(state)).toEqual({ kind: "ended" });
  });
});
