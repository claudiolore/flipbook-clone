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
  definito in `server.js` nella costante `STYLE_DESCRIPTION` — modificalo
  liberamente per ottenere un'estetica diversa.

## Struttura del progetto

```
server.js          → server Express + logica di generazione/caching
public/index.html   → pagina
public/style.css     → stile carta/beige
public/app.js         → logica client (click, cronologia, miniature)
public/generated/      → immagini generate (cache su disco)
pages.json               → metadati delle pagine generate
```
