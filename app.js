/* Clipboard — floor app */
const IDB = "ClipboardV2";
let ongoing = JSON.parse(localStorage.getItem("clip_ongoing") || "[]");
let queue = JSON.parse(localStorage.getItem("clip_queue") || "[]");
/** Completed / checked orders kept for records (not on active list) */
let records = JSON.parse(localStorage.getItem("clip_records") || "[]");
/** All POs ever seen */
let knownPos = JSON.parse(localStorage.getItem("clip_known_pos") || "[]");
let undoStack = [];
let ordersDir = null, dockDir = null, pdfDir = null;
let pdfMap = new Map();
let shipIdx = null, scrapIdx = null, scrapBuf = [];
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
}
function saveState() {
  undoStack.push(JSON.stringify({ ongoing, queue, records, knownPos }));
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
    const partNo = (iPart >= 0 ? v[iPart] : v[4] || v[3] || "").trim();
    const po = (iPo >= 0 ? v[iPo] : v[6] || v[5] || "").trim();
    if (!partNo && !po) continue;
    const qty = parseInt(iQty >= 0 ? v[iQty] : v[5] || v[2], 10) || 1;
    const priRaw = iPri >= 0 ? v[iPri] : "";
    const priority = /true|yes|1/i.test(priRaw);
    rows.push({
      priority,
      orderDate: normDate(iOrder >= 0 ? v[iOrder] : v[1] || v[0]),
      dueDate: normDate(iDue >= 0 ? v[iDue] : v[2] || v[1]),
      designation: (iDes >= 0 ? v[iDes] : v[3] || "Wolfsteel").replace(/steel/i, m => m[0] === "W" || m[0] === "w" ? (v[iDes] || "Wolfsteel").includes("olf") || /wolf/i.test(v[iDes] || "") ? "Wolfsteel" : (iDes >= 0 ? v[iDes] : "Wolfsteel") : (iDes >= 0 ? v[iDes] : "Wolfsteel")),
      partNo,
      qty,
      po,
    });
  }
  // clean designation
  rows.forEach(r => {
    const d = (r.designation || "").trim();
    if (/nac/i.test(d)) r.designation = "NAC";
    else r.designation = "Wolfsteel";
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
function hasPdf(part) { return pdfMap.has(String(part || "").trim().toLowerCase()); }
async function openPDF(part) {
  const h = pdfMap.get(String(part || "").trim().toLowerCase());
  if (!h) { alert("No PDF for " + part); return; }
  try {
    const f = await h.getFile();
    window.open(URL.createObjectURL(f), "_blank");
  } catch (e) { alert("Could not open PDF"); }
}
window.openPDF = openPDF;
window.hasPdf = hasPdf;

function mergeImportedRows(rows) {
  saveState();
  const existing = new Set([
    ...ongoing.map(o => (o.po || "").toLowerCase()),
    ...queue.map(q => (q.po || "").toLowerCase()),
    ...records.map(o => (o.po || "").toLowerCase()),
    ...knownPos.map(p => (p || "").toLowerCase()),
  ].filter(Boolean));
  let added = 0, skipped = 0;
  const addedList = [], skippedList = [];
  rows.forEach(r => {
    const po = (r.po || "").trim();
    if (!po) return;
    rememberPo(po);
    if (existing.has(po.toLowerCase())) {
      skipped++;
      skippedList.push(po);
      return;
    }
    ongoing.push({
      id: uid(),
      priority: !!r.priority,
      orderDate: r.orderDate || today(),
      dueDate: r.dueDate || "",
      designation: r.designation || "Wolfsteel",
      partNo: r.partNo,
      po,
      originalQty: r.qty,
      shippedOut: 0,
      scrap: {},
      qc: false,
    });
    existing.add(po.toLowerCase());
    added++;
    addedList.push(`${r.qty}× ${r.partNo} · ${po}`);
  });
  persist();
  render();
  let msg = `Added ${added}`;
  if (addedList.length) msg += "\n" + addedList.slice(0, 10).join("\n") + (addedList.length > 10 ? "\n…" : "");
  if (skipped) msg += `\n\nSkipped ${skipped} duplicate PO` + (skippedList.length ? ":\n" + skippedList.slice(0, 8).join(", ") : "");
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
  mergeImportedRows(parseOrdersCsv(text));
}

function pickLocalCsv() {
  const input = document.getElementById("csvPicker");
  input.value = "";
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    const text = await file.text();
    closeLoadModal();
    mergeImportedRows(parseOrdersCsv(text));
  };
  input.click();
}

function prioritize(i) {
  saveState();
  ongoing[i].priority = !ongoing[i].priority;
  ongoing.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority ? -1 : 1;
    return String(a.dueDate).localeCompare(String(b.dueDate));
  });
  persist(); render();
}
function toggleQc(i) {
  saveState();
  ongoing[i].qc = !ongoing[i].qc;
  persist(); render();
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

function openShip(i) {
  shipIdx = i;
  const o = ongoing[i];
  const rem = remaining(o);
  if (rem <= 0) return alert("Nothing left");
  document.getElementById("shipTitle").textContent = "To Shipping Queue";
  document.getElementById("shipSub").textContent = `PO ${o.po} · ${o.partNo} · remaining ${rem} / total ${o.originalQty}`;
  document.getElementById("shipQty").value = rem;
  document.getElementById("shipModal").classList.remove("hidden");
}
function closeShip() { shipIdx = null; document.getElementById("shipModal").classList.add("hidden"); }
function confirmShip() {
  const o = ongoing[shipIdx];
  const qty = parseInt(document.getElementById("shipQty").value, 10);
  const rem = remaining(o);
  if (!qty || qty <= 0 || qty > rem) return alert("Invalid qty");
  saveState();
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
  });
  o.shippedOut = (o.shippedOut || 0) + qty;
  // Keep on ongoing until remaining is 0
  if (remaining(o) <= 0) ongoing.splice(shipIdx, 1);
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
  scrapIdx = i; scrapBuf = [];
  const o = ongoing[i];
  document.getElementById("scrapTitle").textContent = `Scrap · PO ${o.po}`;
  document.getElementById("scrapSub").textContent = `${o.partNo} · remaining ${remaining(o)}`;
  document.getElementById("scrapQty").value = 1;
  renderScrapBuf();
  document.getElementById("scrapModal").classList.remove("hidden");
}
function closeScrap() { scrapIdx = null; document.getElementById("scrapModal").classList.add("hidden"); }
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
  const o = ongoing[scrapIdx];
  const used = scrapBuf.reduce((a, x) => a + x.qty, 0);
  if (used + qty > remaining(o)) return alert("Exceeds remaining");
  scrapBuf.push({ type, qty });
  renderScrapBuf();
}
function applyScrap() {
  if (scrapIdx == null || !scrapBuf.length) return;
  saveState();
  const o = ongoing[scrapIdx];
  if (!o.scrap) o.scrap = {};
  scrapBuf.forEach(({ type, qty }) => { o.scrap[type] = (o.scrap[type] || 0) + qty; });
  closeScrap();
  if (remaining(o) <= 0) {
    records.unshift({ ...JSON.parse(JSON.stringify(o)), completedAt: today(), status: "scrapped-out" });
    ongoing.splice(scrapIdx, 1);
  }
  persist(); render();
  toast("Scrap recorded");
}

