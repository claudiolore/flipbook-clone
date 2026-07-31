const state = {
  pages: [], // ordered array of {id, imageUrl, parentId, parentClick, initialQuery}
  currentIndex: -1,
  loading: false,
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
};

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
  els.generateBtn.disabled = isLoading;
  els.input.disabled = isLoading;
  els.pageImage.style.pointerEvents = isLoading ? "none" : "auto";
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
    } else {
      els.canvasArea.style.removeProperty("--page-ar");
    }
  } else {
    els.emptyState.hidden = false;
    els.pageImage.hidden = true;
    els.canvasArea.style.removeProperty("--page-ar");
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
  if (!query) return;
  clearError();
  setLoading(true, "Sto disegnando la prima pagina…");
  try {
    const page = await requestPage({ query });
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
  clearError();
  render();
});

render();
