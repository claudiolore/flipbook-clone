import test from "node:test";
import assert from "node:assert/strict";
import {
  VeoError,
  costPerSecond,
  downloadVideo,
  estimateCostUsd,
  extractVideoUri,
  pollOperation,
  startVideo,
} from "../lib/veo.js";

const LITE = "veo-3.1-lite-generate-preview";

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    arrayBuffer: async () => new ArrayBuffer(0),
  };
}

test("costPerSecond conosce i tre modelli e ricade su null per l'ignoto", () => {
  assert.equal(costPerSecond(LITE, "720p"), 0.05);
  assert.equal(costPerSecond("veo-3.1-fast-generate-preview", "720p"), 0.1);
  assert.equal(costPerSecond("veo-3.1-generate-preview", "720p"), 0.4);
  // null, non 0: un prezzo ignoto non deve mai sembrare un prezzo gratis
  assert.equal(costPerSecond("modello-inventato", "720p"), null);
  assert.equal(costPerSecond(LITE, "4k"), null);
});

test("estimateCostUsd moltiplica clip, secondi e prezzo", () => {
  // tolleranza: sono moltiplicazioni fra decimali binari
  const stima = estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 5 });
  assert.ok(Math.abs(stima - 1) < 1e-9, `stima ${stima}`);
  assert.equal(estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 0 }), 0);
});

test("estimateCostUsd restituisce null se il modello o la risoluzione non sono nel listino", () => {
  assert.equal(
    estimateCostUsd({ model: "modello-inventato", resolution: "720p", durationSeconds: 4, clips: 5 }),
    null,
  );
  assert.equal(
    estimateCostUsd({ model: LITE, resolution: "4k", durationSeconds: 4, clips: 5 }),
    null,
  );
});

test("extractVideoUri legge l'uri dalla risposta", () => {
  const op = {
    response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://x/v.mp4" } }] } },
  };
  assert.equal(extractVideoUri(op), "https://x/v.mp4");
});

test("extractVideoUri protesta se l'uri manca", () => {
  assert.throws(() => extractVideoUri({ response: {} }), VeoError);
  assert.throws(() => extractVideoUri(null), VeoError);
});

test("startVideo manda primo e ultimo fotogramma e restituisce il nome dell'operazione", async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ name: "models/veo/operations/123" });
  };

  const name = await startVideo({
    apiKey: "K",
    model: LITE,
    prompt: "muoviti",
    firstFrame: Buffer.from("primo"),
    lastFrame: Buffer.from("ultimo"),
    durationSeconds: 8,
    resolution: "720p",
    fetchImpl,
  });

  assert.equal(name, "models/veo/operations/123");
  assert.match(seen.url, /models\/veo-3\.1-lite-generate-preview:predictLongRunning$/);
  assert.equal(seen.init.headers["x-goog-api-key"], "K");
  const instance = seen.body.instances[0];
  assert.equal(instance.prompt, "muoviti");
  // :predictLongRunning vuole i byte in `bytesBase64Encoded`, non nella forma
  // `inlineData` di generateContent: quella risposta 400 con
  // "`inlineData` isn't supported by this model".
  assert.equal(instance.image.mimeType, "image/png");
  assert.equal(instance.image.bytesBase64Encoded, Buffer.from("primo").toString("base64"));
  assert.equal(instance.lastFrame.mimeType, "image/png");
  assert.equal(instance.lastFrame.bytesBase64Encoded, Buffer.from("ultimo").toString("base64"));
  assert.equal("inlineData" in instance.image, false);
  assert.equal("inlineData" in instance.lastFrame, false);
  assert.deepEqual(seen.body.parameters, { aspectRatio: "16:9", resolution: "720p", durationSeconds: 8 });
});

test("startVideo rifiuta subito una durata diversa da 8 secondi, senza chiamare Veo", async () => {
  for (const durationSeconds of [4, 6]) {
    let called = false;
    const fetchImpl = async () => {
      called = true;
      return jsonResponse({ name: "models/veo/operations/123" });
    };

    await assert.rejects(
      () =>
        startVideo({
          apiKey: "K",
          model: LITE,
          prompt: "muoviti",
          firstFrame: Buffer.from("primo"),
          lastFrame: Buffer.from("ultimo"),
          durationSeconds,
          resolution: "720p",
          fetchImpl,
        }),
      (err) => {
        assert.ok(err instanceof VeoError);
        assert.match(err.message, /8 secondi/);
        return true;
      },
    );
    assert.equal(called, false, "non deve nemmeno provare a chiamare Veo");
  }
});

