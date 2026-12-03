import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
  onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  orderBy,
  onSnapshot,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

import {
  firebaseConfig,
  GOOGLE_DRIVE_API_KEY,
  OWNER_EMAILS,
  APP_SETTINGS
} from "./config.js";
import {
  initEffects,
  syncEffectsTheme,
  pauseScrollAndScene,
  resumeScrollAndScene,
  scrollToTopImmediate,
  animateViewEntrance,
  animateMediaBatch
} from "./effects.js";

// ============================================================================
// 1. State & Initialization
// ============================================================================

const state = {
  user: null,
  isOwner: false,
  weddings: [],
  activeWeddingId: null,
  activeWedding: null,
  folders: [],
  activeFolder: null,
  folderFiles: [],
  renderedCount: 0,
  selectMode: false,
  selectedIds: new Set(),
  lightboxIndex: -1,
  bulkDownloading: false,
  loggedWeddingsInSession: new Set(),
  visitorsUnsubscribe: null,
  allVisitors: [],
  adminFoldersCache: []
};

const memoryDriveCache = new Map();

// DOM References
const $ = (id) => document.getElementById(id);

const views = {
  loading: $("view-loading"),
  inappBlocker: $("view-inapp-blocker"),
  login: $("view-login"),
  weddingSelector: $("view-wedding-selector"),
  weddingFolders: $("view-wedding-folders"),
  folderMedia: $("view-folder-media")
};

// Check placeholder config
const isConfigPlaceholder =
  !firebaseConfig?.apiKey ||
  firebaseConfig.apiKey.includes("YOUR_FIREBASE_API_KEY") ||
  !GOOGLE_DRIVE_API_KEY ||
  GOOGLE_DRIVE_API_KEY.includes("YOUR_GOOGLE_DRIVE_API_KEY");

if (isConfigPlaceholder) {
  $("config-warning-banner").classList.remove("hidden");
}

// Initialize Firebase v10
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

// ============================================================================
// 2. Utility Helpers
// ============================================================================

function escapeHtml(str) {
  if (str == null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showToast(message, type = "info") {
  const container = $("toast-container");
  const toast = document.createElement("div");
  const borderClass =
    type === "error"
      ? "border-rose-600/45 text-rose-700 dark:text-rose-200"
      : type === "success"
      ? "border-emerald-700/40 text-emerald-800 dark:text-emerald-200"
      : "border-hairline ink-primary";

  toast.className = `editorial-modal pointer-events-auto rounded-sm border ${borderClass} px-4 py-3 text-xs font-medium shadow-xl transition-all duration-300 sm:text-sm`;
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.style.opacity = "0";
    toast.style.transform = "translateY(-6px)";
    setTimeout(() => toast.remove(), 280);
  }, 3400);
}

function showView(viewKey) {
  Object.entries(views).forEach(([key, el]) => {
    if (!el) return;
    if (key === viewKey) {
      el.classList.remove("hidden");
    } else {
      el.classList.add("hidden");
    }
  });
  if (viewKey !== "folderMedia") {
    exitSelectMode();
  }
  if (viewKey !== "loading") {
    scrollToTopImmediate();
    requestAnimationFrame(() => animateViewEntrance(viewKey));
  }
}

function getWeddingParamFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const id = params.get("wedding");
  return id ? id.trim() : null;
}

function updateUrlWeddingParam(weddingId, replace = false) {
  const url = new URL(window.location.href);
  if (weddingId) {
    url.searchParams.set("wedding", weddingId);
  } else {
    url.searchParams.delete("wedding");
  }
  const method = replace ? "replaceState" : "pushState";
  window.history[method]({ weddingId: weddingId || null }, "", url.toString());
}

function getWeddingDirectLink(slug) {
  const url = new URL(window.location.href);
  url.search = "";
  url.hash = "";
  url.searchParams.set("wedding", slug);
  return url.toString();
}

/**
 * Extracts Google Drive File or Folder ID from common Drive sharing URLs or raw IDs.
 */
function extractDriveId(input) {
  if (!input || typeof input !== "string") return "";
  const trimmed = input.trim();

  // Folder URL: /folders/FOLDER_ID
  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{10,})/);
  if (folderMatch) return folderMatch[1];

  // File URL: /file/d/FILE_ID or /d/FILE_ID
  const fileMatch = trimmed.match(/\/d\/([a-zA-Z0-9_-]{10,})/);
  if (fileMatch) return fileMatch[1];

  // Query param: ?id=ID or &id=ID
  const queryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{10,})/);
  if (queryMatch) return queryMatch[1];

  // Raw Drive ID
  if (/^[a-zA-Z0-9_-]{15,}$/.test(trimmed)) return trimmed;

  return "";
}

function getDriveThumbnailUrl(fileId, size = "w600") {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=${size}`;
}

function getDriveDownloadUrl(fileId) {
  return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
}

function getDriveVideoPreviewUrl(fileId) {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}

function formatDuration(durationMillis) {
  const totalSec = Math.floor(Number(durationMillis) / 1000);
  if (!totalSec || Number.isNaN(totalSec)) return "";
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n) => String(n).padStart(2, "0");
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${mins}:${pad(secs)}`;
}

function formatTimestamp(ts) {
  if (!ts) return "Just now";
  const date = typeof ts.toDate === "function" ? ts.toDate() : new Date(ts);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });
}

function checkIsOwner(user) {
  if (!user?.email || !Array.isArray(OWNER_EMAILS) || OWNER_EMAILS.length === 0) return false;
  const normalizedOwners = OWNER_EMAILS.map((e) => String(e).trim().toLowerCase()).filter(Boolean);
  return normalizedOwners.includes(user.email.trim().toLowerCase());
}

// ============================================================================
// 3. In-App Browser / WebView Detector
// ============================================================================

function detectInAppBrowser() {
  const ua = navigator.userAgent || navigator.vendor || "";

  const knownApps = [
    { name: "WhatsApp", regex: /WhatsApp/i },
    { name: "Instagram", regex: /Instagram/i },
    { name: "Google Lens / Google App", regex: /\bGSA\/|GoogleApp|GoogleLens|\bLens\b/i },
    { name: "Paytm", regex: /Paytm/i },
    { name: "Google Pay (GPay)", regex: /\bGPay\b|\bTez\b|GooglePay/i },
    { name: "Facebook App", regex: /FBAN|FBAV|FB_IAB|FBIOS/i },
    { name: "Snapchat", regex: /Snapchat/i },
    { name: "Line", regex: /\bLine\//i },
    { name: "LinkedIn", regex: /LinkedInApp/i },
    { name: "X / Twitter", regex: /Twitter/i }
  ];

  for (const appInfo of knownApps) {
    if (appInfo.regex.test(ua)) {
      return { isInApp: true, label: appInfo.name };
    }
  }

  // Generic Android WebView detection
  const isAndroidWebView = /Android/i.test(ua) && (/; wv\)/i.test(ua) || /\bwv\b/i.test(ua));
  if (isAndroidWebView) {
    return { isInApp: true, label: "Android In-App WebView" };
  }

  // Generic iOS WebView detection (UIWebView/WKWebView lacks Safari/ token)
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const hasSafari = /Safari\//i.test(ua);
  const isKnownIOSBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/i.test(ua);
  if (isIOS && !hasSafari && !isKnownIOSBrowser) {
    return { isInApp: true, label: "iOS In-App Browser" };
  }

  return { isInApp: false, label: "" };
}

