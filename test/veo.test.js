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

test("costPerSecond knows the three models and falls back to null for the unknown", () => {
  assert.equal(costPerSecond(LITE, "720p"), 0.05);
  assert.equal(costPerSecond("veo-3.1-fast-generate-preview", "720p"), 0.1);
  assert.equal(costPerSecond("veo-3.1-generate-preview", "720p"), 0.4);
  // null, not 0: an unknown price must never look like a free one
  assert.equal(costPerSecond("made-up-model", "720p"), null);
  assert.equal(costPerSecond(LITE, "4k"), null);
});

test("estimateCostUsd multiplies clips, seconds and price", () => {
  // tolerance: these are multiplications between binary decimals
  const estimate = estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 5 });
  assert.ok(Math.abs(estimate - 1) < 1e-9, `estimate ${estimate}`);
  assert.equal(estimateCostUsd({ model: LITE, resolution: "720p", durationSeconds: 4, clips: 0 }), 0);
});

test("estimateCostUsd returns null when the model or the resolution is not in the price list", () => {
  assert.equal(
    estimateCostUsd({ model: "made-up-model", resolution: "720p", durationSeconds: 4, clips: 5 }),
    null,
  );
  assert.equal(
    estimateCostUsd({ model: LITE, resolution: "4k", durationSeconds: 4, clips: 5 }),
    null,
  );
});

test("extractVideoUri reads the uri out of the response", () => {
  const op = {
    response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://x/v.mp4" } }] } },
  };
  assert.equal(extractVideoUri(op), "https://x/v.mp4");
});

test("extractVideoUri complains when the uri is missing", () => {
  assert.throws(() => extractVideoUri({ response: {} }), VeoError);
  assert.throws(() => extractVideoUri(null), VeoError);
});

test("startVideo sends the first and last frame and returns the operation name", async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return jsonResponse({ name: "models/veo/operations/123" });
  };

  const name = await startVideo({
    apiKey: "K",
    model: LITE,
    prompt: "move",
    firstFrame: Buffer.from("first"),
    lastFrame: Buffer.from("last"),
    durationSeconds: 8,
    resolution: "720p",
    fetchImpl,
  });

  assert.equal(name, "models/veo/operations/123");
  assert.match(seen.url, /models\/veo-3\.1-lite-generate-preview:predictLongRunning$/);
  assert.equal(seen.init.headers["x-goog-api-key"], "K");
  const instance = seen.body.instances[0];
  assert.equal(instance.prompt, "move");
  // :predictLongRunning wants the bytes in `bytesBase64Encoded`, not in
  // generateContent's `inlineData` shape: that one answers 400 with
  // "`inlineData` isn't supported by this model".
  assert.equal(instance.image.mimeType, "image/png");
  assert.equal(instance.image.bytesBase64Encoded, Buffer.from("first").toString("base64"));
  assert.equal(instance.lastFrame.mimeType, "image/png");
  assert.equal(instance.lastFrame.bytesBase64Encoded, Buffer.from("last").toString("base64"));
  assert.equal("inlineData" in instance.image, false);
  assert.equal("inlineData" in instance.lastFrame, false);
  assert.deepEqual(seen.body.parameters, { aspectRatio: "16:9", resolution: "720p", durationSeconds: 8 });
});

test("startVideo refuses a duration other than 8 seconds right away, without calling Veo", async () => {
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
          prompt: "move",
          firstFrame: Buffer.from("first"),
          lastFrame: Buffer.from("last"),
          durationSeconds,
          resolution: "720p",
          fetchImpl,
        }),
      (err) => {
        assert.ok(err instanceof VeoError);
        assert.match(err.message, /8-second/);
        return true;
      },
    );
    assert.equal(called, false, "it must not even try to call Veo");
  }
});

test("startVideo explains that Veo wants a paid account on 403 and 429", async () => {
  for (const status of [403, 429]) {
    const fetchImpl = async () => jsonResponse({ error: "no" }, { ok: false, status });
    await assert.rejects(
      () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 8, resolution: "720p", fetchImpl }),
      /billing/,
    );
  }
});

