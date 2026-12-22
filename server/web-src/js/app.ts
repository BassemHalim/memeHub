// MemeHub browser application module.
// TypeScript source; emitted to internal/web/static/js/app.js by `make web-js`
// (or `deno task build:web`). No framework or runtime dependencies.

const MAX_FILE_SIZE = 3 * 1024 * 1024;
const PADDING = 10;
const SVG_NS = "http://www.w3.org/2000/svg";

const DEFAULT_TAG_OPTIONS = [
  { label: "فيلم", value: "فيلم" },
  { label: "مسلسل", value: "مسلسل" },
  { label: "مسرحية", value: "مسرحية" },
  { label: "تمبلت", value: "تمبلت" },
];

/* --------------------------------------------------------------------------
 * Configuration and translations
 * -------------------------------------------------------------------------- */

function defaultConfig() {
  let path = "/";
  let origin = "";
  try {
    path = window.location.pathname;
    origin = window.location.origin || "";
  } catch (_) {
    path = "/";
  }
  return {
    messages: {},
    path,
    publicBaseURL: origin,
    mediaBaseURL: "",
  };
}

function loadConfig() {
  const fallback = defaultConfig();
  const el = document.getElementById("app-config");
  if (!el) return fallback;
  try {
    const raw = (el.textContent || "").trim();
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return fallback;
    }
    return {
      ...fallback,
      ...parsed,
      messages:
        parsed.messages &&
        typeof parsed.messages === "object" &&
        !Array.isArray(parsed.messages)
          ? parsed.messages
          : {},
    };
  } catch (err) {
    console.warn("Failed to read app-config", err);
    return fallback;
  }
}

const CONFIG = loadConfig();
const PUBLIC_BASE_URL = String(CONFIG.publicBaseURL || "")
  .trim()
  .replace(/\/+$/, "");
const MEDIA_BASE_URL = String(CONFIG.mediaBaseURL || "")
  .trim()
  .replace(/\/+$/, "");

function t(ns: string, key: string, fallback?: string) {
  try {
    const messages = CONFIG.messages || {};
    const section = messages[ns];
    if (section && typeof section === "object") {
      const value = section[key];
      if (typeof value === "string") return value;
    }
  } catch (_) {
    // ignore malformed config
  }
  return fallback !== undefined ? fallback : key;
}

/* --------------------------------------------------------------------------
 * Analytics, engagement tracking, scroll helper
 * -------------------------------------------------------------------------- */

function sendEvent(action, params?) {
  try {
    const gtag = (
      window as unknown as {
        gtag?: (...args: unknown[]) => void;
      }
    ).gtag;
    if (typeof gtag === "function") {
      if (params !== undefined) gtag("event", action, params);
      else gtag("event", action);
    }
  } catch (err) {
    console.warn("Failed to send analytics event", action, err);
  }
}

const TRACKING_KEYS = {
  download: "memedb_downloaded_memes",
  share: "memedb_shared_memes",
};

function sessionStorageAvailable() {
  try {
    const testKey = "__storage_test__";
    sessionStorage.setItem(testKey, "test");
    sessionStorage.removeItem(testKey);
    return true;
  } catch (_) {
    return false;
  }
}

function getTrackedMemes(action) {
  if (!sessionStorageAvailable()) return new Set();
  try {
    const stored = sessionStorage.getItem(TRACKING_KEYS[action]);
    if (!stored) return new Set();
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map((item) => String(item)));
  } catch (err) {
    console.warn(`Failed to retrieve tracked memes for ${action}:`, err);
    return new Set();
  }
}

function saveTrackedMemes(action, memeIds) {
  if (!sessionStorageAvailable()) return;
  const key = TRACKING_KEYS[action];
  try {
    sessionStorage.setItem(key, JSON.stringify(Array.from(memeIds)));
  } catch (err) {
    console.warn(`Failed to save tracked memes for ${action}:`, err);
    if (err && err.name === "QuotaExceededError") {
      try {
        sessionStorage.removeItem(key);
        sessionStorage.setItem(key, JSON.stringify(Array.from(memeIds)));
      } catch (retryErr) {
        console.warn(`Retry failed for ${action}:`, retryErr);
      }
    }
  }
}

function isActionTracked(memeId, action) {
  const key = action === "download" ? "download" : "share";
  return getTrackedMemes(key).has(String(memeId));
}

function markActionTracked(memeId, action) {
  const key = action === "download" ? "download" : "share";
  const tracked = getTrackedMemes(key);
  tracked.add(String(memeId));
  saveTrackedMemes(key, tracked);
}