function renderInAppBlocker(label) {
  $("detected-webview-name").textContent = "Embedded Browser";
  $("detected-webview-label").textContent = label;

  const currentUrl = window.location.href;
  const withoutProtocol = currentUrl.replace(/^https?:\/\//i, "");
  const scheme = window.location.protocol.replace(":", "") || "https";
  const intentUrl = `intent://${withoutProtocol}#Intent;scheme=${scheme};package=com.android.chrome;end`;

  const chromeBtn = $("btn-open-chrome-intent");
  chromeBtn.setAttribute("href", intentUrl);

  $("btn-copy-url-blocker").onclick = async () => {
    try {
      await navigator.clipboard.writeText(currentUrl);
      showToast("Gallery link copied! Paste it into Chrome or Safari.", "success");
    } catch {
      showToast("Copy failed — please copy the URL from the menu.", "error");
    }
  };

  showView("inappBlocker");
}

// ============================================================================
// 4. Google Drive API v3 Integration + 20-Min Session Cache
// ============================================================================

function getCachedFolderFiles(folderId) {
  const now = Date.now();
  const ttl = APP_SETTINGS.driveCacheTtlMs;

  const memEntry = memoryDriveCache.get(folderId);
  if (memEntry && now - memEntry.timestamp < ttl) {
    return memEntry.files;
  }

  const cacheKey = `drive_folder_cache_${folderId}`;
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.files) && now - parsed.timestamp < ttl) {
      memoryDriveCache.set(folderId, parsed);
      return parsed.files;
    }
    sessionStorage.removeItem(cacheKey);
  } catch {
    // Ignore storage parse errors
  }
  return null;
}

function setCachedFolderFiles(folderId, files) {
  const payload = { timestamp: Date.now(), files };
  memoryDriveCache.set(folderId, payload);

  const cacheKey = `drive_folder_cache_${folderId}`;
  try {
    sessionStorage.setItem(cacheKey, JSON.stringify(payload));
  } catch {
    // Evict older drive cache entries if sessionStorage quota is tight
    try {
      Object.keys(sessionStorage)
        .filter((k) => k.startsWith("drive_folder_cache_"))
        .forEach((k) => sessionStorage.removeItem(k));
      sessionStorage.setItem(cacheKey, JSON.stringify(payload));
    } catch {
      // Fallback safely to memoryDriveCache only
    }
  }
}

async function fetchDriveFolderFiles(folderId, forceRefresh = false) {
  if (!folderId) throw new Error("Missing Google Drive Folder ID.");

  if (!forceRefresh) {
    const cached = getCachedFolderFiles(folderId);
    if (cached) return cached;
  }

  if (!GOOGLE_DRIVE_API_KEY || GOOGLE_DRIVE_API_KEY.includes("YOUR_GOOGLE_DRIVE_API_KEY")) {
    throw new Error("GOOGLE_DRIVE_API_KEY is not configured in config.js.");
  }

  const allFiles = [];
  let pageToken = "";
  let pageCount = 0;
  const maxPages = 40; // Up to 40,000 items

  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed=false`,
      fields:
        "nextPageToken,files(id,name,mimeType,size,createdTime,imageMediaMetadata,videoMediaMetadata)",
      pageSize: "1000",
      orderBy: "name",
      supportsAllDrives: "true",
      includeItemsFromAllDrives: "true",
      key: GOOGLE_DRIVE_API_KEY
    });

    if (pageToken) {
      params.set("pageToken", pageToken);
    }

    const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      const msg = errData?.error?.message || `Google Drive API error (${res.status})`;
      throw new Error(msg);
    }

    const data = await res.json();
    const batch = (data.files || []).filter(
      (f) => f.mimeType && (f.mimeType.startsWith("image/") || f.mimeType.startsWith("video/"))
    );
    allFiles.push(...batch);

    pageToken = data.nextPageToken || "";
    pageCount += 1;
  } while (pageToken && pageCount < maxPages);

  setCachedFolderFiles(folderId, allFiles);
  return allFiles;
}

// ============================================================================
// 5. Authentication & Per-Wedding Visitor Tracking
// ============================================================================

async function recordVisitorEntry(weddingId, user) {
  if (!weddingId || !user?.uid) return;
  if (state.loggedWeddingsInSession.has(weddingId)) return;

  state.loggedWeddingsInSession.add(weddingId);
  const visitorDocId = `${weddingId}_${user.uid}`;
  const visitorRef = doc(db, "visitors", visitorDocId);

  const profileFields = {
    name: user.displayName || "Wedding Guest",
    email: user.email || "",
    photoURL: user.photoURL || "",
    lastSeen: serverTimestamp()
  };

  try {
    // Update existing visitor record first (no read permission required on visitors)
    await updateDoc(visitorRef, {
      ...profileFields,
      visitCount: increment(1)
    });
  } catch (err) {
    if (err?.code === "not-found") {
      try {
        await setDoc(visitorRef, {
          weddingId,
          uid: user.uid,
          ...profileFields,
          firstLogin: serverTimestamp(),
          visitCount: 1
        });
        return;
      } catch (createErr) {
        state.loggedWeddingsInSession.delete(weddingId);
        console.warn("Visitor creation warning:", createErr);
        return;
      }
    }
    // Allow retry if network failed, but don't block guest browsing
    state.loggedWeddingsInSession.delete(weddingId);
    console.warn("Visitor logging warning:", err);
  }
}

function updateHeaderUI() {
  const user = state.user;
  const userMenu = $("user-menu");
  const ownerBtn = $("btn-owner-console");
  const switchBtn = $("btn-switch-wedding");

  if (!user) {
    userMenu.classList.add("hidden");
    userMenu.classList.remove("flex");
    ownerBtn.classList.add("hidden");
    ownerBtn.classList.remove("inline-flex");
    switchBtn.classList.add("hidden");
    switchBtn.classList.remove("inline-flex");
    $("header-brand-title").textContent = APP_SETTINGS.brandName;
    $("header-subtitle").textContent = "Private Wedding Memories";
    return;
  }

  userMenu.classList.remove("hidden");
  userMenu.classList.add("flex");
  $("user-avatar").src =
    user.photoURL ||
    `https://ui-avatars.com/api/?name=${encodeURIComponent(user.displayName || "Guest")}&background=535a45&color=fbf8f3`;
  $("user-name").textContent = user.displayName || user.email || "Guest";

  if (state.isOwner) {
    ownerBtn.classList.remove("hidden");
    ownerBtn.classList.add("inline-flex");
  } else {
    ownerBtn.classList.add("hidden");
    ownerBtn.classList.remove("inline-flex");
  }

  if (state.activeWedding) {
    switchBtn.classList.remove("hidden");
    switchBtn.classList.add("inline-flex");
    $("header-brand-title").textContent = state.activeWedding.coupleNames || state.activeWedding.title;
    $("header-subtitle").textContent = state.activeWedding.title || "Wedding Celebration";
  } else {
    switchBtn.classList.add("hidden");
    switchBtn.classList.remove("inline-flex");
    $("header-brand-title").textContent = APP_SETTINGS.brandName;
    $("header-subtitle").textContent = "Select Wedding Celebration";
  }
}

$("btn-google-signin").addEventListener("click", async () => {
  const btn = $("btn-google-signin");
  const errEl = $("login-error");
  errEl.classList.add("hidden");
  btn.disabled = true;

  try {
    await signInWithPopup(auth, googleProvider);
  } catch (err) {
    if (err.code === "auth/popup-blocked" || err.code === "auth/operation-not-supported-in-this-environment") {
      try {
        await signInWithRedirect(auth, googleProvider);
        return;
      } catch (redirectErr) {
        errEl.textContent = redirectErr.message || "Sign-in failed. Please try again.";
        errEl.classList.remove("hidden");
      }
    } else if (err.code !== "auth/popup-closed-by-user") {
      errEl.textContent = err.message || "Unable to sign in with Google.";
      errEl.classList.remove("hidden");
    }
  } finally {
    btn.disabled = false;
  }
});

$("btn-sign-out").addEventListener("click", async () => {
  await signOut(auth);
  state.loggedWeddingsInSession.clear();
  showToast("Signed out safely.");
});

