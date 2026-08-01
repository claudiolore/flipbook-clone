# Refactor UI in React + storage effimero — design

Data: 2026-08-01

## Contesto

`flipbook-clone` (Infinite Book) è oggi una SPA vanilla: `public/index.html` +
`public/app.js` (508 righe) + `public/style.css` (325 righe), servita come
statico da Express. Il server salva su disco ogni immagine generata
(`public/generated/`), ogni foto caricata (`public/uploads/`), ogni clip Veo
(`public/clips/`) e i metadati delle pagine (`pages.json`).

Il progetto è personale, va pubblicato su GitHub ed è candidato al portfolio.
Non verrà deployato: chi vuole provarlo clona, mette la propria
`GEMINI_API_KEY` e lancia `npm start`.

## Obiettivi

1. Riscrivere il frontend in React con un redesign completo (nuovo layout,
   nuova gerarchia, nuovo linguaggio visivo), valorizzando **tutte** le feature
   esistenti senza eleggerne una a protagonista.
2. Togliere ogni persistenza su disco: tutto in memoria, un riavvio del server
   azzera lo stato.
3. Restare un progetto che si clona e si avvia senza configurare niente oltre
   alla chiave API.

## Non obiettivi

- Nessun deploy pubblico, quindi nessun rate limit, nessun tetto di spesa,
  nessuna demo mode con asset precompilati.
- Nessuna pagina di marketing separata: l'app **è** la pagina.
- Nessuna modifica alla logica di generazione (prompt, modelli, catena, job
  del tour): `lib/prompts.js`, `lib/veo.js`, `lib/tour.js`, `lib/frames.js`,
  `lib/ids.js`, `lib/modes.js` restano invariati.

## Decisioni prese

| Tema | Decisione |
|---|---|
| Audience | visitatori GitHub e portfolio: sviluppatori e recruiter |
| Use case | mostrare tutte le feature, nessuna eroica |
| Tono | editoriale moderno tech |
| Stack client | Vite 6 + React 19 + TypeScript |
| Stile | CSS Modules + `tokens.css`, niente Tailwind |
| Server | resta Express in JS ESM |
| Storage | interamente in memoria, con tetto LRU |
| Layout | Workbench con rail sinistro |
| Tema visivo | continuum carta (Hallmark: genre editorial, theme Almanac) |
| Empty state | statement + semi cliccabili + legenda in 3 passi |

### Perché Vite e non Next

L'app è interamente client-side con polling verso endpoint long-running (Veo
impiega minuti). SSR non porta nulla, e le route serverless di Next sarebbero
ostili al polling. Vite tiene il server Express attuale intatto e aggiunge solo
un passo di build.

### Costo accettato del passaggio in memoria

Oggi un riavvio del server conserva le clip Veo già pagate. Dopo il refactor un
riavvio le perde: la stessa transizione va ripagata (~$0.20 con il modello di
default). È la conseguenza diretta di "niente da gestire sul server" ed è stata
accettata esplicitamente.

## Architettura

### Server: da disco a memoria

Nuovo modulo `lib/store.js` — store byte-capped con eviction LRU:

```js
put(id, { buffer, contentType })   // registra e aggiorna la posizione LRU
get(id)                            // { buffer, contentType } | undefined, tocca la LRU
has(id)
stats()                            // { entries, bytes, capBytes }
```

- Cap di default **512 MB**, override con `MEMORY_CAP_MB`.
- L'eviction rimuove le voci meno recentemente usate finché `bytes <= capBytes`.
- Un `put` di un buffer più grande del cap intero è un errore esplicito, non un
  loop di eviction infinito.

Spariscono: `public/generated/`, `public/uploads/`, `public/clips/`,
`pages.json`, `clearUploads()` all'avvio, `saveMeta()`, tutte le
`fs.readFile` / `fs.writeFile` / `fssync.existsSync` sugli asset.

