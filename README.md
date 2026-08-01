# Infinite Book — clone di flipbook.page

Un "browser visivo infinito": digiti un tema, l'AI (Gemini / Nano Banana) genera
una pagina illustrata in stile carta beige/acquerello. Clicchi su un punto
dell'immagine e l'AI genera la pagina successiva, "scavando" dentro quel punto
— all'infinito.

## Come funziona

- Ogni pagina è un'immagine generata da Gemini (modello Nano Banana).
- Quando clicchi, il server disegna un piccolo cerchio rosso nel punto esatto
  del click sull'immagine precedente e la manda a Gemini come riferimento,
  chiedendogli di "scavare" in quel punto mantenendo lo stesso stile.
- Le immagini generate vengono salvate su disco (`public/generated/`) e
  riusate se richiedi di nuovo lo stesso argomento o lo stesso punto — così
  non paghi due volte la stessa generazione.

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
dell'invio, e depositate in `public/uploads/`. La cartella viene **svuotata a
ogni avvio del server**: le pagine già generate non ne risentono, perché la
pagina in modalità "così com'è" viene copiata in `public/generated/` e le
pagine figlie leggono da lì.

## Video del percorso

Il bottone `🎬 Video` trasforma la catena di pagine che hai visitato in un
filmato: ogni passaggio padre → figlio diventa una clip generata da **Veo 3.1**,
che riceve la pagina di partenza come primo fotogramma e quella di arrivo come
ultimo. Il risultato è uno zoom animato dentro il punto che avevi cliccato.

- Le clip si guardano una dopo l'altra dentro il player, a 2× di default
  (slider 1×–4×). Sempre mute.
- Le pagine con proporzioni diverse da 16:9 vengono incorniciate su fondo
  beige, mai tagliate.
- Le clip finiscono in `public/clips/` e vengono riusate: rifare lo stesso
  video non costa nulla.
- **Veo non ha piano gratuito.** Serve una chiave con la fatturazione attiva.
  Col modello di default (`veo-3.1-lite-generate-preview`, 720p, 4 s) una
  transizione costa circa $0.20, e prima di generare ti viene chiesta conferma
  con la stima totale. Il modello si cambia in `.env` con `VEO_MODEL`.

## Requisiti

- Node.js 18 o superiore
- Una chiave API Gemini gratuita: https://aistudio.google.com/apikey

## Installazione

```bash
npm install
cp .env.example .env
# apri .env e incolla la tua GEMINI_API_KEY
npm start
```

Poi apri http://localhost:3000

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
- I test unitari coprono `lib/` e non chiamano l'API: `npm test`.
- Le foto accettate sono PNG, JPEG e WebP, fino a 6 MB.

## Struttura del progetto

```
server.js                → server Express + orchestrazione e caching
lib/ids.js               → id content-addressed di pagine e foto
lib/modes.js             → le quattro modalità di partenza
lib/prompts.js           → stili e prompt (illustrato e fotografico)
lib/photo.js             → validazione, normalizzazione e salvataggio delle foto
lib/veo.js               → client dell'API Veo (avvio, polling, download)
lib/frames.js            → padding dei fotogrammi a 16:9
lib/tour.js              → id delle clip, validazione della catena, job
test/                    → test unitari (node --test)
public/index.html        → pagina
public/style.css         → stile carta/beige
public/app.js            → logica client (upload, click, cronologia, miniature)
public/generated/        → immagini generate (cache su disco)
public/uploads/          → foto caricate, svuotata a ogni avvio
public/clips/            → clip video generate (cache su disco)
pages.json               → metadati delle pagine generate
```