function returnFromQueue(i) {
  saveState();
  const item = queue[i];
  let o = ongoing.find(x => x.id === item.id || (x.po || "").toLowerCase() === (item.po || "").toLowerCase());
  if (o) {
    o.shippedOut = Math.max(0, (o.shippedOut || 0) - item.qty);
  } else {
    ongoing.push({
      id: item.id || uid(),
      priority: !!item.priority,
      orderDate: item.orderDate || today(),
      dueDate: item.dueDate,
      designation: item.designation,
      partNo: item.partNo,
      po: item.po,
      originalQty: item.originalQty || item.qty,
      shippedOut: 0,
      scrap: {},
      qc: false,
    });
  }
  queue.splice(i, 1);
  persist(); render();
  toast("Returned to ongoing");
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
    scrap: {},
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
  let csv = "Priority,Order Date,Due Date,Designation,Part Number,QTY,PO\n";
  queue.forEach(q => {
    csv += [
      q.priority ? "True" : "False",
      q.orderDate || "",
      q.dueDate || "",
      `"${q.designation || ""}"`,
      `"${q.partNo || ""}"`,
      q.qty,
      `"${q.po || ""}"`,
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

function openCalendar() {
  const counts = {};
  ongoing.forEach(o => {
    if (!o.dueDate || remaining(o) <= 0) return;
    counts[o.dueDate] = (counts[o.dueDate] || 0) + 1;
  });
  const dates = Object.keys(counts).sort();
  const body = document.getElementById("calendarBody");
  if (!dates.length) body.innerHTML = `<p class="text-slate-400">No open due dates</p>`;
  else {
    body.innerHTML = `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2">` + dates.map(d => {
      const list = ongoing.filter(o => o.dueDate === d && remaining(o) > 0)
        .map(o => `${remaining(o)} ${o.partNo} ${o.designation} ${o.po}`).join("<br>");
      return `<button class="text-left p-3 rounded-xl border bg-white" onclick="this.querySelector('.dl').classList.toggle('hidden')">
        <div class="font-bold">${d} · ${getDayOfWeek(d)} · ${counts[d]}</div>
        <div class="dl hidden text-xs mt-1 text-slate-600">${list}</div>
      </button>`;
    }).join("") + `</div>`;
  }
  document.getElementById("calendarModal").classList.remove("hidden");
}
function closeCalendar() { document.getElementById("calendarModal").classList.add("hidden"); }

function openRecords() {
  const body = document.getElementById("recordsBody");
  const poSet = [...new Set([
    ...knownPos,
    ...ongoing.map(o => o.po),
    ...queue.map(q => q.po),
    ...records.map(r => r.po),
  ].filter(Boolean))];
  let html = `<p class="text-xs text-slate-400 mb-2">${poSet.length} PO(s) known · ${records.length} in history</p>`;
  html += `<p class="text-xs text-slate-500 mb-3">Restore adds that PO back to Ongoing. History row is kept.</p>`;
  html += `<div class="mb-4"><strong class="text-xs uppercase text-slate-400">Known POs</strong><div class="mt-1 flex flex-wrap gap-1">` +
    poSet.map(p => `<span class="px-2 py-0.5 rounded-lg bg-cream-100 text-xs font-semibold">${p}</span>`).join("") + `</div></div>`;
  if (records.length) {
    html += `<table class="tracker-table"><thead><tr><th>When</th><th>PO</th><th>Part</th><th>Status</th><th>Qty</th><th></th></tr></thead><tbody>` +
      records.map((r, i) => {
        const active = ongoing.some(o => (o.po || "").toLowerCase() === (r.po || "").toLowerCase())
          || queue.some(q => (q.po || "").toLowerCase() === (r.po || "").toLowerCase());
        const btn = active
          ? `<span class="text-[10px] text-slate-400">already active</span>`
          : `<button class="btn-action btn-ship btn-trendy" onclick="restoreFromRecord(${i})">Restore</button>`;
        return `<tr>
          <td>${r.completedAt || ""}</td>
          <td class="font-semibold">${r.po || ""}</td>
          <td>${r.partNo || ""}</td>
          <td>${r.status || ""}</td>
          <td>${r.originalQty != null ? r.originalQty : (r.shippedQty || "")}</td>
          <td>${btn}</td>
        </tr>`;
      }).join("") +
      `</tbody></table>`;
  } else {
    html += `<p class="text-slate-400 text-sm">No completed / shipped / checked history yet.</p>`;
  }
  body.innerHTML = html;
  document.getElementById("recordsModal").classList.remove("hidden");
}
function closeRecords() { document.getElementById("recordsModal").classList.add("hidden"); }

/** Restore a history row onto Ongoing (history entry kept) */
function restoreFromRecord(i) {
  const r = records[i];
  if (!r) return;
  const po = (r.po || "").trim();
  if (!po) return alert("This record has no PO");
  if (ongoing.some(o => (o.po || "").toLowerCase() === po.toLowerCase())) {
    return alert("That PO is already on Ongoing");
  }
  if (queue.some(q => (q.po || "").toLowerCase() === po.toLowerCase())) {
    return alert("That PO is already in the Shipping Queue");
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
  const w = window.open("", "clipTodo", "width=480,height=760");
  if (!w) return alert("Allow popups");
  const html = `<!DOCTYPE html><html><head><title>To-Do</title>
  <style>
  body{font-family:Inter,sans-serif;background:#12121a;color:#f1f0f5;margin:0;padding:16px}
  h1{font-size:18px;margin:0 0 4px}.hint{color:#6e6c7e;font-size:12px;margin:0 0 12px}
  .item{display:flex;align-items:center;gap:8px;padding:10px 12px;margin:6px 0;background:#1e1e2a;border-radius:12px;cursor:grab}
  .item.over{outline:2px solid #8B7AE8}.main{flex:1}.meta{color:#a8a6b8;font-size:12px}
  .pdf{border:0;border-radius:8px;padding:6px 8px;font-weight:700;font-size:11px;cursor:pointer;background:#134e4a;color:#99f6e4}
  .strike{border:0;border-radius:8px;padding:6px 8px;font-weight:700;font-size:11px;cursor:pointer;background:#3f3f50;color:#e2e0ea}
  </style></head><body>
  <h1>To-Do</h1>
  <p class="hint">Drag reorder · PDF only if found · QC hides from list</p>
  <div id="list"></div>
  <script>
  function load(){
    try { if (window.opener && window.opener.getTodoData) return window.opener.getTodoData(); } catch(e){}
    return [];
  }
  function orderIds(){ try{return JSON.parse(localStorage.getItem("clip_todoOrder")||"[]");}catch(e){return[];} }
  function saveOrder(ids){ localStorage.setItem("clip_todoOrder", JSON.stringify(ids)); }
  function sorted(){
    var data=load(); data.forEach(function(o,i){ if(!o.id) o.id="t"+i; });
    var ids=orderIds(), by={}; data.forEach(function(o){by[o.id]=o;});
    var out=[]; ids.forEach(function(id){ if(by[id]){out.push(by[id]); delete by[id];}});
    Object.keys(by).forEach(function(k){out.push(by[k]);}); return out;
  }
  function hasPdf(part){ try{return window.opener&&window.opener.hasPdf&&window.opener.hasPdf(part);}catch(e){return false;} }
  function render(){
    var data=sorted(), list=document.getElementById("list");
    if(!data.length){ list.innerHTML='<p style="color:#6e6c7e">No open items</p>'; return; }
    list.innerHTML=data.map(function(o){
      var pdfBtn=hasPdf(o.partNo)?'<button class="pdf" data-part="'+String(o.partNo||"").replace(/"/g,"&quot;")+'">Open PDF</button>':'';
      return '<div class="item" draggable="true" data-id="'+(o.id||'')+'"><div class="main"><strong>'+(o.rem!=null?o.rem:o.qty)+'</strong> '+(o.partNo||'')+
        '<div class="meta">'+(o.designation||'')+' · '+(o.dueDate||'')+' · '+(o.po||'')+'</div></div>'+
        pdfBtn+'<button class="strike" data-id="'+(o.id||'')+'">QC</button></div>';
    }).join("");
    list.querySelectorAll(".pdf").forEach(function(btn){
      btn.onclick=function(){ if(window.opener&&window.opener.openPDF) window.opener.openPDF(btn.getAttribute("data-part")); };
    });
    list.querySelectorAll(".strike").forEach(function(btn){
      btn.onclick=function(){ if(window.opener&&window.opener.markQcById) window.opener.markQcById(btn.getAttribute("data-id")); render(); };
    });
    var dragId=null;
    list.querySelectorAll(".item").forEach(function(el){
      el.ondragstart=function(){dragId=el.dataset.id;};
      el.ondragover=function(e){e.preventDefault();el.classList.add("over");};
      el.ondragleave=function(){el.classList.remove("over");};
      el.ondrop=function(e){
        e.preventDefault(); el.classList.remove("over");
        if(!dragId||dragId===el.dataset.id) return;
        var ids=sorted().map(function(o){return o.id;});
        var from=ids.indexOf(dragId), to=ids.indexOf(el.dataset.id);
        if(from<0||to<0) return;
        ids.splice(to,0,ids.splice(from,1)[0]); saveOrder(ids); render();
      };
    });
  }
  render(); setInterval(render, 2000);
  <\/script></body></html>`;
  w.document.write(html); w.document.close();
}
window.getTodoData = () => ongoing.filter(o => remaining(o) > 0 && !o.qc).map(o => ({ ...o, rem: remaining(o) }));
window.markQcById = function (id) {
  const o = ongoing.find(x => x.id === id);
  if (!o) return;
  saveState(); o.qc = true; persist(); render();
};

function render() {
  const t = today();
  const search = (document.getElementById("searchBox")?.value || "").toLowerCase();

  document.getElementById("sOpen").textContent = ongoing.filter(o => remaining(o) > 0).length;
  document.getElementById("sOver").textContent = ongoing.filter(o => remaining(o) > 0 && o.dueDate && o.dueDate < t).length;
  document.getElementById("sQueue").textContent = queue.length;
  document.getElementById("sScrap").textContent = ongoing.filter(o => scrapTotal(o) > 0).length;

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

  ongoing.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority ? -1 : 1;
    return String(a.dueDate).localeCompare(String(b.dueDate));
  });

  const tb = document.getElementById("ongoingTable");
  const rows = ongoing.map((o, i) => ({ o, i })).filter(({ o }) => {
    if (!search) return true;
    return JSON.stringify(o).toLowerCase().includes(search);
  });
  if (!rows.length) {
    tb.innerHTML = `<tr><td colspan="12" class="text-center text-slate-400 py-8">No orders — Add New Orders to import CSV</td></tr>`;
  } else {
    tb.innerHTML = rows.map(({ o, i }) => {
      const rem = remaining(o);
      const chips = Object.entries(o.scrap || {}).filter(([, n]) => n)
        .map(([ty, n]) => `<span class="scrap-chip">${ty} ${n}</span>`).join(" ") || "—";
      const overdue = o.dueDate && o.dueDate < t && rem > 0;
      return `<tr class="${o.priority ? "priority-row" : ""} ${overdue ? "overdue-row" : ""}">
        <td><button class="btn-action btn-prio btn-trendy" onclick="prioritize(${i})">${o.priority ? "★" : "☆"}</button></td>
        <td><input type="checkbox" ${o.qc ? "checked" : ""} onchange="toggleQc(${i})" title="QC — hide from To-Do" /></td>
        <td>${o.dueDate || ""} <span class="text-[10px] text-slate-400">${getDayOfWeek(o.dueDate)}</span></td>
        <td class="font-semibold">${rem}<span class="text-slate-400 text-xs"> / ${o.originalQty}</span></td>
        <td>${o.partNo || ""}</td>
        <td>${o.designation || ""}</td>
        <td class="font-semibold">${o.po || ""}</td>
        <td class="text-xs">${chips}</td>
        <td><button class="btn-action btn-ship btn-trendy" onclick="openShip(${i})" ${rem <= 0 ? "disabled" : ""}>To Queue</button></td>
        <td><button class="btn-action btn-scrap btn-trendy" onclick="openScrap(${i})" ${rem <= 0 ? "disabled" : ""}>Scrap</button></td>
        <td><button class="btn-action btn-trendy bg-slate-100 text-slate-700" onclick="checkDone(${i})">Check</button></td>
        <td>${hasPdf(o.partNo) ? `<button class="btn-action btn-trendy text-teal-700" onclick="openPDF('${String(o.partNo).replace(/'/g, "\\'")}')">PDF</button>` : ""}</td>
      </tr>`;
    }).join("");
  }

  const qt = document.getElementById("queueTable");
  const qrows = queue.map((q, i) => ({ q, i })).filter(({ q }) => {
    if (!search) return true;
    return JSON.stringify(q).toLowerCase().includes(search);
  });
  if (!qrows.length) {
    qt.innerHTML = `<tr><td colspan="8" class="text-center text-slate-400 py-6">Empty</td></tr>`;
  } else {
    qt.innerHTML = qrows.map(({ q, i }) => `<tr>
      <td>${q.dueDate || ""}</td>
      <td>${q.designation || ""}</td>
      <td>${q.partNo || ""}</td>
      <td class="font-semibold">${q.qty}</td>
      <td>${q.po || ""}</td>
      <td><button class="btn-action btn-ship btn-trendy" onclick="shipFromQueue(${i})">Ship</button></td>
      <td><button class="btn-action btn-send btn-trendy" onclick="returnFromQueue(${i})">Return</button></td>
      <td><button class="btn-action btn-delete btn-trendy" onclick="removeFromQueue(${i})">Remove</button></td>
    </tr>`).join("");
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