I metadati delle pagine (`pagesMeta`) diventano una `Map` in memoria con tetto
a **5000 voci** (FIFO sull'inserimento): i metadati pesano centinaia di byte,
il tetto serve solo a impedire una crescita illimitata.

### API

| Endpoint | Cambio |
|---|---|
| `POST /api/page` | invariato nel contratto; `page.imageUrl` diventa `/api/asset/<id>` |
| `GET /api/video-config` | invariato |
| `POST /api/tour` | invariato; `clip.url` diventa `/api/asset/<clipId>` |
| `GET /api/tour/:tourId` | invariato |
| `GET /api/asset/:id` | **nuovo** — serve PNG o MP4 dallo store |

`GET /api/asset/:id`:

- valida l'id con `isPageId` (già esistente, stesso formato per pagine e clip);
- `404` se l'id non è mai esistito;
- `410 Gone` con `{ error: "asset non più in memoria" }` se è stato sfrattato,
  distinguendo il caso "mai generato" da "scaduto";
- `Content-Type` letto dallo store;
- `Cache-Control: private, max-age=31536000, immutable` — gli id sono
  content-addressed, il contenuto non cambia mai a parità di id.

Gli endpoint che leggono un asset dallo store per generarne un altro (pagina
figlia dal padre, clip dai due frame) rispondono `410` con messaggio
esplicito quando la sorgente è stata sfrattata, invece di fallire con un errore
di filesystem.

### `lib/photo.js`

- `savePhoto(dir, buffer)` e `clearUploads(dir)` vengono rimosse. Nessuna
  funzione nuova le sostituisce: `savePhoto` era `photoHash(buffer)` seguito
  da una scrittura, e `photoHash` vive già in `lib/ids.js`. Il server chiama
  direttamente `photoHash`.
- Cadono gli import di `node:fs/promises` e `node:path` da `lib/photo.js`.
- `decodePhoto`, `normalizePhoto`, `PhotoError` restano invariate.
- In modalità `PHOTO_AS_IS` il buffer normalizzato viene messo nello store come
  asset della pagina 1, senza copia su disco.

### Client

```
index.html
src/main.tsx
src/App.tsx
src/state/bookReducer.ts      pure: pages, currentIndex, loading, error, photo
src/state/useTour.ts          polling, doppio <video>, precarica, teardown
src/api/client.ts             fetch tipizzati, errori normalizzati
src/lib/resizeImage.ts        createImageBitmap + canvas
src/types.ts                  Page, Clip, TourJob, VideoConfig
src/components/
  AppShell.tsx  TopBar.tsx  ChainRail.tsx  Canvas.tsx  CommandBar.tsx
  PhotoChip.tsx  EmptyState.tsx  TourOverlay.tsx  ErrorBanner.tsx
src/styles/tokens.css
```

Il criterio di divisione: la logica vera (troncamento della cronologia quando
si scava da una pagina non terminale, macchina a stati del tour, gestione del
job sparito, riprova dopo errore) sta in `bookReducer` e `useTour`, entrambi
testabili senza DOM. I componenti restano presentazionali.

### Build e script

- `npm run dev` → `concurrently` lancia Vite (5173, proxy `/api` → 3000) e
  `node --watch server.js`.
- `npm run build` → `vite build` in `dist/`.
- `npm start` → Express serve `dist/` come statico + le API. Se `dist/` non
  esiste, il server logga un messaggio esplicito che invita a lanciare
  `npm run build`.
- `npm test` → `node --test "test/*.test.js"` seguito da `vitest run`.

### File eliminati

`public/app.js`, `public/index.html`, `public/style.css` (tracciati da git).
Le cartelle `public/generated/`, `public/uploads/`, `public/clips/` e
`pages.json` sono già in `.gitignore` e diventano inutilizzate: le relative
righe escono dal `.gitignore`, la cancellazione delle cartelle locali resta a
discrezione dell'utente.

## Design system

Picks Hallmark: genre **editorial** · macrostructure **Workbench** (adattata ad
app-shell) · theme **Almanac** · nav **N9 edge-aligned** · footer **Ft2 inline**
· enrichment **nessuno, sola tipografia**. Prima run Hallmark del progetto.

### Palette

OKLCH derivata dagli hex attuali, per non rompere l'identità carta/acquerello
delle immagini generate.

| token | valore | origine |
|---|---|---|
| `--color-paper` | `oklch(93.7% 0.028 91)` | `#f3ead9` |
| `--color-paper-2` | `oklch(90.2% 0.038 90)` | `#ece0c9` |
| `--color-paper-3` | `oklch(96.5% 0.018 92)` | superfici sollevate |
| `--color-ink` | `oklch(24.4% 0.011 76)` | `#2c2620` |
| `--color-ink-soft` | `oklch(44% 0.022 79)` | `#6b5f4f` |
| `--color-rule` | `oklch(83% 0.048 92)` | `#d8c9a8` |
| `--color-accent` | `oklch(52.9% 0.113 39)` | `#a8543a` |
| `--color-ink-deep` | `oklch(16% 0.008 76)` | fondo del player tour |

I valori OKLCH vanno verificati in fase di build contro gli hex di partenza e
corretti se la conversione si discosta visibilmente. L'accento occupa meno del
5% di qualsiasi viewport. Nessun nero puro, nessun bianco puro.

### Tipografia (2+1)

- **Display · Fraunces** variable — resta, è già l'identità del progetto e non
  è un font-default. Sempre roman: nessun titolo in corsivo.
- **Body · IBM Plex Sans** — sostituisce Inter.
- **Mono · IBM Plex Mono** — contatore pagine, numeri del rail, id, stato clip.
  `font-variant-numeric: tabular-nums` ovunque compaiano numeri che cambiano.
- Self-hosted via `@fontsource-variable/fraunces`, `@fontsource/ibm-plex-sans`,
  `@fontsource/ibm-plex-mono`. Il `<link>` a Google Fonts sparisce.

### Scala

Spaziatura 4pt: `--space-2xs` 4px → `--space-3xl` 96px. Scala tipografica
`--text-xs` → `--text-display`. Ogni valore usato nel CSS referenzia un token:
nessun colore, font o spaziatura inline.

### Layout

```
+-----------------------------------------------------------+
| Infinite Book              04 / 12          [Tour] [Nuovo] |
+------------+----------------------------------------------+
|  01 [img]  |                                              |
|   |        |                                              |
|  02 [img]  |            pagina, cornice hairline          |
|   |        |                                              |
|  03 [img]  |                                              |
|   |        |                                              |
| >04 [img]  |                                              |
|            |                                              |
| Gemini·Veo |                                              |
+------------+----------------------------------------------+
| (clip)  tema o domanda...                        [ Genera ]|
+-----------------------------------------------------------+
```

- **TopBar (N9)**: wordmark a sinistra in Fraunces, contatore mono al centro,
  azioni a destra. Nessuna emoji: icone SVG inline.
- **ChainRail**, 132px: miniature impilate unite da una hairline verticale — il
  dorso del libro. Numerate `01…NN` in mono. La voce attiva porta un marcatore
  in accento; le altre stanno al 70% di opacità. Click su una voce naviga.
  Il rail non compare finché non esiste almeno una pagina.
- **Canvas**: immagine centrata con `aspect-ratio` presa dai `width`/`height`
  della pagina, cornice hairline, nessuna ombra da card, nessun card-in-card.
  Cursore crosshair come affordance dello scavo.
- **CommandBar**: graffetta SVG, input, bottone Genera. Drop e paste
  dell'immagine restano attivi su form e canvas.
- **PhotoChip** sopra la barra: miniatura, nome file, rimozione, e "usa la foto
  così com'è" come switch, non checkbox nuda.
- **EmptyState** nel canvas: statement editoriale, tre semi cliccabili che
  riempiono l'input, legenda in tre passi (scrivi o carica una foto → clicca
  per scavare → trasforma il percorso in video).