test("startVideo spiega che Veo vuole un account a pagamento su 403 e 429", async () => {
  for (const status of [403, 429]) {
    const fetchImpl = async () => jsonResponse({ error: "no" }, { ok: false, status });
    await assert.rejects(
      () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 8, resolution: "720p", fetchImpl }),
      /pagamento/,
    );
  }
});

test("startVideo riporta gli altri errori HTTP con il loro stato", async () => {
  const fetchImpl = async () => jsonResponse({ error: "boom" }, { ok: false, status: 500 });
  await assert.rejects(
    () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 8, resolution: "720p", fetchImpl }),
    /500/,
  );
});

test("pollOperation aspetta finché done diventa true", async () => {
  const risposte = [{ done: false }, { done: false }, { done: true, response: { ok: 1 } }];
  let chiamate = 0;
  let dormite = 0;
  const op = await pollOperation({
    apiKey: "K",
    name: "models/veo/operations/123",
    fetchImpl: async () => jsonResponse(risposte[chiamate++]),
    sleep: async () => { dormite += 1; },
    intervalMs: 10,
    timeoutMs: 1000,
    now: () => 0,
  });
  assert.equal(chiamate, 3);
  assert.equal(dormite, 2);
  assert.deepEqual(op.response, { ok: 1 });
});

test("pollOperation si arrende dopo il timeout", async () => {
  let t = 0;
  await assert.rejects(
    () => pollOperation({
      apiKey: "K",
      name: "op",
      fetchImpl: async () => jsonResponse({ done: false }),
      sleep: async () => { t += 100000; },
      intervalMs: 10,
      timeoutMs: 1000,
      now: () => t,
    }),
    /in tempo|timeout/i,
  );
});

test("pollOperation propaga un errore dell'operazione", async () => {
  await assert.rejects(
    () => pollOperation({
      apiKey: "K",
      name: "op",
      fetchImpl: async () => jsonResponse({ done: true, error: { message: "quota finita" } }),
      sleep: async () => {},
      now: () => 0,
    }),
    /quota finita/,
  );
});

test("downloadVideo restituisce i byte del video", async () => {
  const bytes = Uint8Array.from([1, 2, 3, 4]);
  const fetchImpl = async (url, init) => {
    assert.equal(url, "https://x/v.mp4");
    assert.equal(init.headers["x-goog-api-key"], "K");
    return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer, text: async () => "" };
  };
  const buf = await downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl });
  assert.ok(Buffer.isBuffer(buf));
  assert.deepEqual([...buf], [1, 2, 3, 4]);
});

test("downloadVideo protesta se il download fallisce", async () => {
  const fetchImpl = async () => ({ ok: false, status: 404, text: async () => "manca" });
  await assert.rejects(() => downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl }), /404/);
});

// --- Timeout: ogni chiamata a Veo ha una scadenza, e superarla non deve mai
// far trapelare un AbortError grezzo né bloccare il chiamante per sempre ---

test("startVideo passa un AbortSignal a fetchImpl, con timeout configurabile", async () => {
  let seenInit = null;
  const fetchImpl = async (url, init) => {
    seenInit = init;
    return jsonResponse({ name: "models/veo/operations/1" });
  };
  await startVideo({
    apiKey: "K",
    model: LITE,
    prompt: "x",
    firstFrame: Buffer.from("a"),
    lastFrame: Buffer.from("b"),
    durationSeconds: 8,
    resolution: "720p",
    fetchImpl,
    requestTimeoutMs: 5000,
  });
  assert.ok(seenInit.signal instanceof AbortSignal, "deve passare un AbortSignal a fetchImpl");
});

test("un fetch che va in timeout diventa un VeoError leggibile, non un AbortError grezzo", async () => {
  const fetchImpl = async () => {
    const err = new Error("The operation was aborted.");
    err.name = "AbortError";
    throw err;
  };
  await assert.rejects(
    () =>
      startVideo({
        apiKey: "K",
        model: LITE,
        prompt: "x",
        firstFrame: Buffer.from("a"),
        lastFrame: Buffer.from("b"),
        durationSeconds: 8,
        resolution: "720p",
        fetchImpl,
        requestTimeoutMs: 10,
      }),
    (err) => {
      assert.ok(err instanceof VeoError, "deve restare un VeoError, non un AbortError");
      assert.notEqual(err.name, "AbortError");
      assert.match(err.message, /risposto|secondi/i);
      return true;
    },
  );
});

