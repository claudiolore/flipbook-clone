# Foto come punto di partenza — design

Data: 2026-07-31

## Obiettivo

Oggi il flipbook parte solo da testo. Aggiungere la possibilità di partire da una
foto caricata dall'utente, come fa flipbook.page, mantenendo intatto il flusso
testuale esistente.

## Le quattro modalità

La modalità è derivata dall'input, non dichiarata dal client.

| mode | input | pipeline pagina 1 | `style` | aspect pagina 1 |
|---|---|---|---|---|
| `text` | testo | invariata (`firstPagePrompt`) | illustration | 16:9 |
| `photo-subject` | foto | foto come reference → illustrazione beige | illustration | 16:9 |
| `photo-guided` | foto + testo | idem, soggetto guidato dal testo | illustration | 16:9 |
| `photo-as-is` | foto + flag `photoAsIs` | nessuna chiamata Gemini: la foto ridimensionata *è* la pagina 1 | photo | nativo della foto |

Dalla pagina 2 in poi tutte le modalità producono 16:9.

`photo-as-is` non consuma quota per la pagina 1; il primo costo arriva al primo click.

## Trasporto

Resta `POST /api/page` in JSON — nessuna dipendenza nuova (no multer). Il client
ridimensiona la foto con `<canvas>` prima dell'invio: lato lungo max 1600 px,
JPEG qualità 0.85, tipicamente sotto i 400 KB. Il body limit di Express passa da
`1mb` a `12mb`: il limite reale sulla foto è 6 MB di dati binari, che in base64
diventano circa 8 MB, più il resto del JSON.

```
POST /api/page
// prima pagina
{ query?: string, photo?: { dataBase64, mimeType }, photoAsIs?: boolean }
// pagina figlia (invariato)
{ parentId, parentClick: { x, y } }
```

Almeno uno tra `query` e `photo` deve essere presente, altrimenti 400.

### Validazione della foto

- `mimeType` in `image/png`, `image/jpeg`, `image/webp`
- buffer decodificato ≤ 6 MB
- `sharp().metadata()` deve decodificare il buffer: un payload che non è
  un'immagine viene rifiutato con 400 prima di raggiungere Gemini

## Identità e caching

L'invariante attuale resta: stesso input → stesso file su disco, nessuna
generazione pagata due volte.

```js
photoHash   = sha256(bufferNormalizzato).slice(0, 24)
firstPageId = hash("first" + VERSION + mode + "|" + photoHash + "|" + normalize(query))
childPageId = invariato   // dipende solo da parentId + x, y
```

`VERSION` passa da `"v2"` a `"v3"`: i prompt cambiano, la cache vecchia va
invalidata di proposito.

## Storage

- `public/uploads/<photoHash>.png` — la foto normalizzata da sharp. Necessaria
  perché `photo-as-is` la usa come pagina 1 e i figli la rileggono come reference.
- `public/generated/` — invariata, le pagine generate.

## Metadati (`pages.json`)

Tre campi nuovi, tutti opzionali, retrocompatibili:

```js
{
  parentId, parentClick, initialQuery,
  style: "illustration" | "photo",   // assente ⇒ "illustration"
  sourcePhoto: "<photoHash>" | null,
  width: number, height: number      // dimensioni della pagina, per il layout
}
```

### Propagazione dello stile

Il figlio non riceve lo stile dal client — non è affidabile. Il server legge
`pagesMeta[parentId].style ?? "illustration"` e sceglie il prompt di conseguenza.
Lo stile si eredita lungo tutta la catena: chi scava in una foto resta in
fotorealismo per sempre.

## Prompt

`STYLE_DESCRIPTION` resta la singola fonte di verità per l'estetica illustrata.

### `photoPagePrompt(query)`
Modi `photo-subject` e `photo-guided`. Reference = la foto caricata.

> Converti la fotografia fornita in un'illustrazione full-bleed 16:9 nello stile
> descritto. Riconosci il soggetto della foto e spiegalo visivamente (sezione,
> vista esplosa, anatomia, meccanismo — quello che si adatta al soggetto).
> Stampa un titolo serif in alto al centro. Non copiare la foto pixel per pixel:
> reinterpretala nello stile.

Con `query` presente si aggiunge: *"Il lettore ha chiesto: «{query}». Inquadra il
soggetto della foto attraverso quella richiesta."* Senza `query`, il modello
ricava il titolo da sé.

### `PHOTO_STYLE_DESCRIPTION`
Il gemello fotografico di `STYLE_DESCRIPTION`, per la catena `style: "photo"`.

> Fotografia realistica. Coerente con l'immagine di riferimento: stessa
> illuminazione, stessa temperatura colore, stessa profondità di campo, stessa
> grana. Nessun rendering 3D, nessuna illustrazione, nessun testo sovrapposto,
> nessun watermark, nessun bordo o cornice.