// ============================================================================
// 6. Firestore Data Loading & Multi-Wedding Routing
// ============================================================================

async function fetchAllWeddings() {
  const snap = await getDocs(collection(db, "weddings"));
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  items.sort((a, b) => (a.title || "").localeCompare(b.title || ""));
  state.weddings = items;
  return items;
}

async function fetchFoldersForWedding(weddingId) {
  const q = query(collection(db, "folders"), where("weddingId", "==", weddingId));
  const snap = await getDocs(q);
  const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  items.sort((a, b) => (Number(a.order ?? 999) - Number(b.order ?? 999)) || (a.name || "").localeCompare(b.name || ""));
  return items;
}

async function routeAfterSignIn() {
  showView("loading");
  const weddingParam = getWeddingParamFromUrl();

  try {
    await fetchAllWeddings();

    if (weddingParam) {
      await openWedding(weddingParam, { pushHistory: false });
    } else {
      openWeddingSelector({ pushHistory: false });
    }
  } catch (err) {
    console.error("Routing error:", err);
    showToast("Failed to load gallery data. Check Firebase configuration.", "error");
    openWeddingSelector({ pushHistory: false });
  }
}

function openWeddingSelector({ pushHistory = true } = {}) {
  state.activeWeddingId = null;
  state.activeWedding = null;
  state.activeFolder = null;
  state.folders = [];
  if (pushHistory) {
    updateUrlWeddingParam(null);
  }
  updateHeaderUI();

  const activeWeddings = state.weddings.filter((w) => w.active !== false);
  const grid = $("wedding-selector-grid");
  const emptyBox = $("wedding-selector-empty");
  const ownerAddBtn = $("btn-selector-owner-add");

  if (state.isOwner) {
    ownerAddBtn.classList.remove("hidden");
    ownerAddBtn.classList.add("inline-flex");
  } else {
    ownerAddBtn.classList.add("hidden");
    ownerAddBtn.classList.remove("inline-flex");
  }

  grid.innerHTML = "";
  if (activeWeddings.length === 0) {
    emptyBox.classList.remove("hidden");
  } else {
    emptyBox.classList.add("hidden");
    activeWeddings.forEach((wedding) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "folder-card group flex flex-col overflow-hidden rounded-sm text-left";

      const coverHtml = wedding.coverDriveId
        ? `<img src="${escapeHtml(getDriveThumbnailUrl(wedding.coverDriveId, "w800"))}" alt="${escapeHtml(
            wedding.coupleNames || wedding.title
          )}" loading="lazy" class="h-full w-full object-cover transition duration-500 group-hover:scale-105" />`
        : `<div class="folder-cover-placeholder flex h-full w-full items-center justify-center">
             <span class="folder-placeholder-icon font-editorial text-4xl">✦</span>
           </div>`;

      card.innerHTML = `
        <div class="folder-cover-stage relative h-52 w-full overflow-hidden">
          ${coverHtml}
          <span class="photo-overlay-badge absolute right-3 top-3 rounded-sm px-2.5 py-1 text-[10px] font-semibold uppercase">
            ${escapeHtml(wedding.date || "Celebration")}
          </span>
        </div>
        <div class="flex flex-1 flex-col justify-between p-5">
          <div>
            <p class="ink-muted text-[10px] font-bold uppercase tracking-[0.2em]">${escapeHtml(
              wedding.title || "Wedding Gallery"
            )}</p>
            <h2 class="font-editorial ink-primary mt-1.5 text-2xl font-normal uppercase tracking-[0.08em]">${escapeHtml(
              wedding.coupleNames || wedding.id
            )}</h2>
            ${
              wedding.venue
                ? `<p class="ink-secondary mt-1.5 text-xs">${escapeHtml(wedding.venue)}</p>`
                : ""
            }
          </div>
          <div class="ink-accent mt-5 flex items-center justify-between border-t border-hairline pt-3 text-[11px] font-semibold uppercase tracking-[0.16em]">
            <span>Open Gallery</span>
            <span class="transition-transform group-hover:translate-x-1">→</span>
          </div>
        </div>
      `;

      card.addEventListener("click", () => {
        openWedding(wedding.id, { pushHistory: true });
      });
      grid.appendChild(card);
    });
  }

  showView("weddingSelector");
}

async function openWedding(weddingId, { pushHistory = true } = {}) {
  showView("loading");

  let wedding = state.weddings.find((w) => w.id === weddingId);
  if (!wedding) {
    try {
      const docSnap = await getDoc(doc(db, "weddings", weddingId));
      if (docSnap.exists()) {
        wedding = { id: docSnap.id, ...docSnap.data() };
      }
    } catch (err) {
      console.error("Failed loading wedding:", err);
    }
  }

  if (!wedding) {
    showToast(`Wedding "${weddingId}" was not found.`, "error");
    openWeddingSelector({ pushHistory: true });
    return;
  }

  state.activeWeddingId = wedding.id;
  state.activeWedding = wedding;
  state.activeFolder = null;

  if (pushHistory) {
    updateUrlWeddingParam(wedding.id);
  }
  updateHeaderUI();

  // Log visitor entry for this wedding
  recordVisitorEntry(wedding.id, state.user);

  // Load wedding folders
  try {
    state.folders = await fetchFoldersForWedding(wedding.id);
  } catch (err) {
    console.error("Failed fetching folders:", err);
    state.folders = [];
    showToast("Could not load event folders.", "error");
  }

  renderWeddingFoldersView();
}

function renderWeddingFoldersView() {
  const wedding = state.activeWedding;
  if (!wedding) return;

  const coupleDisplay = wedding.coupleNames || wedding.title || "Wedding Celebration";
  const coupleSplitMatch = coupleDisplay.match(/^(.+?)\s*(?:&|\band\b)\s*(.+)$/i);
  const titleEl = $("wedding-title");
  if (coupleSplitMatch) {
    titleEl.innerHTML = `
      <span class="block">${escapeHtml(coupleSplitMatch[1].trim())}</span>
      <span class="font-script ink-secondary my-1 block text-3xl font-normal normal-case tracking-normal sm:text-4xl">and</span>
      <span class="block">${escapeHtml(coupleSplitMatch[2].trim())}</span>
    `;
  } else {
    titleEl.textContent = coupleDisplay;
  }

  $("wedding-couple").textContent = wedding.title && wedding.coupleNames ? wedding.title : "Together in celebration";
  $("wedding-date-badge").textContent = wedding.date || "Wedding Archive";
  $("wedding-venue-badge").textContent = wedding.venue || "Private Celebration";
  const folderCountEl = $("wedding-folder-count");
  if (folderCountEl) {
    folderCountEl.textContent = `${state.folders.length} ${state.folders.length === 1 ? "Album" : "Albums"}`;
  }

  const grid = $("folders-grid");
  const emptyBox = $("folders-empty");
  grid.innerHTML = "";

  if (state.folders.length === 0) {
    emptyBox.classList.remove("hidden");
  } else {
    emptyBox.classList.add("hidden");

    state.folders.forEach((folder) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "folder-card group flex flex-col overflow-hidden rounded-sm text-left";

      const countElId = `folder-count-${folder.id}`;
      const coverWrapId = `folder-cover-${folder.id}`;

      const initialCoverHtml = folder.coverDriveId
        ? `<img src="${escapeHtml(getDriveThumbnailUrl(folder.coverDriveId, "w800"))}" alt="${escapeHtml(
            folder.name
          )}" loading="lazy" class="h-full w-full object-cover transition duration-500 group-hover:scale-105" />`
        : `<div class="folder-cover-placeholder flex h-full w-full items-center justify-center">
             <svg class="folder-placeholder-icon h-11 w-11" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.3">
               <path stroke-linecap="round" stroke-linejoin="round" d="M3 7a2 2 0 012-2h5l2 2h7a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
             </svg>
           </div>`;

      card.innerHTML = `
        <div class="folder-cover-stage relative h-52 w-full overflow-hidden">
          <div id="${escapeHtml(coverWrapId)}" class="h-full w-full">${initialCoverHtml}</div>
          <span
            id="${escapeHtml(countElId)}"
            class="photo-overlay-badge absolute right-3 top-3 rounded-sm px-2.5 py-1 text-[10px] font-semibold uppercase"
          >
            Syncing...
          </span>
        </div>
        <div class="flex flex-1 flex-col justify-between p-5">
          <div>
            <h3 class="font-editorial ink-primary text-2xl font-normal uppercase tracking-[0.1em]">${escapeHtml(folder.name)}</h3>
            <p class="ink-muted mt-1 text-xs sm:text-sm">${escapeHtml(
              folder.subtitle || "Photos & Videos"
            )}</p>
          </div>
          <div class="ink-accent mt-4 flex items-center justify-between border-t border-hairline pt-3 text-[11px] font-semibold uppercase tracking-[0.16em]">
            <span>View Album</span>
            <span class="transition-transform group-hover:translate-x-1">→</span>
          </div>
        </div>
      `;

      card.addEventListener("click", () => openFolderMedia(folder));
      grid.appendChild(card);

      // Hydrate folder item count & auto-cover (uses 20-min sessionStorage cache)
      hydrateFolderCardMeta(folder, countElId, coverWrapId);
    });
  }

  showView("weddingFolders");
}

