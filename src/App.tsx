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

/** Tour waiting for confirmation: the ids are already frozen to the shown chain. */
interface PendingTour {
  pageIds: string[];
  priceLine: string;
}

const DEFAULT_PLACEHOLDER = "Type a topic, e.g. “ancient Rome”…";
const PHOTO_PLACEHOLDER = "what do you want to know about this photo? (optional)";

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
          : "I cannot read this image. Try another one.";
      dispatch({ type: "generation-failed", message });
    }
  }

  async function generateFirst() {
    const trimmed = query.trim();
    dispatch({ type: "generation-started", message: "Drawing the first page…" });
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
      // clear the field only on success: otherwise an Enter left there by
      // mistake would regenerate the same page, wiping the chain dug so far
      // and spending another paid call
      setQuery("");
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Try regenerating or change the topic.") });
    }
  }

  async function dig(point: { x: number; y: number }) {
    if (!page) return;
    dispatch({ type: "generation-started", message: "Digging deeper…" });
    try {
      const created = await createPage({ parentId: page.id, parentClick: point });
      dispatch({ type: "child-page-loaded", page: created });
    } catch (error) {
      dispatch({ type: "generation-failed", message: failureMessage(error, "Try clicking somewhere else.") });
    }
  }

  async function startTourFlow() {
    const pageIds = chainUpTo(state);
    if (pageIds.length < 2 || tourStarting) return;

    // a double click here would send two POSTs, meaning two charges
    setTourStarting(true);
    try {
      videoConfig.current ??= await fetchVideoConfig();
      const cfg = videoConfig.current;
      const transitions = pageIds.length - 1;
      const transitionWord = transitions === 1 ? "transition" : "transitions";
      const priceLine =
        cfg.costPerSecondUsd == null
          ? `Unknown price: the model "${cfg.model}" is not in the price list.`
          : `${transitions} ${transitionWord} × ${cfg.durationSeconds}s ≈ $${(
              transitions * cfg.durationSeconds * cfg.costPerSecondUsd
            ).toFixed(2)}`;
      // the confirmation lives in the dialog: tourStarting stays on until the
      // user answers, so the Video button cannot send a second POST meanwhile
      setPendingTour({ pageIds, priceLine });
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
    const detail = error instanceof Error ? error.message : "unknown error";
    dispatch({ type: "generation-failed", message: `Video not started: ${detail}` });
  }

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      if (state.loading) return;
      const item = [...(event.clipboardData?.items ?? [])].find((i) => i.type.startsWith("image/"));
      if (!item) return;
      // pasting text keeps landing in the search field as usual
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
          title="Generate the video?"
          message={pendingTour.priceLine}
          hint="Clips already generated are not paid for again."
          // not a bare "Generate": the bar button is already called that
          confirmLabel="Generate the video"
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
    // the server message is already complete and already says what to do: do not repeat it
    return error.message;
  }
  const rawDetail = error instanceof Error ? error.message : "unknown error";
  // no double full stop when the error message already ends with one
  const detail = rawDetail.endsWith(".") ? rawDetail.slice(0, -1) : rawDetail;
  return `Generation failed: ${detail}. ${hint}`;
}