### `childPhotoPrompt()`
Click su una pagina `style: "photo"`. Riusa `compositeMarker` esistente per il
cerchio rosso.

> L'immagine fornita è una fotografia; un cerchio rosso marca il punto indicato
> dal lettore. Produci la fotografia successiva: un macro/close-up plausibile di
> ciò che il cerchio indica, come se ci si avvicinasse fisicamente. Ricomponi
> l'inquadratura in 16:9 attorno a quel punto. Mantieni continuità fotografica
> con il riferimento. Non includere il cerchio rosso nell'output.

### `childPagePrompt()`
Invariato, per la catena illustrata. Il dispatch è una riga:
`style === "photo" ? childPhotoPrompt() : childPagePrompt()`.

**Limite noto e accettato:** in `photo-as-is` la pagina 1 è la foto reale, quindi
il primo figlio è un'immagine generata che *imita* quella foto — somiglianza alta
ma non perfetta. È intrinseco alla generazione, non un difetto da correggere.

## Client

### Form

- Bottone 📎 = label di un `<input type="file" hidden>`
- Con una foto caricata, il placeholder dell'input testo diventa
  *"cosa vuoi sapere di questa foto? (opzionale)"*
- Sotto la form: chip con miniatura, nome file, "✕" per rimuovere, e la
  checkbox *"usa la foto così com'è come prima pagina"*
- Drag & drop sulla form e sull'area centrale, con evidenziazione al `dragover`
- Submit abilitato se c'è testo **oppure** una foto
- `Ricomincia` pulisce anche la foto

Fuori scope: incollare da clipboard.

### Aspect ratio variabile

Oggi `.canvas-area` ha `aspect-ratio: 16 / 9` fisso e `#pageImage` ha
`object-fit: cover`. Con una foto verticale l'immagine verrebbe tagliata **e le
coordinate del click risulterebbero sbagliate**, perché il click è calcolato sul
rect dell'`<img>` e non sul contenuto visibile.

Correzione:

- CSS: `aspect-ratio: var(--page-ar, 16 / 9)` e `object-fit: contain`
- JS: `render()` imposta `--page-ar` da `page.width / page.height`

Con l'aspect ratio corretto, rect dell'elemento e contenuto coincidono e il click
resta esatto al pixel. Le pagine testuali non cambiano comportamento.

## Struttura dei file

`server.js` è a 271 righe e questa feature ne aggiungerebbe circa 150 di prompt e
validazione. Estrarre tre moduli puri, che è anche ciò che rende la logica
testabile senza chiamare Gemini:

```
lib/prompts.js  → STYLE_DESCRIPTION, PHOTO_STYLE_DESCRIPTION, le 4 funzioni prompt
lib/ids.js      → normalize, hash, firstPageId, childPageId, photoHash
lib/photo.js    → decodeAndValidate, resize, salvataggio in public/uploads
server.js       → Express, routing, orchestrazione, cache su disco
```

Ogni modulo ha una responsabilità sola e nessuna dipendenza dagli altri.
`lib/photo.js` è l'unico che tocca sharp e il filesystem.

## Gestione degli errori

| caso | comportamento |
|---|---|
| file non immagine scelto nel picker | errore client-side, nessun upload |
| mime non ammesso o buffer non decodificabile | 400, banner esistente |
| buffer oltre 6 MB | 400 con messaggio esplicito |
| né testo né foto | 400 |
| generazione Gemini fallita | 500, banner esistente, nessun retry automatico |
| pagina padre assente su disco | 404, invariato |
| metadati padre senza `style` | default `"illustration"` |

## Verifica

Il progetto non ha test né framework. Aggiungere `node:test` (built-in, zero
dipendenze) su `lib/`, la parte con logica vera e senza I/O di rete:

- `ids`: determinismo degli id; modalità diverse sullo stesso input producono id diversi
- `photo`: rifiuta un buffer non-immagine; rifiuta mime non ammessi; rispetta il
  limite di dimensione; il resize non supera 1600 px sul lato lungo
- `prompts`: la catena `style: "photo"` seleziona `childPhotoPrompt`, quella
  illustrata seleziona `childPagePrompt`

I quattro percorsi end-to-end (testo; foto; foto + testo; foto così com'è + click)
restano verifica manuale con una chiave Gemini reale — le chiamate al modello non
si testano automaticamente.

## Fuori scope

- Incollare immagini da clipboard
- Cancellazione o scadenza delle foto caricate in `public/uploads/`
- Autenticazione o quote per utente
- Aspect ratio nativo per i modi `photo-subject` / `photo-guided` (la loro pagina
  1 è generata, quindi nasce 16:9)