async function hydrateFolderCardMeta(folder, countElId, coverWrapId) {
  const countEl = document.getElementById(countElId);
  if (!folder.driveFolderId) {
    if (countEl) countEl.textContent = "No Drive ID";
    return;
  }

  try {
    const files = await fetchDriveFolderFiles(folder.driveFolderId, false);
    if (countEl) {
      countEl.textContent = `${files.length} ${files.length === 1 ? "item" : "items"}`;
    }

    // If owner didn't set a custom cover photo, auto-use the first image/file thumbnail
    if (!folder.coverDriveId && files.length > 0) {
      const firstImage = files.find((f) => f.mimeType.startsWith("image/")) || files[0];
      const coverWrap = document.getElementById(coverWrapId);
      if (coverWrap && firstImage) {
        coverWrap.innerHTML = `<img src="${escapeHtml(
          getDriveThumbnailUrl(firstImage.id, "w800")
        )}" alt="${escapeHtml(
          folder.name
        )}" loading="lazy" class="h-full w-full object-cover transition duration-500 group-hover:scale-105" />`;
      }
    }
  } catch {
    if (countEl) countEl.textContent = "Tap to open";
  }
}

$("btn-switch-wedding").addEventListener("click", () => openWeddingSelector({ pushHistory: true }));
$("header-brand-link").addEventListener("click", (e) => {
  e.preventDefault();
  if (state.user) {
    openWeddingSelector({ pushHistory: true });
  }
});

$("btn-share-wedding").addEventListener("click", async () => {
  if (!state.activeWeddingId) return;
  const link = getWeddingDirectLink(state.activeWeddingId);
  try {
    await navigator.clipboard.writeText(link);
    showToast("Wedding link copied to clipboard!", "success");
  } catch {
    showToast(link);
  }
});

// ============================================================================
// 7. Folder Media Grid, 24-Item Pagination & Bulk Download
// ============================================================================

async function openFolderMedia(folder, forceRefresh = false) {
  state.activeFolder = folder;
  state.folderFiles = [];
  state.renderedCount = 0;
  exitSelectMode();

  $("active-folder-title").textContent = folder.name || "Album";
  $("active-folder-meta").textContent = folder.subtitle || "Loading from Google Drive...";
  $("media-grid").innerHTML = "";
  $("media-error-box").classList.add("hidden");
  $("media-empty-box").classList.add("hidden");
  $("load-more-wrap").classList.add("hidden");

  // Render lightweight skeleton placeholders
  renderMediaSkeletons(12);
  showView("folderMedia");

  try {
    const files = await fetchDriveFolderFiles(folder.driveFolderId, forceRefresh);
    state.folderFiles = files;

    const photoCount = files.filter((f) => f.mimeType.startsWith("image/")).length;
    const videoCount = files.filter((f) => f.mimeType.startsWith("video/")).length;
    $("active-folder-meta").textContent = `${files.length} items (${photoCount} photos, ${videoCount} videos)`;

    $("media-grid").innerHTML = "";
    if (files.length === 0) {
      $("media-empty-box").classList.remove("hidden");
    } else {
      renderNextMediaBatch();
    }
  } catch (err) {
    console.error("Drive folder load error:", err);
    $("media-grid").innerHTML = "";
    $("media-error-text").textContent =
      err.message || "Make sure the Google Drive folder is shared publicly ('Anyone with the link') and your API key is valid.";
    $("media-error-box").classList.remove("hidden");
  }
}

function renderMediaSkeletons(count) {
  const grid = $("media-grid");
  grid.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (let i = 0; i < count; i += 1) {
    const sk = document.createElement("div");
    sk.className = "skeleton aspect-[4/5] rounded-2xl border border-white/5";
    frag.appendChild(sk);
  }
  grid.appendChild(frag);
}

function renderNextMediaBatch() {
  const grid = $("media-grid");
  const start = state.renderedCount;
  const end = Math.min(start + APP_SETTINGS.batchSize, state.folderFiles.length);
  const slice = state.folderFiles.slice(start, end);

  const frag = document.createDocumentFragment();
  const newTiles = [];

  slice.forEach((file, idxOffset) => {
    const absoluteIndex = start + idxOffset;
    const isVideo = file.mimeType.startsWith("video/");
    const duration = isVideo ? formatDuration(file.videoMediaMetadata?.durationMillis) : "";

    // Performance Rule: NO backdrop-filter on .media-tile or children!
    const tile = document.createElement("div");
    tile.className = "media-tile group relative aspect-[4/5] cursor-pointer rounded-[3px]";
    tile.dataset.fileId = file.id;
    tile.dataset.index = String(absoluteIndex);

    const img = document.createElement("img");
    img.src = getDriveThumbnailUrl(file.id, "w600");
    img.alt = file.name || "Wedding memory";
    img.loading = "lazy";
    img.decoding = "async";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      img.style.opacity = "0.25";
    };
    tile.appendChild(img);

    if (isVideo) {
      const badge = document.createElement("div");
      badge.className =
        "video-badge pointer-events-none absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white";
      badge.innerHTML = `
        <svg class="h-3.5 w-3.5 text-gold-300" fill="currentColor" viewBox="0 0 24 24">
          <path d="M8 5v14l11-7z"/>
        </svg>
        <span>${escapeHtml(duration || "Video")}</span>
      `;
      tile.appendChild(badge);
    }

    // Selection checkmark ring (shown during multi-select mode)
    const ring = document.createElement("div");
    ring.className =
      "select-ring pointer-events-none absolute right-2 top-2 hidden h-6 w-6 items-center justify-center rounded-full text-xs font-bold";
    ring.innerHTML = "✓";
    if (state.selectMode) {
      ring.classList.remove("hidden");
      ring.classList.add("flex");
    }
    if (state.selectedIds.has(file.id)) {
      tile.classList.add("is-selected");
    }
    tile.appendChild(ring);

    tile.addEventListener("click", () => {
      if (state.selectMode) {
        toggleFileSelection(file.id, tile);
      } else {
        openLightbox(absoluteIndex);
      }
    });

    frag.appendChild(tile);
    newTiles.push(tile);
  });

  grid.appendChild(frag);
  state.renderedCount = end;
  requestAnimationFrame(() => animateMediaBatch(newTiles));

  const remaining = state.folderFiles.length - state.renderedCount;
  const loadMoreWrap = $("load-more-wrap");
  if (remaining > 0) {
    loadMoreWrap.classList.remove("hidden");
    $("load-more-count").textContent = `${state.renderedCount} / ${state.folderFiles.length}`;
  } else {
    loadMoreWrap.classList.add("hidden");
  }
}