async function trackEngagement(memeId, action) {
  if (!memeId || (action !== "download" && action !== "share")) return;
  const id = String(memeId);
  if (isActionTracked(id, action)) return;
  try {
    const response = await fetch(
      `/api/memes/${encodeURIComponent(id)}/${action}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      }
    );
    if (response.ok) {
      markActionTracked(id, action);
    } else {
      console.warn(
        `Failed to track ${action} for meme ${id}: ${response.status}`
      );
    }
  } catch (err) {
    console.warn(`Error tracking ${action} for meme ${id}:`, err);
  }
}

function trackDownload(id) {
  trackEngagement(id, "download").catch((err) => {
    console.warn("Failed to track download:", err);
  });
}

function trackShare(id) {
  trackEngagement(id, "share").catch((err) => {
    console.warn("Failed to track share:", err);
  });
}

function scrollInputIntoView(el: HTMLElement) {
  if (!el) return;
  try {
    if (typeof navigator === "undefined" || !navigator.maxTouchPoints) return;
  } catch (_) {
    return;
  }
  window.setTimeout(() => {
    try {
      const header = document.querySelector<HTMLElement>("header");
      const headerBottom = header ? header.getBoundingClientRect().bottom : 0;
      const inputTop = el.getBoundingClientRect().top;
      const delta = inputTop - headerBottom - 16;
      if (typeof window.scrollBy === "function") {
        window.scrollBy({ top: delta, behavior: "smooth" });
      }
    } catch (err) {
      console.warn("Failed to scroll input into view", err);
    }
  }, 300);
}

function initScrollInputIntoView() {
  document.addEventListener(
    "focus",
    (event) => {
      const target =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>("[data-scroll-on-focus]")
          : null;
      if (target) scrollInputIntoView(target);
    },
    true
  );
}

/* --------------------------------------------------------------------------
 * Small DOM / dialog helpers
 * -------------------------------------------------------------------------- */

function createEl(tag: string, className = "", text?) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function createSvgIcon({ className, size = 20, paths = [] }) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  if (className) svg.setAttribute("class", className);
  for (const spec of paths) {
    const node = document.createElementNS(
      SVG_NS,
      spec.tag || spec[0] || "path"
    );
    // Support either {tag, attrs} or plain path strings.
    if (typeof spec === "string") {
      node.setAttribute("d", spec);
    } else if (spec.attrs && typeof spec.attrs === "object") {
      for (const [k, v] of Object.entries(spec.attrs)) {
        node.setAttribute(k, String(v));
      }
    } else if (spec.d) {
      node.setAttribute("d", spec.d);
    } else {
      for (const [k, v] of Object.entries(spec)) {
        if (k === "tag") continue;
        node.setAttribute(k, String(v));
      }
    }
    svg.appendChild(node);
  }
  return svg;
}

function createXIcon(className, size = 12) {
  return createSvgIcon({
    className,
    size,
    paths: [
      { d: "M18 6 6 18" },
      { d: "m6 6 12 12" },
    ],
  });
}

function createShareIcon(className, size = 20) {
  return createSvgIcon({
    className,
    size,
    paths: [
      { attrs: { cx: "18", cy: "5", r: "3" } },
      { attrs: { cx: "6", cy: "12", r: "3" } },
      { attrs: { cx: "18", cy: "19", r: "3" } },
      { d: "m8.59 13.51 6.83 3.98" },
      { d: "m15.41 6.51-6.82 3.98" },
    ].map((spec) => {
      if (spec.attrs && spec.attrs.cx) {
        return { tag: "circle", attrs: spec.attrs };
      }
      return spec;
    }),
  });
}

function createClipboardCheckIcon(className, size = 20) {
  return createSvgIcon({
    className,
    size,
    paths: [
      {
        tag: "rect",
        attrs: { width: "8", height: "4", x: "8", y: "2", rx: "1", ry: "1" },
      },
      {
        d: "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
      },
      { d: "m9 14 2 2 4-4" },
    ],
  });
}

function createLoaderIcon(className, size = 20) {
  return createSvgIcon({
    className,
    size,
    paths: [{ d: "M21 12a9 9 0 1 1-6.219-8.56" }],
  });
}

function openDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return false;
  try {
    if (typeof dialog.showModal === "function") {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute("open", "");
    }
    return true;
  } catch (err) {
    console.warn("Failed to open dialog", err);
    try {
      dialog.setAttribute("open", "");
      return true;
    } catch (_) {
      return false;
    }
  }
}

function closeDialog(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  try {
    if (typeof dialog.close === "function") {
      if (dialog.open) dialog.close();
      else if (dialog.hasAttribute("open")) dialog.removeAttribute("open");
    } else {
      dialog.removeAttribute("open");
    }
  } catch (err) {
    console.warn("Failed to close dialog", err);
    dialog.removeAttribute("open");
  }
}

function isBackdropClick(
  dialog: HTMLDialogElement | null,
  event: MouseEvent
) {
  if (!dialog || !event) return false;
  if (event.target !== dialog) return false;
  let rect;
  try {
    rect = dialog.getBoundingClientRect();
  } catch (_) {
    rect = null;
  }
  if (!rect || (rect.width === 0 && rect.height === 0)) return true;
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  );
}

function initBackdropClose(
  dialog: HTMLDialogElement | null,
  closeFn: () => void
) {
  if (!dialog) return;
  dialog.addEventListener("click", (event) => {
    if (isBackdropClick(dialog, event)) {
      if (typeof closeFn === "function") closeFn();
      else closeDialog(dialog);
    }
  });
}

function parseTagsJSON(value) {
  if (Array.isArray(value)) {
    return value
      .filter((v) => typeof v === "string" || typeof v === "number")
      .map((v) => String(v));
  }
  try {
    const parsed = JSON.parse(value || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v) => typeof v === "string" || typeof v === "number")
      .map((v) => String(v));
  } catch (_) {
    return [];
  }
}

function sanitizeFilenamePart(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^\p{L}\p{N}_]/gu, "");
}

function getMemeImageURL(mediaUrl) {
  const value = String(mediaUrl || "");
  if (value.startsWith("http")) return value;
  return MEDIA_BASE_URL + value;
}

/* --------------------------------------------------------------------------
 * Meme cards: mobile controls, download, share
 * -------------------------------------------------------------------------- */

const shareIconState = new WeakMap();
const downloadIconState = new WeakMap();
const shareTimers = new WeakMap();

function setShareSuccessIcon(anchor) {
  if (!anchor) return;
  if (!shareIconState.has(anchor)) {
    shareIconState.set(anchor, Array.from(anchor.childNodes));
  }
  const previousTimer = shareTimers.get(anchor);
  if (previousTimer) window.clearTimeout(previousTimer);
  anchor.replaceChildren(
    createClipboardCheckIcon("mx-auto animate-fade-in-scale", 20)
  );
  const timer = window.setTimeout(() => {
    if (!anchor.isConnected) return;
    const original = shareIconState.get(anchor);
    if (original && original.length) {
      anchor.replaceChildren(...original.map((node) => node.cloneNode(true)));
    } else {
      anchor.replaceChildren(createShareIcon("mx-auto", 20));
    }
    shareTimers.delete(anchor);
  }, 1500);
  shareTimers.set(anchor, timer);
}

function restoreDownloadButton(button) {
  if (!button) return;
  const saved = downloadIconState.get(button);
  if (saved && saved.length) {
    button.replaceChildren(...saved.map((node) => node.cloneNode(true)));
  }
  downloadIconState.delete(button);
  button.dataset.downloading = "false";
  button.disabled = false;
}

function setDownloadBusy(button) {
  if (!button) return;
  if (!downloadIconState.has(button)) {
    downloadIconState.set(button, Array.from(button.childNodes));
  }
  button.dataset.downloading = "true";
  button.disabled = true;
  const spinner = createLoaderIcon("mx-auto animate-spin", 20);
  button.replaceChildren(spinner);
}

function triggerAnchorDownload(href, filename, { newTab = false } = {}) {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.style.display = "none";
  if (newTab) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function handleCardDownload(event, button) {
  event.preventDefault();
  event.stopPropagation();
  if (!button) return;
  if (button.dataset.downloading === "true" || button.disabled) return;

  const card = button.closest("[data-meme-card]");
  if (!card) return;
  const memeId = card.dataset.memeId || "";
  const name = card.dataset.name || "";
  const imageUrl = card.dataset.imageUrl || "";
  let extension = String(card.dataset.extension || "");
  if (!extension && imageUrl) {
    const cleanPath = imageUrl.split(/[?#]/)[0];
    const lastSegment = cleanPath.split("/").pop() || "";
    const dotIndex = lastSegment.lastIndexOf(".");
    if (dotIndex > 0) extension = lastSegment.slice(dotIndex + 1);
  }
  extension =
    extension.replace(/^\./, "").replace(/[^\p{L}\p{N}]/gu, "") || "png";
  const tags = parseTagsJSON(card.dataset.tags);

  const namePart = sanitizeFilenamePart(name);
  const tagsPart = tags
    .map((tag) => sanitizeFilenamePart(tag.toLowerCase()))
    .filter(Boolean)
    .join("_");
  const filename = `qasrelmemez_${namePart}${
    tagsPart ? "_" + tagsPart : ""
  }.${extension}`;

  trackDownload(memeId);
  sendEvent("meme_download", { meme_id: memeId });

  setDownloadBusy(button);

  const finish = () => {
    window.setTimeout(() => restoreDownloadButton(button), 1000);
  };

  (async () => {
    try {
      if (!imageUrl) throw new Error("Missing image URL");
      const response = await fetch(imageUrl, { method: "GET" });
      if (!response.ok) throw new Error(`Image fetch failed: ${response.status}`);
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      try {
        triggerAnchorDownload(objectUrl, filename);
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    } catch (err) {
      console.warn("Error downloading meme, falling back to direct link:", err);
      if (imageUrl) {
        try {
          // Use a new tab so a browser ignoring download never navigates the
          // current page away.
          triggerAnchorDownload(imageUrl, filename, { newTab: true });
        } catch (fallbackErr) {
          console.warn("Fallback download failed:", fallbackErr);
        }
      }
    } finally {
      finish();
    }
  })();
}

async function copyTextToClipboard(text) {
  try {
    if (
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === "function"
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    console.warn("Clipboard API failed, trying fallback:", err);
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-1000px";
    textarea.style.left = "-1000px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied =
      typeof document.execCommand === "function"
        ? document.execCommand("copy")
        : false;
    textarea.remove();
    return copied;
  } catch (err) {
    console.warn("Clipboard fallback failed:", err);
    return false;
  }
}

async function handleCardShare(event, anchor) {
  event.preventDefault();
  event.stopPropagation();
  if (!anchor) return;
  const card = anchor.closest("[data-meme-card]");
  if (!card) return;
  const memeId = card.dataset.memeId || "";
  const shareURL = `${PUBLIC_BASE_URL}/meme/${encodeURIComponent(memeId)}`;

  trackShare(memeId);
  sendEvent("meme_share", { meme_id: memeId });

  const copied = await copyTextToClipboard(shareURL);
  if (copied) setShareSuccessIcon(anchor);
}

function initCards() {
  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    const downloadButton = target.closest('[data-action="download"]');
    if (downloadButton) {
      handleCardDownload(event, downloadButton);
      return;
    }

    const shareAnchor = target.closest('[data-action="share"]');
    if (shareAnchor) {
      handleCardShare(event, shareAnchor);
      return;
    }

    const card = target.closest("[data-meme-card]");
    if (!card) return;

    if (target.closest("a, button, input, textarea, select")) {
      return;
    }

    if (card.getAttribute("data-mobile-controls-hidden") === "true") {
      card.removeAttribute("data-mobile-controls-hidden");
    } else {
      card.setAttribute("data-mobile-controls-hidden", "true");
    }
  });
}

/* --------------------------------------------------------------------------
 * Timeline infinite scrolling
 * -------------------------------------------------------------------------- */

const timelineControllers = [];

const MASONRY_COLUMN_WIDTH = 350;
const MASONRY_GAP = 10;

function createTimelineMasonry(root: HTMLElement) {
  let columns: HTMLElement[] = [];
  let items: HTMLElement[] = [];
  let columnCount = 0;
  let resizeObserver = null;
  let resizeFrame = 0;

  function columnCountForWidth(width) {
    const count = Math.floor(
      (width + MASONRY_GAP) / (MASONRY_COLUMN_WIDTH + MASONRY_GAP)
    );
    return count > 0 ? count : 1;
  }

  function currentWidth() {
    const rect = root.getBoundingClientRect();
    return rect && rect.width ? rect.width : root.clientWidth || 0;
  }

  function collectItems() {
    const domItems = Array.from(
      root.querySelectorAll<HTMLElement>(".timeline-item")
    );
    const remaining = new Set(domItems);
    const ordered: HTMLElement[] = [];
    for (const item of items) {
      if (remaining.has(item)) {
        ordered.push(item);
        remaining.delete(item);
      }
    }
    for (const item of domItems) {
      if (remaining.has(item)) ordered.push(item);
    }
    items = ordered;
    return ordered;
  }

  function columnHeight(column: HTMLElement | null) {
    return column ? column.getBoundingClientRect().height : 0;
  }

  function shortestColumn() {
    if (columns.length === 0) return null;
    let best = columns[0];
    let bestHeight = columnHeight(best);
    for (let i = 1; i < columns.length; i += 1) {
      const height = columnHeight(columns[i]);
      if (height < bestHeight) {
        best = columns[i];
        bestHeight = height;
      }
    }
    return best;
  }

  function placeItems(list: HTMLElement[]) {
    for (const item of list) {
      const column = shortestColumn();
      if (!column) return;
      column.appendChild(item);
    }
  }

  function buildColumns(count: number) {
    root.replaceChildren();
    columns = [];
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < count; i += 1) {
      const column = document.createElement("div");
      column.className = "timeline-column";
      column.dataset.timelineColumn = "";
      fragment.appendChild(column);
      columns.push(column);
    }
    root.appendChild(fragment);
    columnCount = count;
    root.dataset.masonryReady = "true";
  }

  function relayout(extraItems: HTMLElement[] = []) {
    const next = collectItems().slice();
    if (extraItems && extraItems.length > 0) {
      for (const item of extraItems) next.push(item);
    }
    buildColumns(columnCountForWidth(currentWidth()));
    items = next;
    placeItems(next);
  }

  function scheduleResizeCheck() {
    if (resizeFrame) return;
    const run = () => {
      resizeFrame = 0;
      const count = columnCountForWidth(currentWidth());
      if (columns.length === 0 || count !== columnCount) {
        relayout();
      }
    };
    if (typeof window.requestAnimationFrame === "function") {
      resizeFrame = window.requestAnimationFrame(run);
    } else {
      resizeFrame = window.setTimeout(run, 16);
    }
  }

  function init() {
    items = Array.from(
      root.querySelectorAll<HTMLElement>(".timeline-item")
    );
    relayout();
    if (typeof window.ResizeObserver === "function") {
      try {
        resizeObserver = new window.ResizeObserver(scheduleResizeCheck);
        resizeObserver.observe(root);
      } catch (_) {
        resizeObserver = null;
      }
    }
    if (!resizeObserver) {
      window.addEventListener("resize", scheduleResizeCheck, { passive: true });
    }
  }

  function append(newItems: HTMLElement[]) {
    if (!newItems || newItems.length === 0) return;
    const count = columnCountForWidth(currentWidth());
    if (
      !root.dataset.masonryReady ||
      columns.length === 0 ||
      count !== columnCount
    ) {
      relayout(newItems);
      return;
    }
    for (const item of newItems) {
      const column = shortestColumn();
      if (!column) {
        relayout([item]);
        continue;
      }
      items.push(item);
      column.appendChild(item);
    }
  }

  function reset() {
    items = [];
    columns = [];
    columnCount = 0;
    root.removeAttribute("data-masonry-ready");
    root.replaceChildren();
  }

  init();

  return { append, reset };
}

function createTimelineController(root: HTMLElement) {
  const masonry = createTimelineMasonry(root);
  const scope = root.closest("section") || root.parentElement || document;
  const sentinel = scope.querySelector<HTMLElement>("[data-timeline-sentinel]");
  const loader = scope.querySelector<HTMLElement>("[data-timeline-loader]");
  const errorEl = scope.querySelector<HTMLElement>("[data-timeline-error]");
  const retryButton = scope.querySelector<HTMLElement>("[data-timeline-retry]");

  const state = {
    root,
    sentinel,
    loader,
    errorEl,
    retryButton,
    admin: root.dataset.admin === "true",
    noInfinite:
      root.hasAttribute("data-no-infinite") &&
      root.dataset.noInfinite !== "false"
        ? true
        : root.dataset.noInfinite === "true",
    sort: root.dataset.sort || "most_downloaded",
    pageSize: parseInt(root.dataset.pageSize || "20", 10) || 20,
    page: parseInt(root.dataset.page || "0", 10) || 0,
    totalPages: parseInt(root.dataset.totalPages || "0", 10) || 0,
    hasMore: root.dataset.hasMore !== "false",
    loading: false,
    error: false,
    started: false,
    stopped: stateStopped(root),
    requestSeq: 0,
    abortController: null,
    observer: null,
    onScroll: null,
  };

  function stateStopped(el) {
    return el.dataset.admin === "true";
  }

  function showLoader(show) {
    if (loader) loader.hidden = !show;
  }

  function showError(show) {
    if (errorEl) errorEl.hidden = !show;
  }

  function disconnectObserver() {
    if (state.observer) {
      try {
        state.observer.disconnect();
      } catch (_) {
        // ignore
      }
      state.observer = null;
    }
  }

  function removeScrollListeners() {
    if (state.onScroll) {
      window.removeEventListener("scroll", state.onScroll);
      window.removeEventListener("resize", state.onScroll);
    }
  }

  function setupObserver() {
    disconnectObserver();
    if (!state.sentinel) return;
    if (typeof window.IntersectionObserver === "function") {
      try {
        state.observer = new window.IntersectionObserver(
          (entries) => {
            if (!state.started || state.stopped) return;
            if (entries.some((entry) => entry.isIntersecting)) {
              loadNextPage();
            }
          },
          { root: null, rootMargin: "400px 0px", threshold: 0.01 }
        );
        state.observer.observe(state.sentinel);
      } catch (err) {
        console.warn("IntersectionObserver failed:", err);
        state.observer = null;
      }
    }
  }

  function checkSentinelPosition() {
    if (!state.started || state.stopped || !state.sentinel) return;
    if (!state.hasMore || state.loading || state.error) return;
    try {
      const rect = state.sentinel.getBoundingClientRect();
      const viewportHeight =
        window.innerHeight ||
        (document.documentElement &&
          document.documentElement.clientHeight) ||
        0;
      if (rect.top <= viewportHeight + 200) {
        loadNextPage();
      }
    } catch (_) {
      // ignore
    }
  }

  async function loadNextPage() {
    if (!state.started || state.stopped) return;
    if (state.loading || state.error || !state.hasMore) return;

    const nextPage = state.page + 1;
    let token = "";
    if (state.admin) {
      token = getAdminToken();
      if (!token) {
        handleAdminUnauthorized();
        return;
      }
    }

    const requestId = ++state.requestSeq;
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch (_) {
        // ignore
      }
    }
    const controller =
      typeof AbortController === "function" ? new AbortController() : null;
    state.abortController = controller;
    state.loading = true;
    showLoader(true);
    showError(false);

    const base = state.admin ? "/partials/admin/memes" : "/partials/memes";
    const url = `${base}?page=${encodeURIComponent(
      String(nextPage)
    )}&pageSize=${encodeURIComponent(String(state.pageSize))}&sort=${encodeURIComponent(
      state.sort
    )}`;
    const headers: Record<string, string> = {};
    if (state.admin) headers.Authorization = `Bearer ${token}`;

    let loaded = false;
    try {
      const response = await fetch(url, {
        method: "GET",
        headers,
        signal: controller ? controller.signal : undefined,
      });

      if (requestId !== state.requestSeq || state.stopped) return;
      if (response.status === 401 && state.admin) {
        handleAdminUnauthorized();
        return;
      }
      if (!response.ok) {
        throw new Error(`Timeline request failed: ${response.status}`);
      }
      const html = await response.text();
      if (requestId !== state.requestSeq || state.stopped) return;

      const doc = new DOMParser().parseFromString(html, "text/html");
      const fragmentRoot =
        doc.querySelector<HTMLElement>("[data-fragment]") ||
        doc.querySelector<HTMLElement>(".timeline-masonry") ||
        doc.body;
      if (!fragmentRoot || !doc.body) {
        throw new Error("Invalid timeline fragment");
      }

      const items = Array.from(
        fragmentRoot.querySelectorAll<HTMLElement>(".timeline-item")
      );
      if (items.length === 0) {
        state.hasMore = false;
        state.root.dataset.hasMore = "false";
      } else {
        const imported: HTMLElement[] = [];
        for (const item of items) {
          imported.push(document.importNode(item, true));
        }
        masonry.append(imported);
      }

      const fragPage = parseInt(fragmentRoot.dataset.page || "", 10);
      if (!Number.isNaN(fragPage) && fragPage > 0) {
        state.page = fragPage;
      } else {
        state.page = nextPage;
      }
      state.root.dataset.page = String(state.page);

      const fragTotal = parseInt(fragmentRoot.dataset.totalPages || "", 10);
      if (!Number.isNaN(fragTotal)) {
        state.totalPages = fragTotal;
        state.root.dataset.totalPages = String(fragTotal);
      }

      const hasMoreAttr = fragmentRoot.dataset.hasMore;
      if (hasMoreAttr === "true" || hasMoreAttr === "false") {
        state.hasMore = hasMoreAttr === "true";
      } else {
        state.hasMore = state.page < state.totalPages;
      }
      if (items.length === 0) state.hasMore = false;
      state.root.dataset.hasMore = String(state.hasMore);
      state.error = false;
      showError(false);
      loaded = true;
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (requestId !== state.requestSeq || state.stopped) return;
      console.warn("Failed to load timeline page:", err);
      state.error = true;
      showError(true);
    } finally {
      if (requestId === state.requestSeq) {
        state.loading = false;
        showLoader(false);
      }
      if (loaded && requestId === state.requestSeq && !state.stopped) {
        if (!state.hasMore) {
          disconnectObserver();
        } else {
          window.setTimeout(checkSentinelPosition, 0);
        }
      }
    }
  }

  function onScrollOrResize() {
    checkSentinelPosition();
  }

  function start() {
    if (state.noInfinite || !state.sentinel) return;
    if (state.started && !state.stopped) return;
    if (state.admin && !getAdminToken()) return;
    state.started = true;
    state.stopped = false;
    state.error = false;
    showError(false);
    if (!state.hasMore) {
      disconnectObserver();
      return;
    }
    setupObserver();
    state.onScroll = onScrollOrResize;
    window.addEventListener("scroll", state.onScroll, { passive: true });
    window.addEventListener("resize", state.onScroll, { passive: true });
    window.setTimeout(checkSentinelPosition, 0);
  }

  function stop() {
    state.started = false;
    state.stopped = true;
    state.requestSeq += 1;
    if (state.abortController) {
      try {
        state.abortController.abort();
      } catch (_) {
        // ignore
      }
      state.abortController = null;
    }
    disconnectObserver();
    removeScrollListeners();
    state.loading = false;
    showLoader(false);
  }

  function reset() {
    stop();
    state.page = 0;
    state.totalPages = 0;
    state.hasMore = true;
    state.error = false;
    state.loading = false;
    state.pageSize = parseInt(root.dataset.pageSize || "20", 10) || 20;
    state.sort = root.dataset.sort || "most_downloaded";
    root.dataset.page = "0";
    root.dataset.totalPages = "0";
    root.dataset.hasMore = "true";
    masonry.reset();
    showError(false);
    showLoader(false);
  }

  if (retryButton) {
    retryButton.addEventListener("click", () => {
      if (state.loading || state.stopped) return;
      state.error = false;
      showError(false);
      loadNextPage();
    });
  }

  if (!state.noInfinite) {
    // Initial state: public timelines can start immediately; admin timelines
    // wait until authentication succeeds and the panel is shown.
    if (!state.admin) {
      state.stopped = false;
    }
  }

  return {
    isAdmin: state.admin,
    noInfinite: state.noInfinite,
    start,
    stop,
    reset,
  };
}

function initTimelines() {
  document.querySelectorAll<HTMLElement>("[data-timeline]").forEach((root) => {
    if (root.hasAttribute("data-timeline-initialized")) return;
    root.setAttribute("data-timeline-initialized", "true");
    const controller = createTimelineController(root);
    timelineControllers.push(controller);
    if (!controller.isAdmin && !controller.noInfinite) {
      controller.start();
    }
  });
}

function startAdminTimelines() {
  for (const controller of timelineControllers) {
    if (controller.isAdmin) controller.start();
  }
}

function stopAndResetAdminTimelines() {
  for (const controller of timelineControllers) {
    if (controller.isAdmin) controller.reset();
  }
}

/* --------------------------------------------------------------------------
 * Search page: analytics and tag overflow arrows
 * -------------------------------------------------------------------------- */

function initSearchPage() {
  const searchPage = document.querySelector<HTMLElement>("[data-search-page]");
  if (!searchPage) return;

  let sentAnalytics = false;
  const analyticsQuery = searchPage.dataset.analyticsQuery;
  if (!sentAnalytics && analyticsQuery !== undefined && analyticsQuery !== null) {
    sentAnalytics = true;
    sendEvent("memes_search", { query: analyticsQuery });
  }

  const track = searchPage.querySelector<HTMLElement>("[data-tags-track]");
  if (!track) return;
  const arrows = Array.from(
    searchPage.querySelectorAll<HTMLElement>("[data-tags-arrow]")
  );
  if (arrows.length === 0) return;

  function getScreenWidth() {
    return (
      (window.screen && window.screen.width) ||
      window.innerWidth ||
      (document.documentElement && document.documentElement.clientWidth) ||
      0
    );
  }

  function updateArrows() {
    const viewport = getScreenWidth();
    const wasAbsolute = track.classList.contains("absolute");
    if (!wasAbsolute) {
      track.classList.add("absolute");
      track.style.left = "0px";
    }
    let overflow = true;
    try {
      overflow = track.scrollWidth > viewport;
    } catch (_) {
      overflow = true;
    }
    if (overflow) {
      track.classList.add("absolute");
    } else {
      track.classList.remove("absolute");
      track.style.left = "";
    }
    for (const arrow of arrows) {
      arrow.hidden = !overflow;
    }
  }

  function shiftTrack(direction) {
    try {
      const screenWidth = getScreenWidth();
      const incremV = (window.screen && window.screen.width
        ? window.screen.width
        : screenWidth) / 2;
      const increment = Number.isFinite(incremV) && incremV > 0 ? incremV : 0;
      const currentLeft = parseFloat(track.style.left);
      const left = Number.isFinite(currentLeft) ? currentLeft : 0;
      const computed = parseFloat(window.getComputedStyle(track).width);
      const carouselWidth = Number.isFinite(computed) && computed > 0
        ? computed
        : track.scrollWidth || 0;

      if (direction === "right") {
        const minLeft = -carouselWidth + screenWidth - 140;
        const next = Math.max(left - increment, minLeft);
        track.style.left = `${Number.isFinite(next) ? next : left}px`;
      } else if (direction === "left") {
        const next = Math.min(left + increment, 70);
        track.style.left = `${Number.isFinite(next) ? next : left}px`;
      }
    } catch (err) {
      console.warn("Failed to move tag row:", err);
    }
  }

  for (const arrow of arrows) {
    arrow.addEventListener("click", (event) => {
      event.preventDefault();
      const direction = arrow.dataset.tagsArrow;
      shiftTrack(direction);
    });
  }

  updateArrows();
  window.addEventListener("resize", updateArrows);
}

/* --------------------------------------------------------------------------
 * Feedback dialog
 * -------------------------------------------------------------------------- */

function initFeedbackDialog() {
  const dialog = document.querySelector<HTMLDialogElement>("[data-feedback-dialog]");
  if (!dialog) return;
  const iframe = dialog.querySelector<HTMLIFrameElement>("[data-feedback-iframe]");
  const closeButton = dialog.querySelector<HTMLElement>("[data-close-feedback]");
  let loaded = false;
  const src = String(dialog.dataset.src || "").trim();

  function openFeedback() {
    if (!src) return;
    if (dialog.open) return;
    if (!loaded) {
      if (iframe) iframe.src = src;
      loaded = true;
    }
    openDialog(dialog);
    sendEvent("open_feedback_form");
  }

  function closeFeedback() {
    closeDialog(dialog);
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.closest("[data-open-feedback]")) {
      event.preventDefault();
      openFeedback();
    }
  });

  if (closeButton) {
    closeButton.addEventListener("click", (event) => {
      event.preventDefault();
      closeFeedback();
    });
  }

  initBackdropClose(dialog, closeFeedback);
}

/* --------------------------------------------------------------------------
 * Tag picker for meme upload/edit dialog
 * -------------------------------------------------------------------------- */

function createTagPicker(
  root: HTMLElement,
  onChange?: (tags: string[]) => void
) {
  const input = root.querySelector<HTMLInputElement>("[data-tag-input]");
  const selectedEl = root.querySelector<HTMLElement>("[data-tag-selected]");
  const optionsEl = root.querySelector<HTMLElement>("[data-tag-options]");
  const clearButton = root.querySelector<HTMLElement>("[data-tag-clear]");
  const rowEl = root.querySelector<HTMLElement>("[data-tag-row]");

  let selected: string[] = [];
  let options = DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
  let visibleOptions = [];
  let activeIndex = -1;
  let isOpen = false;
  let debounceTimer = null;
  let abortController = null;
  let searchSeq = 0;
  let loading = false;

  function setDropdownOpen(open) {
    isOpen = open;
    if (input) input.setAttribute("aria-expanded", open ? "true" : "false");
    if (optionsEl) {
      optionsEl.classList.toggle("hidden", !open);
      optionsEl.hidden = !open;
    }
    if (open) renderOptions();
  }

  function closeDropdown() {
    if (!isOpen) return;
    isOpen = false;
    if (input) input.setAttribute("aria-expanded", "false");
    if (optionsEl) {
      optionsEl.classList.add("hidden");
      optionsEl.hidden = true;
    }
  }

  function normalizeValue(value) {
    return String(value || "").trim();
  }

  function isSelected(value) {
    const lower = value.toLowerCase();
    return selected.some((tag) => tag.toLowerCase() === lower);
  }

  function notifyChange() {
    if (typeof onChange === "function") onChange(selected.slice());
  }

  function renderSelected() {
    if (!selectedEl) return;
    selectedEl.replaceChildren();
    for (const tag of selected) {
      const badge = createEl(
        "span",
        "inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 text-sm text-secondary-foreground"
      );
      badge.dataset.tagValue = tag;
      const label = createEl("span", "", tag);
      badge.appendChild(label);
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className =
        "ml-1 rounded-full outline-none ring-offset-background focus:ring-2 focus:ring-ring focus:ring-offset-2";
      remove.setAttribute("aria-label", `Remove ${tag}`);
      remove.dataset.tagRemove = tag;
      remove.appendChild(
        createXIcon("h-3 w-3 text-muted-foreground hover:text-foreground", 12)
      );
      remove.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      remove.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        removeTag(tag);
        if (input) input.focus();
      });
      badge.appendChild(remove);
      selectedEl.appendChild(badge);
    }
    if (clearButton) {
      const hide = selected.length === 0;
      clearButton.hidden = hide;
      clearButton.classList.toggle("hidden", hide);
    }
    if (rowEl) {
      rowEl.classList.toggle("pe-7", selected.length > 0);
    }
  }

  function renderOptions() {
    if (!optionsEl) return;
    optionsEl.replaceChildren();
    const query = input ? input.value.trim() : "";
    const lower = query.toLowerCase();
    const canCreate =
      query.length > 0 &&
      !options.some(
        (option) => option.value.toLowerCase() === query.toLowerCase()
      ) &&
      !isSelected(query);

    const appendOption = (option, index) => {
      const optionEl = document.createElement("div");
      optionEl.setAttribute("role", "option");
      optionEl.setAttribute("aria-selected", index === activeIndex ? "true" : "false");
      optionEl.dataset.tagOption = option.value;
      if (option.creatable) optionEl.dataset.creatable = "true";
      optionEl.className = `px-2 py-1.5 text-sm rounded-sm cursor-pointer ${
        index === activeIndex
          ? "bg-accent text-accent-foreground"
          : "hover:bg-accent hover:text-accent-foreground"
      }`;
      optionEl.textContent = option.label;
      optionEl.addEventListener("mousedown", (event) => {
        event.preventDefault();
        event.stopPropagation();
      });
      optionEl.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        selectOption(index);
      });
      optionsEl.appendChild(optionEl);
    };

    if (loading) {
      const loadingEl = createEl(
        "div",
        "px-2 py-1.5 text-sm text-muted-foreground",
        "Loading..."
      );
      loadingEl.setAttribute("role", "presentation");
      optionsEl.appendChild(loadingEl);
      visibleOptions = canCreate
        ? [{ label: `Create "${query}"`, value: query, creatable: true }]
        : [];
      visibleOptions.forEach(appendOption);
      return;
    }

    const filtered = options
      .filter(
        (option) =>
          !selected.some(
            (tag) => tag.toLowerCase() === option.value.toLowerCase()
          ) &&
          (lower === "" || option.label.toLowerCase().includes(lower))
      )
      .map((option) => ({
        label: option.label,
        value: option.value,
        creatable: false,
      }));

    visibleOptions = [];
    if (canCreate) {
      visibleOptions.push({
        label: `Create "${query}"`,
        value: query,
        creatable: true,
      });
    }
    visibleOptions.push(...filtered);

    if (activeIndex >= visibleOptions.length) {
      activeIndex = visibleOptions.length - 1;
    }

    if (visibleOptions.length === 0) {
      const empty = createEl(
        "div",
        "py-3 text-center text-sm text-muted-foreground",
        "No results"
      );
      empty.setAttribute("role", "presentation");
      optionsEl.appendChild(empty);
      return;
    }

    visibleOptions.forEach(appendOption);
  }

  function addTag(rawValue) {
    const parts = String(rawValue || "")
      .split(/[,،]/)
      .map(normalizeValue)
      .filter(Boolean);
    if (parts.length === 0) return false;
    let changed = false;
    for (const value of parts) {
      if (isSelected(value)) continue;
      selected.push(value);
      changed = true;
    }
    if (input) input.value = "";
    activeIndex = -1;
    if (changed) {
      renderSelected();
      renderOptions();
      notifyChange();
    }
    return changed;
  }

  function removeTag(value) {
    const lower = String(value).toLowerCase();
    const before = selected.length;
    selected = selected.filter((tag) => tag.toLowerCase() !== lower);
    if (selected.length !== before) {
      activeIndex = -1;
      renderSelected();
      renderOptions();
      notifyChange();
    }
  }

  function clearTags() {
    if (selected.length === 0) return;
    selected = [];
    activeIndex = -1;
    renderSelected();
    renderOptions();
    notifyChange();
  }

  function selectOption(index) {
    const option = visibleOptions[index];
    if (!option) return;
    const value = option.value;
    if (input) input.value = value;
    addTag(value);
    if (input) input.focus();
  }

  function cancelPendingSearch() {
    if (debounceTimer) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (abortController) {
      try {
        abortController.abort();
      } catch (_) {
        // ignore
      }
      abortController = null;
    }
    searchSeq += 1;
  }

  function scheduleSearch() {
    cancelPendingSearch();
    loading = false;
    const raw = input ? input.value : "";
    const query = raw.trim();
    if (query.length < 3) {
      options = DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
      activeIndex = -1;
      renderOptions();
      return;
    }
    const mySeq = searchSeq;
    debounceTimer = window.setTimeout(async () => {
      debounceTimer = null;
      const controller =
        typeof AbortController === "function" ? new AbortController() : null;
      abortController = controller;
      loading = true;
      activeIndex = -1;
      renderOptions();
      try {
        const response = await fetch(
          `/api/tags/search?query=${encodeURIComponent(query)}`,
          { signal: controller ? controller.signal : undefined }
        );
        if (!response.ok) throw new Error("Failed to fetch tags");
        const data = await response.json();
        if (mySeq !== searchSeq) return;
        const tags = data && Array.isArray(data.tags) ? data.tags : null;
        options = tags
          ? tags.map((tag) => ({ label: String(tag), value: String(tag) }))
          : DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
        loading = false;
        renderOptions();
      } catch (err) {
        if (err && err.name === "AbortError") return;
        if (mySeq !== searchSeq) return;
        console.warn("Failed to fetch tags:", err);
        options = DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
        loading = false;
        renderOptions();
      } finally {
        if (abortController === controller) abortController = null;
      }
    }, 200);
  }

  if (input) {
    input.addEventListener("focus", () => {
      setDropdownOpen(true);
      renderOptions();
    });
    input.addEventListener("input", () => {
      if (!isOpen) setDropdownOpen(true);
      scheduleSearch();
    });
    input.addEventListener("keydown", (event) => {
      const key = event.key;
      if (key === "Enter" || key === "," || key === "،") {
        event.preventDefault();
        if (
          key === "Enter" &&
          isOpen &&
          activeIndex >= 0 &&
          visibleOptions[activeIndex]
        ) {
          selectOption(activeIndex);
        } else {
          addTag(input.value);
        }
        if (isOpen) renderOptions();
        return;
      }
      if (key === "Backspace" || key === "Delete") {
        if (input.value === "" && selected.length > 0) {
          event.preventDefault();
          removeTag(selected[selected.length - 1]);
        }
        return;
      }
      if (key === "ArrowDown") {
        event.preventDefault();
        if (!isOpen) setDropdownOpen(true);
        if (visibleOptions.length > 0) {
          activeIndex = (activeIndex + 1) % visibleOptions.length;
          renderOptions();
        }
        return;
      }
      if (key === "ArrowUp") {
        event.preventDefault();
        if (!isOpen) setDropdownOpen(true);
        if (visibleOptions.length > 0) {
          activeIndex =
            activeIndex <= 0 ? visibleOptions.length - 1 : activeIndex - 1;
          renderOptions();
        }
        return;
      }
      if (key === "Escape") {
        if (isOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeDropdown();
        }
      }
    });
  }

  if (clearButton) {
    clearButton.addEventListener("mousedown", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    clearButton.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      clearTags();
      if (input) input.focus();
    });
  }

  const container = root.querySelector<HTMLElement>("div");
  if (container) {
    container.addEventListener("click", (event) => {
      if (!(event.target instanceof Element)) return;
      if (
        event.target.closest("button") ||
        event.target.closest("[data-tag-options]")
      ) {
        return;
      }
      if (input) input.focus();
    });
  }

  document.addEventListener("mousedown", (event) => {
    if (!isOpen) return;
    if (event.target instanceof Node && !root.contains(event.target)) {
      closeDropdown();
    }
  });
  document.addEventListener("touchstart", (event) => {
    if (!isOpen) return;
    if (event.target instanceof Node && !root.contains(event.target)) {
      closeDropdown();
    }
  });

  return {
    getSelected: () => selected.slice(),
    setSelected(tags) {
      cancelPendingSearch();
      loading = false;
      const seen = new Set();
      const next = [];
      for (const raw of Array.isArray(tags) ? tags : []) {
        const value = normalizeValue(raw);
        if (!value) continue;
        const lower = value.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        next.push(value);
      }
      selected = next;
      if (input) input.value = "";
      options = DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
      activeIndex = -1;
      renderSelected();
      renderOptions();
      closeDropdown();
    },
    reset() {
      cancelPendingSearch();
      loading = false;
      selected = [];
      if (input) input.value = "";
      options = DEFAULT_TAG_OPTIONS.map((opt) => ({ ...opt }));
      activeIndex = -1;
      renderSelected();
      renderOptions();
      closeDropdown();
    },
    closeDropdown,
    isOpen: () => isOpen,
  };
}

/* --------------------------------------------------------------------------
 * Image validation helpers
 * -------------------------------------------------------------------------- */

function validateImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !/^image\//.test(file.type)) {
      reject("File is not an image");
      return;
    }
    const reader = new FileReader();
    reader.onload = (event) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => reject("Invalid image file");
      try {
        const target = event.target as FileReader | null;
        const result =
          target && typeof target.result === "string" ? target.result : "";
        img.src = result;
      } catch (_) {
        reject("Invalid image file");
      }
    };
    reader.onerror = () => reject("Error reading file");
    try {
      reader.readAsDataURL(file);
    } catch (_) {
      reject("Error reading file");
    }
  });
}

/* --------------------------------------------------------------------------
 * Meme upload/edit dialog
 * -------------------------------------------------------------------------- */

function initMemeDialog() {
  const dialog = document.getElementById("meme-dialog") as HTMLDialogElement | null;
  if (!dialog) return;
  const form = dialog.querySelector<HTMLFormElement>("[data-meme-form]");
  if (!form) return;

  const nameInput = form.querySelector<HTMLInputElement>('input[name="name"]') || dialog.querySelector<HTMLInputElement>("#meme-name");
  const tagsInput = form.querySelector<HTMLInputElement>("[data-tag-input]") || dialog.querySelector<HTMLInputElement>("#meme-tags");
  const tagPickerRoot = form.querySelector<HTMLElement>("[data-tag-picker]");
  const imageUrlInput =
    form.querySelector<HTMLInputElement>('input[name="imageUrl"]') || dialog.querySelector<HTMLInputElement>("#meme-image-url");
  const imageInput =
    form.querySelector<HTMLInputElement>('input[name="image"]') || dialog.querySelector<HTMLInputElement>("#meme-image");
  const previewImg = dialog.querySelector<HTMLImageElement>("[data-image-preview]");
  const uploadPlaceholder = dialog.querySelector<HTMLElement>("[data-upload-placeholder]");
  const titleEl = dialog.querySelector<HTMLElement>("[data-dialog-title]");
  const descriptionEl = dialog.querySelector<HTMLElement>("[data-dialog-description]");
  const duplicateEl = dialog.querySelector<HTMLElement>("[data-dialog-duplicate]");
  const noteEl = dialog.querySelector<HTMLElement>("[data-dialog-note]");
  const errorPanel = dialog.querySelector<HTMLElement>("[data-dialog-error]");
  const successPanel = dialog.querySelector<HTMLElement>("[data-dialog-success]");
  const successLink = dialog.querySelector<HTMLAnchorElement>("[data-success-link]");
  const submitButton = dialog.querySelector<HTMLButtonElement>("[data-dialog-submit]");
  const closeButtons = Array.from(dialog.querySelectorAll<HTMLElement>("[data-close-dialog]"));

  const state = {
    mode: "upload",
    editId: "",
    originalImageUrl: "",
    file: null as File | null,
    previewObjectUrl: "",
    submitting: false,
    fileValidationSeq: 0,
  };

  const tagPicker = tagPickerRoot
    ? createTagPicker(tagPickerRoot, () => {
        clearFieldError("tags");
      })
    : null;

  function fieldError(name) {
    return dialog.querySelector<HTMLElement>(`[data-error-for="${name}"]`);
  }

  function setFieldError(name, message) {
    const el = fieldError(name);
    if (!el) return;
    el.textContent = message || "";
    el.hidden = !message;
  }

  function clearFieldError(name) {
    setFieldError(name, "");
  }

  function clearAllFieldErrors() {
    dialog.querySelectorAll<HTMLElement>("[data-error-for]").forEach((el) => {
      el.textContent = "";
      el.hidden = true;
    });
  }

  function setDialogError(show) {
    if (errorPanel) errorPanel.hidden = !show;
  }

  function revokePreviewUrl() {
    if (state.previewObjectUrl) {
      try {
        URL.revokeObjectURL(state.previewObjectUrl);
      } catch (_) {
        // ignore
      }
      state.previewObjectUrl = "";
    }
  }

  function clearFilePreview() {
    revokePreviewUrl();
    if (previewImg) {
      previewImg.hidden = true;
      previewImg.removeAttribute("src");
    }
    if (uploadPlaceholder) uploadPlaceholder.hidden = false;
  }

  function showFilePreview(file) {
    clearFilePreview();
    if (!file) return;
    try {
      state.previewObjectUrl = URL.createObjectURL(file);
      if (previewImg) {
        previewImg.src = state.previewObjectUrl;
        previewImg.hidden = false;
      }
      if (uploadPlaceholder) uploadPlaceholder.hidden = true;
    } catch (err) {
      console.warn("Failed to create image preview:", err);
    }
  }

  function setDialogMode(mode, id) {
    state.mode = mode;
    dialog.dataset.mode = mode;
    dialog.dataset.editId = mode === "edit" ? String(id || "") : "";
    if (titleEl) {
      titleEl.textContent =
        mode === "edit"
          ? `${t("uploadMeme", "edit-title", "Edit")} ${id}`
          : t("uploadMeme", "title", "Upload Meme");
    }
    if (descriptionEl) {
      descriptionEl.textContent =
        mode === "edit"
          ? t(
              "uploadMeme",
              "edit-description",
              t("uploadMeme", "description", "Upload your favorite meme")
            )
          : t("uploadMeme", "description", "Upload your favorite meme");
    }
    if (duplicateEl) duplicateEl.hidden = mode === "edit";
    if (noteEl) noteEl.hidden = false;
  }

  function resetMemeDialog() {
    state.fileValidationSeq += 1;
    state.mode = "upload";
    state.editId = "";
    state.originalImageUrl = "";
    state.file = null;
    state.submitting = false;
    try {
      form.reset();
    } catch (_) {
      // ignore
    }
    if (imageInput) imageInput.value = "";
    if (nameInput) nameInput.value = "";
    if (imageUrlInput) imageUrlInput.value = "";
    if (tagsInput) tagsInput.value = "";
    if (tagPicker) tagPicker.reset();
    clearFilePreview();
    clearAllFieldErrors();
    setDialogError(false);
    if (form) form.hidden = false;
    if (successPanel) successPanel.hidden = true;
    if (successLink) {
      successLink.hidden = true;
      successLink.setAttribute("href", "#");
    }
    if (submitButton) submitButton.disabled = false;
    setDialogMode("upload", "");
  }

  function openUploadDialog() {
    resetMemeDialog();
    setDialogMode("upload", "");
    if (openDialog(dialog)) {
      sendEvent("open_upload_form");
    }
  }

  function openEditDialog({ id, name, tags, imageUrl }) {
    resetMemeDialog();
    state.editId = String(id || "");
    state.originalImageUrl = String(imageUrl || "");
    setDialogMode("edit", state.editId);
    if (nameInput) nameInput.value = name || "";
    if (imageUrlInput) imageUrlInput.value = state.originalImageUrl;
    if (tagPicker) tagPicker.setSelected(tags || []);
    if (openDialog(dialog)) {
      // Dialog content is already populated.
    }
  }

  function closeMemeDialog() {
    closeDialog(dialog);
    resetMemeDialog();
  }

  function showSuccess(id) {
    if (form) form.hidden = true;
    if (successPanel) successPanel.hidden = false;
    if (successLink) {
      if (id) {
        successLink.setAttribute("href", `/meme/${encodeURIComponent(id)}`);
        successLink.hidden = false;
      } else {
        successLink.hidden = true;
        successLink.setAttribute("href", "#");
      }
    }
    setDialogError(false);
    if (submitButton) submitButton.disabled = true;
  }

  function setSubmitting(loading) {
    state.submitting = loading;
    if (submitButton) submitButton.disabled = loading;
  }

  async function validateMemeForm() {
    clearAllFieldErrors();
    let valid = true;

    const name = nameInput ? nameInput.value : "";
    if (!name.trim()) {
      setFieldError(
        "name",
        t("uploadMeme", "name-required", "Name is required")
      );
      valid = false;
    }

    const tags = tagPicker ? tagPicker.getSelected() : [];
    if (tags.length === 0) {
      setFieldError(
        "tags",
        t("uploadMeme", "tags-required", "At least one tag is required")
      );
      valid = false;
    }

    const imageUrl = imageUrlInput ? imageUrlInput.value.trim() : "";
    let urlValid = true;
    if (imageUrl !== "") {
      try {
        const parsed = new URL(imageUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          urlValid = false;
        }
      } catch (_) {
        urlValid = false;
      }
      if (!urlValid) {
        setFieldError(
          "imageUrl",
          t("uploadMeme", "image-url-invalid", "Invalid URL")
        );
        valid = false;
      }
    }

    const file = state.file || null;
    if (file) {
      if (file.size >= MAX_FILE_SIZE) {
        setFieldError(
          "image",
          t(
            "uploadMeme",
            "image-too-big",
            `Image too big, Your image must be less than ${Math.floor(
              MAX_FILE_SIZE / 1000000
            )} MB`
          )
        );
        valid = false;
      } else if (!file.type || !/^image\//.test(file.type)) {
        setFieldError("image", t("uploadMeme", "invalid-image", "invalid image"));
        valid = false;
      } else {
        try {
          await validateImageFile(file);
        } catch (_) {
          setFieldError(
            "image",
            t("uploadMeme", "invalid-image", "invalid image")
          );
          valid = false;
        }
      }
    }

    if (!file && imageUrl === "") {
      setFieldError(
        "imageOrUrl",
        t(
          "uploadMeme",
          "image-or-url-required",
          "You must provide an image url or upload an image"
        )
      );
      valid = false;
    }

    if (!valid) return null;
    return { name, tags, imageUrl, file };
  }

  async function submitUpload(values) {
    const body = new FormData();
    body.append(
      "meme",
      JSON.stringify({
        name: values.name,
        media_url: values.imageUrl,
        mime_type: values.file ? values.file.type : "image/jpeg",
        tags: values.tags,
      })
    );
    if (values.file) {
      body.append("image", values.file, values.file.name || "image");
    }

    try {
      const response = await fetch("/api/meme", { method: "POST", body });
      if (!response.ok) {
        let text = "";
        try {
          text = await response.text();
        } catch (_) {
          // ignore
        }
        console.warn("Failed to upload meme:", response.status, text);
        setDialogError(true);
        setSubmitting(false);
        return;
      }
      const contentType = response.headers.get("Content-Type") || "";
      if (contentType.toLowerCase().includes("application/json")) {
        let data = null;
        try {
          data = await response.json();
        } catch (err) {
          console.warn("Failed to parse upload response:", err);
          setDialogError(true);
          setSubmitting(false);
          return;
        }
        const id =
          data && typeof data === "object" && data.id !== undefined && data.id !== null
            ? String(data.id)
            : "";
        showSuccess(id);
      } else {
        showSuccess("");
      }
    } catch (err) {
      console.warn("Failed to upload meme:", err);
      setDialogError(true);
      setSubmitting(false);
    }
  }

  async function submitEdit(values) {
    const token = getAdminToken();
    if (!token) {
      setSubmitting(false);
      handleAdminUnauthorized();
      return;
    }
    const editId = state.editId;
    let mediaUrl = values.imageUrl;
    if (values.file) mediaUrl = "";
    else if (mediaUrl === state.originalImageUrl) mediaUrl = "";

    const body = new FormData();
    body.append(
      "meme",
      JSON.stringify({
        name: values.name,
        media_url: mediaUrl,
        mime_type: values.file ? values.file.type : "image/jpeg",
        tags: values.tags,
      })
    );
    if (values.file) {
      body.append("image", values.file, values.file.name || "image");
    }

    try {
      const response = await fetch(
        `/api/admin/meme/${encodeURIComponent(editId)}`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}` },
          body,
        }
      );
      if (response.status === 401) {
        setSubmitting(false);
        handleAdminUnauthorized();
        return;
      }
      if (!response.ok) {
        let text = "";
        try {
          text = await response.text();
        } catch (_) {
          // ignore
        }
        console.warn("Failed to update meme:", response.status, text);
        setDialogError(true);
        setSubmitting(false);
        return;
      }
      closeMemeDialog();
      refreshAdminMemeCard(editId);
    } catch (err) {
      console.warn("Failed to update meme:", err);
      setDialogError(true);
      setSubmitting(false);
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (state.submitting) return;
    setDialogError(false);
    setSubmitting(true);
    let values = null;
    try {
      values = await validateMemeForm();
    } catch (err) {
      console.warn("Validation failed:", err);
      values = null;
    }
    if (!values) {
      setSubmitting(false);
      return;
    }
    if (state.mode === "edit") await submitEdit(values);
    else await submitUpload(values);
  });

  if (nameInput) {
    nameInput.addEventListener("input", () => clearFieldError("name"));
  }
  if (imageUrlInput) {
    imageUrlInput.addEventListener("input", () => {
      clearFieldError("imageUrl");
      clearFieldError("imageOrUrl");
    });
  }
  if (imageInput) {
    imageInput.addEventListener("change", () => {
      state.fileValidationSeq += 1;
      const mySeq = state.fileValidationSeq;
      const file =
        imageInput.files && imageInput.files.length > 0
          ? imageInput.files[0]
          : null;
      state.file = file;
      clearFieldError("image");
      clearFieldError("imageOrUrl");
      if (!file) {
        clearFilePreview();
        return;
      }
      showFilePreview(file);
      if (file.size >= MAX_FILE_SIZE) {
        setFieldError(
          "image",
          t(
            "uploadMeme",
            "image-too-big",
            `Image too big, Your image must be less than ${Math.floor(
              MAX_FILE_SIZE / 1000000
            )} MB`
          )
        );
        return;
      }
      if (!file.type || !/^image\//.test(file.type)) {
        setFieldError("image", t("uploadMeme", "invalid-image", "invalid image"));
        return;
      }
      validateImageFile(file)
        .then(() => {
          if (mySeq === state.fileValidationSeq) clearFieldError("image");
        })
        .catch(() => {
          if (mySeq === state.fileValidationSeq) {
            setFieldError(
              "image",
              t("uploadMeme", "invalid-image", "invalid image")
            );
          }
        });
    });
  }

  for (const button of closeButtons) {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      closeMemeDialog();
    });
  }

  dialog.addEventListener("cancel", (event) => {
    if (tagPicker && tagPicker.isOpen()) {
      event.preventDefault();
      tagPicker.closeDropdown();
      return;
    }
    event.preventDefault();
    closeMemeDialog();
  });

  dialog.addEventListener("close", () => {
    resetMemeDialog();
  });

  initBackdropClose(dialog, closeMemeDialog);

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const opener = target.closest("[data-open-upload]");
    if (opener) {
      event.preventDefault();
      openUploadDialog();
    }
  });

  // Expose the edit-mode opener to the admin module through the module-level
  // bridge; admin edit clicks are handled by initAdmin.
  openAdminEditDialog = openEditDialog;
}