- **Footer (Ft2)**: colophon in una riga in fondo alla colonna del rail —
  nome, "Gemini + Veo", link al repository.

### Player del tour

Unica zona scura dell'interfaccia: scrim pieno `--color-ink-deep`. È un cinema,
non chrome; il ritorno alla carta segna l'uscita dalla modalità. Mantiene il
doppio elemento `<video>` con precarica della clip successiva, lo slider di
velocità 1×–4×, la barra di progresso "clip N di M · K pronte", la chiusura con
Esc.

### Stati

Ogni elemento interattivo copre tutti e otto gli stati: default, hover,
`:focus-visible`, active, disabled, loading, error, success. Il ring di focus è
2px in accento con contrasto ≥ 3:1 e **non** viene animato.

Il loading della generazione non è più uno spinner sopra tutto: il canvas passa
in stato "in sviluppo" — velatura carta, riga di stato in mono, regola
indeterminata sottile.

### Motion

Tre primitive, non di più:

1. **Cross-fade pagina** — opacity + `scale(1.008)`, 240ms `--ease-out`, al
   cambio di pagina attiva nel canvas.
2. **Ripple sul click** — resta: è informativo, marca il punto scavato.
3. **Marcatore del rail** che scorre sulla voce attiva, 140ms.

Solo `transform` e `opacity`. Le tre easing sono nominate
(`--ease-out`, `--ease-in`, `--ease-in-out`), mai `ease` di default, mai
rimbalzi. `prefers-reduced-motion: reduce` collassa tutto a un crossfade di
opacità ≤ 150ms.

### Responsive

Verificato a 320 / 375 / 414 / 768px:

- il rail diventa una filmstrip orizzontale sotto la TopBar;
- la CommandBar è sticky in basso;
- il canvas riempie lo spazio restante;
- `overflow-x: clip` su `html` e `body` (mai `hidden`);
- nessun testo cliccabile su due righe;
- tracce grid con immagini in `minmax(0, 1fr)`;
- i titoli display vanno a capo dentro le parole lunghe
  (`overflow-wrap: anywhere; min-width: 0`).

### Copy

Verbi, non aggettivi: `Genera`, `Scava`, `Rigenera`, `Trasforma in video`,
`Ricomincia`. Gli errori dicono cosa è successo e cosa fare, in quest'ordine.
Nessun numero, metrica o testimonianza inventata.

## Gestione errori

| Caso | Comportamento |
|---|---|
| generazione pagina fallita | banner inline sotto la CommandBar con il messaggio del server e l'azione suggerita; lo stato precedente resta intatto |
| asset sfrattato dalla memoria (`410`) | messaggio esplicito: la pagina è uscita dalla memoria, si può ricominciare o rigenerare |
| foto in formato non supportato | errore immediato nel client, prima di qualsiasi chiamata |
| `POST /api/tour` fallito | banner, overlay non aperto, bottone Tour di nuovo cliccabile |
| clip in errore dentro il tour | il player si ferma sulla clip e mostra l'errore, le clip precedenti restano riproducibili |
| job del tour sparito (server riavviato) | messaggio di recupero, polling interrotto; riaprendo il tour le clip ancora in memoria vengono riusate |
| risposta non-JSON (proxy, 502) | `res.ok` controllato prima di leggere il corpo: nessun loop di polling infinito |
| doppio click su Tour | bottone disabilitato prima della POST: mai due addebiti |

Questi ultimi tre casi sono regressioni già corrette nella versione vanilla
(commit `13a5ffe`, `9cf6301`, `429a29c`) e devono essere preservate dalla
riscrittura, con test che le coprano in `useTour`.

## Test

**Server e `lib/`** — restano su `node --test`, nessuna riscrittura dei sette
file esistenti. Si aggiunge:

- `test/store.test.js` — put/get, aggiornamento LRU sull'accesso, eviction al
  superamento del cap, rifiuto di un buffer più grande del cap, `stats()`.
- `test/photo.test.js` — aggiornato: escono i casi su `savePhoto` e
  `clearUploads`, restano decodifica, validazione e normalizzazione.

**Client** — Vitest + Testing Library:

- `bookReducer`: prima pagina tronca la cronologia; scavare da una pagina non
  terminale tronca il forward; navigazione avanti/indietro; reset; stato foto.
- `useTour` (fake timers): polling che riparte, tour sostituito mentre una
  risposta è in volo, risposta non-`ok` che ferma il polling, clip in errore,
  avanzamento a clip pronta, teardown alla chiusura.
- `resizeImage`: lato lungo limitato a 1600px, orientamento EXIF applicato.
- `EmptyState`: click su un seme riempie l'input.

Nessuno snapshot di markup.

## Piano di lavoro

1. `lib/store.js` + `test/store.test.js`.
2. `lib/photo.js`: rimozione di `savePhoto`/`clearUploads`; test aggiornati.
3. `server.js`: store in memoria, `GET /api/asset/:id`, rimozione di tutte le
   scritture su disco e di `pages.json`. Verifica con il client vanilla ancora
   in piedi, cambiando solo le URL degli asset.
4. Scaffolding Vite + React + TS, script npm, proxy dev.
5. `tokens.css` e stili di base.
6. `bookReducer`, `api/client`, `resizeImage` + test.
7. Componenti: AppShell, TopBar, ChainRail, Canvas, CommandBar, PhotoChip,
   EmptyState, ErrorBanner.
8. `useTour` + TourOverlay + test.
9. Rimozione di `public/app.js`, `public/index.html`, `public/style.css`;
   pulizia di `.gitignore`.
10. Slop test Hallmark (58 gate) e verifica responsive a 320/375/414/768.
11. README aggiornato: nuova struttura, script, nota sullo storage effimero,
    screenshot.

## Criteri di completamento

- `npm test` verde su entrambi i runner.
- `npm run build && npm start` serve l'app funzionante su
  `http://localhost:3000`.
- Nessuna scrittura su disco durante una sessione completa: generazione,
  scavo, foto caricata, tour.
- Le quattro modalità di partenza (solo testo, solo foto, foto + testo, foto
  così com'è) funzionano come prima.
- Nessun gate dello slop test Hallmark fallito.
- Nessun overflow orizzontale a 320px.
