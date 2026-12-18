/* Clipboard — floor app */
const IDB = "ClipboardV2";
let ongoing = JSON.parse(localStorage.getItem("clip_ongoing") || "[]");
let queue = JSON.parse(localStorage.getItem("clip_queue") || "[]");
/** Completed / checked orders kept for records (not on active list) */
let records = JSON.parse(localStorage.getItem("clip_records") || "[]");
/** Flat scrap history for lookup / CSV (not wiped when order leaves ongoing) */
let scrapLedger = JSON.parse(localStorage.getItem("clip_scrap_ledger") || "[]");
/** All POs ever seen */
let knownPos = JSON.parse(localStorage.getItem("clip_known_pos") || "[]");
let undoStack = [];
let ordersDir = null, dockDir = null, pdfDir = null;
let pdfMap = new Map();
/** partKey -> [{ id, label, fileName, handleId? }] */
let customPdfLinks = JSON.parse(localStorage.getItem("clip_custom_pdfs") || "{}");
let shipId = null, scrapId = null, scrapBuf = [];
let folderFiles = [];

function today() {
  const d = new Date(); const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function stamp() {
  const d = new Date(); const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function toast(m) {
  const el = document.getElementById("toast");
  el.textContent = m; el.classList.remove("hidden");
  clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.add("hidden"), 4500);
}
function uid() { return "id_" + Date.now() + "_" + Math.random().toString(36).slice(2, 8); }
const SUITE_DEFAULTS = {
  bruno: "https://kamiimories.github.io/brunos-list/",
  dock: "https://kamiimories.github.io/the-shipping-dock/",
  clip: "https://kamiimories.github.io/the-clipboard/",
};
function openSuiteApp(which) {
  const key = which === "bruno" ? "suite_url_bruno" : which === "dock" ? "suite_url_dock" : "suite_url_clip";
  const fallback = which === "bruno" ? SUITE_DEFAULTS.bruno : which === "dock" ? SUITE_DEFAULTS.dock : SUITE_DEFAULTS.clip;
  const url = (localStorage.getItem(key) || fallback || "").trim();
  if (!url) return toast("No URL for that app");
  window.open(url, "_blank");
}
function toggleMoreMenu(e) {
  if (e) e.stopPropagation();
  const m = document.getElementById("moreMenu");
  if (!m) return;
  m.classList.toggle("hidden");
}

/** Patch notes shown under ☰ → What's new? (newest first) */
const PATCH_NOTES = [
  {
    date: "2026-12-18",
    title: "To-Do priority & PDF chips",
    items: [
      "By week: ★ Priority is its own group at the top, then week sections",
      "Priority stays on top in every To-Do mode (due / week / manual)",
      "Custom PDF chips match Ongoing (teal auto · purple custom)",
      "Highlighted rows keep PDF chips high-contrast so they don’t blend",
      "Scrap pill on To-Do rows; highlight shows scrap type breakdown",
    ],
  },
  {
    date: "2026-12-17",
    title: "To-Do totals & queue scrap",
    items: [
      "To-Do shows remaining / total qty (same idea as Ongoing)",
      "Shipping Queue shows scrap chips + qty / original so scrap stays visible after leaving Ongoing",
      "Scrap Log (☰) remains the permanent lookup by PO",
    ],
  },
  {
    date: "2026-12-16",
    title: "Custom PDF buttons",
    items: [
      "☰ → PDF links: multiple PDFs per part with your own button names",
      "Buttons appear on Ongoing and To-Do (purple = custom, teal = auto folder match)",
    ],
  },
  {
    date: "2026-12-16",
    title: "To-Do motion",
    items: [
      "Reorder animations when dragging or using ↑↓",
      "QC completion slides the row out",
      "Soft bump when due date, priority, or qty changes on the parent list",
    ],
  },
  {
    date: "2026-12-16",
    title: "Sync badges & What's new",
    items: [
      "Sync from Bruno shows a ↻ counter chip on updated POs (qty, due, priority, etc.)",
      "☰ menu → What's new? for dated patch notes",
    ],
  },
  {
    date: "2026-12-15",
    title: "Header, To-Do & polish",
    items: [
      "Compact header: Add New Orders, To-Do, Calendar, Search + hamburger for the rest",
      "Suite links to Bruno / Dock / Clipboard GitHub Pages",
      "To-Do: click-to-highlight, week-mode reorder, clearer CLEANED badge",
      "PDF button styled as a teal chip on Ongoing",
      "Records search (no more long Known POs wall)",
      "Scrap/ship use stable order IDs (fixes wrong-order scrap)",
      "↑ Top button fixed",
    ],
  },
  {
    date: "2026-12-15",
    title: "Scrap ledger & export",
    items: [
      "Scrap log with search, edit, CSV export/import",
      "Return from queue keeps scrap",
      "Ship queue export includes scrap total / detail / remaining",
      "Unload clipboard, full month calendar",
    ],
  },
  {
    date: "2026-12-04",
    title: "Import & uniqueness",
    items: [
      "Skip history on import (completed PO+Part not re-added)",
      "Normalized PO+Part matching (BK2GL / spacing)",
      "Group by week on Ongoing table",
    ],
  },
];

function openWhatsNew() {
  const body = document.getElementById("whatsNewBody");
  if (!body) return;
  body.innerHTML = PATCH_NOTES.map(p => `
    <article class="rounded-2xl border border-cream-200 bg-white/70 p-4">
      <div class="flex items-baseline justify-between gap-2 mb-2">
        <h4 class="font-display font-bold text-slate-900">${p.title}</h4>
        <time class="text-[11px] font-semibold text-lavender-700 whitespace-nowrap">${p.date}</time>
      </div>
      <ul class="list-disc pl-4 space-y-1 text-slate-600 text-xs leading-relaxed">
        ${p.items.map(i => `<li>${i}</li>`).join("")}
      </ul>
    </article>
  `).join("");
  document.getElementById("whatsNewModal").classList.remove("hidden");
}
function closeWhatsNew() {
  document.getElementById("whatsNewModal").classList.add("hidden");
}

function closeMoreMenu() {
  const m = document.getElementById("moreMenu");
  if (m) m.classList.add("hidden");
}
document.addEventListener("click", (e) => {
  const wrap = document.getElementById("moreMenuWrap");
  if (wrap && !wrap.contains(e.target)) closeMoreMenu();
});
function unloadClipboard() {
  if (!confirm("Unload Clipboard?\n\nClears Ongoing + Shipping Queue.\nRecords and scrap ledger are kept.\nThis can be undone once.")) return;
  saveState();
  ongoing = [];
  queue = [];
  persist();
  render();
  toast("Clipboard unloaded (history kept)");
}
function goToTop() {
  try {
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  } catch (e) {
    window.scrollTo(0, 0);
  }
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
  const main = document.querySelector("main");
  if (main) main.scrollTop = 0;
}
function openIdb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbSet(k, v) {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const t = db.transaction("h", "readwrite");
    t.objectStore("h").put(v, k);
    t.oncomplete = () => res();
    t.onerror = () => rej(t.error);
  });
}
async function idbGet(k) {
  const db = await openIdb();
  return new Promise((res, rej) => {
    const q = db.transaction("h", "readonly").objectStore("h").get(k);
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}

function persist() {
  localStorage.setItem("clip_ongoing", JSON.stringify(ongoing));
  localStorage.setItem("clip_queue", JSON.stringify(queue));
  localStorage.setItem("clip_records", JSON.stringify(records));
  localStorage.setItem("clip_known_pos", JSON.stringify(knownPos));
  localStorage.setItem("clip_scrap_ledger", JSON.stringify(scrapLedger));
  localStorage.setItem("clip_custom_pdfs", JSON.stringify(customPdfLinks));
}
function saveState() {
  undoStack.push(JSON.stringify({ ongoing, queue, records, knownPos, scrapLedger }));
  if (undoStack.length > 50) undoStack.shift();
  updateUndo();
}
function undo() {
  if (!undoStack.length) return;
  const p = JSON.parse(undoStack.pop());
  ongoing = p.ongoing || [];
  queue = p.queue || [];
  records = p.records || records;
  knownPos = p.knownPos || knownPos;
  scrapLedger = p.scrapLedger || scrapLedger;
  persist(); updateUndo(); render(); toast("Undone");
}
function updateUndo() {
  const b = document.getElementById("undoBtn");
  const c = document.getElementById("undoCount");
  if (b) b.disabled = !undoStack.length;
  if (c) c.textContent = undoStack.length ? `(${undoStack.length})` : "";
}
function status() {
  const p = [];
  if (ordersDir) p.push("Orders folder");
  if (dockDir) p.push("Dock folder");
  if (pdfDir) p.push(pdfMap.size + " PDFs");
  document.getElementById("status").textContent = p.join(" · ") || "Link folders";
}
function scrapTotal(o) { return Object.values(o.scrap || {}).reduce((a, n) => a + n, 0); }
function remaining(o) { return Math.max(0, (o.originalQty || 0) - scrapTotal(o) - (o.shippedOut || 0)); }
function rememberPo(po) {
  const k = (po || "").trim();
  if (!k) return;
  if (!knownPos.some(x => x.toLowerCase() === k.toLowerCase())) knownPos.push(k);
}
/** Normalize part for matching (strip BK2GL suffix, spaces) */
function normalizePart(part) {
  return String(part || "")
    .trim()
    .replace(/-?BK2GL$/i, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}
function normalizePo(po) {
  return String(po || "").trim().replace(/\s+/g, "").toLowerCase();
}
/** Unique order line = PO + Part (same PO may have multiple parts) */
function lineKey(po, part) {
  return `${normalizePo(po)}||${normalizePart(part)}`;
}

function parseCsv(row) {
  const out = []; let cur = "", q = false;
  for (const ch of row) {
    if (ch === '"') q = !q;
    else if (ch === "," && !q) { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out.map(x => x.replace(/^"|"$/g, "").trim());
}

/** Normalize dates like 11/15/2026 → 2026-11-15 */
function normDate(s) {
  if (!s) return "";
  s = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (m) {
    let y = parseInt(m[3], 10);
    if (y < 100) y += 2000;
    const p = n => String(n).padStart(2, "0");
    return `${y}-${p(m[1])}-${p(m[2])}`;
  }
  return s;
}

function parseOrdersCsv(text) {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const header = parseCsv(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, ""));
  // Support new: Priority,Order Date,Due Date,Designation,Part Number,QTY,PO
  // Support old: DateAdded,DueDate,Qty,Part,Designation,PO
  const idx = (names) => {
    for (const n of names) {
      const i = header.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const iPri = idx(["priority"]);
  const iOrder = idx(["orderdate", "dateadded", "order"]);
  const iDue = idx(["duedate", "due"]);
  const iDes = idx(["designation", "wn"]);
  const iPart = idx(["partnumber", "part", "part#"]);
  const iQty = idx(["qty", "quantity"]);
  const iPo = idx(["po", "purchaseorder"]);

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const v = parseCsv(lines[i]);
    let partNo = (iPart >= 0 ? v[iPart] : v[4] || v[3] || "").trim().replace(/-?BK2GL$/i, "").replace(/-+$/g, "");
    const po = (iPo >= 0 ? v[iPo] : v[6] || v[5] || "").trim();
    if (!partNo && !po) continue;
    const qty = parseInt(iQty >= 0 ? v[iQty] : v[5] || v[2], 10) || 1;
    const priRaw = iPri >= 0 ? v[iPri] : "";
    const priority = /true|yes|1/i.test(priRaw);
    rows.push({
      priority,
      orderDate: normDate(iOrder >= 0 ? v[iOrder] : v[1] || v[0]),
      dueDate: normDate(iDue >= 0 ? v[iDue] : v[2] || v[1]),
      designation: iDes >= 0 ? (v[iDes] || "Wolfsteel") : (v[3] || "Wolfsteel"),
      partNo,
      qty,
      po,
    });
  }
  rows.forEach(r => {
    const d = (r.designation || "").trim();
    if (!d) r.designation = "Wolfsteel";
    else if (/^nac$/i.test(d)) r.designation = "NAC";
    else if (/wolf/i.test(d)) r.designation = "Wolfsteel";
    else r.designation = d; // custom designations pass through
  });
  return rows;
}

function exportFormatCsv(list) {
  // Priority,Order Date,Due Date,Designation,Part Number,QTY,PO
  let csv = "Priority,Order Date,Due Date,Designation,Part Number,QTY,PO\n";
  list.forEach(o => {
    const qty = o.originalQty != null ? remaining(o) : (o.qty || 0);
    const total = o.originalQty != null ? o.originalQty : qty;
    // export remaining for ongoing sense, but user asked trackable total — export original as QTY when ongoing
    const outQty = o.originalQty != null ? o.originalQty : qty;
    const pri = o.priority ? "True" : "False";
    const od = o.orderDate || "";
    const dd = o.dueDate || "";
    csv += [pri, od, dd, `"${o.designation || ""}"`, `"${o.partNo || ""}"`, outQty, `"${o.po || ""}"`].join(",") + "\n";
  });
  return "\ufeff" + csv;
}

function downloadOngoingCsv() {
  const blob = new Blob([exportFormatCsv(ongoing)], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `Clipboard_Orders_${stamp()}.csv`;
  a.click();
  toast("CSV downloaded (new format)");
}

async function setOrdersFolder() {
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try {
    ordersDir = await window.showDirectoryPicker({ mode: "read" });
    await idbSet("ordersDir", ordersDir);
    status(); toast("Orders folder linked");
  } catch (e) { if (e.name !== "AbortError") console.error(e); }
}
async function setDockFolder() {
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try {
    dockDir = await window.showDirectoryPicker({ mode: "readwrite" });
    await idbSet("dockDir", dockDir);
    status(); toast("Dock folder linked");
  } catch (e) { if (e.name !== "AbortError") console.error(e); }
}
async function setPdfFolder() {
  if (!window.showDirectoryPicker) return alert("Use Chrome/Edge");
  try {
    pdfDir = await window.showDirectoryPicker({ mode: "read" });
    await idbSet("pdfDir", pdfDir);
    await scanPdfs();
    status(); toast(pdfMap.size + " PDFs indexed");
  } catch (e) { if (e.name !== "AbortError") console.error(e); }
}
async function scanPdfs() {
  pdfMap.clear();
  if (!pdfDir) return;
  async function walk(dir) {
    for await (const e of dir.values()) {
      if (e.kind === "file" && e.name.toLowerCase().endsWith(".pdf")) {
        const base = e.name.replace(/\.pdf$/i, "");
        if (!pdfMap.has(base.toLowerCase())) pdfMap.set(base.toLowerCase(), e);
      } else if (e.kind === "directory") { try { await walk(e); } catch (_) {} }
    }
  }
  await walk(pdfDir);
  const dl = document.getElementById("pdfList");
  if (dl) {
    dl.innerHTML = [...pdfMap.entries()].map(([k, h]) => {
      const name = h.name.replace(/\.pdf$/i, "");
      return `<option value="${name.replace(/"/g, "&quot;")}"></option>`;
    }).join("");
  }
}
function partPdfKey(part) {
  return String(part || "").trim().replace(/-?BK2GL$/i, "").trim().toLowerCase();
}
function hasPdf(part) {
  const k = partPdfKey(part);
  if (pdfMap.has(k) || pdfMap.has(String(part || "").trim().toLowerCase())) return true;
  return (customPdfLinks[k] || []).length > 0;
}
function getPdfButtons(part) {
  const k = partPdfKey(part);
  const buttons = [];
  if (pdfMap.has(k) || pdfMap.has(String(part || "").trim().toLowerCase())) {
    buttons.push({ id: "__auto__", label: "PDF", kind: "auto", part: part });
  }
  (customPdfLinks[k] || []).forEach(l => {
    buttons.push({ id: l.id, label: l.label || "PDF", kind: "custom", part, fileName: l.fileName, handleId: l.handleId });
  });
  return buttons;
}
async function openPDF(part) {
  const k = partPdfKey(part);
  const h = pdfMap.get(k) || pdfMap.get(String(part || "").trim().toLowerCase());
  if (!h) {
    const links = customPdfLinks[k] || [];
    if (links.length) return openCustomPdf(links[0].id, part);
    alert("No PDF for " + part);
    return;
  }
  try {
    const f = await h.getFile();
    window.open(URL.createObjectURL(f), "_blank");
  } catch (e) { alert("Could not open PDF"); }
}
async function openCustomPdf(linkId, part) {
  if (linkId === "__auto__") return openPDF(part);
  const k = partPdfKey(part);
  const link = (customPdfLinks[k] || []).find(l => l.id === linkId);
  if (!link) return alert("PDF link not found");
  let handle = null;
  if (link.handleId) {
    try { handle = await idbGet(link.handleId); } catch (e) {}
  }
  if (!handle && link.fileName) {
    const stem = String(link.fileName).replace(/\.pdf$/i, "").toLowerCase();
    handle = pdfMap.get(stem) || pdfMap.get(String(link.fileName).toLowerCase());
    if (!handle) {
      for (const [name, h] of pdfMap.entries()) {
        if (name === stem || name.includes(stem) || stem.includes(name)) { handle = h; break; }
      }
    }
  }
  if (!handle) return alert("PDF not available — link PDF folder or re-attach for “" + (link.label || "") + "”");
  try {
    const f = await handle.getFile();
    window.open(URL.createObjectURL(f), "_blank");
  } catch (e) { alert("Could not open PDF"); }
}
function persistCustomPdfs() {
  localStorage.setItem("clip_custom_pdfs", JSON.stringify(customPdfLinks));
}
function openPdfLinkManager() {
  document.getElementById("pdfLinkModal").classList.remove("hidden");
  refreshPdfLinkPartSelect();
  renderPdfLinkList(currentPdfLinkPart());
  renderAllCustomPdfParts();
}
function closePdfLinkManager() {
  document.getElementById("pdfLinkModal").classList.add("hidden");
}
function currentPdfLinkPart() {
  const custom = (document.getElementById("pdfLinkPartCustom")?.value || "").trim();
  if (custom) return custom;
  return (document.getElementById("pdfLinkPart")?.value || "").trim();
}
function refreshPdfLinkPartSelect() {
  const linkedKeys = Object.keys(customPdfLinks).filter(k => (customPdfLinks[k] || []).length);
  const fromFloor = ongoing.map(o => o.partNo).filter(Boolean);
  const parts = [...new Set([...fromFloor, ...linkedKeys])].sort((a, b) =>
    String(a).localeCompare(String(b), undefined, { sensitivity: "base" })
  );
  const sel = document.getElementById("pdfLinkPart");
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = `<option value="">— select part —</option>` + parts.map(p => {
    const k = partPdfKey(p);
    const n = (customPdfLinks[k] || []).length;
    const tag = n ? ` (${n} link${n === 1 ? "" : "s"})` : "";
    return `<option value="${String(p).replace(/"/g, "&quot;")}">${p}${tag}</option>`;
  }).join("");
  if (prev) sel.value = prev;
}
function renderAllCustomPdfParts() {
  const el = document.getElementById("pdfLinkAllParts");
  if (!el) return;
  const keys = Object.keys(customPdfLinks).filter(k => (customPdfLinks[k] || []).length)
    .sort((a, b) => a.localeCompare(b));
  if (!keys.length) {
    el.innerHTML = `<p class="text-xs text-slate-400">No custom links yet. Pick a part, name a button, enter the PDF file name from your linked folder.</p>`;
    return;
  }
  el.innerHTML = `<p class="text-[10px] font-bold uppercase text-slate-400 mb-1">Parts with custom links</p>` +
    keys.map(k => {
      const n = customPdfLinks[k].length;
      const labels = customPdfLinks[k].map(l => l.label).join(", ");
      return `<button type="button" class="w-full text-left px-3 py-2 mb-1 rounded-xl border border-cream-200 hover:bg-lavender-50 text-sm"
        onclick="selectPdfLinkPart('${String(k).replace(/'/g, "\\'")}')">
        <span class="font-semibold text-slate-800">${k}</span>
        <span class="text-xs text-lavender-700 font-bold ml-1">${n}</span>
        <div class="text-[11px] text-slate-500 truncate">${labels}</div>
      </button>`;
    }).join("");
}
function selectPdfLinkPart(partOrKey) {
  const c = document.getElementById("pdfLinkPartCustom");
  if (c) c.value = partOrKey;
  const sel = document.getElementById("pdfLinkPart");
  if (sel) {
    // try exact match on options
    const opts = [...sel.options].map(o => o.value);
    const hit = opts.find(v => partPdfKey(v) === partPdfKey(partOrKey));
    if (hit) { sel.value = hit; if (c) c.value = ""; }
  }
  renderPdfLinkList(currentPdfLinkPart());
}
function renderPdfLinkList(part) {
  const el = document.getElementById("pdfLinkList");
  if (!el) return;
  const k = partPdfKey(part);
  if (!k) {
    el.innerHTML = `<p class="text-slate-400 text-sm">Select a part above or type one to add links.</p>`;
    return;
  }
  const links = customPdfLinks[k] || [];
  const auto = pdfMap.has(k) || pdfMap.has(String(part || "").trim().toLowerCase());
  let html = `<p class="text-xs text-slate-500 mb-2">Editing <strong>${part}</strong> · ${links.length} custom button(s)` +
    (auto ? " · folder also has an auto “PDF” match" : "") + `</p>`;
  if (!links.length) {
    html += `<p class="text-slate-400 text-sm mb-2">No custom buttons on this part yet.</p>`;
  } else {
    html += links.map((l, i) =>
      `<div class="flex items-center gap-2 py-2 border-b border-cream-100">` +
      `<span class="btn-pdf btn-pdf-custom pointer-events-none">${l.label || "PDF"}</span>` +
      `<span class="text-xs text-slate-500 flex-1 truncate" title="${l.fileName || ""}">${l.fileName || "(picked file)"}</span>` +
      `<button type="button" class="text-xs font-bold text-rose-600" onclick="removeCustomPdfLink('${k.replace(/'/g, "\\'")}', ${i})">Remove</button>` +
      `</div>`
    ).join("");
  }
  el.innerHTML = html;
  renderAllCustomPdfParts();
  refreshPdfLinkPartSelect();
}
function onPdfLinkPartChange() {
  const c = document.getElementById("pdfLinkPartCustom");
  if (c) c.value = "";
  renderPdfLinkList(currentPdfLinkPart());
}
async function addCustomPdfFromFolder() {
  const part = currentPdfLinkPart();
  if (!part) return alert("Select or type a part number");
  const label = (document.getElementById("pdfLinkLabel")?.value || "").trim();
  if (!label) return alert("Name the button (e.g. Setup, Rev B)");
  let pick = (document.getElementById("pdfLinkFileName")?.value || "").trim();
  if (!pick) {
    return alert("Enter the PDF file name as it appears in your linked PDF folder (e.g. W475-6117-setup.pdf)");
  }
  if (!pdfDir) return alert("Link PDF Folder first (☰ → PDF folder)");
  if (!pdfMap.size) await scanPdfs();
  const names = [...pdfMap.keys()].sort();
  const q = pick.trim().toLowerCase().replace(/\.pdf$/i, "");
  let fileName = null;
  if (pdfMap.has(q)) fileName = q;
  else {
    for (const name of names) {
      if (name === q || name.includes(q) || q.includes(name)) { fileName = name; break; }
    }
  }
  if (!fileName) {
    return alert("No match for “" + pick + "” in the linked PDF folder.\n\nTip: file name only is fine (with or without .pdf). Folder must be linked and scanned.");
  }
  const k = partPdfKey(part);
  if (!customPdfLinks[k]) customPdfLinks[k] = [];
  customPdfLinks[k].push({
    id: uid(),
    label,
    fileName: fileName.endsWith(".pdf") ? fileName : fileName + ".pdf",
    handleId: null,
  });
  persistCustomPdfs();
  document.getElementById("pdfLinkLabel").value = "";
  document.getElementById("pdfLinkFileName").value = "";
  renderPdfLinkList(part);
  render();
  toast(`Linked “${label}” → ${fileName}`);
}
async function addCustomPdfPickFile() {
  const part = currentPdfLinkPart();
  if (!part) return alert("Select or type a part number");
  const label = (document.getElementById("pdfLinkLabel")?.value || "").trim();
  if (!label) return alert("Name the button (e.g. Setup, Rev B)");
  if (!window.showOpenFilePicker) return alert("Use Chrome/Edge");
  try {
    const [handle] = await window.showOpenFilePicker({
      types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      multiple: false,
    });
    const handleId = "cpdf_" + uid();
    await idbSet(handleId, handle);
    const k = partPdfKey(part);
    if (!customPdfLinks[k]) customPdfLinks[k] = [];
    customPdfLinks[k].push({ id: uid(), label, fileName: handle.name || "file.pdf", handleId });
    persistCustomPdfs();
    document.getElementById("pdfLinkLabel").value = "";
    renderPdfLinkList(part);
    render();
    toast(`Linked “${label}” → ${handle.name}`);
  } catch (e) {
    if (e.name !== "AbortError") console.error(e);
  }
}
function removeCustomPdfLink(partKey, index) {
  if (!customPdfLinks[partKey]) return;
  customPdfLinks[partKey].splice(index, 1);
  if (!customPdfLinks[partKey].length) delete customPdfLinks[partKey];
  persistCustomPdfs();
  renderPdfLinkList(currentPdfLinkPart());
  render();
}
window.openPDF = openPDF;
window.openCustomPdf = openCustomPdf;
window.hasPdf = hasPdf;
window.getPdfButtons = getPdfButtons;

function activeLineKeys() {
  return new Set([
    ...ongoing.map(o => lineKey(o.po, o.partNo)),
    ...queue.map(q => lineKey(q.po, q.partNo)),
    ...records.map(r => lineKey(r.po, r.partNo)),
  ].filter(k => k && k !== "||"));
}

/** mode "add" | "sync" — unique key is normalized PO+Part; skips history too */
function mergeImportedRows(rows, mode = "add") {
  saveState();
  const keys = activeLineKeys();
  const historyKeys = new Set(records.map(r => lineKey(r.po, r.partNo)).filter(k => k && k !== "||"));
  const queueKeys = new Set(queue.map(q => lineKey(q.po, q.partNo)).filter(k => k && k !== "||"));
  let added = 0, updated = 0, skipped = 0;
  const addedList = [], updatedList = [], skippedList = [];
  const seenInFile = new Set();

  rows.forEach(r => {
    const po = (r.po || "").trim();
    let partNo = (r.partNo || "").trim().replace(/-?BK2GL$/i, "").replace(/-+$/g, "");
    if (!po || !partNo) return;
    rememberPo(po);
    const key = lineKey(po, partNo);

    // Duplicate rows inside the same CSV
    if (seenInFile.has(key)) {
      skipped++;
      skippedList.push(po + "/" + partNo + " (dup in file)");
      return;
    }
    seenInFile.add(key);

    const match = ongoing.find(o => lineKey(o.po, o.partNo) === key);
    if (match) {
      if (mode === "sync") {
        const changes = [];
        const newQty = r.qty || match.originalQty;
        if (newQty !== match.originalQty) {
          const minNeed = (match.shippedOut || 0) + scrapTotal(match);
          match.originalQty = Math.max(newQty, minNeed);
          changes.push("qty");
        }
        if ((r.dueDate || "") !== (match.dueDate || "")) { match.dueDate = r.dueDate || ""; changes.push("due"); }
        if ((r.orderDate || "") && r.orderDate !== match.orderDate) { match.orderDate = r.orderDate; changes.push("orderDate"); }
        if (!!r.priority !== !!match.priority) { match.priority = !!r.priority; changes.push("pri"); }
        if ((r.designation || "") && r.designation !== match.designation) { match.designation = r.designation; changes.push("desig"); }
        if (changes.length) {
          match.syncUpdates = (match.syncUpdates || 0) + 1;
          match.lastSyncAt = today();
          match.lastSyncFields = changes.slice();
          updated++;
          updatedList.push(po + " / " + partNo + " (" + changes.join(",") + ") ·×" + match.syncUpdates);
        } else {
          skipped++;
          skippedList.push(po + "/" + partNo);
        }
      } else {
        skipped++; skippedList.push(po + "/" + partNo);
      }
      return;
    }

    if (queueKeys.has(key)) {
      skipped++; skippedList.push(po + "/" + partNo + " (in queue)");
      return;
    }

    // Already completed / checked / shipped — do not re-add
    if (historyKeys.has(key) || keys.has(key)) {
      skipped++; skippedList.push(po + "/" + partNo + " (history)");
      return;
    }

    ongoing.push({
      id: uid(),
      priority: !!r.priority,
      orderDate: r.orderDate || today(),
      dueDate: r.dueDate || "",
      designation: r.designation || "Wolfsteel",
      partNo,
      po,
      originalQty: r.qty,
      shippedOut: 0,
      scrap: {},
      qc: false,
      cleaned: false,
    });
    keys.add(key);
    added++;
    addedList.push(r.qty + "× " + partNo + " · " + po);
  });

  persist();
  render();
  let msg = mode === "sync" ? ("Sync: +" + added + " new · " + updated + " updated") : ("Added " + added);
  if (addedList.length) msg += "\n" + addedList.slice(0, 8).join("\n") + (addedList.length > 8 ? "\n…" : "");
  if (updatedList.length) msg += "\nUpdated:\n" + updatedList.slice(0, 8).join("\n");
  if (skipped) msg += "\nSkipped " + skipped + (skippedList.length ? ": " + skippedList.slice(0, 8).join(", ") : "");
  toast(msg);
}

async function openLoadModal() {
  folderFiles = [];
  const list = document.getElementById("loadFileList");
  document.getElementById("loadFileName").value = "";
  if (ordersDir) {
    try {
      for await (const e of ordersDir.values()) {
        if (e.kind === "file" && e.name.toLowerCase().endsWith(".csv")) folderFiles.push(e);
      }
      folderFiles.sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) { console.warn(e); }
  }
  if (!folderFiles.length) {
    list.innerHTML = `<p class="text-slate-400 text-xs">No CSVs in Orders folder — use Local file or link folder first.</p>`;
  } else {
    list.innerHTML = folderFiles.map((f, i) =>
      `<button type="button" class="w-full text-left px-3 py-2 rounded-xl border hover:bg-cream-100" onclick="document.getElementById('loadFileName').value='${f.name.replace(/'/g, "\\'")}'">${f.name}${i === 0 ? " <span class='text-slate-400'>(newest)</span>" : ""}</button>`
    ).join("");
  }
  document.getElementById("loadModal").classList.remove("hidden");
}
function closeLoadModal() { document.getElementById("loadModal").classList.add("hidden"); }

async function confirmLoadFromFolder() {
  if (!ordersDir) {
    toast("No Orders folder — use Local file");
    return;
  }
  if (!folderFiles.length) {
    try {
      for await (const e of ordersDir.values()) {
        if (e.kind === "file" && e.name.toLowerCase().endsWith(".csv")) folderFiles.push(e);
      }
      folderFiles.sort((a, b) => b.name.localeCompare(a.name));
    } catch (e) {}
  }
  if (!folderFiles.length) return alert("No CSV files in Orders folder");
  const name = (document.getElementById("loadFileName").value || "").trim();
  const match = name ? folderFiles.find(f => f.name === name) : folderFiles[0];
  if (!match) return alert("File not found: " + name);
  const file = await match.getFile();
  const text = await file.text();
  closeLoadModal();
  mergeImportedRows(parseOrdersCsv(text), (document.getElementById("importMode") && document.getElementById("importMode").value) || "add");
}

function pickLocalCsv() {
  const input = document.getElementById("csvPicker");
  input.value = "";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    const text = await file.text();
    closeLoadModal();
    mergeImportedRows(parseOrdersCsv(text), (document.getElementById("importMode") && document.getElementById("importMode").value) || "add");
  };
  input.click();
}

function prioritize(i) {
  saveState();
  ongoing[i].priority = !ongoing[i].priority;
  ongoing.forEach(o => { if (!o.id) o.id = uid(); });
  ongoing.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority ? -1 : 1;
    return String(a.dueDate || "").localeCompare(String(b.dueDate || ""));
  });
  persist(); render();
}
function toggleQc(i) {
  saveState();
  ongoing[i].qc = !ongoing[i].qc;
  persist(); render();
}
function toggleCleaned(i) {
  saveState();
  ongoing[i].cleaned = !ongoing[i].cleaned;
  persist(); render();
}
function updateOngoingField(i, field, value) {
  if (!ongoing[i]) return;
  saveState();
  if (field === "originalQty") {
    const n = parseInt(value, 10) || 0;
    const minNeed = (ongoing[i].shippedOut || 0) + scrapTotal(ongoing[i]);
    ongoing[i].originalQty = Math.max(n, minNeed);
  } else if (field === "dueDate" || field === "orderDate" || field === "partNo" || field === "po" || field === "designation") {
    if (field === "po" || field === "partNo") {
      const next = Object.assign({}, ongoing[i]); next[field] = String(value || "").trim();
      const key = lineKey(next.po, next.partNo);
      if (ongoing.some(function(o, j) { return j !== i && lineKey(o.po, o.partNo) === key; }) ||
          queue.some(function(q) { return lineKey(q.po, q.partNo) === key; })) {
        alert("That PO + Part is already active");
        render();
        return;
      }
    }
    ongoing[i][field] = value;
  }
  persist();
  if (field === "dueDate" || field === "originalQty" || field === "partNo" || field === "po" || field === "designation") render();
}

/** Check = mark done, remove from ongoing, keep in records */
function checkDone(i) {
  const o = ongoing[i];
  if (!confirm(`Mark PO ${o.po} done and remove from list?\n(Kept in Records — not deleted)`)) return;
  saveState();
  records.unshift({
    ...JSON.parse(JSON.stringify(o)),
    completedAt: today(),
    status: "checked",
  });
  rememberPo(o.po);
  ongoing.splice(i, 1);
  persist(); render();
  toast(`Checked off PO ${o.po}`);
}

function findOngoingById(id) {
  return ongoing.findIndex(o => o && o.id === id);
}
function openShip(i) {
  const o = ongoing[i];
  if (!o) return;
  if (!o.id) o.id = uid();
  shipId = o.id;
  const rem = remaining(o);
  if (rem <= 0) return alert("Nothing left");
  document.getElementById("shipTitle").textContent = "To Shipping Queue";
  document.getElementById("shipSub").textContent = `PO ${o.po} · ${o.partNo} · remaining ${rem} / total ${o.originalQty}`;
  document.getElementById("shipQty").value = rem;
  document.getElementById("shipModal").classList.remove("hidden");
}
function closeShip() { shipId = null; document.getElementById("shipModal").classList.add("hidden"); }
function confirmShip() {
  const idx = findOngoingById(shipId);
  if (idx < 0) { closeShip(); return alert("Order no longer on Ongoing (list changed). Re-open Ship."); }
  const o = ongoing[idx];
  const qty = parseInt(document.getElementById("shipQty").value, 10);
  const rem = remaining(o);
  if (!qty || qty <= 0 || qty > rem) return alert("Invalid qty");
  saveState();
  const scrapCopy = JSON.parse(JSON.stringify(o.scrap || {}));
  queue.push({
    id: o.id,
    dueDate: o.dueDate,
    designation: o.designation,
    partNo: o.partNo,
    qty,
    po: o.po,
    originalQty: o.originalQty,
    orderDate: o.orderDate,
    priority: o.priority,
    scrap: scrapCopy,
    cleaned: !!o.cleaned,
  });
  o.shippedOut = (o.shippedOut || 0) + qty;
  if (remaining(o) <= 0) {
    const j = findOngoingById(o.id);
    if (j >= 0) ongoing.splice(j, 1);
  }
  closeShip();
  persist(); render();
  toast(`Moved ${qty} to shipping queue`);
}

function onScrapTypeChange() {
  const sel = document.getElementById("scrapType").value;
  const custom = document.getElementById("scrapTypeCustom");
  if (sel === "__custom") { custom.classList.remove("hidden"); custom.focus(); }
  else { custom.classList.add("hidden"); custom.value = ""; }
}
function openScrap(i) {
  const o = ongoing[i];
  if (!o) return;
  if (!o.id) o.id = uid();
  scrapId = o.id;
  scrapBuf = [];
  document.getElementById("scrapTitle").textContent = `Scrap · PO ${o.po}`;
  document.getElementById("scrapSub").textContent = `${o.partNo} · remaining ${remaining(o)}`;
  document.getElementById("scrapQty").value = 1;
  renderScrapBuf();
  document.getElementById("scrapModal").classList.remove("hidden");
}
function closeScrap() { scrapId = null; document.getElementById("scrapModal").classList.add("hidden"); }
function renderScrapBuf() {
  const el = document.getElementById("scrapLines");
  el.innerHTML = scrapBuf.length
    ? scrapBuf.map((x, i) => `<div class="flex justify-between px-3 py-1.5 rounded-xl bg-cream-100"><span>${x.qty} × ${x.type}</span><button class="text-rose-600 text-xs font-bold" onclick="scrapBuf.splice(${i},1);renderScrapBuf()">remove</button></div>`).join("")
    : `<div class="text-slate-400 text-xs">Add scrap lines</div>`;
}
function addScrapLine() {
  const qty = parseInt(document.getElementById("scrapQty").value, 10);
  let type = document.getElementById("scrapType").value;
  if (type === "__custom") type = (document.getElementById("scrapTypeCustom").value || "").trim();
  if (!type) return alert("Enter a scrap type");
  if (!qty || qty <= 0) return;
  const idx = findOngoingById(scrapId);
  if (idx < 0) return alert("Order no longer on Ongoing");
  const o = ongoing[idx];
  const used = scrapBuf.reduce((a, x) => a + x.qty, 0);
  if (used + qty > remaining(o)) return alert("Exceeds remaining");
  scrapBuf.push({ type, qty });
  renderScrapBuf();
}
function applyScrap() {
  if (scrapId == null || !scrapBuf.length) return alert("Add scrap lines first");
  const idx = findOngoingById(scrapId);
  if (idx < 0) { closeScrap(); return alert("Order no longer on Ongoing (list may have re-sorted). Re-open Scrap."); }
  const o = ongoing[idx];
  saveState();
  if (!o.scrap) o.scrap = {};
  scrapBuf.forEach(({ type, qty }) => {
    o.scrap[type] = (o.scrap[type] || 0) + qty;
    scrapLedger.unshift({
      id: uid(), date: today(), po: o.po || "", partNo: o.partNo || "",
      designation: o.designation || "", type, qty,
    });
  });
  closeScrap();
  // Only remove THIS order if fully consumed
  if (remaining(o) <= 0) {
    const j = findOngoingById(o.id);
    if (j >= 0) {
      records.unshift({ ...JSON.parse(JSON.stringify(o)), completedAt: today(), status: "scrapped-out" });
      ongoing.splice(j, 1);
    }
  }
  persist(); render();
  toast("Scrap recorded · PO " + (o.po || ""));
}

function returnFromQueue(i) {
  saveState();
  const item = queue[i];
  const key = lineKey(item.po, item.partNo);
  let o = ongoing.find(x => x.id === item.id || lineKey(x.po, x.partNo) === key);
  const scrapFromQueue = item.scrap && typeof item.scrap === "object" ? JSON.parse(JSON.stringify(item.scrap)) : {};
  if (o) {
    o.shippedOut = Math.max(0, (o.shippedOut || 0) - item.qty);
    // Merge scrap from queue if ongoing lost it (e.g. fully moved off list earlier)
    if (Object.keys(scrapFromQueue).length) {
      o.scrap = o.scrap || {};
      Object.entries(scrapFromQueue).forEach(([ty, n]) => {
        // Prefer higher known scrap for type (do not double-count if already present equal)
        if (!o.scrap[ty] || o.scrap[ty] < n) o.scrap[ty] = n;
      });
    }
  } else {
    // Fully left ongoing when queued — restore with scrap carried on queue item
    const orig = item.originalQty || item.qty;
    const scrapTot = Object.values(scrapFromQueue).reduce((s, n) => s + (n || 0), 0);
    ongoing.push({
      id: item.id || uid(),
      priority: !!item.priority,
      orderDate: item.orderDate || today(),
      dueDate: item.dueDate,
      designation: item.designation,
      partNo: item.partNo,
      po: item.po,
      originalQty: orig,
      shippedOut: Math.max(0, orig - item.qty - scrapTot),
      scrap: scrapFromQueue,
      qc: false,
      cleaned: !!item.cleaned,
    });
  }
  queue.splice(i, 1);
  persist(); render();
  toast("Returned to ongoing (scrap preserved)");
}

function removeFromQueue(i) {
  if (!confirm("Remove this entry from the shipping queue?\n(Does not return qty to ongoing)")) return;
  saveState();
  queue.splice(i, 1);
  persist(); render();
  toast("Removed from queue");
}

/** Ship from queue = physical ship complete → history, leave queue */
function shipFromQueue(i) {
  const item = queue[i];
  if (!item) return;
  if (!confirm(`Ship PO ${item.po} · ${item.qty} × ${item.partNo}?\nRecorded as done in history.`)) return;
  saveState();
  const shipped = {
    id: item.id || uid(),
    priority: !!item.priority,
    orderDate: item.orderDate || "",
    dueDate: item.dueDate || "",
    designation: item.designation || "",
    partNo: item.partNo || "",
    po: item.po || "",
    originalQty: item.originalQty || item.qty,
    shippedQty: item.qty,
    shippedOut: item.qty,
    scrap: item.scrap ? JSON.parse(JSON.stringify(item.scrap)) : {},
    completedAt: today(),
    status: "shipped",
  };
  records.unshift(shipped);
  rememberPo(item.po);
  queue.splice(i, 1);
  // If nothing left on ongoing for this PO, already gone; if partial remains, leave it
  persist();
  render();
  toast(`Shipped PO ${item.po} · ${item.qty} pcs → history`);
}

/** Export entire queue — no BOL prompt — shipqueue+timestamp */
async function exportShippingQueue() {
  if (!queue.length) return alert("Shipping queue is empty");
  if (!dockDir) return alert("Link Dock Folder first");
  saveState();
  const name = `shipqueue${stamp()}.csv`;
  // New format + designation/qty from queue
  let csv = "Priority,Order Date,Due Date,Designation,Part Number,QTY,PO,OriginalQty,ScrapTotal,ScrapDetail,RemainingOnOrder\n";
  queue.forEach(q => {
    const scrap = q.scrap || {};
    const scrapTot = Object.values(scrap).reduce((s, n) => s + (n || 0), 0);
    const scrapDetail = Object.entries(scrap).filter(([, n]) => n).map(([t, n]) => t + ":" + n).join(";");
    const orig = q.originalQty != null ? q.originalQty : q.qty;
    // Remaining on the whole order after this queue line (approx if partials)
    const remOrder = Math.max(0, (orig || 0) - scrapTot - (q.qty || 0));
    csv += [
      q.priority ? "True" : "False",
      q.orderDate || "",
      q.dueDate || "",
      `"${q.designation || ""}"`,
      `"${q.partNo || ""}"`,
      q.qty,
      `"${q.po || ""}"`,
      orig,
      scrapTot,
      `"${scrapDetail}"`,
      remOrder,
    ].join(",") + "\n";
  });
  const fh = await dockDir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write("\ufeff" + csv);
  await w.close();
  // Queue stays until user removes — user said keep until shipped completely.
  // Export does not clear queue; they can remove after dock ships, or we clear on export?
  // "Keep orders in shipping Queue until it's been shipped completely"
  // Export is handoff to dock — keep queue so they can still see it, or clear after export?
  // I'll NOT auto-clear so nothing vanishes; they use Remove after confirmed ship.
  toast(`Exported ${name}\nQueue kept until you remove entries`);
  render();
}

function getPreviousBusinessDay(dateStr) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() - 1);
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function getDayOfWeek(dateStr) {
  if (!dateStr) return "";
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { weekday: "short" });
}

function weekLabel(dateStr) {
  if (!dateStr) return "No due date";
  const dt = new Date(dateStr + "T00:00:00");
  if (isNaN(dt.getTime())) return "No due date";
  const day = dt.getDay(); // 0 Sun
  const mon = new Date(dt);
  mon.setDate(dt.getDate() - ((day + 6) % 7)); // Monday start
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const f = d => `${d.getMonth() + 1}/${d.getDate()}`;
  return `Week of ${f(mon)} – ${f(sun)}`;
}
function weekSortKey(dateStr) {
  if (!dateStr) return "9999-99-99";
  const dt = new Date(dateStr + "T00:00:00");
  if (isNaN(dt.getTime())) return "9999-99-99";
  const day = dt.getDay();
  const mon = new Date(dt);
  mon.setDate(dt.getDate() - ((day + 6) % 7));
  const p = n => String(n).padStart(2, "0");
  return `${mon.getFullYear()}-${p(mon.getMonth() + 1)}-${p(mon.getDate())}`;
}

let calCursor = null; // YYYY-MM-01
function openCalendar() {
  if (!calCursor) {
    const t = today();
    calCursor = t.slice(0, 8) + "01";
  }
  renderCalendar();
  document.getElementById("calendarModal").classList.remove("hidden");
}
function closeCalendar() { document.getElementById("calendarModal").classList.add("hidden"); }
function calShift(months) {
  const d = new Date(calCursor + "T00:00:00");
  d.setMonth(d.getMonth() + months);
  const p = n => String(n).padStart(2, "0");
  calCursor = `${d.getFullYear()}-${p(d.getMonth() + 1)}-01`;
  renderCalendar();
}
function renderCalendar() {
  const body = document.getElementById("calendarBody");
  if (!body) return;
  const start = new Date(calCursor + "T00:00:00");
  const year = start.getFullYear(), month = start.getMonth();
  const firstDow = (start.getDay() + 6) % 7; // Mon=0
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const byDate = {};
  ongoing.forEach(o => {
    if (!o.dueDate || remaining(o) <= 0) return;
    if (!byDate[o.dueDate]) byDate[o.dueDate] = [];
    byDate[o.dueDate].push(o);
  });
  const monthName = start.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  let html = `<div class="flex items-center justify-between mb-3 gap-2">
    <button type="button" class="btn-trendy px-3 py-1 rounded-xl text-xs font-bold bg-white border" onclick="calShift(-1)">‹ Prev</button>
    <div class="font-display font-bold">${monthName}</div>
    <button type="button" class="btn-trendy px-3 py-1 rounded-xl text-xs font-bold bg-white border" onclick="calShift(1)">Next ›</button>
  </div>
  <div class="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-slate-400 mb-1">
    <div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div><div>Sun</div>
  </div>
  <div class="grid grid-cols-7 gap-1">`;
  for (let i = 0; i < firstDow; i++) html += `<div class="min-h-[64px] rounded-lg bg-transparent"></div>`;
  const p = n => String(n).padStart(2, "0");
  const t = today();
  for (let day = 1; day <= daysInMonth; day++) {
    const ds = `${year}-${p(month + 1)}-${p(day)}`;
    const list = byDate[ds] || [];
    const isToday = ds === t;
    const border = isToday ? "border-lavender-500 ring-1 ring-lavender-300" : "border-cream-200";
    const items = list.map(o => `<div class="truncate text-[10px] leading-tight">${remaining(o)} ${o.partNo || ""}</div>`).join("");
    html += `<button type="button" class="min-h-[64px] text-left p-1 rounded-lg border ${border} bg-white hover:bg-cream-50 ${list.length ? "bg-sage-50/50" : ""}" onclick="showCalDay('${ds}')">
      <div class="text-[11px] font-bold text-slate-600">${day}${list.length ? ` · ${list.length}` : ""}</div>
      ${items}
    </button>`;
  }
  html += `</div><div id="calDayDetail" class="mt-3 text-sm text-slate-600"></div>`;
  body.innerHTML = html;
}
function showCalDay(ds) {
  const el = document.getElementById("calDayDetail");
  if (!el) return;
  const list = ongoing.filter(o => o.dueDate === ds && remaining(o) > 0);
  if (!list.length) { el.innerHTML = `<p class="text-slate-400">No open orders on ${ds}</p>`; return; }
  el.innerHTML = `<div class="font-bold mb-1">${ds} · ${getDayOfWeek(ds)}</div>` +
    list.map(o => `<div class="py-1 border-b border-cream-100">${remaining(o)} / ${o.originalQty} · ${o.partNo} · ${o.designation} · ${o.po} · scrap ${scrapTotal(o)}</div>`).join("");
}

function openScrapLedger() {
  const body = document.getElementById("scrapLedgerBody");
  if (!body) return;
  const q = (document.getElementById("scrapLedgerSearch")?.value || "").toLowerCase();
  let rows = scrapLedger.slice();
  if (q) rows = rows.filter(r => JSON.stringify(r).toLowerCase().includes(q));
  if (!rows.length) {
    body.innerHTML = `<p class="text-slate-400 text-sm py-6 text-center">No scrap entries yet</p>`;
  } else {
    body.innerHTML = `<table class="tracker-table text-sm"><thead><tr>
      <th>Date</th><th>PO</th><th>Part</th><th>Type</th><th>Qty</th><th></th>
    </tr></thead><tbody>` + rows.map((r) => {
      const i = scrapLedger.indexOf(r);
      return `<tr>
        <td><input type="date" class="px-1 py-0.5 rounded border text-xs" value="${r.date || ""}" onchange="editScrapLedger(${i},'date',this.value)" /></td>
        <td><input type="text" class="px-1 py-0.5 rounded border text-xs w-28" value="${String(r.po||"").replace(/"/g,"&quot;")}" onchange="editScrapLedger(${i},'po',this.value)" /></td>
        <td><input type="text" class="px-1 py-0.5 rounded border text-xs w-28" value="${String(r.partNo||"").replace(/"/g,"&quot;")}" onchange="editScrapLedger(${i},'partNo',this.value)" /></td>
        <td><input type="text" class="px-1 py-0.5 rounded border text-xs w-24" value="${String(r.type||"").replace(/"/g,"&quot;")}" onchange="editScrapLedger(${i},'type',this.value)" /></td>
        <td><input type="number" class="px-1 py-0.5 rounded border text-xs w-16" value="${r.qty||0}" onchange="editScrapLedger(${i},'qty',this.value)" /></td>
        <td><button class="btn-action btn-delete btn-trendy" onclick="deleteScrapLedger(${i})">Del</button></td>
      </tr>`;
    }).join("") + `</tbody></table>`;
  }
  document.getElementById("scrapLedgerModal").classList.remove("hidden");
}
function closeScrapLedger() { document.getElementById("scrapLedgerModal").classList.add("hidden"); }
function editScrapLedger(i, field, value) {
  if (!scrapLedger[i]) return;
  saveState();
  if (field === "qty") scrapLedger[i].qty = parseInt(value, 10) || 0;
  else scrapLedger[i][field] = value;
  persist();
}
function deleteScrapLedger(i) {
  if (!confirm("Delete this scrap ledger row?")) return;
  saveState();
  scrapLedger.splice(i, 1);
  persist();
  openScrapLedger();
}
function exportScrapCsv() {
  let csv = "Date,PO,Part Number,Designation,Type,Qty\\n";
  scrapLedger.forEach(r => {
    csv += [r.date||"", `"${r.po||""}"`, `"${r.partNo||""}"`, `"${r.designation||""}"`, `"${r.type||""}"`, r.qty||0].join(",") + "\\n";
  });
  const blob = new Blob(["\\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `scrap_ledger_${stamp()}.csv`;
  a.click();
  toast("Scrap CSV downloaded");
}
function importScrapCsv() {
  const input = document.getElementById("scrapCsvPicker");
  input.value = "";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    let text = await file.text();
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    const lines = text.trim().split(/\\r?\\n/);
    if (lines.length < 2) return toast("Empty scrap CSV");
    saveState();
    let n = 0;
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      const v = parseCsv(lines[i]);
      // Date,PO,Part,Desig,Type,Qty  or flexible
      const date = normDate(v[0] || today());
      const po = (v[1] || "").trim();
      const partNo = (v[2] || "").trim();
      const designation = (v[3] || "").trim();
      const type = (v[4] || "").trim();
      const qty = parseInt(v[5], 10) || 0;
      if (!po || !type || !qty) continue;
      scrapLedger.unshift({ id: uid(), date, po, partNo, designation, type, qty });
      n++;
    }
    persist();
    openScrapLedger();
    toast("Imported " + n + " scrap rows");
  };
  input.click();
}

function openRecords() {
  const body = document.getElementById("recordsBody");
  if (!body) return;
  const q = (document.getElementById("recordsSearch")?.value || "").toLowerCase().trim();
  let rows = records.map((r, i) => ({ r, i }));
  if (q) {
    rows = rows.filter(({ r }) => JSON.stringify(r).toLowerCase().includes(q));
  }
  let html = `<p class="text-xs text-slate-500 mb-2">${records.length} history row(s)` +
    (q ? ` · showing ${rows.length} match(es)` : "") +
    ` · Restore brings a line back to Ongoing</p>`;
  if (!rows.length) {
    html += q
      ? `<p class="text-slate-400 text-sm py-6 text-center">No records match “${q.replace(/</g,"")}”</p>`
      : `<p class="text-slate-400 text-sm py-6 text-center">No completed / shipped / checked history yet.</p>`;
  } else {
    html += `<table class="tracker-table"><thead><tr><th>When</th><th>PO</th><th>Part</th><th>Status</th><th>Qty</th><th>Scrap</th><th></th></tr></thead><tbody>` +
      rows.map(({ r, i }) => {
        const active = ongoing.some(o => lineKey(o.po, o.partNo) === lineKey(r.po, r.partNo))
          || queue.some(q2 => lineKey(q2.po, q2.partNo) === lineKey(r.po, r.partNo));
        const btn = active
          ? `<span class="text-[10px] text-slate-400">already active</span>`
          : `<button class="btn-action btn-ship btn-trendy" onclick="restoreFromRecord(${i})">Restore</button>`;
        const scrapN = r.scrap ? Object.values(r.scrap).reduce((s, n) => s + (n || 0), 0) : 0;
        return `<tr>
          <td class="text-xs whitespace-nowrap">${r.completedAt || ""}</td>
          <td class="font-semibold text-xs">${r.po || ""}</td>
          <td class="text-xs">${r.partNo || ""}</td>
          <td class="text-xs">${r.status || ""}</td>
          <td class="text-xs">${r.originalQty != null ? r.originalQty : (r.shippedQty || "")}</td>
          <td class="text-xs">${scrapN || "—"}</td>
          <td>${btn}</td>
        </tr>`;
      }).join("") +
      `</tbody></table>`;
  }
  body.innerHTML = html;
  document.getElementById("recordsModal").classList.remove("hidden");
  const search = document.getElementById("recordsSearch");
  if (search && !search._bound) {
    search._bound = true;
    search.addEventListener("input", () => openRecords());
  }
}
function closeRecords() { document.getElementById("recordsModal").classList.add("hidden"); }

/** Restore a history row onto Ongoing (history entry kept) */
function restoreFromRecord(i) {
  const r = records[i];
  if (!r) return;
  const po = (r.po || "").trim();
  if (!po) return alert("This record has no PO");
  const key = lineKey(po, r.partNo);
  if (ongoing.some(o => lineKey(o.po, o.partNo) === key)) {
    return alert("That PO + Part is already on Ongoing");
  }
  if (queue.some(q => lineKey(q.po, q.partNo) === key)) {
    return alert("That PO + Part is already in the Shipping Queue");
  }
  const hasScrap = r.scrap && Object.values(r.scrap).some(n => n > 0);
  let keepScrap = false;
  if (hasScrap) {
    keepScrap = confirm(`Restore PO ${po} (${r.partNo || ""}) to Ongoing?\n\nOK = keep scrap counts\nCancel = restore with zero scrap`);
    // Wait - Cancel would mean user cancelled the whole restore. Use a clearer two-step.
  }
  if (!confirm(`Restore PO ${po} (${r.partNo || ""}) · qty ${r.originalQty != null ? r.originalQty : (r.shippedQty || "?")} to Ongoing?`)) return;
  if (hasScrap) {
    keepScrap = confirm("Also restore previous scrap counts on this order?");
  }
  saveState();
  const originalQty = r.originalQty != null ? r.originalQty : (r.shippedQty || r.qty || 1);
  ongoing.push({
    id: uid(),
    priority: !!r.priority,
    orderDate: r.orderDate || today(),
    dueDate: r.dueDate || "",
    designation: r.designation || "Wolfsteel",
    partNo: r.partNo || "",
    po,
    originalQty,
    shippedOut: 0,
    scrap: (hasScrap && keepScrap) ? JSON.parse(JSON.stringify(r.scrap)) : {},
    qc: false,
  });
  rememberPo(po);
  persist();
  render();
  openRecords();
  toast(`Restored PO ${po} to Ongoing`);
}

function openTodo() {
  const w = window.open("", "clipTodo", "width=560,height=860");
  if (!w) return alert("Allow popups for the To-Do window");
  const html = `<!DOCTYPE html><html><head><title>To-Do</title>
<meta name="viewport" content="width=device-width, initial-scale=1" />
<style>
  *{box-sizing:border-box}
  body{font-family:Inter,system-ui,sans-serif;background:#12121a;color:#f1f0f5;margin:0;padding:16px 16px 40px}
  h1{font-size:18px;margin:0 0 4px}
  .hint{color:#6e6c7e;font-size:12px;margin:0 0 12px;line-height:1.45}
  .toolbar{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;align-items:center}
  .toolbar button{border:0;border-radius:8px;padding:7px 11px;font-weight:700;font-size:11px;cursor:pointer;background:#3f3f50;color:#e2e0ea}
  .toolbar button.on{background:#8B7AE8;color:#fff}
  .toolbar button.ghost{background:#2a2a36;color:#a8a6b8}
  .count{font-size:12px;color:#a8a6b8;margin-left:auto}
  .week{margin:16px 0 6px;font-size:11px;font-weight:800;color:#a8a6b8;text-transform:uppercase;letter-spacing:.04em}
  .item{display:flex;align-items:center;gap:8px;padding:10px 10px;margin:6px 0;background:#1e1e2a;border-radius:12px;border:1px solid #2a2a36;cursor:pointer;transition:background .15s,border-color .15s,box-shadow .15s}
  .item.pri{border-color:#f59e0b55;background:#2a2418}
  .item.over{outline:2px solid #8B7AE8}
  .item.selected{background:#2d2650;border-color:#8B7AE8;box-shadow:0 0 0 2px #8B7AE866}
  .item.selected .title{color:#fff;font-size:14px}
  .item.selected .meta{color:#ddd6fe;font-size:12px}
  .num{width:22px;text-align:center;font-size:11px;font-weight:800;color:#6e6c7e;flex-shrink:0}
  .handle{cursor:grab;color:#6e6c7e;font-size:14px;padding:0 2px;user-select:none}
  .main{flex:1;min-width:0}
  .title{font-weight:700;font-size:13px}
  .meta{color:#a8a6b8;font-size:11px;margin-top:2px}
  .moves{display:flex;flex-direction:column;gap:2px}
  .moves button{border:0;border-radius:6px;width:28px;height:22px;font-size:11px;font-weight:800;cursor:pointer;background:#3f3f50;color:#e2e0ea}
  .moves button:disabled{opacity:.35;cursor:default}
  .pdf{
    border:0;border-radius:8px;padding:3px 8px;font-weight:800;font-size:10px;letter-spacing:.02em;cursor:pointer;
    background:linear-gradient(135deg,#0f766e,#0d9488);color:#ecfdf5;border:1px solid #2dd4bf;
    box-shadow:0 1px 2px rgba(15,118,110,.35);flex-shrink:0;
  }
  .pdf:hover{filter:brightness(1.1)}
  .pdf-custom{
    background:linear-gradient(135deg,#5b4bb7,#7c6be0)!important;border:1px solid #c4b5fd!important;
    color:#faf5ff!important;
  }
  /* Stay readable on selected / priority highlight */
  .item.selected .pdf,
  .item.pri.selected .pdf{
    background:#0d9488!important;border:1px solid #5eead4!important;color:#fff!important;
    box-shadow:0 0 0 1px rgba(94,234,212,.35);
  }
  .item.selected .pdf-custom,
  .item.pri.selected .pdf-custom{
    background:#6d28d9!important;border:1px solid #e9d5ff!important;color:#fff!important;
    box-shadow:0 0 0 1px rgba(233,213,255,.4);
  }
  .strike{border:0;border-radius:8px;padding:6px 8px;font-weight:700;font-size:11px;cursor:pointer;background:#3f3f50;color:#e2e0ea}
  .empty{color:#6e6c7e;padding:24px 8px;text-align:center;font-size:13px}
  .banner{background:#2a2438;border:1px solid #8B7AE855;border-radius:10px;padding:8px 10px;font-size:11px;color:#c4b5fd;margin-bottom:10px;display:none}
  .banner.show{display:block}
  .clean-badge{display:inline-block;margin-left:6px;padding:2px 7px;border-radius:6px;font-size:10px;font-weight:800;letter-spacing:.04em;background:#059669;color:#ecfdf5;vertical-align:middle}
  .item.cleaned-item{border-color:#10b98188;background:#0f2e28}
  .item.cleaned-item.selected{background:#134e4a;border-color:#34d399;box-shadow:0 0 0 2px #34d39966}
  .scrap-pill{display:inline-block;margin-left:6px;padding:2px 8px;border-radius:999px;font-size:10px;font-weight:800;background:#7f1d1d;color:#fecaca;border:1px solid #b91c1c;vertical-align:middle}
  .scrap-detail{display:none;margin-top:6px;padding:8px 10px;border-radius:10px;background:#2a1520;border:1px solid #7f1d1d55;font-size:11px;color:#fecaca;line-height:1.45}
  .item.selected .scrap-detail{display:block}
  .scrap-detail span{display:inline-block;margin:2px 6px 2px 0;padding:2px 7px;border-radius:6px;background:#450a0a;font-weight:700}

  .item{
    transition: transform .2s ease, box-shadow .2s ease, opacity .25s ease, background .2s ease, border-color .2s ease;
  }
  .item.fresh{
    animation: todoIn .28s ease-out both;
  }
  .item.dragging{
    opacity: .55;
    transform: scale(1.02);
    box-shadow: 0 8px 24px rgba(0,0,0,.35);
    z-index: 2;
  }
  .item.over{
    outline: 2px solid #8B7AE8;
    transform: translateY(2px);
  }
  .item.flash-move{
    animation: todoFlash .55s ease;
  }
  .item.leaving{
    animation: todoOut .32s ease forwards;
    pointer-events: none;
  }
  .item.bump{
    animation: todoBump .4s ease;
  }
  @keyframes todoIn{
    from{opacity:0; transform: translateY(8px) scale(.98);}
    to{opacity:1; transform: none;}
  }
  @keyframes todoOut{
    to{opacity:0; transform: translateX(24px) scale(.96); height:0; margin:0; padding-top:0; padding-bottom:0; overflow:hidden;}
  }
  @keyframes todoFlash{
    0%{ box-shadow: 0 0 0 0 rgba(139,122,232,.5); }
    40%{ box-shadow: 0 0 0 6px rgba(139,122,232,.25); background:#322a55; }
    100%{ box-shadow: 0 0 0 0 transparent; }
  }
  @keyframes todoBump{
    0%{ transform: scale(1); }
    35%{ transform: scale(1.03); }
    100%{ transform: scale(1); }
  }
  .week{ animation: todoIn .25s ease both; }
</style></head><body>
  <h1>To-Do <span id="todoTotal" style="font-size:14px;color:#a8a6b8;font-weight:600"></span></h1>
  <p class="hint">Tap a row to highlight it. QC-checked items stay on Clipboard but hide here.<br>
  <strong>By week</strong>: reorder within a week with ↑↓ or drag. <strong>Manual</strong>: full list order.</p>
  <div class="toolbar">
    <button id="btnDue" onclick="setMode('due')">By due date</button>
    <button id="btnWeek" onclick="setMode('week')">By week</button>
    <button id="btnManual" onclick="setMode('manual')">Manual</button>
    <button class="ghost" id="btnReset" onclick="resetManual()" title="Clear saved order">Reset order</button>
    <span class="count" id="modeHint"></span>
  </div>
  <div id="manualBanner" class="banner"></div>
  <div id="list"></div>
  <script>
  var mode = localStorage.getItem('clip_todoMode') || 'due';
  var selectedId = null;
  function load(){
    try { if (window.opener && window.opener.getTodoData) return window.opener.getTodoData() || []; } catch(e) {}
    return [];
  }
  function orderIds(){
    try { return JSON.parse(localStorage.getItem('clip_todoOrder') || '[]'); } catch(e){ return []; }
  }
  function saveOrder(ids){ localStorage.setItem('clip_todoOrder', JSON.stringify(ids)); }
  function weekKey(d){
    if(!d) return 'No due date';
    var dt = new Date(d + 'T00:00:00');
    if(isNaN(dt.getTime())) return 'No due date';
    var day = dt.getDay();
    var mon = new Date(dt); mon.setDate(dt.getDate() - ((day+6)%7));
    var sun = new Date(mon); sun.setDate(mon.getDate()+6);
    function f(x){ return (x.getMonth()+1)+'/'+x.getDate(); }
    return 'Week of '+f(mon)+' – '+f(sun);
  }
  function weekSort(d){
    if(!d) return '9999-99-99';
    var dt = new Date(d + 'T00:00:00');
    if(isNaN(dt.getTime())) return '9999-99-99';
    var day = dt.getDay();
    var mon = new Date(dt); mon.setDate(dt.getDate() - ((day+6)%7));
    function p(n){ return String(n).padStart(2,'0'); }
    return mon.getFullYear()+'-'+p(mon.getMonth()+1)+'-'+p(mon.getDate());
  }
  function syncManualOrder(data){
    var ids = orderIds().filter(Boolean);
    var have = {};
    data.forEach(function(o){ if(o.id) have[o.id] = true; });
    ids = ids.filter(function(id){ return have[id]; });
    var missing = data.filter(function(o){ return o.id && ids.indexOf(o.id) < 0; })
      .sort(function(a,b){
        if(!!a.priority !== !!b.priority) return a.priority ? -1 : 1;
        return String(a.dueDate||'9999').localeCompare(String(b.dueDate||'9999'));
      });
    missing.forEach(function(o){ ids.push(o.id); });
    saveOrder(ids);
    return ids;
  }
  /** Priority always floats to top; keeps relative order within each group */
  function pinPriority(list){
    var hi = [], lo = [];
    list.forEach(function(o){ (o.priority ? hi : lo).push(o); });
    return hi.concat(lo);
  }
  function orderedData(){
    var data = load().filter(function(o){ return o && o.id; });
    var ids = syncManualOrder(data);
    var map = {};
    data.forEach(function(o){ map[o.id] = o; });
    var out = [];
    ids.forEach(function(id){ if(map[id]) out.push(map[id]); });
    data.forEach(function(o){ if(out.indexOf(o) < 0) out.push(o); });
    return pinPriority(out);
  }
  function sorted(){
    if(mode === 'manual' || mode === 'week'){
      // saved order, but priority rows always on top (and on top within each week)
      return orderedData();
    }
    var data = load().filter(function(o){ return o && o.id; }).slice();
    data.sort(function(a,b){
      if(!!a.priority !== !!b.priority) return a.priority ? -1 : 1;
      return String(a.dueDate||'9999').localeCompare(String(b.dueDate||'9999'));
    });
    return data;
  }
  function setMode(m){
    mode = m;
    localStorage.setItem('clip_todoMode', m);
    document.getElementById('btnDue').className = m==='due' ? 'on' : '';
    document.getElementById('btnWeek').className = m==='week' ? 'on' : '';
    document.getElementById('btnManual').className = m==='manual' ? 'on' : '';
    var ban = document.getElementById('manualBanner');
    if(m === 'manual'){
      ban.className = 'banner show';
      ban.textContent = 'Manual order — priority stays on top. Drag ⋮⋮ or ↑↓ under that. Tap a row to highlight.';
    } else if(m === 'week'){
      ban.className = 'banner show';
      ban.textContent = 'By week — ★ Priority group first, then weeks. Reorder with ↑↓ or drag. Tap a row to highlight.';
    } else {
      ban.className = 'banner';
    }
    document.getElementById('modeHint').textContent =
      m==='manual' ? 'Priority on top · then your order' :
      m==='week' ? 'Priority group, then by week' : 'Priority, then due date';
    forcePaint = true;
    render(true);
  }
  function resetManual(){
    if(!confirm('Clear saved order and re-seed from due date?')) return;
    localStorage.removeItem('clip_todoOrder');
    var data = load().filter(function(o){ return o && o.id; });
    data.sort(function(a,b){
      if(!!a.priority !== !!b.priority) return a.priority ? -1 : 1;
      return String(a.dueDate||'9999').localeCompare(String(b.dueDate||'9999'));
    });
    saveOrder(data.map(function(o){ return o.id; }));
    setMode(mode === 'due' ? 'manual' : mode);
  }
  /** Move within full list, or only among same-week siblings when mode is week */
  var flashId = null;
  var prevMeta = {};
  var lastSig = "";
  var knownIds = {};
  var forcePaint = true;
  function moveItem(id, dir){
    var data = orderedData();
    var ids = data.map(function(o){ return o.id; });
    var i = ids.indexOf(id);
    if(i < 0) return;
    if(mode === 'week'){
      var isPri = !!data[i].priority;
      var j = i + dir;
      if(isPri){
        // stay within priority group
        while(j >= 0 && j < data.length && !data[j].priority) j += dir;
        if(j < 0 || j >= data.length || !data[j].priority) return;
      } else {
        var wk = weekKey(data[i].dueDate);
        while(j >= 0 && j < data.length && (data[j].priority || weekKey(data[j].dueDate) !== wk)) j += dir;
        if(j < 0 || j >= data.length) return;
        if(data[j].priority || weekKey(data[j].dueDate) !== wk) return;
      }
      var t = ids[i]; ids[i] = ids[j]; ids[j] = t;
    } else {
      var j2 = i + dir;
      if(j2 < 0 || j2 >= ids.length) return;
      var t2 = ids[i]; ids[i] = ids[j2]; ids[j2] = t2;
    }
    saveOrder(ids);
    if(mode === 'due') mode = 'manual';
    localStorage.setItem('clip_todoMode', mode);
    flashId = id;
    forcePaint = true;
    render(true);
  }
  function canMove(o, index, groupList, dir){
    if(mode === 'due') return false;
    if(mode === 'manual'){
      if(dir < 0) return index > 0;
      return index < groupList.length - 1;
    }
    // week: only within groupList (same week)
    if(dir < 0) return index > 0;
    return index < groupList.length - 1;
  }
  function itemHtml(o, index, groupList){
    var total = groupList.length;
    var pdf = '';
    try {
      if(window.opener && window.opener.getPdfButtons){
        var btns = window.opener.getPdfButtons(o.partNo) || [];
        pdf = btns.map(function(b){
          var lab = String(b.label||'PDF').replace(/</g,'');
          if(b.kind==='auto')
            return '<button class="pdf" data-part="'+String(o.partNo||'').replace(/"/g,'&quot;')+'">'+lab+'</button>';
          return '<button class="pdf pdf-custom" data-link="'+String(b.id||'')+'" data-part="'+String(o.partNo||'').replace(/"/g,'&quot;')+'">'+lab+'</button>';
        }).join(' ');
      } else if(window.opener && window.opener.hasPdf && window.opener.hasPdf(o.partNo)){
        pdf = '<button class="pdf" data-part="'+String(o.partNo||'').replace(/"/g,'&quot;')+'">PDF</button>';
      }
    } catch(e){}
    var due = o.dueDate || 'no due';
    var showMoves = mode === 'manual' || mode === 'week';
    var moves = showMoves
      ? '<div class="moves">'
        + '<button type="button" data-up="'+o.id+'" '+(canMove(o,index,groupList,-1)?'':'disabled')+'>↑</button>'
        + '<button type="button" data-dn="'+o.id+'" '+(canMove(o,index,groupList,1)?'':'disabled')+'>↓</button>'
        + '</div>'
      : '';
    var handle = showMoves ? '<span class="handle" title="Drag">⋮⋮</span>' : '';
    var num = showMoves ? '<span class="num">'+(index+1)+'</span>' : '';
    var sel = selectedId === o.id ? ' selected' : '';
    return '<div class="item'+(o.priority?' pri':'')+sel+(o.cleaned?' cleaned-item':'')+'" draggable="'+(showMoves?'true':'false')+'" data-id="'+o.id+'" data-pri="'+(o.priority?'1':'0')+'" data-week="'+weekKey(o.dueDate).replace(/"/g,'&quot;')+'">'
      + num + handle
      + '<div class="main"><div class="title">'+(o.priority?'★ ':'')+(o.rem!=null?o.rem:o.qty||'')+'<span style="color:#6e6c7e;font-weight:600;font-size:12px"> / '+(o.total!=null?o.total:(o.originalQty||o.rem||o.qty||0))+'</span> × '+String(o.partNo||'')
        +(o.scrapTot?(' <span class="scrap-pill" title="Scrap total">scrap '+o.scrapTot+'</span>'):'')
        +'</div>'
      + '<div class="meta">'+String(o.designation||'')+' · '+String(o.po||'')+' · due '+due+(o.cleaned?' <span class="clean-badge">CLEANED</span>':'')+'</div>'
      +(o.scrapTot?(function(){
          var parts=[];
          if(o.scrap){ Object.keys(o.scrap).forEach(function(ty){ var n=o.scrap[ty]; if(n) parts.push('<span>'+ty+' · '+n+'</span>'); }); }
          return '<div class="scrap-detail"><strong>Scrap breakdown</strong><br>'+(parts.length?parts.join(''):('Total '+o.scrapTot))+'</div>';
        })():'')
      +'</div>'
      + moves + pdf
      + '<button class="strike" data-id="'+o.id+'">QC</button></div>';
  }
  function render(force){
    var data = sorted();
    var sig = data.map(function(o){
      return [o.id, o.dueDate||'', o.priority?1:0, o.rem, o.cleaned?1:0, o.po||'', o.partNo||'', o.scrapTot||0, JSON.stringify(o.scrap||{})].join(':');
    }).join('|') + '#' + mode + '#' + (selectedId||'');
    if(!force && !forcePaint && !flashId && sig === lastSig) return; // no blink when nothing changed
    lastSig = sig;
    forcePaint = false;
    var list = document.getElementById('list');
    var tot = data.reduce(function(s,o){ return s + (o.rem!=null?o.rem:(o.qty||0)); }, 0);
    var tt = document.getElementById('todoTotal');
    if(tt) tt.textContent = data.length ? ('· '+tot+' pcs · '+data.length+' lines') : '';
    if(!data.length){
      list.innerHTML = '<div class="empty">No open orders.<br><br>QC-checked items are hidden here.<br>Uncheck QC on Clipboard to show them again.</div>';
      return;
    }
    if(mode === 'week'){
      // Priority group always first (above all weeks), then remaining by week
      var pri = data.filter(function(o){ return !!o.priority; });
      var rest = data.filter(function(o){ return !o.priority; });
      var groups = {};
      rest.forEach(function(o){
        var w = weekKey(o.dueDate);
        if(!groups[w]) groups[w] = [];
        groups[w].push(o);
      });
      var keys = Object.keys(groups).sort(function(a,b){
        var ka = groups[a][0] ? weekSort(groups[a][0].dueDate) : '9999';
        var kb = groups[b][0] ? weekSort(groups[b][0].dueDate) : '9999';
        return ka.localeCompare(kb);
      });
      var html = '';
      if(pri.length){
        html += '<div class="week week-priority">★ Priority · '+pri.length+'</div>'
          + pri.map(function(o,i){ return itemHtml(o,i,pri); }).join('');
      }
      html += keys.map(function(w){
        return '<div class="week">'+w+' · '+groups[w].length+'</div>'
          + groups[w].map(function(o,i){ return itemHtml(o,i,groups[w]); }).join('');
      }).join('');
      list.innerHTML = html || '<div class="empty">No open orders.</div>';
    } else {
      list.innerHTML = data.map(function(o,i){ return itemHtml(o,i,data); }).join('');
    }
    // Entrance animation only for newly appeared ids
    list.querySelectorAll('.item').forEach(function(el){
      var id = el.dataset.id;
      if(id && !knownIds[id]){
        el.classList.add('fresh');
        knownIds[id] = true;
      }
    });
    // Drop ids that left
    Object.keys(knownIds).forEach(function(id){
      if(!data.some(function(o){ return o.id === id; })) delete knownIds[id];
    });
    list.querySelectorAll('.pdf').forEach(function(btn){
      btn.onclick = function(e){ e.stopPropagation();
        try {
          var link = btn.getAttribute('data-link');
          var part = btn.getAttribute('data-part');
          if(link && window.opener && window.opener.openCustomPdf) window.opener.openCustomPdf(link, part);
          else if(window.opener && window.opener.openPDF) window.opener.openPDF(part);
        } catch(err){}
      };
    });
    list.querySelectorAll('.strike').forEach(function(btn){
      btn.onclick = function(e){ e.stopPropagation();
        var row = btn.closest('.item');
        var id = btn.getAttribute('data-id');
        try { if(window.opener && window.opener.markQcById) window.opener.markQcById(id); } catch(err){}
        if(row){
          row.classList.add('leaving');
          setTimeout(function(){ render(); }, 300);
        } else {
          setTimeout(render, 100);
        }
      };
    });
    list.querySelectorAll('[data-up]').forEach(function(btn){
      btn.onclick = function(e){ e.stopPropagation(); moveItem(btn.getAttribute('data-up'), -1); };
    });
    list.querySelectorAll('[data-dn]').forEach(function(btn){
      btn.onclick = function(e){ e.stopPropagation(); moveItem(btn.getAttribute('data-dn'), 1); };
    });
    list.querySelectorAll('.item').forEach(function(el){
      el.onclick = function(e){
        if(e.target.closest('button') || e.target.closest('.handle')) return;
        selectedId = el.dataset.id;
        render();
      };
    });
    if(flashId){
      var flashEl = list.querySelector('.item[data-id="'+flashId+'"]');
      if(flashEl) flashEl.classList.add('flash-move');
      flashId = null;
    }
    // Priority / due change bump (compare to previous snapshot)
    list.querySelectorAll('.item').forEach(function(el){
      var id = el.dataset.id;
      var o = data.find(function(x){ return x.id === id; });
      if(!o) return;
      var key = (o.dueDate||'')+'|'+(o.priority?'1':'0')+'|'+(o.rem!=null?o.rem:'');
      if(prevMeta[id] && prevMeta[id] !== key){
        el.classList.add('bump');
      }
      prevMeta[id] = key;
    });
    var dragId = null;
    list.querySelectorAll('.item').forEach(function(el){
      el.ondragstart = function(e){
        if(mode === 'due'){ e.preventDefault(); return; }
        dragId = el.dataset.id;
        el.classList.add('dragging');
      };
      el.ondragend = function(){ el.classList.remove('dragging'); };
      el.ondragover = function(e){
        e.preventDefault();
        if(mode === 'week' && dragId){
          var src = list.querySelector('.item[data-id="'+dragId+'"]');
          if(src){
            if(src.dataset.pri === '1' || el.dataset.pri === '1'){
              if(src.dataset.pri !== el.dataset.pri) return; // priority group only with priority
            } else if(src.dataset.week !== el.dataset.week) return;
          }
        }
        el.classList.add('over');
      };
      el.ondragleave = function(){ el.classList.remove('over'); };
      el.ondrop = function(e){
        e.preventDefault(); el.classList.remove('over');
        if(!dragId || dragId === el.dataset.id) return;
        if(mode === 'week'){
          var src = list.querySelector('.item[data-id="'+dragId+'"]');
          if(src){
            if(src.dataset.pri === '1' || el.dataset.pri === '1'){
              if(src.dataset.pri !== el.dataset.pri) return;
            } else if(src.dataset.week !== el.dataset.week) return;
          }
        }
        var data = orderedData();
        var ids = data.map(function(o){ return o.id; });
        var from = ids.indexOf(dragId), to = ids.indexOf(el.dataset.id);
        if(from < 0 || to < 0) return;
        ids.splice(to, 0, ids.splice(from, 1)[0]);
        saveOrder(ids);
        if(mode === 'due') mode = 'manual';
        localStorage.setItem('clip_todoMode', mode);
        flashId = dragId;
        render();
      };
    });
  }
  setMode(mode);
  setInterval(function(){ render(false); }, 3000);
  <\/script></body></html>`;
  w.document.write(html);
  w.document.close();
}
window.getTodoData = function () {
  return ongoing
    .filter(function (o) { return remaining(o) > 0 && !o.qc; })
    .map(function (o) {
      if (!o.id) o.id = uid();
      const st = scrapTotal(o);
      const scrap = o.scrap && typeof o.scrap === "object" ? Object.assign({}, o.scrap) : {};
      return Object.assign({}, o, {
        rem: remaining(o),
        total: o.originalQty || 0,
        scrapTot: st,
        scrap: scrap,
      });
    });
};
window.markQcById = function (id) {
  const o = ongoing.find(x => x.id === id);
  if (!o) return;
  saveState();
  o.qc = true;
  persist();
  render();
};

function render() {
  const t = today();
  const search = (document.getElementById("searchBox")?.value || "").toLowerCase();
  const gbw = document.getElementById("groupByWeek");
  if (gbw) gbw.checked = localStorage.getItem("clip_groupByWeek") === "1";

  document.getElementById("sOpen").textContent = ongoing.filter(o => remaining(o) > 0).length;
  document.getElementById("sOver").textContent = ongoing.filter(o => remaining(o) > 0 && o.dueDate && o.dueDate < t).length;
  document.getElementById("sQueue").textContent = queue.length;
  document.getElementById("sScrap").textContent = (
    ongoing.filter(o => scrapTotal(o) > 0).length +
    queue.filter(q => q.scrap && Object.values(q.scrap).some(n => n > 0)).length
  );

  // Weekly ship-by strip
  const strip = document.getElementById("shipByStrip");
  if (strip) {
    const counts = {};
    ongoing.forEach(o => {
      if (!o.dueDate || remaining(o) <= 0) return;
      const sb = getPreviousBusinessDay(o.dueDate);
      counts[sb] = (counts[sb] || 0) + 1;
    });
    const dates = Object.keys(counts).sort();
    if (!dates.length) strip.textContent = "Ship-by week · no open due dates";
    else {
      strip.innerHTML = dates.map(d => {
        let cls = "inline-block mr-2 mb-1 px-2 py-1 rounded-lg bg-cream-100 text-slate-700 text-xs font-semibold";
        if (d < t) cls += " text-rose-700 bg-rose-50";
        else if (d === t) cls += " text-amber-800 bg-amber-50";
        return `<span class="${cls}">${getDayOfWeek(d)} ${d.slice(5)} · ${counts[d]} order${counts[d] === 1 ? "" : "s"}</span>`;
      }).join("");
    }
  }

  ongoing.forEach(o => { if (!o.id) o.id = uid(); });
  ongoing.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority ? -1 : 1;
    return String(a.dueDate || "").localeCompare(String(b.dueDate || ""));
  });

  const tb = document.getElementById("ongoingTable");
  const groupByWeek = !!(document.getElementById("groupByWeek")?.checked);
  const rows = ongoing.map((o, i) => ({ o, i })).filter(({ o }) => {
    if (!search) return true;
    return JSON.stringify(o).toLowerCase().includes(search);
  });
  function rowHtml({ o, i }) {
    const rem = remaining(o);
    const st = scrapTotal(o);
    const chips = Object.entries(o.scrap || {}).filter(([, n]) => n)
      .map(([ty, n]) => `<span class="scrap-chip">${ty} ${n}</span>`).join(" ") || (st ? st : "—");
    const overdue = o.dueDate && o.dueDate < t && rem > 0;
    const pdfBtns = getPdfButtons(o.partNo).map(b => {
      const lab = String(b.label || "PDF").replace(/</g, "");
      const safePart = String(o.partNo || "").replace(/'/g, "\\'");
      const safeId = String(b.id || "").replace(/'/g, "\\'");
      if (b.kind === "auto") {
        return `<button type="button" class="btn-pdf" title="Open drawing" onclick="openPDF('${safePart}')">${lab}</button>`;
      }
      return `<button type="button" class="btn-pdf btn-pdf-custom" title="${lab}" onclick="openCustomPdf('${safeId}','${safePart}')">${lab}</button>`;
    }).join(" ");
    const pdf = pdfBtns;
    return `<tr class="${o.priority ? "priority-row" : ""} ${overdue ? "overdue-row" : ""} ${o.cleaned ? "cleaned-row" : ""}">
        <td><button class="btn-action btn-prio btn-trendy" onclick="prioritize(${i})">${o.priority ? "★" : "☆"}</button></td>
        <td><input type="checkbox" ${o.qc ? "checked" : ""} onchange="toggleQc(${i})" title="QC" /></td>
        <td><input type="checkbox" ${o.cleaned ? "checked" : ""} onchange="toggleCleaned(${i})" title="Cleaned" /></td>
        <td><input type="date" class="px-1 py-0.5 rounded-lg border text-xs w-28" value="${o.dueDate || ""}" onchange="updateOngoingField(${i},'dueDate',this.value)" /></td>
        <td class="font-semibold whitespace-nowrap text-xs">${rem}<span class="text-slate-400">/${o.originalQty||0}</span></td>
        <td class="whitespace-nowrap"><span class="text-xs font-medium">${o.partNo || ""}</span> ${pdf}</td>
        <td><input type="text" class="px-1 py-0.5 rounded border text-xs w-20" value="${String(o.designation||"").replace(/"/g,"&quot;")}" onchange="updateOngoingField(${i},'designation',this.value)" /></td>
        <td class="whitespace-nowrap"><input type="text" class="px-1 py-0.5 rounded border text-xs w-24 font-semibold" value="${String(o.po||"").replace(/"/g,"&quot;")}" onchange="updateOngoingField(${i},'po',this.value)" />${(o.syncUpdates||0) > 0 ? `<span class="sync-chip" title="Updated from Bruno ${o.syncUpdates} time(s)${o.lastSyncFields&&o.lastSyncFields.length ? ': '+o.lastSyncFields.join(', ') : ''}${o.lastSyncAt ? ' · '+o.lastSyncAt : ''}">↻ ${o.syncUpdates}</span>` : ""}</td>
        <td class="text-[10px] max-w-[120px]">${chips}</td>
        <td class="whitespace-nowrap">
          <button class="btn-action btn-ship btn-trendy text-[10px]" onclick="openShip(${i})" ${rem <= 0 ? "disabled" : ""}>Queue</button>
          <button class="btn-action btn-scrap btn-trendy text-[10px]" onclick="openScrap(${i})" ${rem <= 0 ? "disabled" : ""}>Scrap</button>
          <button class="btn-action btn-trendy bg-slate-100 text-slate-700 text-[10px]" onclick="checkDone(${i})">✓</button>
        </td>
      </tr>`;
  }
  if (!rows.length) {
    tb.innerHTML = `<tr><td colspan="10" class="text-center text-slate-400 py-8">No orders — Add New Orders to import CSV</td></tr>`;
  } else if (groupByWeek) {
    const groups = new Map();
    rows.forEach(item => {
      const sk = weekSortKey(item.o.dueDate);
      if (!groups.has(sk)) groups.set(sk, { label: weekLabel(item.o.dueDate), items: [] });
      groups.get(sk).items.push(item);
    });
    const ordered = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    tb.innerHTML = ordered.map(([, g]) => {
      const head = `<tr class="bg-cream-100/80"><td colspan="10" class="py-2 px-2 text-xs font-extrabold uppercase tracking-wide text-slate-600">${g.label} · ${g.items.length} order${g.items.length === 1 ? "" : "s"}</td></tr>`;
      return head + g.items.map(rowHtml).join("");
    }).join("");
  } else {
    tb.innerHTML = rows.map(rowHtml).join("");
  }

  const qt = document.getElementById("queueTable");
  const qrows = queue.map((q, i) => ({ q, i })).filter(({ q }) => {
    if (!search) return true;
    return JSON.stringify(q).toLowerCase().includes(search);
  });
  if (!qrows.length) {
    qt.innerHTML = `<tr><td colspan="9" class="text-center text-slate-400 py-6">Empty</td></tr>`;
  } else {
    qt.innerHTML = qrows.map(({ q, i }) => {
      const st = q.scrap ? Object.values(q.scrap).reduce((s, n) => s + (n || 0), 0) : 0;
      const chips = q.scrap
        ? Object.entries(q.scrap).filter(([, n]) => n).map(([ty, n]) => `<span class="scrap-chip">${ty} ${n}</span>`).join(" ")
        : "";
      const orig = q.originalQty != null ? q.originalQty : "";
      return `<tr>
      <td>${q.dueDate || ""}</td>
      <td>${q.designation || ""}</td>
      <td>${q.partNo || ""}</td>
      <td class="font-semibold whitespace-nowrap">${q.qty}${orig !== "" ? `<span class="text-slate-400 text-xs"> / ${orig}</span>` : ""}</td>
      <td>${q.po || ""}</td>
      <td class="text-[10px]">${st ? chips || st : "—"}</td>
      <td><button class="btn-action btn-ship btn-trendy" onclick="shipFromQueue(${i})">Ship</button></td>
      <td><button class="btn-action btn-send btn-trendy" onclick="returnFromQueue(${i})">Return</button></td>
      <td><button class="btn-action btn-delete btn-trendy" onclick="removeFromQueue(${i})">Remove</button></td>
    </tr>`;
    }).join("");
  }

  updateUndo();
  if (window.lucide) lucide.createIcons();
}

async function restore() {
  try {
    for (const [key, mode] of [["ordersDir", "read"], ["dockDir", "readwrite"], ["pdfDir", "read"]]) {
      const h = await idbGet(key);
      if (!h) continue;
      let p = await h.queryPermission({ mode });
      if (p !== "granted") p = await h.requestPermission({ mode });
      if (p === "granted") {
        if (key === "ordersDir") ordersDir = h;
        if (key === "dockDir") dockDir = h;
        if (key === "pdfDir") { pdfDir = h; await scanPdfs(); }
      }
    }
  } catch (e) { console.warn(e); }
  // seed known POs from current data
  ongoing.forEach(o => rememberPo(o.po));
  queue.forEach(q => rememberPo(q.po));
  records.forEach(r => rememberPo(r.po));
  status();
}
document.addEventListener("DOMContentLoaded", async () => {
  await restore();
  render();
  if (window.lucide) lucide.createIcons();
});