/* --------------------------------------------------------------------------
 * Generator page
 * -------------------------------------------------------------------------- */

function initGenerator() {
  const root = document.querySelector<HTMLElement>("[data-generator]");
  if (!root) return;
  const canvas = root.querySelector<HTMLCanvasElement>("[data-generator-canvas]");
  const preview = root.querySelector<HTMLElement>("[data-generator-preview]");
  const borders = root.querySelector<HTMLElement>("[data-generator-borders]");
  const uploadSection = root.querySelector<HTMLElement>("[data-generator-upload]");
  const fileInput = root.querySelector<HTMLInputElement>("[data-generator-image-input]");
  const topPaddingInput = root.querySelector<HTMLInputElement>("[data-generator-top-padding]");
  const bottomPaddingInput = root.querySelector<HTMLInputElement>("[data-generator-bottom-padding]");
  const addTextButton = root.querySelector<HTMLButtonElement>("[data-generator-add-text]");
  const textElementsContainer = root.querySelector<HTMLElement>("[data-text-elements]");
  const downloadButton = root.querySelector<HTMLButtonElement>("[data-generator-download]");
  const rowTemplate = document.getElementById("text-editor-row") as HTMLTemplateElement | null;
  if (!canvas || !preview) return;
  const ctx = canvas.getContext("2d");

  const searchParams = new URLSearchParams(window.location.search);
  const queryImg = searchParams.get("img") || "";
  const sourceURL = root.dataset.img || queryImg || "";
  let imageURL = sourceURL;

  const defaultText = {
    text: "",
    x: 100,
    y: 100,
    fontSize: 24,
    bgColor: "rgba(255, 255, 255, 0)",
    color: "#ffffff",
  };

  const state = {
    textElements: [{ ...defaultText }],
    selected: -1,
    drag: null,
    topPadding: false,
    bottomPadding: false,
    image: null,
    imageLoaded: false,
    naturalWidth: 1,
    naturalHeight: 1,
    logicalWidth: Math.max(1, Math.min((window.innerWidth || 720) - 20, 700)),
    logicalHeight: Math.max(1, Math.min((window.innerWidth || 720) - 20, 700)),
    imageLoadToken: 0,
    downloadBroken: false,
    fileObjectUrl: "",
    loadedObjectUrls: [],
  };

  let fontLoadPromise = null;

  function fontString(fontSize) {
    return `bold ${fontSize}px El Messiri, El Messiri Fallback`;
  }

  function ensureFontLoaded() {
    if (fontLoadPromise) return fontLoadPromise;
    const task = new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const timeout = window.setTimeout(finish, 1000);
      try {
        if (document.fonts && typeof document.fonts.load === "function") {
          const loads: Promise<unknown>[] = [
            document.fonts.load('bold 24px "El Messiri"'),
            document.fonts.load('500 24px "El Messiri"'),
          ];
          if (document.fonts.ready) loads.push(document.fonts.ready);
          Promise.all(loads)
            .catch(() => {})
            .then(() => {
              window.clearTimeout(timeout);
              finish();
            });
        } else {
          window.clearTimeout(timeout);
          finish();
        }
      } catch (_) {
        window.clearTimeout(timeout);
        finish();
      }
    });
    fontLoadPromise = task;
    return task;
  }

  function computeLayout() {
    const naturalWidth = state.naturalWidth || 1;
    const naturalHeight = state.naturalHeight || 1;
    const baseHeight = (state.logicalWidth * naturalHeight) / naturalWidth;
    const padding = 0.2 * baseHeight;
    const totalHeight =
      baseHeight +
      (state.topPadding ? padding : 0) +
      (state.bottomPadding ? padding : 0);
    return { baseHeight, padding, totalHeight };
  }

  function boundingRectanglePosition(e, context, logicalWidth, logicalHeight) {
    const fontSize = Number(e.fontSize) || 0;
    context.font = fontString(fontSize);
    const w = context.measureText(e.text || "").width + 2 * PADDING;
    const h = fontSize + 2 * PADDING;
    const x = Math.max(0, Math.min(e.x - PADDING, logicalWidth - w));
    const y = Math.max(0, Math.min(e.y - PADDING, logicalHeight - h));
    return { x, y, w, h };
  }

  function isPointInsideElement(x, y, element) {
    if (!ctx) return false;
    const rect = boundingRectanglePosition(
      element,
      ctx,
      state.logicalWidth,
      state.logicalHeight
    );
    return (
      rect.x <= x &&
      x <= rect.x + rect.w &&
      rect.y <= y &&
      y <= rect.y + rect.h
    );
  }

  function renderBorders() {
    if (!borders || !ctx) return;
    borders.replaceChildren();
    const logicalWidth = state.logicalWidth;
    const logicalHeight = state.logicalHeight || state.logicalWidth;
    for (const element of state.textElements) {
      const rect = boundingRectanglePosition(
        element,
        ctx,
        logicalWidth,
        logicalHeight
      );
      const border = document.createElement("div");
      border.className = "meme-text-border hidden group-hover:block";
      border.style.width = `${Math.min(rect.w, logicalWidth)}px`;
      border.style.height = `${rect.h}px`;
      border.style.top = `${rect.y}px`;
      border.style.left = `${rect.x}px`;
      borders.appendChild(border);
    }
  }

  function draw() {
    if (!ctx) {
      renderBorders();
      return;
    }
    const layout = computeLayout();
    state.logicalHeight = layout.totalHeight;
    if (!state.image || !state.imageLoaded) {
      renderBorders();
      return;
    }

    const backingWidth = Math.max(
      1,
      Math.round(Math.min(state.naturalWidth, 2000))
    );
    const scale = backingWidth / state.logicalWidth;
    const backingHeight = Math.max(1, Math.round(state.logicalHeight * scale));

    canvas.width = backingWidth;
    canvas.height = backingHeight;
    canvas.style.width = `${state.logicalWidth}px`;
    canvas.style.height = `${state.logicalHeight}px`;

    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, state.logicalWidth, state.logicalHeight);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, state.logicalWidth, state.logicalHeight);

    const topOffset = state.topPadding ? layout.padding : 0;
    try {
      ctx.drawImage(
        state.image,
        0,
        topOffset,
        state.logicalWidth,
        layout.baseHeight
      );
    } catch (err) {
      console.warn("Failed to draw image on canvas:", err);
    }

    for (const ele of state.textElements) {
      const text = ele.text || "";
      if (!text) continue;
      const rect = boundingRectanglePosition(
        ele,
        ctx,
        state.logicalWidth,
        state.logicalHeight
      );

      ctx.fillStyle = ele.bgColor;
      ctx.fillRect(rect.x, rect.y, rect.w, rect.h);

      ctx.fillStyle = ele.color;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.strokeStyle = "black";
      ctx.lineWidth = 2;
      ctx.font = fontString(ele.fontSize);
      const maxWidth = Math.max(1, state.logicalWidth - PADDING);
      try {
        ctx.strokeText(text, ele.x, ele.y, maxWidth);
        ctx.fillText(text, ele.x, ele.y, maxWidth);
      } catch (err) {
        console.warn("Failed to draw text:", err);
      }
    }
    renderBorders();
  }

  function updateLogicalWidth() {
    const width = Math.max(
      1,
      Math.min((window.innerWidth || 720) - 20, 700)
    );
    state.logicalWidth = width;
    if (!state.imageLoaded) {
      state.logicalHeight = width;
    } else {
      state.logicalHeight = computeLayout().totalHeight;
    }
  }

  function showImageError(message) {
    const existing = root.querySelector<HTMLElement>("[data-generator-error]");
    if (existing) existing.remove();
    const errorEl = createEl(
      "p",
      "text-red-500 text-center my-2 mx-auto",
      message || t("memeGenerator", "image-load-error", "Failed to load image")
    );
    errorEl.dataset.generatorError = "true";
    errorEl.setAttribute("role", "alert");
    const container = preview.parentElement || root;
    container.appendChild(errorEl);
  }

  function clearImageError() {
    const existing = root.querySelector<HTMLElement>("[data-generator-error]");
    if (existing) existing.remove();
  }

  function revokeLoadedObjectUrls() {
    for (const url of state.loadedObjectUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        // ignore
      }
    }
    state.loadedObjectUrls = [];
  }

  function loadImageSource(url: string, crossOrigin: boolean) {
    return new Promise<HTMLImageElement>((resolve, reject) => {
      if (!url || typeof Image !== "function") {
        reject(new Error("No image"));
        return;
      }
      const img = new Image();
      if (crossOrigin) img.crossOrigin = "anonymous";
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        img.onload = null;
        img.onerror = null;
        reject(new Error("Image load timed out"));
      }, 10000);
      img.onload = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(new Error("Image load failed"));
      };
      try {
        img.src = url;
      } catch (err) {
        settled = true;
        window.clearTimeout(timer);
        reject(err);
      }
    });
  }

  async function loadImageWithFallback(url: string) {
    let lastError: unknown = null;
    try {
      const img = await loadImageSource(url, true);
      return { image: img, objectUrl: null };
    } catch (err) {
      lastError = err;
    }
    try {
      if (typeof fetch === "function") {
        const response = await fetch(url);
        if (!response.ok) throw new Error("Image fetch failed");
        const blob = await response.blob();
        const objectUrl = URL.createObjectURL(blob);
        try {
          const img = await loadImageSource(objectUrl, false);
          return { image: img, objectUrl };
        } catch (err) {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch (_) {
            // ignore
          }
          throw err;
        }
      }
    } catch (err) {
      lastError = err;
    }
    try {
      const img = await loadImageSource(url, false);
      return { image: img, objectUrl: null };
    } catch (err) {
      lastError = err;
    }
    throw lastError || new Error("Image load failed");
  }

  async function loadImage(url) {
    const loadToken = ++state.imageLoadToken;
    state.imageLoaded = false;
    state.downloadBroken = false;
    if (downloadButton) downloadButton.disabled = true;
    clearImageError();
    if (!url) return;

    try {
      const { image, objectUrl } = await loadImageWithFallback(url);
      if (loadToken !== state.imageLoadToken) {
        if (objectUrl) {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch (_) {
            // ignore
          }
        }
        return;
      }
      revokeLoadedObjectUrls();
      if (objectUrl) state.loadedObjectUrls.push(objectUrl);
      state.image = image;
      state.naturalWidth = Math.max(
        1,
        Number(image.naturalWidth || image.width) || 1
      );
      state.naturalHeight = Math.max(
        1,
        Number(image.naturalHeight || image.height) || 1
      );
      state.imageLoaded = true;
      await ensureFontLoaded();
      if (loadToken !== state.imageLoadToken) return;
      updateLogicalWidth();
      draw();
      if (downloadButton) {
        downloadButton.disabled = state.downloadBroken ? true : false;
      }
    } catch (err) {
      if (loadToken !== state.imageLoadToken) return;
      console.warn("Failed to load image:", err);
      state.imageLoaded = false;
      state.image = null;
      if (downloadButton) downloadButton.disabled = true;
      showImageError(
        t("memeGenerator", "image-load-error", "Failed to load image")
      );
    }
  }

  function createTextRow(index: number) {
    if (!textElementsContainer) return;
    let row: HTMLElement | null = null;
    if (rowTemplate && rowTemplate.content) {
      const node = rowTemplate.content.querySelector<HTMLElement>("[data-text-row]");
      if (node) row = node.cloneNode(true) as HTMLElement;
    }
    if (!row) {
      row = createEl("div", "flex gap-1");
      row.dataset.textRow = "";
      const textInput = document.createElement("input");
      textInput.type = "text";
      textInput.dataset.textInput = "";
      textInput.className = "flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1";
      const range = document.createElement("input");
      range.type = "range";
      range.min = "0";
      range.max = "60";
      range.value = "24";
      range.dataset.fontSize = "";
      range.className = "w-24";
      const colorBtn = document.createElement("button");
      colorBtn.type = "button";
      colorBtn.dataset.colorPicker = "color";
      const colorSwatch = document.createElement("span");
      colorSwatch.dataset.colorSwatch = "";
      colorBtn.appendChild(colorSwatch);
      const bgBtn = document.createElement("button");
      bgBtn.type = "button";
      bgBtn.dataset.colorPicker = "bg";
      const bgSwatch = document.createElement("span");
      bgSwatch.dataset.colorSwatch = "";
      bgBtn.appendChild(bgSwatch);
      row.append(textInput, range, colorBtn, bgBtn);
    }

    const element = state.textElements[index];
    const textInput = row.querySelector<HTMLInputElement>("[data-text-input]");
    const fontSizeInput = row.querySelector<HTMLInputElement>("[data-font-size]");
    if (textInput) {
      textInput.value = element ? element.text : "";
      textInput.addEventListener("input", () => {
        const target = state.textElements[index];
        if (!target) return;
        target.text = textInput.value;
        draw();
      });
    }
    if (fontSizeInput) {
      fontSizeInput.value = String(element ? element.fontSize : 24);
      fontSizeInput.addEventListener("input", () => {
        const target = state.textElements[index];
        if (!target) return;
        let value = Number(fontSizeInput.value);
        if (!Number.isFinite(value)) value = 0;
        value = Math.max(0, Math.min(60, value));
        target.fontSize = value;
        draw();
      });
    }

    const pickerButtons = Array.from(
      row.querySelectorAll<HTMLElement>("[data-color-picker]")
    );
    for (const button of pickerButtons) {
      const kind = button.dataset.colorPicker === "bg" ? "bg" : "color";
      const swatch = button.querySelector<HTMLElement>("[data-color-swatch]");
      const current = state.textElements[index];
      if (swatch && current) {
        swatch.style.backgroundColor =
          kind === "color" ? current.color : current.bgColor;
      }
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openColorPopover(button, swatch, index, kind);
      });
    }
    textElementsContainer.appendChild(row);
  }

  // Color popover state
  let activePopover = null;
  let activePopoverTrigger = null;

  function parseCssColor(input) {
    const fallback = { hex: "#ffffff", alpha: 1 };
    if (typeof input !== "string") return fallback;
    const value = input.trim();
    let match = value.match(/^#([0-9a-fA-F]{3})$/);
    if (match) {
      const h = match[1];
      return {
        hex: `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`.toLowerCase(),
        alpha: 1,
      };
    }
    match = value.match(/^#([0-9a-fA-F]{6})$/);
    if (match) return { hex: `#${match[1]}`.toLowerCase(), alpha: 1 };
    match = value.match(/^#([0-9a-fA-F]{8})$/);
    if (match) {
      const hex = `#${match[1].slice(0, 6)}`.toLowerCase();
      const alpha = parseInt(match[1].slice(6, 8), 16) / 255;
      return { hex, alpha };
    }
    match = value.match(
      /^rgba?\(\s*([0-9.]+%?)\s*,\s*([0-9.]+%?)\s*,\s*([0-9.]+%?)(?:\s*,\s*([0-9.]+))?\s*\)$/i
    );
    if (match) {
      const channel = (part) => {
        if (part.endsWith("%")) {
          return Math.max(
            0,
            Math.min(255, Math.round((parseFloat(part) / 100) * 255))
          );
        }
        return Math.max(0, Math.min(255, Math.round(parseFloat(part))));
      };
      const r = channel(match[1]);
      const g = channel(match[2]);
      const b = channel(match[3]);
      let alpha = match[4] !== undefined ? parseFloat(match[4]) : 1;
      if (!Number.isFinite(alpha)) alpha = 1;
      alpha = Math.max(0, Math.min(1, alpha));
      const hex =
        "#" +
        [r, g, b]
          .map((n) => n.toString(16).padStart(2, "0"))
          .join("");
      return { hex, alpha };
    }
    return fallback;
  }

  function formatCssColor(hex, alpha) {
    const normalized = String(hex || "#ffffff").toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(normalized)) return normalized;
    if (alpha >= 0.999) return normalized;
    const r = parseInt(normalized.slice(1, 3), 16);
    const g = parseInt(normalized.slice(3, 5), 16);
    const b = parseInt(normalized.slice(5, 7), 16);
    const a = Math.round(Math.max(0, Math.min(1, alpha)) * 1000) / 1000;
    return `rgba(${r}, ${g}, ${b}, ${a})`;
  }

  function closeColorPopover() {
    if (activePopover && activePopover.parentNode) {
      activePopover.parentNode.removeChild(activePopover);
    }
    activePopover = null;
    activePopoverTrigger = null;
  }

  function openColorPopover(button, swatch, index, kind) {
    if (activePopover && activePopoverTrigger === button) {
      closeColorPopover();
      return;
    }
    closeColorPopover();
    const element = state.textElements[index];
    if (!element || !swatch) return;
    const initialValue = kind === "color" ? element.color : element.bgColor;
    let parsed = parseCssColor(initialValue);
    let currentHex = parsed.hex;
    let currentAlpha = parsed.alpha;

    const popover = createEl("div", "color-picker-popover");
    popover.dataset.colorPopover = kind;
    popover.style.position = "fixed";

    const palette = createEl("div", "grid grid-cols-6 gap-1 mb-2");
    const presetColors = [
      "#ffffff",
      "#000000",
      "#ef4444",
      "#f97316",
      "#f59e0b",
      "#eab308",
      "#22c55e",
      "#06b6d4",
      "#3b82f6",
      "#8b5cf6",
      "#ec4899",
      "transparent",
    ];
    const nativeInput = document.createElement("input");
    nativeInput.type = "color";
    nativeInput.value = currentHex;
    nativeInput.dataset.colorNative = "";
    nativeInput.className = "w-full h-8 rounded border border-input bg-transparent cursor-pointer";
    nativeInput.setAttribute("aria-label", kind === "color" ? "Text color" : "Background color");

    const alphaWrap = createEl("label", "flex items-center gap-2 mt-2 text-xs");
    const alphaLabel = createEl("span", "", "Alpha");
    const alphaInput = document.createElement("input");
    alphaInput.type = "range";
    alphaInput.min = "0";
    alphaInput.max = "100";
    alphaInput.step = "1";
    alphaInput.value = String(Math.round(currentAlpha * 100));
    alphaInput.dataset.colorAlpha = "";
    alphaInput.className = "flex-1";
    const alphaValue = createEl(
      "span",
      "w-8 text-right",
      String(Math.round(currentAlpha * 100))
    );
    alphaWrap.append(alphaLabel, alphaInput, alphaValue);

    function updateColor(nextHex, nextAlpha, syncInputs) {
      currentHex = nextHex;
      currentAlpha = Math.max(0, Math.min(1, nextAlpha));
      const css = formatCssColor(currentHex, currentAlpha);
      swatch.style.backgroundColor = css;
      const target = state.textElements[index];
      if (target) {
        if (kind === "color") target.color = css;
        else target.bgColor = css;
      }
      if (syncInputs) {
        if (/^#[0-9a-f]{6}$/i.test(currentHex)) nativeInput.value = currentHex;
        alphaInput.value = String(Math.round(currentAlpha * 100));
        alphaValue.textContent = String(Math.round(currentAlpha * 100));
      }
      draw();
    }

    for (const preset of presetColors) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "w-6 h-6 rounded border border-white/30 cursor-pointer";
      btn.title = preset === "transparent" ? "Transparent" : preset;
      btn.setAttribute("aria-label", preset === "transparent" ? "Transparent" : preset);
      if (preset === "transparent") {
        btn.style.backgroundColor = "transparent";
        btn.style.backgroundImage =
          "linear-gradient(45deg, #666 25%, transparent 25%), linear-gradient(-45deg, #666 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #666 75%), linear-gradient(-45deg, transparent 75%, #666 75%)";
        btn.style.backgroundSize = "8px 8px";
        btn.style.backgroundPosition = "0 0, 0 4px, 4px -4px, -4px 0px";
      } else {
        btn.style.backgroundColor = preset;
      }
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (preset === "transparent") {
          updateColor("#ffffff", 0, true);
        } else {
          const parsedPreset = parseCssColor(preset);
          updateColor(parsedPreset.hex, 1, true);
        }
      });
      palette.appendChild(btn);
    }

    nativeInput.addEventListener("input", () => {
      const parsedNative = parseCssColor(nativeInput.value);
      updateColor(parsedNative.hex, currentAlpha, false);
    });
    alphaInput.addEventListener("input", () => {
      const alpha = Number(alphaInput.value) / 100;
      alphaValue.textContent = String(Math.round(Number(alphaInput.value)));
      updateColor(currentHex, Number.isFinite(alpha) ? alpha : 1, false);
    });

    popover.append(palette, nativeInput, alphaWrap);
    document.body.appendChild(popover);

    try {
      const rect = button.getBoundingClientRect();
      const viewportWidth = window.innerWidth || 1024;
      const width = 208;
      const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
      const top = rect.bottom + 6;
      popover.style.left = `${left}px`;
      popover.style.top = `${Math.max(8, top)}px`;
    } catch (_) {
      // keep default positioning
    }

    activePopover = popover;
    activePopoverTrigger = button;
  }

  document.addEventListener("mousedown", (event) => {
    if (!activePopover) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (
      activePopover.contains(target) ||
      (activePopoverTrigger && activePopoverTrigger.contains(target))
    ) {
      return;
    }
    closeColorPopover();
  });
  document.addEventListener("touchstart", (event) => {
    if (!activePopover) return;
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (
      activePopover.contains(target) ||
      (activePopoverTrigger && activePopoverTrigger.contains(target))
    ) {
      return;
    }
    closeColorPopover();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && activePopover) {
      closeColorPopover();
    }
  });

  function dragPoint(event: MouseEvent | TouchEvent | PointerEvent) {
    if (!preview) return null;
    const rect = preview.getBoundingClientRect();
    if ("touches" in event) {
      const touch = event.touches[0];
      if (touch) {
        return {
          x: touch.clientX - rect.left,
          y: touch.clientY - rect.top,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    if ("changedTouches" in event) {
      const touch = event.changedTouches[0];
      if (touch) {
        return {
          x: touch.clientX - rect.left,
          y: touch.clientY - rect.top,
          width: rect.width,
          height: rect.height,
        };
      }
    }
    const clientX = "clientX" in event ? event.clientX : NaN;
    const clientY = "clientY" in event ? event.clientY : NaN;
    if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
      width: rect.width,
      height: rect.height,
    };
  }

  function onDragStart(event: MouseEvent | TouchEvent | PointerEvent) {
    const point = dragPoint(event);
    if (!point) return;
    event.preventDefault();
    state.selected = -1;
    state.drag = null;
    for (let i = 0; i < state.textElements.length; i++) {
      if (isPointInsideElement(point.x, point.y, state.textElements[i])) {
        state.selected = i;
        state.drag = {
          index: i,
          startX: point.x,
          startY: point.y,
        };
      }
    }
  }

  function onDragMove(event: MouseEvent | TouchEvent | PointerEvent) {
    if (!state.drag) return;
    const point = dragPoint(event);
    if (!point) return;
    if (event.cancelable) event.preventDefault();
    const index = state.drag.index;
    const element = state.textElements[index];
    if (!element) {
      state.drag = null;
      return;
    }
    const dx = point.x - state.drag.startX;
    const dy = point.y - state.drag.startY;
    state.drag.startX = point.x;
    state.drag.startY = point.y;
    if (!ctx) return;
    const rect = boundingRectanglePosition(
      element,
      ctx,
      state.logicalWidth,
      state.logicalHeight
    );
    const width = state.logicalWidth || point.width || 0;
    const height = state.logicalHeight || point.height || 0;
    let nx = element.x + dx;
    let ny = element.y + dy;
    nx = Math.max(PADDING, Math.min(nx, width - rect.w + PADDING));
    ny = Math.max(PADDING, Math.min(ny, height - rect.h + PADDING));
    if (!Number.isFinite(nx)) nx = element.x;
    if (!Number.isFinite(ny)) ny = element.y;
    element.x = nx;
    element.y = ny;
    draw();
  }

  function onDragEnd(event: Event) {
    if (!state.drag) return;
    if (event && event.cancelable) event.preventDefault();
    state.drag = null;
    state.selected = -1;
  }

  if (preview) {
    if (typeof window.PointerEvent === "function") {
      preview.addEventListener("pointerdown", (event) => {
        try {
          if (preview.setPointerCapture) preview.setPointerCapture((event as PointerEvent).pointerId);
        } catch (_) {
          // ignore
        }
        onDragStart(event);
      });
      preview.addEventListener("pointermove", onDragMove);
      preview.addEventListener("pointerup", onDragEnd);
      preview.addEventListener("pointercancel", onDragEnd);
    } else {
      preview.addEventListener("mousedown", onDragStart);
      preview.addEventListener("mousemove", onDragMove);
      preview.addEventListener("mouseup", onDragEnd);
      preview.addEventListener("mouseleave", onDragEnd);
      preview.addEventListener("touchstart", onDragStart, { passive: false });
      preview.addEventListener("touchmove", onDragMove, { passive: false });
      preview.addEventListener("touchend", onDragEnd);
      preview.addEventListener("touchcancel", onDragEnd);
    }
  }

  if (topPaddingInput) {
    topPaddingInput.addEventListener("change", () => {
      state.topPadding = !!topPaddingInput.checked;
      draw();
    });
  }
  if (bottomPaddingInput) {
    bottomPaddingInput.addEventListener("change", () => {
      state.bottomPadding = !!bottomPaddingInput.checked;
      draw();
    });
  }
  if (addTextButton) {
    addTextButton.addEventListener("click", () => {
      const index = state.textElements.length;
      state.textElements.push({ ...defaultText });
      createTextRow(index);
      draw();
    });
  }

  if (downloadButton) {
    downloadButton.disabled = true;
    downloadButton.addEventListener("click", () => {
      if (!state.imageLoaded || !state.image || state.downloadBroken) return;
      const failDownload = () => {
        state.downloadBroken = true;
        if (downloadButton) downloadButton.disabled = true;
        const message = t(
          "memeGenerator",
          "download-error",
          "Failed to download image"
        );
        console.warn(message);
        try {
          window.alert(message);
        } catch (_) {
          // ignore
        }
      };

      const handleBlob = (blob) => {
        try {
          if (!blob) {
            failDownload();
            return;
          }
          const textPart = state.textElements
            .map((element) => sanitizeFilenamePart(element.text))
            .filter(Boolean)
            .join("_");
          const filename = textPart
            ? `qasrelmemez_${textPart}.png`
            : "qasrelmemez.png";
          const objectUrl = URL.createObjectURL(blob);
          try {
            triggerAnchorDownload(objectUrl, filename);
          } finally {
            window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
          }
          const params: { text_elements: number; source_url?: string } = {
            text_elements: state.textElements.length,
          };
          if (sourceURL) params.source_url = sourceURL;
          sendEvent("meme_generated", params);
        } catch (err) {
          console.warn("Failed to export generated meme:", err);
          failDownload();
        }
      };

      try {
        if (typeof canvas.toBlob !== "function") {
          failDownload();
          return;
        }
        canvas.toBlob(handleBlob, "image/png");
      } catch (err) {
        console.warn("Failed to export generated meme:", err);
        failDownload();
      }
    });
  }

  if (fileInput) {
    fileInput.addEventListener("change", () => {
      const file =
        fileInput.files && fileInput.files.length > 0 ? fileInput.files[0] : null;
      if (!file) return;
      if (state.fileObjectUrl) {
        try {
          URL.revokeObjectURL(state.fileObjectUrl);
        } catch (_) {
          // ignore
        }
        state.fileObjectUrl = "";
      }
      try {
        state.fileObjectUrl = URL.createObjectURL(file);
        imageURL = state.fileObjectUrl;
        loadImage(imageURL);
      } catch (err) {
        console.warn("Failed to create image URL:", err);
        showImageError(
          t("memeGenerator", "image-load-error", "Failed to load image")
        );
      }
    });
  }

  window.addEventListener("resize", () => {
    updateLogicalWidth();
    if (state.imageLoaded) draw();
    else renderBorders();
  });

  // Initial rows and borders.
  for (let i = 0; i < state.textElements.length; i++) {
    createTextRow(i);
  }
  updateLogicalWidth();
  renderBorders();

  if (imageURL) {
    if (uploadSection) {
      uploadSection.hidden = true;
      uploadSection.classList.add("hidden");
    }
    loadImage(imageURL);
  }
}

/* --------------------------------------------------------------------------
 * Admin page
 * -------------------------------------------------------------------------- */

let adminLoginEl: HTMLElement | null = null;
let adminPanelEl: HTMLElement | null = null;
let adminLoginForm: HTMLFormElement | null = null;
let adminLoginErrorEl: HTMLElement | null = null;
let adminGeneration = 0;
let pendingLoadSeq = 0;
let bannerSaving = false;
let bannerFeedbackTimer: number | null = null;

function getAdminToken() {
  try {
    const raw = localStorage.getItem("user");
    if (!raw) return "";
    const user = JSON.parse(raw);
    if (
      user &&
      typeof user === "object" &&
      user.role === "admin" &&
      typeof user.token === "string" &&
      user.token
    ) {
      return user.token;
    }
  } catch (_) {
    // ignore malformed storage
  }
  return "";
}

function isAdminAuthenticated() {
  return !!getAdminToken();
}

function removeStoredAdminUser() {
  try {
    localStorage.removeItem("user");
  } catch (_) {
    // ignore
  }
}

function clearAdminUI() {
  adminGeneration += 1;
  pendingLoadSeq += 1;
  bannerSaving = false;
  if (bannerFeedbackTimer) {
    window.clearTimeout(bannerFeedbackTimer);
    bannerFeedbackTimer = null;
  }

  const pendingEl = document.querySelector<HTMLElement>("[data-admin-pending]");
  if (pendingEl) pendingEl.replaceChildren();
  const pendingCount = document.querySelector<HTMLElement>("[data-admin-pending-count]");
  if (pendingCount) pendingCount.textContent = "";

  const searchResult = document.querySelector<HTMLElement>("[data-admin-search-result]");
  if (searchResult) searchResult.replaceChildren();
  const lookupInput = document.querySelector<HTMLInputElement>("[data-admin-lookup-input]");
  if (lookupInput) lookupInput.value = "";

  const preview = document.querySelector<HTMLElement>("[data-banner-preview]");
  if (preview) preview.replaceChildren();
  const textEl = document.querySelector<HTMLInputElement>("[data-banner-text]");
  if (textEl) textEl.value = "";
  const bgEl = document.querySelector<HTMLInputElement>("[data-banner-bg]");
  if (bgEl) bgEl.value = "#1d4ed8";
  const fgEl = document.querySelector<HTMLInputElement>("[data-banner-fg]");
  if (fgEl) fgEl.value = "#ffffff";
  const saveBtn = document.querySelector<HTMLButtonElement>("[data-banner-save]");
  if (saveBtn) {
    saveBtn.disabled = false;
    saveBtn.textContent = "Save";
  }
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-banner-clear]");
  if (clearBtn) {
    clearBtn.disabled = false;
    clearBtn.textContent = "Clear banner";
  }
  const status = document.querySelector<HTMLElement>("[data-banner-status]");
  if (status) {
    status.textContent = "";
    status.hidden = true;
  }

  // Close an open edit/upload dialog if it belongs to the admin session.
  const dialog = document.getElementById("meme-dialog") as HTMLDialogElement | null;
  if (dialog && dialog.open) {
    closeDialog(dialog);
  }
}