$("btn-load-more").addEventListener("click", renderNextMediaBatch);
$("btn-back-to-folders").addEventListener("click", () => renderWeddingFoldersView());
$("btn-refresh-folder").addEventListener("click", () => {
  if (state.activeFolder) {
    showToast("Syncing latest files from Google Drive...");
    openFolderMedia(state.activeFolder, true);
  }
});

// Multi-Select Bulk Download
function toggleSelectMode() {
  state.selectMode = !state.selectMode;
  if (!state.selectMode) {
    exitSelectMode();
    return;
  }

  $("toggle-select-label").textContent = "Done Selecting";
  $("btn-toggle-select").classList.add("btn-olive");
  $("btn-toggle-select").classList.remove("btn-paper");
  $("bulk-action-bar").classList.remove("hidden");

  document.querySelectorAll("#media-grid .select-ring").forEach((ring) => {
    ring.classList.remove("hidden");
    ring.classList.add("flex");
  });
  updateBulkSelectionUI();
}

function exitSelectMode() {
  state.selectMode = false;
  state.selectedIds.clear();
  $("toggle-select-label").textContent = "Select Multiple";
  $("btn-toggle-select").classList.remove("btn-olive");
  $("btn-toggle-select").classList.add("btn-paper");
  $("bulk-action-bar").classList.add("hidden");

  document.querySelectorAll("#media-grid .media-tile").forEach((tile) => {
    tile.classList.remove("is-selected");
    const ring = tile.querySelector(".select-ring");
    if (ring) {
      ring.classList.add("hidden");
      ring.classList.remove("flex");
    }
  });
}

function toggleFileSelection(fileId, tileEl) {
  if (state.selectedIds.has(fileId)) {
    state.selectedIds.delete(fileId);
    tileEl.classList.remove("is-selected");
  } else {
    state.selectedIds.add(fileId);
    tileEl.classList.add("is-selected");
  }
  updateBulkSelectionUI();
}

function updateBulkSelectionUI() {
  const count = state.selectedIds.size;
  $("bulk-selected-count").textContent = `${count} selected`;
  $("btn-bulk-download").disabled = count === 0 || state.bulkDownloading;
}

$("btn-toggle-select").addEventListener("click", toggleSelectMode);

$("btn-select-all-loaded").addEventListener("click", () => {
  const loadedFiles = state.folderFiles.slice(0, state.renderedCount);
  loadedFiles.forEach((f) => state.selectedIds.add(f.id));
  document.querySelectorAll("#media-grid .media-tile").forEach((tile) => {
    tile.classList.add("is-selected");
  });
  updateBulkSelectionUI();
});

$("btn-clear-selection").addEventListener("click", () => {
  state.selectedIds.clear();
  document.querySelectorAll("#media-grid .media-tile").forEach((tile) => {
    tile.classList.remove("is-selected");
  });
  updateBulkSelectionUI();
});

function triggerDriveDownload(fileId) {
  const iframe = document.createElement("iframe");
  iframe.style.display = "none";
  iframe.src = getDriveDownloadUrl(fileId);
  document.body.appendChild(iframe);
  setTimeout(() => iframe.remove(), 20000);
}

$("btn-bulk-download").addEventListener("click", async () => {
  const ids = Array.from(state.selectedIds);
  if (ids.length === 0 || state.bulkDownloading) return;

  state.bulkDownloading = true;
  updateBulkSelectionUI();
  const labelEl = $("bulk-download-label");

  showToast(`Starting ${ids.length} downloads. Allow multiple downloads if prompted.`);

  for (let i = 0; i < ids.length; i += 1) {
    labelEl.textContent = `Downloading ${i + 1}/${ids.length}...`;
    triggerDriveDownload(ids[i]);
    if (i < ids.length - 1) {
      await new Promise((r) => setTimeout(r, APP_SETTINGS.bulkDownloadDelayMs));
    }
  }

  state.bulkDownloading = false;
  labelEl.textContent = "Download Selected";
  updateBulkSelectionUI();
  showToast(`Queued ${ids.length} original files for download.`, "success");
});

// ============================================================================
// 8. Lightbox Modal (Images sz=w1600, Video Drive Iframe, Swipe & Keys)
// ============================================================================

function openLightbox(index) {
  if (index < 0 || index >= state.folderFiles.length) return;
  state.lightboxIndex = index;

  const modal = $("lightbox-modal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  document.body.style.overflow = "hidden";
  pauseScrollAndScene();

  renderLightboxItem();
}

function closeLightbox() {
  const modal = $("lightbox-modal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  $("lightbox-stage").innerHTML = "";
  document.body.style.overflow = "";
  resumeScrollAndScene();
  state.lightboxIndex = -1;
}

function renderLightboxItem() {
  const file = state.folderFiles[state.lightboxIndex];
  if (!file) return;

  const isVideo = file.mimeType.startsWith("video/");
  $("lightbox-filename").textContent = file.name || "Wedding Media";
  $("lightbox-counter").textContent = `${state.lightboxIndex + 1} of ${state.folderFiles.length}`;
  $("lightbox-download-btn").href = getDriveDownloadUrl(file.id);

  $("lightbox-prev-btn").style.visibility = state.lightboxIndex > 0 ? "visible" : "hidden";
  $("lightbox-next-btn").style.visibility =
    state.lightboxIndex < state.folderFiles.length - 1 ? "visible" : "hidden";

  const stage = $("lightbox-stage");
  stage.innerHTML = "";

  if (isVideo) {
    const iframe = document.createElement("iframe");
    iframe.src = getDriveVideoPreviewUrl(file.id);
    iframe.className = "h-[70vh] w-full max-w-4xl rounded-2xl border border-white/15 bg-black shadow-2xl";
    iframe.allow = "autoplay; fullscreen";
    iframe.setAttribute("allowfullscreen", "true");
    stage.appendChild(iframe);
  } else {
    const img = document.createElement("img");
    img.src = getDriveThumbnailUrl(file.id, "w1600");
    img.alt = file.name || "Wedding photo";
    img.referrerPolicy = "no-referrer";
    img.className = "max-h-[82vh] max-w-full rounded-xl object-contain shadow-2xl select-none";
    stage.appendChild(img);
  }
}

$("lightbox-close-btn").addEventListener("click", closeLightbox);
$("lightbox-prev-btn").addEventListener("click", () => {
  if (state.lightboxIndex > 0) {
    state.lightboxIndex -= 1;
    renderLightboxItem();
  }
});
$("lightbox-next-btn").addEventListener("click", () => {
  if (state.lightboxIndex < state.folderFiles.length - 1) {
    state.lightboxIndex += 1;
    renderLightboxItem();
  }
});

// Keyboard navigation for Lightbox
document.addEventListener("keydown", (e) => {
  if (state.lightboxIndex === -1) return;
  if (e.key === "Escape") closeLightbox();
  if (e.key === "ArrowLeft" && state.lightboxIndex > 0) {
    state.lightboxIndex -= 1;
    renderLightboxItem();
  }
  if (e.key === "ArrowRight" && state.lightboxIndex < state.folderFiles.length - 1) {
    state.lightboxIndex += 1;
    renderLightboxItem();
  }
});

// Touch swipe navigation on Lightbox stage
let touchStartX = 0;
$("lightbox-stage").addEventListener(
  "touchstart",
  (e) => {
    touchStartX = e.changedTouches[0]?.screenX || 0;
  },
  { passive: true }
);
$("lightbox-stage").addEventListener(
  "touchend",
  (e) => {
    const diff = (e.changedTouches[0]?.screenX || 0) - touchStartX;
    if (Math.abs(diff) < 48) return;
    if (diff > 0 && state.lightboxIndex > 0) {
      state.lightboxIndex -= 1;
      renderLightboxItem();
    } else if (diff < 0 && state.lightboxIndex < state.folderFiles.length - 1) {
      state.lightboxIndex += 1;
      renderLightboxItem();
    }
  },
  { passive: true }
);

// ============================================================================
// 9. Owner Console (Multi-Wedding Admin Panel)
// ============================================================================

function openOwnerConsole(initialTab = "weddings") {
  if (!state.isOwner) return;
  const modal = $("owner-console-modal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");
  document.body.style.overflow = "hidden";
  pauseScrollAndScene();

  switchAdminTab(initialTab);
  refreshAdminWeddingLists();
  startVisitorsRealtimeListener();
}

function closeOwnerConsole() {
  const modal = $("owner-console-modal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  document.body.style.overflow = "";
  resumeScrollAndScene();

  if (state.visitorsUnsubscribe) {
    state.visitorsUnsubscribe();
    state.visitorsUnsubscribe = null;
  }
}

function switchAdminTab(tabName) {
  document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
    const active = btn.dataset.adminTab === tabName;
    btn.className = active
      ? "admin-tab-btn btn-olive shrink-0 rounded-sm px-4 py-2 text-xs font-semibold uppercase tracking-wider"
      : "admin-tab-btn btn-paper shrink-0 rounded-sm px-4 py-2 text-xs font-semibold uppercase tracking-wider";
  });

  ["weddings", "folders", "visitors"].forEach((t) => {
    const panel = $(`admin-tab-${t}`);
    if (t === tabName) panel.classList.remove("hidden");
    else panel.classList.add("hidden");
  });
}

document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchAdminTab(btn.dataset.adminTab));
});

