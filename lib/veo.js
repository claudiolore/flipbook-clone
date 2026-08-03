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

// null vuol dire "non lo so": modello o risoluzione non nel listino. Un
// prezzo sconosciuto non deve mai essere confuso con un prezzo di 0.
export function costPerSecond(model, resolution) {
  return PRICE_PER_SECOND_USD[model]?.[resolution] ?? null;
}

export function estimateCostUsd({ model, resolution, durationSeconds, clips }) {
  const perSecond = costPerSecond(model, resolution);
  if (perSecond === null) return null;
  return perSecond * durationSeconds * clips;
}

// Unica durata che Veo accetta quando la richiesta porta anche `lastFrame`,
// cioè sempre, qui: il flipbook genera solo transizioni fra due fotogrammi.
export const LAST_FRAME_DURATION_SECONDS = 8;

export function extractVideoUri(operation) {
  const uri = operation?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (!uri) {
    throw new VeoError("Nessun video nella risposta di Veo.");
  }
  return uri;
}

const DEFAULT_REQUEST_TIMEOUT_MS = 60_000;
const DOWNLOAD_REQUEST_TIMEOUT_MS = 120_000;

function isTimeoutError(err) {
  return err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
}

// Marcatore per distinguere, in pollOperation, un timeout di una singola
// richiesta (ritentabile) da un VeoError "definitivo" come un 403/429/500:
// entrambi sono VeoError, ma solo il primo giustifica un altro giro di polling.
function requestTimeoutError(requestTimeoutMs) {
  const err = new VeoError(
    `Veo non ha risposto entro ${Math.round(requestTimeoutMs / 1000)} secondi: riprova più tardi.`,
  );
  err.isRequestTimeout = true;
  return err;
}

// Ogni chiamata a Veo ha una scadenza propria: senza, una fetch che non
// risponde mai (persa nella rete) blocca chi la aspetta a tempo indeterminato
// — compreso, nel caso di pollOperation, il ciclo di polling stesso.
//
// La conversione dell'abort in VeoError copre anche la lettura del corpo
// (fn può essere resp.json()/resp.arrayBuffer()), non solo l'attesa degli
// header: il segnale resta armato finché lo stream non è consumato, quindi
// un timeout a metà lettura va intercettato allo stesso modo, altrimenti
// trapela come un TimeoutError/AbortError grezzo di undici.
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
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
}) {
  // Con `lastFrame` Veo accetta solo clip da 8 secondi: a 4 o 6 risponde
  // "Your use case is currently not supported", un 400 che non dice quale
  // campo sia il problema. Meglio fermarsi prima di chiamare, spiegando cosa
  // non torna, che pagare un giro di rete per un messaggio muto.
  if (durationSeconds !== LAST_FRAME_DURATION_SECONDS) {
    throw new VeoError(
      `Veo interpola primo e ultimo fotogramma solo su clip di ${LAST_FRAME_DURATION_SECONDS} secondi, ` +
        `non ${durationSeconds}.`,
    );
  }

  // :predictLongRunning è un endpoint "predict", non generateContent: i byte
  // dell'immagine vanno in `bytesBase64Encoded`. La forma `inlineData` usata
  // da generateContent (vedi la chiamata a Nano Banana in server.js) qui viene
  // rifiutata con un 400 "`inlineData` isn't supported by this model".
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
      // Un timeout della singola richiesta non vuol dire che Veo abbia
      // smesso di lavorare: l'operazione in corso resta viva lato server, e
      // abbandonarla qui la farebbe fallire in runJob, che ne avvierebbe
      // un'altra da zero — pagando due volte la stessa clip. Solo la
      // scadenza complessiva (o un errore HTTP vero, tipo 403/429/500, che
      // non è un VeoError.isRequestTimeout) deve interrompere il polling.
      if (err instanceof VeoError && err.isRequestTimeout) {
        if (now() >= deadline) {
          throw new VeoError("Veo non ha finito in tempo (timeout).");
        }
        await sleep(intervalMs);
        continue;
      }
      throw err;
    }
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