function showAdminLogin() {
  adminGeneration += 1;
  if (adminLoginEl) adminLoginEl.hidden = false;
  if (adminPanelEl) adminPanelEl.hidden = true;
  if (adminLoginErrorEl) {
    adminLoginErrorEl.hidden = true;
    adminLoginErrorEl.textContent = "";
  }
  clearAdminUI();
  stopAndResetAdminTimelines();
}

function showAdminPanel() {
  if (!isAdminAuthenticated()) {
    showAdminLogin();
    return;
  }
  if (adminLoginEl) adminLoginEl.hidden = true;
  if (adminPanelEl) adminPanelEl.hidden = false;
  loadBanner();
  loadPendingMemes();
  startAdminTimelines();
}

function handleAdminUnauthorized() {
  removeStoredAdminUser();
  showAdminLogin();
}

function adminColorOrDefault(value, fallback) {
  const str = String(value || "");
  return /^#[0-9a-fA-F]{6}$/.test(str) ? str : fallback;
}

function splitBannerText(text) {
  const input = String(text || "");
  const regex = /(https?:\/\/[^\s]+)/g;
  const parts = [];
  let lastIndex = 0;
  let match;
  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ text: input.slice(lastIndex, match.index), link: "" });
    }
    const raw = match[0];
    let link = "";
    try {
      const parsed = new URL(raw);
      if (
        parsed.host &&
        (parsed.protocol === "http:" || parsed.protocol === "https:")
      ) {
        link = raw;
      }
    } catch (_) {
      link = "";
    }
    parts.push({ text: raw, link });
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < input.length) {
    parts.push({ text: input.slice(lastIndex), link: "" });
  }
  if (parts.length === 0) parts.push({ text: input, link: "" });
  return parts;
}

