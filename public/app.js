const state = {
  pages: [], // ordered array of {id, imageUrl, parentId, parentClick, initialQuery, style, width, height}
  currentIndex: -1,
  loading: false,
  photo: null, // {dataBase64, mimeType, name, previewUrl}
};

const els = {
  form: document.getElementById("topicForm"),
  input: document.getElementById("topicInput"),
  generateBtn: document.getElementById("generateBtn"),
  backBtn: document.getElementById("backBtn"),
  resetBtn: document.getElementById("resetBtn"),
  pageCounter: document.getElementById("pageCounter"),
  canvasArea: document.getElementById("canvasArea"),
  emptyState: document.getElementById("emptyState"),
  pageImage: document.getElementById("pageImage"),
  loadingOverlay: document.getElementById("loadingOverlay"),
  loadingText: document.getElementById("loadingText"),
  errorBanner: document.getElementById("errorBanner"),
  thumbStrip: document.getElementById("thumbStrip"),
  photoInput: document.getElementById("photoInput"),
  photoChip: document.getElementById("photoChip"),
  photoThumb: document.getElementById("photoThumb"),
  photoName: document.getElementById("photoName"),
  photoRemove: document.getElementById("photoRemove"),
  photoAsIsInput: document.getElementById("photoAsIsInput"),
};

const MAX_EDGE = 1600;
const ALLOWED_TYPES = ["image/png", "image/jpeg", "image/webp"];
const DEFAULT_PLACEHOLDER = "Digita un tema, es. “l'antica Roma”…";

function showError(msg) {
  els.errorBanner.textContent = msg;
  els.errorBanner.hidden = false;
}
function clearError() {
  els.errorBanner.hidden = true;
  els.errorBanner.textContent = "";
}

function setLoading(isLoading, text) {
  state.loading = isLoading;
  els.loadingOverlay.hidden = !isLoading;
  if (text) els.loadingText.textContent = text;
  els.input.disabled = isLoading;
  els.photoInput.disabled = isLoading;
  els.pageImage.style.pointerEvents = isLoading ? "none" : "auto";
  updateSubmitState();
}

function updateSubmitState() {
  const ready = !!state.photo || els.input.value.trim().length > 0;
  els.generateBtn.disabled = state.loading || !ready;
}

// Ridimensiona la foto nel browser: evita di spedire 12 MB quando bastano 300 KB.
async function fileToResizedBase64(file) {
  // imageOrientation "from-image" applica l'orientamento EXIF delle foto da telefono
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d").drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
  return { dataBase64: dataUrl.split(",")[1], mimeType: "image/jpeg", previewUrl: dataUrl };
}

function renderPhotoChip() {
  if (state.photo) {
    els.photoChip.hidden = false;
    els.photoThumb.src = state.photo.previewUrl;
    els.photoName.textContent = state.photo.name;
    els.input.placeholder = "cosa vuoi sapere di questa foto? (opzionale)";
  } else {
    els.photoChip.hidden = true;
    els.photoThumb.removeAttribute("src");
    els.photoName.textContent = "";
    els.photoAsIsInput.checked = false;
    els.input.placeholder = DEFAULT_PLACEHOLDER;
  }
  updateSubmitState();
}

async function acceptPhotoFile(file) {
  if (!file) return;
  if (!ALLOWED_TYPES.includes(file.type)) {
    showError("Formato non supportato: usa PNG, JPEG o WebP.");
    return;
  }
  clearError();
  try {
    const resized = await fileToResizedBase64(file);
    // un'immagine incollata dagli appunti non ha nome file
    state.photo = { ...resized, name: file.name || "immagine incollata" };
    renderPhotoChip();
  } catch {
    showError("Non riesco a leggere questa immagine. Provane un'altra.");
  }
}

function clearPhoto() {
  state.photo = null;
  els.photoInput.value = "";
  renderPhotoChip();
}

