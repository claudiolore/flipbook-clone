const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export class VeoError extends Error {
  constructor(message) {
    super(message);
    this.name = "VeoError";
  }
}

// Price per second in dollars, from https://ai.google.dev/gemini-api/docs/pricing
// Veo has no free tier: it needs a project with billing enabled.
export const PRICE_PER_SECOND_USD = {
  "veo-3.1-lite-generate-preview": { "720p": 0.05, "1080p": 0.08 },
  "veo-3.1-fast-generate-preview": { "720p": 0.1, "1080p": 0.12 },
  "veo-3.1-generate-preview": { "720p": 0.4, "1080p": 0.4 },
};

// null means "I don't know": model or resolution not in the price list. An
// unknown price must never be mistaken for a price of 0.
export function costPerSecond(model, resolution) {
  return PRICE_PER_SECOND_USD[model]?.[resolution] ?? null;
}

export function estimateCostUsd({ model, resolution, durationSeconds, clips }) {
  const perSecond = costPerSecond(model, resolution);
  if (perSecond === null) return null;
  return perSecond * durationSeconds * clips;
}

// The only duration Veo accepts when the request also carries `lastFrame`,
// which is always the case here: every clip is a two-frame transition.
export const LAST_FRAME_DURATION_SECONDS = 8;

export function extractVideoUri(operation) {
  const uri = operation?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) {
    throw new VeoError("No video in Veo's response.");
  }
  return uri;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_REQUEST_TIMEOUT_MS = 120_000;

function isTimeoutError(err) {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

// Marker that lets pollOperation tell a single-request timeout (retryable)
// apart from a "final" VeoError such as a 403/429/500: both are VeoError, but
// only the former justifies another polling round.
function requestTimeoutError(requestTimeoutMs) {
  const err = new VeoError(
    `Veo did not answer within ${Math.round(requestTimeoutMs / 1000)} seconds: try again later.`,
  );
  err.isRequestTimeout = true;
  return err;
}

// Every call to Veo carries its own deadline: without one, a fetch that never
// answers (lost in the network) blocks its caller indefinitely — including, in
// pollOperation's case, the polling loop itself.
//
// Converting the abort into a VeoError also covers reading the body (fn may be
// resp.json()/resp.arrayBuffer()), not just waiting for the headers: the
// signal stays armed until the stream is consumed, so a timeout halfway
// through the read has to be caught the same way, otherwise it leaks out as a
// raw undici TimeoutError/AbortError.
async function withRequestTimeout(requestTimeoutMs, fn) {
  try {
    return await fn();
  } catch (err) {
    if (isTimeoutError(err)) {
      throw requestTimeoutError(requestTimeoutMs);
    }
    throw err;
  }
}

async function fetchWithTimeout(fetchImpl, url, init, requestTimeoutMs) {
  return withRequestTimeout(requestTimeoutMs, () =>
    fetchImpl(url, { ...init, signal: AbortSignal.timeout(requestTimeoutMs) }),
  );
}

function httpError(status, text) {
  if (status === 403 || status === 429) {
    return new VeoError(
      `Veo refused the request (${status}). Veo has no free tier: it needs a key ` +
        `linked to a Google Cloud account with billing enabled, and the quota may ` +
        `be exhausted.`,
    );
  }
  return new VeoError(`Veo error ${status}: ${String(text).slice(0, 300)}`);
}

export async function startVideo({
  apiKey,
  model,
  prompt,
  firstFrame,
  lastFrame,
  durationSeconds,
  resolution,
  fetchImpl = fetch,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
}) {
  // With `lastFrame` Veo only accepts 8-second clips: at 4 or 6 it answers
  // "Your use case is currently not supported", a 400 that does not say which
  // field is the problem. Better to stop before calling, explaining what is
  // wrong, than to pay a network round trip for a mute message.
  if (durationSeconds !== LAST_FRAME_DURATION_SECONDS) {
    throw new VeoError(
      `Veo interpolates a first and last frame only on ${LAST_FRAME_DURATION_SECONDS}-second clips, ` +
        `not ${durationSeconds}.`,
    );
  }

  // :predictLongRunning is a "predict" endpoint, not generateContent: the image
  // bytes go in `bytesBase64Encoded`. The `inlineData` shape used by
  // generateContent (see the Nano Banana call in server.js) is rejected here
  // with a 400 "`inlineData` isn't supported by this model".
  const image = (frame) => ({ mimeType: "image/png", bytesBase64Encoded: frame.toString("base64") });

  const body = {
    instances: [
      {
        prompt,
        image: image(firstFrame),
        lastFrame: image(lastFrame),
      },
    ],
    parameters: { aspectRatio: "16:9", resolution, durationSeconds },
  };

  const resp = await fetchWithTimeout(
    fetchImpl,
    `${BASE_URL}/models/${model}:predictLongRunning`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify(body),
    },
    requestTimeoutMs,
  );

  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  const data = await withRequestTimeout(requestTimeoutMs, () => resp.json());
  if (!data?.name) {
    throw new VeoError("Veo did not return an operation to follow.");
  }
  return data.name;
}

export async function pollOperation({
  apiKey,
  name,
  fetchImpl = fetch,
  intervalMs = 10_000,
  timeoutMs = 360_000,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
}) {
  const deadline = now() + timeoutMs;

  for (;;) {
    let data;
    try {
      const resp = await fetchWithTimeout(
        fetchImpl,
        `${BASE_URL}/${name}`,
        { headers: { "x-goog-api-key": apiKey } },
        requestTimeoutMs,
      );
      if (!resp.ok) {
        throw httpError(resp.status, await resp.text().catch(() => ""));
      }
      data = await withRequestTimeout(requestTimeoutMs, () => resp.json());
    } catch (err) {
      // A single-request timeout does not mean Veo stopped working: the
      // running operation stays alive server-side, and dropping it here would
      // make it fail in runJob, which would start another from scratch —
      // paying twice for the same clip. Only the overall deadline (or a real
      // HTTP error such as 403/429/500, which is not a
      // VeoError.isRequestTimeout) may interrupt the polling.
      if (err instanceof VeoError && err.isRequestTimeout) {
        if (now() >= deadline) {
          throw new VeoError("Veo did not finish in time (timeout).");
        }
        await sleep(intervalMs);
        continue;
      }
      throw err;
    }
    if (data?.done) {
      if (data.error) {
        throw new VeoError(`Veo failed: ${data.error.message || "unknown error"}`);
      }
      return data;
    }
    if (now() >= deadline) {
      throw new VeoError("Veo did not finish in time (timeout).");
    }
    await sleep(intervalMs);
  }
}

export async function downloadVideo({
  apiKey,
  uri,
  fetchImpl = fetch,
  requestTimeoutMs = DOWNLOAD_REQUEST_TIMEOUT_MS,
}) {
  const resp = await fetchWithTimeout(
    fetchImpl,
    uri,
    { headers: { "x-goog-api-key": apiKey } },
    requestTimeoutMs,
  );
  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  const bytes = await withRequestTimeout(requestTimeoutMs, () => resp.arrayBuffer());
  return Buffer.from(bytes);
}