function renderBannerInto(container, text, bgColor, fgColor) {
  if (!container) return;
  container.replaceChildren();
  if (!String(text || "").trim()) return;
  const bg = adminColorOrDefault(bgColor, "#1d4ed8");
  const fg = adminColorOrDefault(fgColor, "#ffffff");
  const outer = createEl(
    "div",
    "w-full px-4 py-2 text-center text-sm font-medium"
  );
  outer.style.backgroundColor = bg;
  outer.style.color = fg;
  outer.setAttribute("dir", "rtl");
  outer.setAttribute("lang", "ar");

  for (const segment of splitBannerText(text)) {
    if (segment.link) {
      const anchor = document.createElement("a");
      anchor.href = segment.link;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.className = "underline font-semibold";
      anchor.style.color = fg;
      anchor.textContent = segment.text;
      outer.appendChild(anchor);
    } else {
      outer.appendChild(document.createTextNode(segment.text));
    }
  }
  container.appendChild(outer);
}

function updateBannerPreview() {
  const preview = document.querySelector<HTMLElement>("[data-banner-preview]");
  const textEl = document.querySelector<HTMLInputElement>("[data-banner-text]");
  const bgEl = document.querySelector<HTMLInputElement>("[data-banner-bg]");
  const fgEl = document.querySelector<HTMLInputElement>("[data-banner-fg]");
  if (!preview) return;
  renderBannerInto(
    preview,
    textEl ? textEl.value : "",
    bgEl ? bgEl.value : "#1d4ed8",
    fgEl ? fgEl.value : "#ffffff"
  );
}