function render() {
  const page = state.pages[state.currentIndex];
  els.pageCounter.textContent = `${state.currentIndex + 1} / ${state.pages.length}`;
  els.backBtn.disabled = state.currentIndex <= 0 || state.loading;
  els.resetBtn.disabled = state.pages.length === 0 || state.loading;

  if (page) {
    els.emptyState.hidden = true;
    els.pageImage.hidden = false;
    els.pageImage.src = page.imageUrl + `?t=${page.id}`;
    if (page.width && page.height) {
      els.canvasArea.style.setProperty("--page-ar", `${page.width} / ${page.height}`);
      els.canvasArea.style.setProperty("--page-ar-num", (page.width / page.height).toFixed(4));
    } else {
      els.canvasArea.style.removeProperty("--page-ar");
      els.canvasArea.style.removeProperty("--page-ar-num");
    }
  } else {
    els.emptyState.hidden = false;
    els.pageImage.hidden = true;
    els.canvasArea.style.removeProperty("--page-ar");
    els.canvasArea.style.removeProperty("--page-ar-num");
  }

  // thumbnails
  if (state.pages.length === 0) {
    els.thumbStrip.hidden = true;
    els.thumbStrip.innerHTML = "";
  } else {
    els.thumbStrip.hidden = false;
    els.thumbStrip.innerHTML = "";
    state.pages.forEach((p, i) => {
      const div = document.createElement("div");
      div.className = "thumb" + (i === state.currentIndex ? " active" : "");
      const img = document.createElement("img");
      img.src = p.imageUrl;
      img.alt = `pagina ${i + 1}`;
      div.appendChild(img);
      div.addEventListener("click", () => {
        if (state.loading) return;
        state.currentIndex = i;
        render();
      });
      els.thumbStrip.appendChild(div);
    });
  }
}

async function requestPage(body) {
  const res = await fetch("/api/page", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Errore ${res.status}`);
  }
  return data.page;
}

els.form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.loading) return;
  const query = els.input.value.trim();
  if (!query && !state.photo) return;
  clearError();
  setLoading(true, "Sto disegnando la prima pagina…");
  try {
    const body = {};
    if (query) body.query = query;
    if (state.photo) {
      body.photo = { dataBase64: state.photo.dataBase64, mimeType: state.photo.mimeType };
      body.photoAsIs = els.photoAsIsInput.checked;
    }
    const page = await requestPage(body);
    // starting a new topic truncates history
    state.pages = [page];
    state.currentIndex = 0;
    render();
  } catch (err) {
    showError("Generazione fallita: " + err.message + ". Prova a rigenerare o cambia argomento.");
  } finally {
    setLoading(false);
  }
});

els.pageImage.addEventListener("click", async (e) => {
  if (state.loading) return;
  const rect = els.pageImage.getBoundingClientRect();
  const x = (e.clientX - rect.left) / rect.width;
  const y = (e.clientY - rect.top) / rect.height;

  // ripple effect
  const ripple = document.createElement("div");
  ripple.className = "ripple";
  ripple.style.left = `${e.clientX - rect.left}px`;
  ripple.style.top = `${e.clientY - rect.top}px`;
  els.canvasArea.appendChild(ripple);
  setTimeout(() => ripple.remove(), 650);

  const parent = state.pages[state.currentIndex];
  clearError();
  setLoading(true, "Sto scavando più a fondo…");
  try {
    const page = await requestPage({ parentId: parent.id, parentClick: { x, y } });
    // truncate any forward history, then append
    state.pages = state.pages.slice(0, state.currentIndex + 1);
    state.pages.push(page);
    state.currentIndex = state.pages.length - 1;
    render();
  } catch (err) {
    showError("Generazione fallita: " + err.message + ". Prova a cliccare altrove.");
  } finally {
    setLoading(false);
  }
});

els.backBtn.addEventListener("click", () => {
  if (state.currentIndex > 0) {
    state.currentIndex -= 1;
    render();
  }
});

els.resetBtn.addEventListener("click", () => {
  state.pages = [];
  state.currentIndex = -1;
  els.input.value = "";
  clearPhoto();
  clearError();
  render();
});

els.photoInput.addEventListener("change", (e) => acceptPhotoFile(e.target.files?.[0]));

// Incolla un'immagine da appunti. Se ciò che si incolla è testo, lasciamo
// che finisca nel campo di ricerca come al solito.
document.addEventListener("paste", (e) => {
  if (state.loading) return;
  const item = [...(e.clipboardData?.items || [])].find((i) => i.type.startsWith("image/"));
  if (!item) return;
  e.preventDefault();
  acceptPhotoFile(item.getAsFile());
});
els.photoRemove.addEventListener("click", clearPhoto);
els.input.addEventListener("input", updateSubmitState);

for (const target of [els.form, els.canvasArea]) {
  target.addEventListener("dragover", (e) => {
    e.preventDefault();
    target.classList.add("drop-active");
  });
  target.addEventListener("dragleave", () => target.classList.remove("drop-active"));
  target.addEventListener("drop", (e) => {
    e.preventDefault();
    target.classList.remove("drop-active");
    acceptPhotoFile(e.dataTransfer?.files?.[0]);
  });
}

renderPhotoChip();
render();