$("btn-owner-console").addEventListener("click", () => openOwnerConsole("weddings"));
$("btn-selector-owner-add").addEventListener("click", () => openOwnerConsole("weddings"));
$("btn-close-owner-console").addEventListener("click", closeOwnerConsole);

// --- Admin Tab 1: Manage Weddings ---

function resetWeddingForm() {
  $("wedding-edit-mode").value = "";
  $("wedding-form-heading").textContent = "Create New Wedding";
  $("btn-reset-wedding-form").classList.add("hidden");
  $("input-wedding-slug").disabled = false;
  $("form-wedding").reset();
  $("input-wedding-active").checked = true;
}

$("btn-reset-wedding-form").addEventListener("click", resetWeddingForm);

function populateWeddingDropdowns() {
  const folderSelect = $("admin-folder-wedding-select");
  const visitorFilter = $("admin-visitor-wedding-filter");
  const prevFolderVal = folderSelect.value;
  const prevVisitorVal = visitorFilter.value;

  folderSelect.innerHTML = "";
  visitorFilter.innerHTML = `<option value="ALL">All Weddings</option>`;

  if (state.weddings.length === 0) {
    folderSelect.innerHTML = `<option value="">No weddings created yet</option>`;
  } else {
    state.weddings.forEach((w) => {
      const label = `${w.coupleNames || w.title} (${w.id})`;
      const opt1 = document.createElement("option");
      opt1.value = w.id;
      opt1.textContent = label;
      folderSelect.appendChild(opt1);

      const opt2 = document.createElement("option");
      opt2.value = w.id;
      opt2.textContent = label;
      visitorFilter.appendChild(opt2);
    });
  }

  if (prevFolderVal && state.weddings.some((w) => w.id === prevFolderVal)) {
    folderSelect.value = prevFolderVal;
  } else if (state.activeWeddingId && state.weddings.some((w) => w.id === state.activeWeddingId)) {
    folderSelect.value = state.activeWeddingId;
  }

  if (prevVisitorVal && (prevVisitorVal === "ALL" || state.weddings.some((w) => w.id === prevVisitorVal))) {
    visitorFilter.value = prevVisitorVal;
  }
}

async function refreshAdminWeddingLists() {
  await fetchAllWeddings();
  populateWeddingDropdowns();
  renderAdminWeddingsList();
  await loadAdminFoldersForSelectedWedding();
}

function renderAdminWeddingsList() {
  const container = $("admin-weddings-list");
  container.innerHTML = "";

  if (state.weddings.length === 0) {
    container.innerHTML = `<p class="editorial-card ink-muted rounded-sm p-6 text-center text-xs">No weddings added yet.</p>`;
    return;
  }

  state.weddings.forEach((w) => {
    const row = document.createElement("div");
    row.className =
      "editorial-card flex flex-col justify-between gap-3 rounded-sm p-4 sm:flex-row sm:items-center";

    const statusBadge =
      w.active !== false
        ? `<span class="rounded-sm bg-emerald-700/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700 dark:text-emerald-300">Active</span>`
        : `<span class="rounded-sm bg-stone-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase ink-muted">Hidden</span>`;

    row.innerHTML = `
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="ink-primary font-semibold">${escapeHtml(w.coupleNames || w.title)}</span>
          <code class="ink-accent rounded-sm border border-hairline px-2 py-0.5 text-[11px]">?wedding=${escapeHtml(w.id)}</code>
          ${statusBadge}
        </div>
        <p class="ink-muted mt-1 truncate text-xs">
          ${escapeHtml(w.title)} • ${escapeHtml(w.date)}${w.venue ? ` • ${escapeHtml(w.venue)}` : ""}
        </p>
      </div>
      <div class="flex flex-wrap shrink-0 items-center gap-2">
        <button type="button" data-action="copy-qr" class="btn-paper min-h-[38px] rounded-sm px-3 py-1.5 text-xs font-semibold">
          Copy QR Link
        </button>
        <button type="button" data-action="edit" class="btn-paper min-h-[38px] rounded-sm px-3 py-1.5 text-xs font-medium">
          Edit
        </button>
        <button type="button" data-action="delete" class="min-h-[38px] rounded-sm border border-rose-700/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-200">
          Delete
        </button>
      </div>
    `;

    row.querySelector('[data-action="copy-qr"]').addEventListener("click", async () => {
      const link = getWeddingDirectLink(w.id);
      try {
        await navigator.clipboard.writeText(link);
        showToast(`Copied QR link for ${w.id}`, "success");
      } catch {
        showToast(link);
      }
    });

    row.querySelector('[data-action="edit"]').addEventListener("click", () => {
      $("wedding-edit-mode").value = w.id;
      $("wedding-form-heading").textContent = `Editing: ${w.id}`;
      $("btn-reset-wedding-form").classList.remove("hidden");
      $("input-wedding-slug").value = w.id;
      $("input-wedding-slug").disabled = true;
      $("input-wedding-title").value = w.title || "";
      $("input-wedding-couple").value = w.coupleNames || "";
      $("input-wedding-date").value = w.date || "";
      $("input-wedding-venue").value = w.venue || "";
      $("input-wedding-cover").value = w.coverUrl || w.coverDriveId || "";
      $("input-wedding-active").checked = w.active !== false;
    });

    row.querySelector('[data-action="delete"]').addEventListener("click", async () => {
      if (!confirm(`Delete wedding "${w.coupleNames || w.id}"? Event folders linked to it will no longer appear.`)) {
        return;
      }
      try {
        await deleteDoc(doc(db, "weddings", w.id));
        showToast("Wedding deleted.", "success");
        if (state.activeWeddingId === w.id) {
          openWeddingSelector({ pushHistory: true });
        }
        await refreshAdminWeddingLists();
      } catch (err) {
        showToast(err.message || "Failed to delete wedding.", "error");
      }
    });

    container.appendChild(row);
  });
}