function setBannerStatus(message, isError) {
  const saveBtn = document.querySelector<HTMLButtonElement>("[data-banner-save]");
  if (!saveBtn || !saveBtn.parentNode) return;
  let status = document.querySelector<HTMLElement>("[data-banner-status]");
  if (!status) {
    status = createEl("span", "text-xs self-center");
    status.dataset.bannerStatus = "true";
    saveBtn.parentNode.appendChild(status);
  }
  status.textContent = message || "";
  status.hidden = !message;
  status.className = `text-xs self-center ${
    isError ? "text-red-400" : "text-green-400"
  }`;
}

async function loadBanner() {
  const epoch = adminGeneration;
  try {
    const response = await fetch("/api/banner");
    if (epoch !== adminGeneration || !isAdminAuthenticated()) return;
    if (!response.ok) return;
    const data = await response.json();
    if (epoch !== adminGeneration || !isAdminAuthenticated()) return;
    const textEl = document.querySelector<HTMLInputElement>("[data-banner-text]");
    const bgEl = document.querySelector<HTMLInputElement>("[data-banner-bg]");
    const fgEl = document.querySelector<HTMLInputElement>("[data-banner-fg]");
    if (textEl && typeof data.text === "string") textEl.value = data.text;
    if (bgEl) bgEl.value = adminColorOrDefault(data.bgColor, "#1d4ed8");
    if (fgEl) fgEl.value = adminColorOrDefault(data.fgColor, "#ffffff");
    updateBannerPreview();
  } catch (err) {
    console.warn("Failed to load banner:", err);
  }
}

