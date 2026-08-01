const BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

export class VeoError extends Error {
  constructor(message) {
    super(message);
    this.name = "VeoError";
  }
}

// Prezzi al secondo in dollari, da https://ai.google.dev/gemini-api/docs/pricing
// Veo non ha piano gratuito: serve un progetto con la fatturazione attiva.
export const PRICE_PER_SECOND_USD = {
  "veo-3.1-lite-generate-preview": { "720p": 0.05, "1080p": 0.08 },
  "veo-3.1-fast-generate-preview": { "720p": 0.1, "1080p": 0.12 },
  "veo-3.1-generate-preview": { "720p": 0.4, "1080p": 0.4 },
};

export function costPerSecond(model, resolution) {
  return PRICE_PER_SECOND_USD[model]?.[resolution] ?? 0;
}

export function estimateCostUsd({ model, resolution, durationSeconds, clips }) {
  return costPerSecond(model, resolution) * durationSeconds * clips;
}

export function extractVideoUri(operation) {
  const uri = operation?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) {
    throw new VeoError("Nessun video nella risposta di Veo.");
  }
  return uri;
}

function httpError(status, text) {
  if (status === 403 || status === 429) {
    return new VeoError(
      `Veo ha rifiutato la richiesta (${status}). Veo non ha un piano gratuito: ` +
        `serve una chiave collegata a un account Google Cloud con il pagamento attivo, ` +
        `e la quota potrebbe essere esaurita.`,
    );
  }
  return new VeoError(`Errore Veo ${status}: ${String(text).slice(0, 300)}`);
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
}) {
  const body = {
    instances: [
      {
        prompt,
        image: { inlineData: { mimeType: "image/png", data: firstFrame.toString("base64") } },
        lastFrame: { inlineData: { mimeType: "image/png", data: lastFrame.toString("base64") } },
      },
    ],
    parameters: { aspectRatio: "16:9", resolution, durationSeconds },
  };

  const resp = await fetchImpl(`${BASE_URL}/models/${model}:predictLongRunning`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  const data = await resp.json();
  if (!data?.name) {
    throw new VeoError("Veo non ha restituito un'operazione da seguire.");
  }
  return data.name;
}

export async function pollOperation({
  apiKey,
  name,
  fetchImpl = fetch,
  intervalMs = 10_000,
  timeoutMs = 360_000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
}) {
  const deadline = now() + timeoutMs;

  for (;;) {
    const resp = await fetchImpl(`${BASE_URL}/${name}`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!resp.ok) {
      throw httpError(resp.status, await resp.text().catch(() => ""));
    }
    const data = await resp.json();
    if (data?.done) {
      if (data.error) {
        throw new VeoError(`Veo ha fallito: ${data.error.message || "errore sconosciuto"}`);
      }
      return data;
    }
    if (now() >= deadline) {
      throw new VeoError("Veo non ha finito in tempo (timeout).");
    }
    await sleep(intervalMs);
  }
}

export async function downloadVideo({ apiKey, uri, fetchImpl = fetch }) {
  const resp = await fetchImpl(uri, { headers: { "x-goog-api-key": apiKey } });
  if (!resp.ok) {
    throw httpError(resp.status, await resp.text().catch(() => ""));
  }
  return Buffer.from(await resp.arrayBuffer());
}