test("startVideo reports the other HTTP errors with their status", async () => {
  const fetchImpl = async () => jsonResponse({ error: "boom" }, { ok: false, status: 500 });
  await assert.rejects(
    () => startVideo({ apiKey: "K", model: LITE, prompt: "x", firstFrame: Buffer.from("a"), lastFrame: Buffer.from("b"), durationSeconds: 8, resolution: "720p", fetchImpl }),
    /500/,
  );
});

test("pollOperation waits until done turns true", async () => {
  const answers = [{ done: false }, { done: false }, { done: true, response: { ok: 1 } }];
  let calls = 0;
  let sleeps = 0;
  const op = await pollOperation({
    apiKey: "K",
    name: "models/veo/operations/123",
    fetchImpl: async () => jsonResponse(answers[calls++]),
    sleep: async () => { sleeps += 1; },
    intervalMs: 10,
    timeoutMs: 1000,
    now: () => 0,
  });
  assert.equal(calls, 3);
  assert.equal(sleeps, 2);
  assert.deepEqual(op.response, { ok: 1 });
});

test("pollOperation gives up after the timeout", async () => {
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
    /in time|timeout/i,
  );
});

test("pollOperation propagates an error of the operation", async () => {
  await assert.rejects(
    () => pollOperation({
      apiKey: "K",
      name: "op",
      fetchImpl: async () => jsonResponse({ done: true, error: { message: "quota exhausted" } }),
      sleep: async () => {},
      now: () => 0,
    }),
    /quota exhausted/,
  );
});

test("downloadVideo returns the video bytes", async () => {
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

test("downloadVideo complains when the download fails", async () => {
  const fetchImpl = async () => ({ ok: false, status: 404, text: async () => "missing" });
  await assert.rejects(() => downloadVideo({ apiKey: "K", uri: "https://x/v.mp4", fetchImpl }), /404/);
});

// --- Timeouts: every call to Veo has a deadline, and passing it must never
// leak a raw AbortError nor block the caller forever ---

test("startVideo passes an AbortSignal to fetchImpl, with a configurable timeout", async () => {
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
  assert.ok(seenInit.signal instanceof AbortSignal, "it must pass an AbortSignal to fetchImpl");
});

test("a fetch that times out becomes a readable VeoError, not a raw AbortError", async () => {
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
      assert.ok(err instanceof VeoError, "it must stay a VeoError, not an AbortError");
      assert.notEqual(err.name, "AbortError");
      assert.match(err.message, /answer|seconds/i);
      return true;
    },
  );
});

test("pollOperation does not abandon the clip on the first timeout of a single fetch: it repeats until an answer arrives", async () => {
  let calls = 0;
  const op = await pollOperation({
    apiKey: "K",
    name: "op",
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) {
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
  // two calls: the one that times out and the next one, which answers. If the
  // first timeout made pollOperation fail, runJob would start a new Veo
  // operation while the first is still alive — paying twice.
  assert.equal(calls, 2);
  assert.deepEqual(op.response, { ok: 1 });
});

test("pollOperation gives up with the timeout message if the timeout persists past the overall deadline", async () => {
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
      assert.match(err.message, /in time|timeout/i);
      return true;
    },
  );
});

test("pollOperation propagates a real HTTP error (403) immediately, even while polling, without retrying", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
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
    /billing/,
  );
  assert.equal(calls, 1);
});

test("downloadVideo uses a wider timeout, but still converts the abort into a VeoError", async () => {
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

// The timeout signal stays armed past the arrival of the headers: a stream that
// times out while being read (not while waiting for the response) has to become
// the same VeoError, not a raw undici TimeoutError/AbortError that would end up
// untranslated inside clip.error and then in the interface.
test("downloadVideo converts a timeout during the body read into a VeoError too, not only while waiting for the headers", async () => {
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
      assert.ok(err instanceof VeoError, "it must stay a VeoError, not a raw TimeoutError");
      assert.notEqual(err.name, "TimeoutError");
      assert.match(err.message, /answer|seconds/i);
      return true;
    },
  );
});

test("pollOperation converts a timeout during the read of the polling response body into a VeoError too", async () => {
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