async function saveBanner(text, trigger) {
  if (bannerSaving) return;
  const token = getAdminToken();
  if (!token) {
    handleAdminUnauthorized();
    return;
  }
  const textEl = document.querySelector<HTMLInputElement>("[data-banner-text]");
  const bgEl = document.querySelector<HTMLInputElement>("[data-banner-bg]");
  const fgEl = document.querySelector<HTMLInputElement>("[data-banner-fg]");
  const saveBtn = document.querySelector<HTMLButtonElement>("[data-banner-save]");
  const clearBtn = document.querySelector<HTMLButtonElement>("[data-banner-clear]");
  const payload = {
    text: String(text || ""),
    bgColor: bgEl ? bgEl.value : "#1d4ed8",
    fgColor: fgEl ? fgEl.value : "#ffffff",
  };
  if (textEl) textEl.value = payload.text;

  bannerSaving = true;
  if (saveBtn) {
    saveBtn.disabled = true;
    if (trigger !== "clear") saveBtn.textContent = "Saving...";
  }
  if (clearBtn) {
    clearBtn.disabled = true;
    if (trigger === "clear") clearBtn.textContent = "Clearing...";
  }
  setBannerStatus("", false);

  try {
    const response = await fetch("/api/admin/banner", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) {
      handleAdminUnauthorized();
      return;
    }
    if (!response.ok) throw new Error(`Banner save failed: ${response.status}`);
    bannerSaving = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = trigger === "clear" ? "Save" : "Saved";
    }
    if (clearBtn) {
      clearBtn.disabled = false;
      clearBtn.textContent = "Clear banner";
    }
    if (trigger === "clear") {
      setBannerStatus("Cleared", false);
    } else {
      setBannerStatus("Saved", false);
    }
    if (bannerFeedbackTimer) window.clearTimeout(bannerFeedbackTimer);
    bannerFeedbackTimer = window.setTimeout(() => {
      bannerFeedbackTimer = null;
      if (saveBtn && !bannerSaving) {
        saveBtn.textContent = "Save";
        saveBtn.disabled = false;
      }
      if (clearBtn && !bannerSaving) {
        clearBtn.textContent = "Clear banner";
        clearBtn.disabled = false;
      }
      setBannerStatus("", false);
    }, 1500);
  } catch (err) {
    console.warn("Failed to save banner:", err);
    bannerSaving = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = "Save";
    }
    if (clearBtn) {
      clearBtn.disabled = false;
      clearBtn.textContent = "Clear banner";
    }
    setBannerStatus("Failed to save banner", true);
  }
}

function renderPendingLoading() {
  const pendingEl = document.querySelector<HTMLElement>("[data-admin-pending]");
  if (!pendingEl) return;
  pendingEl.replaceChildren(createEl("p", "text-gray-500", "Loading..."));
  const countEl = document.querySelector<HTMLElement>("[data-admin-pending-count]");
  if (countEl) countEl.textContent = "";
}

function renderPendingEmpty() {
  const pendingEl = document.querySelector<HTMLElement>("[data-admin-pending]");
  if (!pendingEl) return;
  pendingEl.replaceChildren(
    createEl("p", "text-gray-500", "No pending memes 🎉")
  );
  const countEl = document.querySelector<HTMLElement>("[data-admin-pending-count]");
  if (countEl) countEl.textContent = "";
}

function renderPendingError() {
  const pendingEl = document.querySelector<HTMLElement>("[data-admin-pending]");
  if (!pendingEl) return;
  pendingEl.replaceChildren(
    createEl("p", "text-red-400", "Failed to load pending memes")
  );
}

