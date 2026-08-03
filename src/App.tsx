import { useEffect, useReducer, useRef, useState } from "react";
import { ApiError, createPage, fetchVideoConfig } from "./api/client";
import { PhotoInputError, fileToPhotoDraft } from "./lib/resizeImage";
import { bookReducer, canStartTour, chainUpTo, initialBookState } from "./state/bookReducer";
import { useTour } from "./state/useTour";
import { AppShell } from "./components/AppShell";
import { Canvas } from "./components/Canvas";
import { ChainRail } from "./components/ChainRail";
import { CommandBar } from "./components/CommandBar";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { EmptyState } from "./components/EmptyState";
import { ErrorBanner } from "./components/ErrorBanner";
import { PhotoChip } from "./components/PhotoChip";
import { TopBar } from "./components/TopBar";
import { TourOverlay } from "./components/TourOverlay";
import type { VideoConfig } from "./types";

/** Tour in attesa di conferma: gli id sono già congelati alla catena mostrata. */
interface PendingTour {
  pageIds: string[];
  rigaPrezzo: string;
}

const DEFAULT_PLACEHOLDER = "Digita un tema, es. “l'antica Roma”…";
const PHOTO_PLACEHOLDER = "cosa vuoi sapere di questa foto? (opzionale)";

export function App() {
  const [state, dispatch] = useReducer(bookReducer, initialBookState);
  const [query, setQuery] = useState("");
  const tour = useTour();
  const [tourStarting, setTourStarting] = useState(false);
  const [pendingTour, setPendingTour] = useState<PendingTour | null>(null);
  const videoConfig = useRef<VideoConfig | null>(null);

  const page = state.pages[state.currentIndex];
  const busy = state.loading !== null;
  const canSubmit = !busy && (query.trim().length > 0 || state.photo !== null);

  async function acceptPhoto(file: File) {
    try {
      const photo = await fileToPhotoDraft(file);
      dispatch({ type: "photo-selected", photo });
    } catch (error) {
      const message =
        error instanceof PhotoInputError
          ? error.message
          : "Non riesco a leggere questa immagine. Provane un'altra.";
      dispatch({ type: "generation-failed", message });
    }
  }

  async function generateFirst() {
    const trimmed = query.trim();
    dispatch({ type: "generation-started", message: "Sto disegnando la prima pagina…" });
    try {
      const created = await createPage({
        ...(trimmed ? { query: trimmed } : {}),
        ...(state.photo
          ? {
              photo: { dataBase64: state.photo.dataBase64, mimeType: state.photo.mimeType },
              photoAsIs: state.photoAsIs,
            }
          : {}),
      });
      dispatch({ type: "first-page-loaded", page: created });
      // svuota il campo solo in caso di successo: altrimenti un Invio
      // rimasto lì per sbaglio rigenererebbe la stessa pagina, cancellando
      // la catena scavata finora e spendendo un'altra chiamata a pagamento
      setQuery("");
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Prova a rigenerare o cambia argomento.") });
    }
  }

  async function dig(point: { x: number; y: number }) {
    if (!page) return;
    dispatch({ type: "generation-started", message: "Sto scavando più a fondo…" });
    try {
      const created = await createPage({ parentId: page.id, parentClick: point });
      dispatch({ type: "child-page-loaded", page: created });
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Prova a cliccare altrove.") });
    }
  }

  async function startTourFlow() {
    const pageIds = chainUpTo(state);
    if (pageIds.length < 2 || tourStarting) return;

    // doppio click qui manderebbe due POST, cioè due addebiti
    setTourStarting(true);
    try {
      videoConfig.current ??= await fetchVideoConfig();
      const cfg = videoConfig.current;
      const transizioni = pageIds.length - 1;
      const paroleTransizioni = transizioni === 1 ? "transizione" : "transizioni";
      const rigaPrezzo =
        cfg.costPerSecondUsd == null
          ? `Prezzo sconosciuto: il modello "${cfg.model}" non è nel listino.`
          : `${transizioni} ${paroleTransizioni} × ${cfg.durationSeconds}s ≈ $${(
              transizioni * cfg.durationSeconds * cfg.costPerSecondUsd
            ).toFixed(2)}`;
      // la conferma vive nella modale: tourStarting resta acceso finché non
      // risponde, così il bottone Video non manda un secondo POST nel frattempo
      setPendingTour({ pageIds, rigaPrezzo });
    } catch (error) {
      tourFailed(error);
      setTourStarting(false);
    }
  }

  async function confirmTour() {
    if (!pendingTour) return;
    const { pageIds } = pendingTour;
    setPendingTour(null);
    try {
      await tour.start(pageIds);
    } catch (error) {
      tourFailed(error);
    } finally {
      setTourStarting(false);
    }
  }

  function cancelTour() {
    setPendingTour(null);
    setTourStarting(false);
  }

  function tourFailed(error: unknown) {
    const detail = error instanceof Error ? error.message : "errore sconosciuto";
    dispatch({ type: "generation-failed", message: `Video non avviato: ${detail}` });
  }

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (state.loading) return;
      const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      if (!item) return;
      // incollare del testo continua a finire nel campo di ricerca come al solito
      event.preventDefault();
      const file = item.getAsFile();
      if (file) void acceptPhoto(file);
    }
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  });

  return (
    <>
      <AppShell
        top={
          <TopBar
            current={state.currentIndex + 1}
            total={state.pages.length}
            tourEnabled={canStartTour(state) && !tourStarting}
            resetEnabled={state.pages.length > 0 && !busy}
            onTour={startTourFlow}
            onReset={() => {
              dispatch({ type: "reset" });
              setQuery("");
            }}
          />
        }
        rail={
          state.pages.length > 0 ? (
            <ChainRail
              pages={state.pages}
              currentIndex={state.currentIndex}
              disabled={busy}
              onSelect={(index) => dispatch({ type: "navigate", index })}
            />
          ) : null
        }
        canvas={
          <Canvas
            page={page}
            loading={state.loading}
            empty={<EmptyState onSeedPicked={setQuery} />}
            onDig={dig}
            onPhotoDropped={acceptPhoto}
          />
        }
        banner={<ErrorBanner message={state.error} onDismiss={() => dispatch({ type: "error-dismissed" })} />}
        bar={
          <CommandBar
            value={query}
            placeholder={state.photo ? PHOTO_PLACEHOLDER : DEFAULT_PLACEHOLDER}
            disabled={busy}
            canSubmit={canSubmit}
            chip={
              <PhotoChip
                photo={state.photo}
                asIs={state.photoAsIs}
                onRemove={() => dispatch({ type: "photo-cleared" })}
                onAsIsChange={(value) => dispatch({ type: "photo-as-is-toggled", value })}
              />
            }
            onChange={setQuery}
            onSubmit={generateFirst}
            onPhotoPicked={acceptPhoto}
          />
        }
      />
      {pendingTour ? (
        <ConfirmDialog
          title="Genero il video?"
          message={pendingTour.rigaPrezzo}
          hint="Le clip già generate non si pagano di nuovo."
          // non "Genera" secco: il bottone della barra si chiama già così
          confirmLabel="Genera il video"
          onConfirm={confirmTour}
          onCancel={cancelTour}
        />
      ) : null}
      {tour.open ? (
        <TourOverlay
          state={tour.state}
          onClose={tour.close}
          onClipEnded={tour.clipEnded}
          onClipBroken={tour.clipBroken}
          onSpeedChange={tour.setSpeed}
        />
      ) : null}
    </>
  );
}

function failureMessage(error: unknown, hint: string): string {
  if (error instanceof ApiError && error.status === 410) {
    // il messaggio del server è già completo e dice già cosa fare: non ripeterlo
    return error.message;
  }
  const rawDetail = error instanceof Error ? error.message : "errore sconosciuto";
  // niente punto finale doppio quando il messaggio d'errore ne ha già uno
  const detail = rawDetail.endsWith(".") ? rawDetail.slice(0, -1) : rawDetail;
  return `Generazione fallita: ${detail}. ${hint}`;
}
