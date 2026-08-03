# Infinite Book

Un "browser visivo infinito": digiti un tema, l'AI (Gemini / Nano Banana) genera
una pagina illustrata in stile carta beige/acquerello. Clicchi su un punto
dell'immagine e l'AI genera la pagina successiva, "scavando" dentro quel punto
— all'infinito. Quando la catena ti piace, Veo la trasforma in un video.

Client React + TypeScript, server Express. Nessun database, nessun file su
disco: tutto vive in memoria finché il server è acceso.

## Come funziona

- Ogni pagina è un'immagine generata da Gemini (modello Nano Banana).
- Quando clicchi, il server disegna un piccolo cerchio rosso nel punto esatto
  del click sull'immagine precedente e la manda a Gemini come riferimento,
  chiedendogli di "scavare" in quel punto mantenendo lo stesso stile.
- Le immagini generate restano in memoria del server (id content-addressed) e
  vengono riusate se richiedi di nuovo lo stesso argomento o lo stesso punto —
  così non paghi due volte la stessa generazione, finché il server resta
  acceso.

## Da cosa può partire una pagina

| Input | Cosa succede |
|---|---|
| solo testo | illustrazione beige 16:9 sul tema scritto |
| solo foto | l'AI riconosce il soggetto della foto e ne disegna la versione illustrata |
| foto + testo | come sopra, ma inquadrata dalla tua domanda |
| foto + "usa la foto così com'è" | la pagina 1 è la tua foto, con il suo aspect ratio originale e nessun costo di generazione; dal primo click in poi si scava in fotografia, non in illustrazione |

Una foto si carica in tre modi: con il bottone 📎, trascinandola sulla pagina,
oppure incollandola con Ctrl+V (incollare del testo continua a funzionare
normalmente).

Le foto vengono ridimensionate nel browser (lato lungo max 1600 px) prima
dell'invio e restano in memoria del server: non tocca il disco nessun file.
Formati accettati: PNG, JPEG e WebP, fino a 6 MB.

## Video del percorso

Il bottone `🎬 Video` trasforma la catena di pagine che hai visitato in un
filmato: ogni passaggio padre → figlio diventa una clip generata da **Veo 3.1**,
che riceve la pagina di partenza come primo fotogramma e quella di arrivo come
ultimo. Il risultato è uno zoom animato dentro il punto che avevi cliccato.

- Le clip si guardano una dopo l'altra dentro il player, a 2× di default
  (slider 1×–4×). Sempre mute.
- Le pagine con proporzioni diverse da 16:9 vengono incorniciate su fondo
  beige, mai tagliate.
- Le clip restano in memoria e vengono riusate finché il server è acceso:
  rifare lo stesso video nella stessa sessione non costa nulla. **Un riavvio
  del server le perde**, e rigenerarle costa di nuovo.
- **Veo non ha piano gratuito.** Serve una chiave con la fatturazione attiva.
  Ogni clip dura 8 secondi — l'unica durata che Veo accetta quando la richiesta
  porta anche l'ultimo fotogramma — quindi col modello di default
  (`veo-3.1-lite-generate-preview`, 720p, $0.05/s) una transizione costa circa
  **$0.40**. Prima di generare l'app chiede conferma con la stima totale. Il
  modello si cambia in `.env` con `VEO_MODEL`.

## Requisiti

- Node.js 18 o superiore
- Una chiave API Gemini gratuita: https://aistudio.google.com/apikey
  (per i video serve invece un progetto con la fatturazione attiva)
- Circa 512 MB di RAM liberi per la cache degli asset (regolabile con `MEMORY_CAP_MB`)

## Installazione

```bash
npm install
cp .env.example .env     # su Windows: copy .env.example .env
# apri .env e incolla la tua GEMINI_API_KEY
npm run build
npm start
```

Poi apri http://localhost:3000

## Configurazione

Tutte le variabili sono documentate in [`.env.example`](.env.example):

| Variabile | Default | A cosa serve |
|---|---|---|
| `GEMINI_API_KEY` | — | obbligatoria, chiave di Google AI Studio |
| `GEMINI_IMAGE_MODEL` | `gemini-3.1-flash-image-preview` | modello che disegna le pagine |
| `VEO_MODEL` | `veo-3.1-lite-generate-preview` | modello che genera le clip |
| `VEO_RESOLUTION` | `720p` | risoluzione delle clip |
| `VEO_DURATION_SECONDS` | `8` | unica durata valida con primo e ultimo fotogramma |
| `MEMORY_CAP_MB` | `512` | tetto della cache in RAM, poi eviction LRU |
| `PORT` | `3000` | porta del server |

## Sviluppo

```bash
npm run dev        # Vite su :5173 con proxy verso l'API su :3000
npm run build      # bundle in dist/
npm start          # Express serve dist/ + API su :3000
npm test           # test di lib/ (node --test) + test del client (Vitest)
npm run typecheck  # tsc --noEmit
```

I test non chiamano mai l'API di Google: le chiamate di rete sono stubbate.

## Niente su disco

Immagini, foto e clip vivono in un deposito in memoria con tetto LRU
(`MEMORY_CAP_MB`, default 512). Non esiste nessuna cartella di output né
`pages.json`: chi clona il repository non ha niente da pulire, e un riavvio del
server riparte da zero.

## Note

- La generazione richiede qualche secondo per pagina: è normale.
- Se una generazione fallisce, riprova cliccando di nuovo (non c'è retry
  automatico, per evitare di consumare quota inutilmente).
- Il modello di default è `gemini-3.1-flash-image-preview` (Nano Banana 2).
  Se vuoi qualità/testo migliore nell'immagine (più lento e costoso), imposta
  in `.env`:
  ```
  GEMINI_IMAGE_MODEL=gemini-3-pro-image-preview
  ```
- Lo stile visivo (carta beige, contorni a inchiostro, acquerello tenue) è
  definito in `lib/prompts.js` nella costante `STYLE_DESCRIPTION` — modificalo
  liberamente per ottenere un'estetica diversa. Il suo gemello fotografico,
  usato quando la catena parte da una foto tenuta così com'è, è
  `PHOTO_STYLE_DESCRIPTION`.

## Struttura del progetto

```
server.js                → server Express + orchestrazione, tutto in memoria
lib/store.js             → deposito in RAM degli asset, con eviction LRU
lib/ids.js               → id content-addressed di pagine, foto e clip
lib/modes.js             → le quattro modalità di partenza
lib/prompts.js           → stili e prompt (illustrato e fotografico)
lib/photo.js             → validazione e normalizzazione delle foto
lib/veo.js               → client dell'API Veo (avvio, polling, download)
lib/frames.js            → padding dei fotogrammi a 16:9
lib/tour.js              → id delle clip, validazione della catena, job
test/                    → test di lib/ (node --test)
index.html               → entry point Vite
src/                     → client React + TypeScript
  main.tsx               → entry point React, monta <App />
  App.tsx                → componente radice, tiene lo stato del libro
  types.ts               → tipi condivisi (pagine, tour, richieste API)
  api/client.ts          → chiamate tipizzate agli endpoint
  lib/resizeImage.ts     → resize della foto lato browser (max 1600 px)
  state/                 → bookReducer, tourReducer, useTour
  components/            → guscio Workbench, rail, canvas, barra, player, modale
  *.test.ts(x)           → test del client (Vitest), accanto a state/ e components/
  styles/tokens.css      → sistema di token (colore, tipografia, spazio, motion)
  styles/global.css      → stili di base e le primitive di motion condivise
dist/                    → bundle prodotto da `npm run build`
```