function createPendingCard(meme, epoch, token) {
  const card = createEl(
    "div",
    "flex flex-col gap-2 border rounded-lg p-3 bg-white text-black shadow-sm"
  );
  card.dataset.pendingCard = "true";
  card.dataset.memeId = String(meme.id || "");

  const imageWrap = createEl("div", "relative w-full aspect-square");
  const img = document.createElement("img");
  const mediaUrl = meme.media_url !== undefined ? String(meme.media_url) : "";
  img.src = getMemeImageURL(mediaUrl);
  img.alt = String(meme.name || "");
  img.loading = "lazy";
  img.className = "absolute inset-0 w-full h-full object-contain rounded";
  imageWrap.appendChild(img);

  const nameEl = createEl(
    "p",
    "text-sm font-medium truncate",
    meme.name !== undefined ? String(meme.name) : ""
  );
  const tags = Array.isArray(meme.tags) ? meme.tags.map(String) : [];
  const tagsEl = createEl("p", "text-xs text-gray-500 truncate", tags.join(", "));

  const actions = createEl("div", "flex gap-2");
  const approveBtn = createEl(
    "button",
    "flex-1 inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 bg-primary text-primary-foreground shadow hover:bg-primary/90 h-9 px-4 py-2",
    "Approve"
  ) as HTMLButtonElement;
  approveBtn.type = "button";
  const deleteBtn = createEl(
    "button",
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 bg-destructive text-destructive-foreground shadow-sm hover:bg-destructive/90 h-9 px-4 py-2",
    "Delete"
  ) as HTMLButtonElement;
  deleteBtn.type = "button";
  actions.append(approveBtn, deleteBtn);

  approveBtn.addEventListener("click", async () => {
    if (approveBtn.disabled) return;
    if (epoch !== adminGeneration) return;
    approveBtn.disabled = true;
    deleteBtn.disabled = true;
    approveBtn.textContent = "Approving...";
    try {
      const response = await fetch(
        `/api/admin/meme/${encodeURIComponent(String(meme.id || ""))}/approve`,
        {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (epoch !== adminGeneration) return;
      if (response.status === 401) {
        handleAdminUnauthorized();
        return;
      }
      if (!response.ok) throw new Error(`Approve failed: ${response.status}`);
      loadPendingMemes();
    } catch (err) {
      console.warn("Failed to approve meme:", err);
      if (epoch !== adminGeneration) return;
      approveBtn.disabled = false;
      deleteBtn.disabled = false;
      approveBtn.textContent = "Approve";
      try {
        window.alert("Failed to approve");
      } catch (_) {
        // ignore
      }
    }
  });

  deleteBtn.addEventListener("click", async () => {
    if (deleteBtn.disabled) return;
    if (epoch !== adminGeneration) return;
    let confirmed = false;
    try {
      confirmed = window.confirm("Delete this meme?");
    } catch (_) {
      confirmed = false;
    }
    if (!confirmed) return;
    approveBtn.disabled = true;
    deleteBtn.disabled = true;
    try {
      const response = await fetch(
        `/api/admin/meme/${encodeURIComponent(String(meme.id || ""))}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (epoch !== adminGeneration) return;
      if (response.status === 401) {
        handleAdminUnauthorized();
        return;
      }
      if (!response.ok) throw new Error(`Delete failed: ${response.status}`);
      loadPendingMemes();
    } catch (err) {
      console.warn("Failed to delete meme:", err);
      if (epoch !== adminGeneration) return;
      approveBtn.disabled = false;
      deleteBtn.disabled = false;
      try {
        window.alert("Failed to delete");
      } catch (_) {
        // ignore
      }
    }
  });

  card.append(imageWrap, nameEl, tagsEl, actions);
  return card;
}

async function loadPendingMemes() {
  const pendingEl = document.querySelector<HTMLElement>("[data-admin-pending]");
  if (!pendingEl) return;
  const token = getAdminToken();
  if (!token) {
    handleAdminUnauthorized();
    return;
  }
  const epoch = adminGeneration;
  const seq = ++pendingLoadSeq;
  renderPendingLoading();
  try {
    const response = await fetch("/api/admin/memes/pending", {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
    });
    if (epoch !== adminGeneration || seq !== pendingLoadSeq) return;
    if (response.status === 401) {
      handleAdminUnauthorized();
      return;
    }
    if (!response.ok) throw new Error(`Pending fetch failed: ${response.status}`);
    const data = await response.json();
    if (epoch !== adminGeneration || seq !== pendingLoadSeq) return;
    const memes = data && Array.isArray(data.memes) ? data.memes : [];
    const countEl = document.querySelector<HTMLElement>("[data-admin-pending-count]");
    if (memes.length === 0) {
      renderPendingEmpty();
      return;
    }
    if (countEl) countEl.textContent = `(${memes.length})`;
    pendingEl.replaceChildren();
    for (const meme of memes) {
      pendingEl.appendChild(createPendingCard(meme, epoch, token));
    }
  } catch (err) {
    if (epoch !== adminGeneration || seq !== pendingLoadSeq) return;
    console.warn("Failed to load pending memes:", err);
    renderPendingError();
  }
}

async function refreshAdminMemeCard(id) {
  const token = getAdminToken();
  if (!token || !id) return;
  try {
    const response = await fetch(
      `/partials/admin/meme/${encodeURIComponent(id)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      }
    );
    if (response.status === 401) {
      handleAdminUnauthorized();
      return;
    }
    if (!response.ok) return;
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const fragmentItem = doc.querySelector<HTMLElement>(".timeline-item");
    if (!fragmentItem) return;
    const wrappers = Array.from(
      document.querySelectorAll<HTMLElement>("[data-admin-card]")
    ).filter((wrapper) => wrapper.dataset.memeId === String(id));
    for (const wrapper of wrappers) {
      const timelineItem = wrapper.closest(".timeline-item");
      if (timelineItem && timelineItem.parentNode) {
        timelineItem.parentNode.replaceChild(
          document.importNode(fragmentItem, true),
          timelineItem
        );
      } else if (wrapper.parentNode) {
        const newWrapper = fragmentItem.querySelector<HTMLElement>("[data-admin-card]");
        if (newWrapper) {
          wrapper.parentNode.replaceChild(
            document.importNode(newWrapper, true),
            wrapper
          );
        }
      }
    }
  } catch (err) {
    console.warn("Failed to refresh admin meme card:", err);
  }
}

function handleAdminEditClick(event: Event, editButton: Element) {
  event.preventDefault();
  event.stopPropagation();
  const adminCard = editButton.closest<HTMLElement>("[data-admin-card]");
  const innerCard = adminCard
    ? adminCard.querySelector<HTMLElement>("[data-meme-card]")
    : editButton.closest<HTMLElement>("[data-meme-card]");
  const source = adminCard || innerCard;
  if (!source) return;
  const id = (adminCard && adminCard.dataset.memeId) || "";
  const name =
    (adminCard && adminCard.dataset.name) ||
    (innerCard && innerCard.dataset.name) ||
    "";
  const tags = parseTagsJSON(
    (adminCard && adminCard.dataset.tags) ||
      (innerCard && innerCard.dataset.tags) ||
      "[]"
  );
  const imageUrl =
    (adminCard && adminCard.dataset.imageUrl) ||
    (innerCard && innerCard.dataset.imageUrl) ||
    "";
  if (!id) return;
  if (typeof openAdminEditDialog === "function") {
    openAdminEditDialog({ id, name, tags, imageUrl });
  }
}

async function handleAdminDeleteClick(
  event: Event,
  deleteButton: HTMLButtonElement
) {
  event.preventDefault();
  event.stopPropagation();
  const adminCard = deleteButton.closest<HTMLElement>("[data-admin-card]");
  if (!adminCard) return;
  const id = adminCard.dataset.memeId || "";
  if (!id) return;
  let confirmed = false;
  try {
    confirmed = window.confirm(`Delete meme with id: ${id}`);
  } catch (_) {
    confirmed = false;
  }
  if (!confirmed) return;
  const token = getAdminToken();
  if (!token) {
    handleAdminUnauthorized();
    return;
  }
  deleteButton.disabled = true;
  try {
    const response = await fetch(
      `/api/admin/meme/${encodeURIComponent(id)}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    if (response.status === 401) {
      handleAdminUnauthorized();
      return;
    }
    if (!response.ok) throw new Error(`Delete failed: ${response.status}`);
    const dialog = document.getElementById("meme-dialog") as HTMLDialogElement | null;
    if (
      dialog &&
      dialog.open &&
      dialog.dataset.mode === "edit" &&
      dialog.dataset.editId === id
    ) {
      closeDialog(dialog);
    }
    const item = adminCard.closest(".timeline-item");
    if (item && item.parentNode) item.parentNode.removeChild(item);
    else if (adminCard.parentNode) adminCard.parentNode.removeChild(adminCard);
  } catch (err) {
    console.warn("Failed to delete meme:", err);
    if (!deleteButton.isConnected) return;
    deleteButton.disabled = false;
    try {
      window.alert("Failed to delete");
    } catch (_) {
      // ignore
    }
  }
}

function initAdmin() {
  adminLoginEl = document.querySelector<HTMLElement>("[data-admin-login]");
  adminPanelEl = document.querySelector<HTMLElement>("[data-admin-panel]");
  if (!adminLoginEl && !adminPanelEl) return;

  adminLoginForm = adminLoginEl
    ? adminLoginEl.querySelector<HTMLFormElement>("form")
    : null;
  adminLoginErrorEl = document.querySelector<HTMLElement>("[data-admin-login-error]");

  if (adminLoginForm) {
    adminLoginForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const usernameInput = adminLoginForm.querySelector<HTMLInputElement>(
        'input[name="username"]'
      );
      const passwordInput = adminLoginForm.querySelector<HTMLInputElement>(
        'input[name="password"]'
      );
      const username = usernameInput ? usernameInput.value : "";
      const password = passwordInput ? passwordInput.value : "";
      if (!username || !password) return;
      const submitBtn = adminLoginForm.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      if (adminLoginErrorEl) {
        adminLoginErrorEl.hidden = true;
        adminLoginErrorEl.textContent = "";
      }
      try {
        let credentials;
        try {
          credentials = btoa(`${username}:${password}`);
        } catch (_) {
          credentials = "";
        }
        if (!credentials) throw new Error("Invalid credentials");
        const response = await fetch("/api/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${credentials}`,
          },
        });
        if (!response.ok) throw new Error("Login failed");
        const data = await response.json();
        if (
          !data ||
          typeof data !== "object" ||
          typeof data.token !== "string" ||
          !data.token ||
          data.role !== "admin"
        ) {
          throw new Error("Invalid login response");
        }
        try {
          localStorage.setItem(
            "user",
            JSON.stringify({ token: data.token, role: data.role })
          );
        } catch (_) {
          throw new Error("Failed to store login");
        }
        if (passwordInput) passwordInput.value = "";
        showAdminPanel();
      } catch (err) {
        console.warn("Admin login failed:", err);
        if (adminLoginErrorEl) {
          adminLoginErrorEl.textContent = "Invalid username or password";
          adminLoginErrorEl.hidden = false;
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }

  const logoutButton = document.querySelector<HTMLElement>("[data-admin-logout]");
  if (logoutButton) {
    logoutButton.addEventListener("click", (event) => {
      event.preventDefault();
      removeStoredAdminUser();
      window.location.reload();
    });
  }

  const bannerText = document.querySelector<HTMLInputElement>("[data-banner-text]");
  const bannerBg = document.querySelector<HTMLInputElement>("[data-banner-bg]");
  const bannerFg = document.querySelector<HTMLInputElement>("[data-banner-fg]");
  if (bannerText) {
    bannerText.addEventListener("input", updateBannerPreview);
  }
  if (bannerBg) {
    bannerBg.addEventListener("input", updateBannerPreview);
    bannerBg.addEventListener("change", updateBannerPreview);
  }
  if (bannerFg) {
    bannerFg.addEventListener("input", updateBannerPreview);
    bannerFg.addEventListener("change", updateBannerPreview);
  }
  const bannerSave = document.querySelector<HTMLElement>("[data-banner-save]");
  if (bannerSave) {
    bannerSave.addEventListener("click", () => {
      saveBanner(bannerText ? bannerText.value : "", "save");
    });
  }
  const bannerClear = document.querySelector<HTMLElement>("[data-banner-clear]");
  if (bannerClear) {
    bannerClear.addEventListener("click", () => {
      if (bannerText) bannerText.value = "";
      updateBannerPreview();
      saveBanner("", "clear");
    });
  }

  const lookupForm = document.querySelector<HTMLElement>("[data-admin-lookup-form]");
  if (lookupForm) {
    lookupForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const input = lookupForm.querySelector<HTMLInputElement>("[data-admin-lookup-input]") ||
        lookupForm.querySelector<HTMLInputElement>('input[name="query"]');
      const raw = input ? input.value.trim() : "";
      if (!raw) return;
      let id = raw;
      if (raw.startsWith("http")) {
        try {
          const url = new URL(raw);
          const segments = url.pathname.split("/").filter(Boolean);
          id = segments.length ? segments[segments.length - 1] : "";
        } catch (_) {
          id = "";
        }
      }
      if (!id) {
        try {
          window.alert("Meme not found");
        } catch (_) {
          // ignore
        }
        return;
      }
      const token = getAdminToken();
      if (!token) {
        handleAdminUnauthorized();
        return;
      }
      try {
        const response = await fetch(
          `/partials/admin/meme/${encodeURIComponent(id)}`,
          {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
          }
        );
        if (response.status === 401) {
          handleAdminUnauthorized();
          return;
        }
        if (!response.ok) throw new Error("Meme not found");
        const html = await response.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const fragment =
          doc.querySelector<HTMLElement>("[data-fragment]") ||
          doc.querySelector<HTMLElement>(".timeline-masonry");
        const result = document.querySelector<HTMLElement>("[data-admin-search-result]");
        if (!fragment || !result) throw new Error("Invalid meme fragment");
        result.replaceChildren(document.importNode(fragment, true));
      } catch (err) {
        console.warn("Meme lookup failed:", err);
        try {
          window.alert("Meme not found");
        } catch (_) {
          // ignore
        }
      }
    });
  }

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const editButton = target.closest("[data-admin-edit]");
    if (editButton) {
      handleAdminEditClick(event, editButton);
      return;
    }
    const deleteButton = target.closest<HTMLButtonElement>("[data-admin-delete]");
    if (deleteButton) {
      handleAdminDeleteClick(event, deleteButton);
    }
  });

  if (isAdminAuthenticated()) {
    showAdminPanel();
  } else {
    showAdminLogin();
  }
}

// The edit-dialog opener is defined by initMemeDialog via this module-level
// bridge so admin card buttons and the shared dialog stay decoupled.
let openAdminEditDialog = null;

/* --------------------------------------------------------------------------
 * Boot
 * -------------------------------------------------------------------------- */

function initApp() {
  initScrollInputIntoView();
  initCards();
  initTimelines();
  initSearchPage();
  initFeedbackDialog();
  initMemeDialog();
  initGenerator();
  initAdmin();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp, { once: true });
} else {
  initApp();
}