test("pollOperation non abbandona la clip al primo timeout di una singola fetch: ripete finché una risposta arriva", async () => {
  let chiamate = 0;
  const op = await pollOperation({
    apiKey: "K",
    name: "op",
    fetchImpl: async () => {
      chiamate += 1;
      if (chiamate === 1) {
        const err = new Error("timed out");
        err.name = "TimeoutError";
        throw err;
      }
      return jsonResponse({ done: true, response: { ok: 1 } });
    },
    sleep: async () => {},
    intervalMs: 10,
    timeoutMs: 1000,
    now: () => 0,
  });
  // due chiamate: quella che va in timeout e quella, successiva, che risponde.
  // Se il primo timeout facesse fallire pollOperation, runJob avvierebbe una
  // nuova operazione Veo mentre la prima è ancora viva — pagando due volte.
  assert.equal(chiamate, 2);
  assert.deepEqual(op.response, { ok: 1 });
});

test("pollOperation si arrende con il messaggio di timeout italiano se il timeout persiste oltre la scadenza complessiva", async () => {
  let t = 0;
  const fetchImpl = async () => {
    const err = new Error("timed out");
    err.name = "TimeoutError";
    throw err;
  };
  await assert.rejects(
    () =>
      pollOperation({
        apiKey: "K",
        name: "op",
        fetchImpl,
        requestTimeoutMs: 10,
        intervalMs: 10,
        timeoutMs: 100,
        sleep: async () => { t += 50; },
        now: () => t,
      }),
    (err) => {
      assert.ok(err instanceof VeoError);
      assert.notEqual(err.name, "TimeoutError");
      assert.match(err.message, /in tempo|timeout/i);
      return true;
    },
  );
});

test("pollOperation propaga subito un errore HTTP vero (403) anche durante il polling, senza ritentare", async () => {
  let chiamate = 0;
  const fetchImpl = async () => {
    chiamate += 1;
    return jsonResponse({ error: "no" }, { ok: false, status: 403 });
  };
  await assert.rejects(
    () =>
      pollOperation({
        apiKey: "K",
        name: "op",
        fetchImpl,
        sleep: async () => {},
        intervalMs: 10,
        timeoutMs: 1000,
        now: () => 0,
      }),
    /pagamento/,
  );
  assert.equal(chiamate, 1);
});

test("downloadVideo usa un timeout più ampio, ma converte comunque l'abort in un VeoError", async () => {
  const fetchImpl = async () => {
    const err = new Error("aborted");
    err.name = "AbortError";
    throw err;
  };
  await assert.rejects(
    () => downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl, requestTimeoutMs: 10 }),
    VeoError,
  );
});

// Il segnale di timeout resta armato oltre la ricezione degli header: uno
// stream che va in timeout mentre lo si legge (non mentre si aspetta la
// risposta) deve diventare lo stesso VeoError italiano, non un
// TimeoutError/AbortError grezzo di undici che finirebbe, non tradotto,
// dentro clip.error e poi nell'interfaccia.
test("downloadVideo converte in VeoError anche un timeout durante la lettura del corpo, non solo durante l'attesa degli header", async () => {
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    arrayBuffer: async () => {
      const err = new Error("terminated");
      err.name = "TimeoutError";
      throw err;
    },
  });
  await assert.rejects(
    () => downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl, requestTimeoutMs: 10 }),
    (err) => {
      assert.ok(err instanceof VeoError, "deve restare un VeoError, non un TimeoutError grezzo");
      assert.notEqual(err.name, "TimeoutError");
      assert.match(err.message, /risposto|secondi/i);
      return true;
    },
  );
});

test("pollOperation converte in VeoError anche un timeout durante la lettura del corpo della risposta di polling", async () => {
  let t = 0;
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => {
      const err = new Error("terminated");
      err.name = "TimeoutError";
      throw err;
    },
  });
  await assert.rejects(
    () =>
      pollOperation({
        apiKey: "K",
        name: "op",
        fetchImpl,
        requestTimeoutMs: 10,
        intervalMs: 10,
        timeoutMs: 20,
        sleep: async () => { t += 50; },
        now: () => t,
      }),
    (err) => {
      assert.ok(err instanceof VeoError);
      assert.notEqual(err.name, "TimeoutError");
      return true;
    },
  );
});