$("form-wedding").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.isOwner) return;

  const isEdit = Boolean($("wedding-edit-mode").value);
  const rawSlug = $("input-wedding-slug").value.trim().toLowerCase();
  const slug = rawSlug.replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

  if (!slug) {
    showToast("Please enter a valid slug (letters, numbers, hyphens).", "error");
    return;
  }

  const coverInput = $("input-wedding-cover").value.trim();
  const coverDriveId = extractDriveId(coverInput);

  const payload = {
    title: $("input-wedding-title").value.trim(),
    coupleNames: $("input-wedding-couple").value.trim(),
    date: $("input-wedding-date").value.trim(),
    venue: $("input-wedding-venue").value.trim(),
    coverUrl: coverInput,
    coverDriveId,
    active: $("input-wedding-active").checked,
    updatedAt: serverTimestamp()
  };

  const btn = $("btn-save-wedding");
  btn.disabled = true;
  try {
    const ref = doc(db, "weddings", slug);
    if (!isEdit) {
      const snap = await getDoc(ref);
      if (snap.exists()) {
        showToast(`Slug "${slug}" already exists. Choose another or edit it below.`, "error");
        btn.disabled = false;
        return;
      }
      payload.createdAt = serverTimestamp();
    }
    await setDoc(ref, payload, { merge: true });
    showToast(isEdit ? "Wedding updated!" : "Wedding created!", "success");
    resetWeddingForm();
    await refreshAdminWeddingLists();
    if (state.activeWeddingId === slug) {
      await openWedding(slug, { pushHistory: false });
    } else if (!state.activeWeddingId) {
      openWeddingSelector({ pushHistory: false });
    }
  } catch (err) {
    showToast(err.message || "Could not save wedding.", "error");
  } finally {
    btn.disabled = false;
  }
});

// --- Admin Tab 2: Manage Event Folders ---

$("input-folder-drive-link").addEventListener("input", (e) => {
  const id = extractDriveId(e.target.value);
  const preview = $("extracted-folder-id-preview");
  if (id) {
    preview.innerHTML = `Extracted Folder ID: <code class="rounded-sm bg-emerald-700/15 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-300">${escapeHtml(id)}</code>`;
  } else if (e.target.value.trim()) {
    preview.innerHTML = `<span class="text-rose-700 dark:text-rose-300">Could not detect a valid Google Drive Folder ID yet.</span>`;
  } else {
    preview.textContent = "Paste a public Google Drive folder URL to automatically extract its Folder ID.";
  }
});

$("admin-folder-wedding-select").addEventListener("change", () => {
  resetFolderForm();
  loadAdminFoldersForSelectedWedding();
});

function resetFolderForm() {
  $("folder-edit-id").value = "";
  $("folder-form-heading").textContent = "Add Event Folder";
  $("btn-reset-folder-form").classList.add("hidden");
  $("form-folder").reset();
  $("input-folder-order").value = "1";
  $("extracted-folder-id-preview").textContent =
    "Paste a public Google Drive folder URL to automatically extract its Folder ID.";
}

$("btn-reset-folder-form").addEventListener("click", resetFolderForm);

async function loadAdminFoldersForSelectedWedding() {
  const weddingId = $("admin-folder-wedding-select").value;
  const listEl = $("admin-folders-list");

  if (!weddingId) {
    listEl.innerHTML = `<p class="editorial-card ink-muted rounded-sm p-6 text-center text-xs">Create a wedding first to add event folders.</p>`;
    return;
  }

  const folders = await fetchFoldersForWedding(weddingId);
  state.adminFoldersCache = folders;
  listEl.innerHTML = "";

  if (folders.length === 0) {
    listEl.innerHTML = `<p class="editorial-card ink-muted rounded-sm p-6 text-center text-xs">No event folders for this wedding yet.</p>`;
    return;
  }

  folders.forEach((f) => {
    const row = document.createElement("div");
    row.className =
      "editorial-card flex flex-col justify-between gap-3 rounded-sm p-4 sm:flex-row sm:items-center";
    row.innerHTML = `
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <span class="ink-accent rounded-sm border border-hairline px-2 py-0.5 text-[11px] font-semibold">#${escapeHtml(
            String(f.order ?? 1)
          )}</span>
          <span class="ink-primary font-semibold">${escapeHtml(f.name)}</span>
          <code class="ink-muted rounded-sm border border-hairline px-2 py-0.5 text-[11px]">${escapeHtml(
            f.driveFolderId
          )}</code>
        </div>
        <p class="ink-muted mt-1 truncate text-xs">${escapeHtml(f.subtitle || "No subtitle")}</p>
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <button type="button" data-action="edit" class="btn-paper min-h-[38px] rounded-sm px-3 py-1.5 text-xs font-medium">
          Edit
        </button>
        <button type="button" data-action="delete" class="min-h-[38px] rounded-sm border border-rose-700/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-200">
          Delete
        </button>
      </div>
    `;

    row.querySelector('[data-action="edit"]').addEventListener("click", () => {
      $("folder-edit-id").value = f.id;
      $("folder-form-heading").textContent = `Editing Folder: ${f.name}`;
      $("btn-reset-folder-form").classList.remove("hidden");
      $("input-folder-name").value = f.name || "";
      $("input-folder-subtitle").value = f.subtitle || "";
      $("input-folder-drive-link").value = f.driveFolderUrl || f.driveFolderId || "";
      $("input-folder-cover-link").value = f.coverUrl || f.coverDriveId || "";
      $("input-folder-order").value = String(f.order ?? 1);
      $("input-folder-drive-link").dispatchEvent(new Event("input"));
    });

    row.querySelector('[data-action="delete"]').addEventListener("click", async () => {
      if (!confirm(`Delete event folder "${f.name}"?`)) return;
      try {
        await deleteDoc(doc(db, "folders", f.id));
        showToast("Event folder removed.", "success");
        await loadAdminFoldersForSelectedWedding();
        if (state.activeWeddingId === weddingId) {
          state.folders = await fetchFoldersForWedding(weddingId);
          renderWeddingFoldersView();
        }
      } catch (err) {
        showToast(err.message || "Could not delete folder.", "error");
      }
    });

    listEl.appendChild(row);
  });
}

$("form-folder").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!state.isOwner) return;

  const weddingId = $("admin-folder-wedding-select").value;
  if (!weddingId) {
    showToast("Select a wedding first.", "error");
    return;
  }

  const driveLink = $("input-folder-drive-link").value.trim();
  const driveFolderId = extractDriveId(driveLink);
  if (!driveFolderId) {
    showToast("Invalid Google Drive Folder link or ID.", "error");
    return;
  }

  const coverLink = $("input-folder-cover-link").value.trim();
  const coverDriveId = extractDriveId(coverLink);
  const editId = $("folder-edit-id").value;

  const payload = {
    weddingId,
    name: $("input-folder-name").value.trim(),
    subtitle: $("input-folder-subtitle").value.trim(),
    driveFolderUrl: driveLink,
    driveFolderId,
    coverUrl: coverLink,
    coverDriveId,
    order: Number($("input-folder-order").value || 1),
    updatedAt: serverTimestamp()
  };

  const btn = $("btn-save-folder");
  btn.disabled = true;
  try {
    if (editId) {
      await updateDoc(doc(db, "folders", editId), payload);
      showToast("Event folder updated!", "success");
    } else {
      payload.createdAt = serverTimestamp();
      await addDoc(collection(db, "folders"), payload);
      showToast("Event folder added!", "success");
    }
    resetFolderForm();
    await loadAdminFoldersForSelectedWedding();
    if (state.activeWeddingId === weddingId) {
      state.folders = await fetchFoldersForWedding(weddingId);
      renderWeddingFoldersView();
    }
  } catch (err) {
    showToast(err.message || "Could not save folder.", "error");
  } finally {
    btn.disabled = false;
  }
});

