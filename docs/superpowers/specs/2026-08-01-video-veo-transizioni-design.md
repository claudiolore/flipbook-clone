# Video del percorso con Veo 3.1 (first frame + last frame)

Data: 2026-08-01

## Obiettivo

Trasformare la catena di pagine visitate in un video: ogni transizione
padre → figlio diventa una clip generata da Veo 3.1, che riceve la pagina di
partenza come **primo fotogramma** e quella di arrivo come **ultimo
fotogramma**. Il risultato è uno zoom animato dentro il punto cliccato,
coerente con lo stile della pagina, al posto di un finto movimento di camera
costruito meccanicamente.

## Fattibilità (verificata)

Stessa `GEMINI_API_KEY` già usata per le immagini.

- Modelli: `veo-3.1-generate-preview`, `veo-3.1-fast-generate-preview`,
  `veo-3.1-lite-generate-preview`.
- Endpoint: `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:predictLongRunning`
- Corpo:
  ```json
  { "instances": [{
      "prompt": "...",
      "image":     { "inlineData": { "mimeType": "image/png", "data": "<base64>" } },
      "lastFrame": { "inlineData": { "mimeType": "image/png", "data": "<base64>" } }
  }] }
  ```
- La risposta contiene `name` (operation). Si fa polling su
  `GET {BASE_URL}/{name}` finché `done === true`, poi si legge
  `response.generateVideoResponse.generatedSamples[0].video.uri` e si scarica
  con header `x-goog-api-key`.
- Durate ammesse: 4, 6, 8 secondi. Risoluzioni: 720p, 1080p, 4k.
  Proporzioni: solo 16:9 o 9:16.
- **Nessun free tier**: serve un account Gemini API a pagamento.
- Prezzi al secondo: lite $0.05 (720p), fast $0.10, standard $0.40.

## Decisioni prese

| Tema | Scelta |
|---|---|
| Ambito | tutta la catena corrente in cronologia, N pagine → N-1 clip |
| Output | clip separate riprodotte in fila nel browser; niente ffmpeg, niente MP4 unico |
| Modello | `veo-3.1-lite-generate-preview`, 720p, 4 s → $0.20 a transizione |
| Ritmo | 4 s è il minimo dell'API; si riproduce a 2× di default, slider 1×–4× |
| Proporzioni | padding beige fino a 16:9, mai crop |
| Audio | muto |
| Costo | conferma obbligatoria prima di generare |

## Architettura

### Endpoint

- `POST /api/tour` con `{ pageIds: [...] }`.
  Validazione: ogni id rispetta `^[a-f0-9]{24}$`, esiste in `pagesMeta`, e
  `pagesMeta[pageIds[k+1]].parentId === pageIds[k]`. Minimo 2 id, massimo 20.
  Fallimento → 400. Risposta: `{ tourId, clips: [...] }`.
- `GET /api/tour/:tourId` → `{ status, clips: [{ index, status, url, error }] }`.
  Il client fa polling ogni 3 s. `status` del job:
  `pending | running | done | error`; quello di una clip:
  `pending | running | ready | error`.

Le clip sono servite da `express.static` su `public/`, quindi `/clips/<id>.mp4`
non richiede una route dedicata.

### Cache e idempotenza

Stessa filosofia delle immagini: content-addressed, nessuna spesa ripetuta.

- `clipId = hash(fromId + toId + model + durationSeconds + PROMPT_VERSION)`,
  dove `hash()` è quella già in `lib/ids.js` (sha256 troncato a 24 caratteri
  esadecimali) → `public/clips/<clipId>.mp4`.
  File esistente e non vuoto = clip saltata.
- `tourId = hash(pageIds.join(":") + model + durationSeconds + PROMPT_VERSION)`,
  stessa funzione. Un secondo POST dello stesso tour non crea un job nuovo:
  se le clip sono già su disco, il job nasce già completo.
- `PROMPT_VERSION` è una costante in `lib/prompts.js`: cambiarla invalida la
  cache quando si modifica il prompt di transizione.

I job vivono in memoria e si perdono al riavvio del server. I file no: un nuovo
POST li ritrova subito.

### Generazione di una clip

Dentro la coda `serialize()` già presente in `server.js`, una clip alla volta:

1. **Primo fotogramma**: la pagina A, con padding fino a 16:9. **Senza il
   cerchio rosso** — il marker serve a Gemini per generare l'immagine figlia,
   ma dentro un video comparirebbe come un oggetto rosso in scena. La
   posizione del click diventa invece testo nel prompt.
2. **Ultimo fotogramma**: la pagina B, stesso padding.
3. `predictLongRunning`, poll ogni 10 s, timeout complessivo 6 minuti,
   download dell'uri, scrittura su `public/clips/<clipId>.mp4`.

### Moduli nuovi

Stessa forma dei moduli esistenti in `lib/`: logica pura, testabile senza rete.

- **`lib/veo.js`** — `startVideo({ model, prompt, firstFrame, lastFrame,
  durationSeconds, resolution, aspectRatio, apiKey, fetchImpl })`,
  `pollOperation({ name, apiKey, fetchImpl, intervalMs, timeoutMs })`,
  `downloadVideo({ uri, apiKey, fetchImpl })`, più `extractVideoUri(response)`
  come funzione pura. `fetchImpl` iniettabile per i test.
- **`lib/frames.js`** — `padTo16x9(buffer)` con sharp: calcola le bande
  necessarie e le riempie con `#f3ead9` (la variabile `--paper` di
  `style.css`). Se il frame è già 16:9 lo restituisce invariato. Mai crop.
- **`lib/tour.js`** — `tourId()`, `clipId()`, `validateChain(pageIds, pagesMeta)`
  e la macchina a stati del job (`createJob`, `advance`). Il generatore di clip
  è un parametro della macchina a stati, così i test la esercitano con un
  generatore finto.
- **`lib/prompts.js`** (esteso) — `PROMPT_VERSION`, `regionLabel(x, y)` che
  traduce le coordinate normalizzate in una descrizione ("upper-right",
  "center", "lower-left" …) e `transitionPrompt(style, click)` in due varianti,
  illustrata e fotografica, come già avviene per le pagine. Il prompt chiede:
  push-in continuo e fluido verso quella regione, stile e palette invariati,
  nessun testo sovrimpresso, nessun audio.

### Client

- Bottone `🎬` in toolbar, abilitato da 2 pagine in su nella cronologia.
- Dialog di conferma con la stima: `"5 transizioni × 4 s ≈ $1.00 — procedo?"`.
- POST, poi polling ogni 3 s.
- Player overlay a schermo intero con due elementi `<video>` che si alternano —
  uno riproduce, l'altro precarica il successivo — sempre `muted`,
  `playbackRate` 2× di default con slider 1×–4×, avanzamento automatico
  sull'evento `ended`.
- La riproduzione parte appena la prima clip è pronta, senza aspettare le
  altre. Se la clip successiva non è ancora disponibile: ultimo fotogramma
  fermo e indicatore `"genero 3 di 5"`.

### Errori

- Chiave senza billing attivo: Veo risponde 403/429. Messaggio esplicito
  all'utente — "Veo richiede un account Gemini API a pagamento" — invece
  dell'errore grezzo.
- Clip fallita o timeout: la clip va in `error`, il job si ferma lì. Le clip
  già pronte restano guardabili e in cache; un nuovo POST riparte dalla prima
  mancante.
- Nessun retry automatico, coerente con la scelta già fatta per le immagini.

## Test

`node --test`, nessuna chiamata di rete:

- `clipId` e `tourId` deterministici e sensibili a ognuno dei loro input.
- `validateChain` rifiuta: catene di lunghezza 1, id malformati, id
  inesistenti, coppie in cui B non è figlio di A, catene oltre 20 pagine.
- `padTo16x9`: input 1:1 e 9:16 → output 16:9 senza perdita di contenuto;
  input già 16:9 → invariato.
- `transitionPrompt`: contiene la regione giusta per varie coordinate e cambia
  con lo stile; `regionLabel` sui nove settori.
- Macchina a stati con generatore finto: successo completo, fallimento a metà
  (le clip precedenti restano `ready`), ripresa che salta le clip già su disco.
- `extractVideoUri`: risposta valida, risposta senza uri → errore chiaro.

## Fuori scope

MP4 unico concatenato, ffmpeg, tour su rami diversi dalla catena corrente in
cronologia, audio, risoluzioni oltre 720p, retry automatico.
