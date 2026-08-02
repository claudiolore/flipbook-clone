import { useEffect, useReducer, useState } from "react";
import { ApiError, createPage } from "./api/client";
import { PhotoInputError, fileToPhotoDraft } from "./lib/resizeImage";
import { bookReducer, canStartTour, initialBookState } from "./state/bookReducer";
import { AppShell } from "./components/AppShell";
import { Canvas } from "./components/Canvas";
import { ChainRail } from "./components/ChainRail";
import { CommandBar } from "./components/CommandBar";
import { EmptyState } from "./components/EmptyState";
import { ErrorBanner } from "./components/ErrorBanner";
import { PhotoChip } from "./components/PhotoChip";
import { TopBar } from "./components/TopBar";

const DEFAULT_PLACEHOLDER = "Digita un tema, es. “l'antica Roma”…";
const PHOTO_PLACEHOLDER = "cosa vuoi sapere di questa foto? (opzionale)";

export function App() {
  const [state, dispatch] = useReducer(bookReducer, initialBookState);
  const [query, setQuery] = useState("");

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
    <AppShell
      top={
        <TopBar
          current={state.currentIndex + 1}
          total={state.pages.length}
          tourEnabled={canStartTour(state)}
          resetEnabled={state.pages.length > 0 && !busy}
          onTour={() => undefined}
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