// --- Admin Tab 3: Guest Logs (Real-time Visitors) ---

function startVisitorsRealtimeListener() {
  if (state.visitorsUnsubscribe) return;

  const q = query(collection(db, "visitors"), orderBy("lastSeen", "desc"));
  state.visitorsUnsubscribe = onSnapshot(
    q,
    (snapshot) => {
      state.allVisitors = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
      renderVisitorsTable();
    },
    (err) => {
      console.error("Visitors listener error:", err);
      showToast("Unable to stream guest logs (check Firestore rules).", "error");
    }
  );
}

function renderVisitorsTable() {
  const filterWedding = $("admin-visitor-wedding-filter").value || "ALL";
  const search = ($("admin-visitor-search").value || "").trim().toLowerCase();

  const filtered = state.allVisitors.filter((v) => {
    if (filterWedding !== "ALL" && v.weddingId !== filterWedding) return false;
    if (search) {
      const hay = `${v.name || ""} ${v.email || ""} ${v.weddingId || ""}`.toLowerCase();
      if (!hay.includes(search)) return false;
    }
    return true;
  });

  const uniqueGuests = new Set(filtered.map((v) => v.uid || v.email || v.id)).size;
  const totalVisits = filtered.reduce((acc, v) => acc + Number(v.visitCount || 1), 0);

  $("stat-unique-guests").textContent = String(uniqueGuests);
  $("stat-total-visits").textContent = String(totalVisits);

  const tbody = $("admin-visitors-tbody");
  tbody.innerHTML = "";

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="ink-muted px-4 py-8 text-center">No guest visits match this filter yet.</td></tr>`;
    return;
  }

  filtered.forEach((v) => {
    const tr = document.createElement("tr");
    tr.className = "transition hover:bg-black/[0.03] dark:hover:bg-white/[0.03]";

    const avatar =
      v.photoURL ||
      `https://ui-avatars.com/api/?name=${encodeURIComponent(v.name || "G")}&background=535a45&color=fbf8f3`;

    tr.innerHTML = `
      <td class="px-4 py-3">
        <div class="flex items-center gap-2.5">
          <img src="${escapeHtml(avatar)}" alt="" class="h-8 w-8 rounded-full object-cover border border-hairline" referrerpolicy="no-referrer" />
          <span class="ink-primary font-medium">${escapeHtml(v.name || "Guest")}</span>
        </div>
      </td>
      <td class="ink-secondary px-4 py-3">${escapeHtml(v.email || "—")}</td>
      <td class="px-4 py-3">
        <span class="ink-accent rounded-sm border border-hairline px-2.5 py-0.5 text-[11px] font-medium">
          ${escapeHtml(v.weddingId || "—")}
        </span>
      </td>
      <td class="ink-primary px-4 py-3 text-center font-semibold">${escapeHtml(String(v.visitCount || 1))}</td>
      <td class="ink-muted px-4 py-3 text-xs">${escapeHtml(formatTimestamp(v.lastSeen))}</td>
    `;
    tbody.appendChild(tr);
  });
}

$("admin-visitor-wedding-filter").addEventListener("change", renderVisitorsTable);
$("admin-visitor-search").addEventListener("input", renderVisitorsTable);

// ============================================================================
// 10. Adaptive Theme Switcher (System / Light / Dark)
// ============================================================================

const THEME_STORAGE_KEY = "theme_preference";
const THEME_MODES = ["system", "light", "dark"];
const themeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

const THEME_ICONS = {
  system: `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M9.75 17L9 20l-1 1h8l-1-1-.75-3M3 13h18M5 17h14a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>`,
  light: `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" /></svg>`,
  dark: `<svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8"><path stroke-linecap="round" stroke-linejoin="round" d="M20.354 15.354A9 9 0 018.646 3.646 9.003 9.003 0 0012 21a9.003 9.003 0 008.354-5.646z" /></svg>`
};

const THEME_LABELS = {
  system: "System",
  light: "Light",
  dark: "Dark"
};

function getSavedThemePreference() {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (THEME_MODES.includes(saved)) return saved;
  } catch {
    // Ignore storage access failures
  }
  return "system";
}

function resolveTheme(mode) {
  if (mode === "light" || mode === "dark") return mode;
  return themeMediaQuery.matches ? "dark" : "light";
}

function applyTheme(mode) {
  const effective = resolveTheme(mode);
  const isDark = effective === "dark";

  document.documentElement.setAttribute("data-theme", effective);
  document.documentElement.classList.toggle("dark", isDark);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", isDark ? "#111510" : "#fbf8f3");
  }
  syncEffectsTheme(isDark);

  const iconEl = $("theme-switcher-icon");
  const labelEl = $("theme-switcher-label");
  const btnEl = $("btn-theme-switcher");

  if (iconEl) iconEl.innerHTML = THEME_ICONS[mode] || THEME_ICONS.system;
  if (labelEl) labelEl.textContent = THEME_LABELS[mode] || "System";
  if (btnEl) {
    const detail = mode === "system" ? `System (${effective})` : THEME_LABELS[mode];
    btnEl.title = `Theme: ${detail} — Click to switch`;
    btnEl.setAttribute("aria-label", `Current theme: ${detail}. Click to switch theme.`);
  }
}

function initThemeSwitcher() {
  applyTheme(getSavedThemePreference());

  const handleOsThemeChange = () => {
    if (getSavedThemePreference() === "system") {
      applyTheme("system");
    }
  };

  if (typeof themeMediaQuery.addEventListener === "function") {
    themeMediaQuery.addEventListener("change", handleOsThemeChange);
  } else if (typeof themeMediaQuery.addListener === "function") {
    themeMediaQuery.addListener(handleOsThemeChange);
  }

  $("btn-theme-switcher")?.addEventListener("click", () => {
    const current = getSavedThemePreference();
    const next = THEME_MODES[(THEME_MODES.indexOf(current) + 1) % THEME_MODES.length];
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write failures
    }
    applyTheme(next);
    const resolved = resolveTheme(next);
    showToast(
      next === "system"
        ? `Theme: System (${resolved === "dark" ? "Dark" : "Light"})`
        : `Theme: ${THEME_LABELS[next]} Mode`
    );
  });
}

// ============================================================================
// 11. Browser History & App Bootstrapping
// ============================================================================

window.addEventListener("popstate", () => {
  if (!state.user) return;
  const weddingParam = getWeddingParamFromUrl();
  if (weddingParam) {
    openWedding(weddingParam, { pushHistory: false });
  } else {
    openWeddingSelector({ pushHistory: false });
  }
});

async function bootstrap() {
  initThemeSwitcher();
  initEffects();

  // 1. Always check In-App Browser / WebView BEFORE showing Google Sign-In
  const webview = detectInAppBrowser();
  if (webview.isInApp) {
    updateHeaderUI();
    renderInAppBlocker(webview.label);
    return;
  }

  // Handle redirect auth fallback if triggered
  getRedirectResult(auth).catch((err) => {
    if (err?.message) {
      $("login-error").textContent = err.message;
      $("login-error").classList.remove("hidden");
    }
  });

  // 2. Listen for Firebase Authentication state
  onAuthStateChanged(auth, async (user) => {
    state.user = user;
    state.isOwner = checkIsOwner(user);
    updateHeaderUI();

    if (!user) {
      const weddingParam = getWeddingParamFromUrl();
      $("login-wedding-hint").textContent = weddingParam
        ? `Sign in with your Google account to enter the "${weddingParam}" wedding gallery.`
        : "Sign in with your Google account to unlock high-resolution wedding photos and full HD videos.";
      showView("login");
      return;
    }

    await routeAfterSignIn();
  });
}

bootstrap();
