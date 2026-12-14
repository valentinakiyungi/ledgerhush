/* LedgerHush web app.
 *
 * Talks to the local Python server (python main.py serve). If the page is
 * opened without the server (file:// or a static host such as GitHub Pages)
 * it switches to "browser-only mode": a JavaScript port of the rule engine
 * runs in the page and the ledger is kept in this browser's localStorage.
 */
"use strict";

const SAMPLE_INVOICE = `ACME Logistics Supplies Co.
Invoice #: INV-2026-0720
Date: 2026-07-20
Bill To: Global Transit Partners

Items:
- 5x Heavy Duty Freight Crates @ $450.00 each = $2,250.00
- Express Handling Surcharge = $150.00

TOTAL DUE: $2,400.00
Note: Payment due within 30 days. Please direct inquiries to billing@acmelogistics.com.`;

const STATUS_OK = "Successfully Processed & Validated";
const STATUS_FLAGGED = "Flagged for Review (Anomaly Detected)";
const TEXT_EXT = ["txt", "md", "csv", "log", "text", "tsv", "json"];

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n, cur) => {
  if (n === null || n === undefined || n === "" || isNaN(n)) return "—";
  const s = Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return cur ? `${s} ${cur}` : s;
};

/* =====================================================================
 * Rule engine (JavaScript port of processor.py / validation.py)
 * ===================================================================== */
const Engine = (() => {
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const MON = "(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*\\.?";
  const DATE_SRC = `(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.\\-]\\d{1,2}[/.\\-]\\d{2,4}|\\d{1,2}(?:st|nd|rd|th)?\\s+${MON},?\\s+\\d{4}|${MON}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4})`;
  const DATE_RE = new RegExp(DATE_SRC, "i");
  const DATE_RE_G = new RegExp(DATE_SRC, "gi");
  const CODES = ["USD", "EUR", "GBP", "JPY", "INR", "RUB", "KES", "UGX", "TZS", "NGN", "ZAR", "CAD", "AUD", "CHF", "CNY", "AED", "SEK", "NOK", "DKK", "PLN", "BRL", "MXN"];
  const CODES_RE = new RegExp(`\\b(${CODES.join("|")})\\b`, "g");
  const SYMBOLS = { "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", "₽": "RUB" };
  const MONEY = "\\(?-?(?:[$€£¥₹₽]\\s?)?\\d(?:[\\d,.]*\\d)?\\)?";
  const MONEY_G = /\(?-?(?:[$€£¥₹₽]\s?)?\d(?:[\d,.]*\d)?(?:\s?[$€£¥₹₽])?\)?(?!\s*%)(?![\d%])/g;
  const PER_USD = { USD: 1, EUR: 0.9, GBP: 0.8, CHF: 0.9, CAD: 1.4, AUD: 1.5, JPY: 150, CNY: 7.2, INR: 85, RUB: 90, KES: 130, UGX: 3700, TZS: 2600, NGN: 1500, ZAR: 18, AED: 3.7, SEK: 10.5, NOK: 10.8, DKK: 6.8, PLN: 4, BRL: 5.5, MXN: 18 };
  const LARGE = 50000, TOL = 0.02;

  function num(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return isFinite(v) ? v : null;
    let s = String(v).trim();
    const neg = s.startsWith("-") || (s.startsWith("(") && s.endsWith(")"));
    s = s.replace(/[^\d.,]/g, "");
    if (!s) return null;
    if (s.includes(",") && s.includes(".")) {
      s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
    } else if (s.includes(",")) {
      const i = s.lastIndexOf(","), tail = s.slice(i + 1), head = s.slice(0, i);
      s = (tail.length <= 2 && !head.includes(",")) ? head + "." + tail : s.replace(/,/g, "");
    }
    const n = parseFloat(s);
    if (isNaN(n)) return null;
    return neg ? -n : n;
  }
  const iso = (y, m, d) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return dt.toISOString().slice(0, 10);
  };
  function parseDate(text, order = "dmy") {
    if (!text) return null;
    let s = String(text).trim().toLowerCase().replace(/,/g, " ").replace(/(\d)(st|nd|rd|th)\b/g, "$1").replace(/\s+/g, " ");
    let m;
    if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) return iso(+m[1], +m[2], +m[3]);
    if ((m = s.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{2,4})$/))) {
      let a = +m[1], b = +m[2], y = +m[3]; if (y < 100) y += 2000;
      let d, mo;
      if (a > 12) [d, mo] = [a, b]; else if (b > 12) [mo, d] = [a, b]; else if (order === "mdy") [mo, d] = [a, b]; else [d, mo] = [a, b];
      return iso(y, mo, d);
    }
    if ((m = s.match(/^(\d{1,2}) ([a-z]+)\.? (\d{4})$/)) && MONTHS[m[2].slice(0, 3)]) return iso(+m[3], MONTHS[m[2].slice(0, 3)], +m[1]);
    if ((m = s.match(/^([a-z]+)\.? (\d{1,2}) (\d{4})$/)) && MONTHS[m[1].slice(0, 3)]) return iso(+m[3], MONTHS[m[1].slice(0, 3)], +m[2]);
    return null;
  }
  function findMoney(line) {
    const cleaned = line.replace(CODES_RE, " ");
    const out = [];
    for (const m of cleaned.matchAll(MONEY_G)) {
      const tok = m[0];
      if (new RegExp(`^${DATE_SRC}$`, "i").test(tok.replace(/[()]/g, ""))) continue;
      const n = num(tok); if (n !== null) out.push(n);
    }
    return out;
  }
  const explicitMoney = (t) => new RegExp(`[$€£¥₹₽]|\\b(${CODES.join("|")})\\b|\\d[.,]\\d{2}\\b`).test(t);

  const TOTAL_LABELS = [
    [5, /\b(total\s+due|amount\s+due|balance\s+due|amount\s+payable|total\s+payable|grand\s+total)\b/i],
    [4, /\b(invoice\s+total|total\s+amount|total\s+\(?incl)/i],
    [3, /\b(?<!sub)(?<!sub-)(?<!sub )total\b(?!\s*(tax|vat|gst|excl|before))/i],
  ];
  const SUBTOTAL_RE = /\bsub[\s-]?total\b|\btotal\s+(excl|before\s+tax)|\bnet\s+amount\b/i;
  const TAX_RE = /\b(tax|vat|gst|hst|pst|sales\s+tax)\b/i;
  const TAX_EXCL = /\b(id|number|no\.?|reg|registration|pin|tin|exempt)\b/i;
  const NON_ITEM = /\b(total|subtotal|sub-total|tax|vat|gst|hst|balance|amount\s+due|paid|payment|discount\s+code|date|invoice|inv\s*#|phone|tel|fax|email|e-mail|www\.|http|account|iban|swift|bank|routing|bill\s+to|ship\s+to|sold\s+to|due|terms|po\s*#|p\.o\.|order\s+(no|number|#)|page\s+\d)\b/i;
  const VENDOR_LABEL = /^\s*(from|vendor|seller|supplier|company|issued\s+by|billed\s+by|payee)\s*[:\-]\s*(.+)$/i;
  const BILL_TO = /^\s*(bill(?:ed)?\s+to|sold\s+to|customer|client|invoice\s+to)\s*[:\-]?\s*(.*)$/i;
  const INV_NO = /\b(?:invoice|inv|bill|reference|ref)\b\.?\s*(?:no\.?|number|num|#|id)?\s*[:#.]?\s*#?\s*([A-Z0-9][A-Z0-9\-/_]{1,})/gi;
  const INV_DATE = /\b(invoice\s+date|date\s+of\s+issue|issue\s+date|issued(?:\s+on)?|dated|date)\b/i;
  const DUE_DATE = /\b(due\s+date|payment\s+due|due\s+by|due\s+on|pay\s+by|due)\b/i;
  const NET = /\b(?:net\s*(\d{1,3})|within\s+(\d{1,3})\s+days|(\d{1,3})\s+days\s+net)\b/i;
  const HEADER = /^(tax\s+)?invoice\b|^receipt\b|^bill\b|^statement\b|^quotation\b|^page\b/i;
  const ITEM_PATTERNS = [
    new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s*[x×]\\s+(?<desc>.+?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?|/\\s*\\w+))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
    new RegExp(`^(?<desc>.+?)\\s*[x×]\\s*(?<qty>\\d+(?:\\.\\d+)?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
    new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s+(?<desc>[^\\d@].*?)\\s*@\\s*(?<unit>${MONEY})(?:\\s*(?:each|ea\\.?))?\\s*(?:[=:]\\s*|\\s+)?(?<amt>${MONEY})?$`, "i"),
    new RegExp(`^(?<desc>.*?[A-Za-z].*?)\\s{2,}(?<qty>\\d+(?:\\.\\d+)?)\\s{2,}(?<unit>${MONEY})\\s{2,}(?<amt>${MONEY})$`),
    new RegExp(`^(?<qty>\\d+(?:\\.\\d+)?)\\s{2,}(?<desc>.*?[A-Za-z].*?)\\s{2,}(?<unit>${MONEY})\\s{2,}(?<amt>${MONEY})$`),
    new RegExp(`^(?<desc>.*?[A-Za-z].*?)\\s*(?:=|:|\\.{2,}|\\s{2,}|\\s-\\s|\\t)\\s*(?<amt>${MONEY})$`),
  ];

  function vendor(lines) {
    for (const l of lines.slice(0, 40)) { const m = l.match(VENDOR_LABEL); if (m && /[A-Za-z]/.test(m[2])) return m[2].trim(); }
    for (const l of lines.slice(0, 8)) {
      const s = l.trim().replace(/^[*#=\-_ ]+|[*#=\-_ ]+$/g, "");
      if (!s || HEADER.test(s) || s.includes(":") || DATE_RE.test(s) || s.includes("@") || BILL_TO.test(s) || !/[A-Za-z]{2,}/.test(s)) continue;
      if ((s.match(/\d/g) || []).length > s.length / 3) continue;
      return s;
    }
    return null;
  }
  function invoiceNumber(lines) {
    for (const l of lines.slice(0, 40)) for (const m of l.matchAll(INV_NO)) {
      const c = m[1].replace(/[.,;:]+$/, "");
      if (/\d/.test(c) && !new RegExp(`^${DATE_SRC}$`, "i").test(c)) return c;
    }
    return null;
  }
  function billTo(lines) {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(BILL_TO); if (!m) continue;
      const v = m[2].replace(/^[ :\-]+|[ :\-]+$/g, ""); if (v) return v;
      for (const n of lines.slice(i + 1, i + 4)) if (n.trim()) return n.trim();
    }
    return null;
  }
  function currency(text) {
    const m = text.match(/currency\s*[:\-]?\s*([A-Z]{3})/i);
    if (m && CODES.includes(m[1].toUpperCase())) return m[1].toUpperCase();
    const codes = text.match(CODES_RE);
    if (codes) { const c = {}; codes.forEach((x) => (c[x] = (c[x] || 0) + 1)); return Object.keys(c).sort((a, b) => c[b] - c[a])[0]; }
    let best = "USD", n = 0;
    for (const [sym, code] of Object.entries(SYMBOLS)) { const k = text.split(sym).length - 1; if (k > n) { n = k; best = code; } }
    return best;
  }
  function dates(lines) {
    let inv = null, due = null, first = null;
    lines.forEach((l, i) => {
      let found = l.match(DATE_RE_G);
      if (!found) {
        if ((DUE_DATE.test(l) || INV_DATE.test(l)) && i + 1 < lines.length && l.trim().length < 30) {
          const nxt = lines[i + 1].match(DATE_RE_G); if (!nxt) return; found = nxt.slice(0, 1);
        } else return;
      }
      const d = parseDate(found[0]); if (!d) return;
      first = first || d;
      if (DUE_DATE.test(l) && !/invoice\s+date/i.test(l)) due = due || d;
      else if (INV_DATE.test(l)) inv = inv || d;
    });
    if (!inv && first && first !== due) inv = first;
    return [inv, due];
  }
  function labeled(lines, kind) {
    let best = [-1, -1, null];
    lines.forEach((l, i) => {
      let prio;
      if (kind === "total") { if (SUBTOTAL_RE.test(l)) return; const hit = TOTAL_LABELS.find(([, rx]) => rx.test(l)); if (!hit) return; prio = hit[0]; }
      else if (kind === "subtotal") { if (!SUBTOTAL_RE.test(l)) return; prio = 1; }
      else { if (!TAX_RE.test(l) || TAX_EXCL.test(l) || /total/i.test(l)) return; prio = 1; }
      let amounts = findMoney(l.includes(":") ? l.split(":").slice(1).join(":") : l);
      if (!amounts.length && i + 1 < lines.length && !/[A-Za-z]{3,}/.test(lines[i + 1])) amounts = findMoney(lines[i + 1]);
      if (!amounts.length) return;
      if (prio > best[0] || (prio === best[0] && i > best[1])) best = [prio, i, amounts[amounts.length - 1]];
    });
    return best[2];
  }
  function lineItems(lines) {
    const items = [];
    for (const raw of lines) {
      let line = raw.replace(CODES_RE, "").trim();
      const bullet = /^[-*•]\s+/.test(line);
      line = line.replace(/^[-*•]\s+/, "").trim().replace(/\s+(each|ea\.?)$/i, "");
      if (!line || !/\d/.test(line)) continue;
      if (NON_ITEM.test(line) && !bullet) continue;
      if (/\b(sub[\s-]?total|total|tax|vat|gst|balance|amount\s+due)\b/i.test(line) || DATE_RE.test(line)) continue;
      for (let idx = 0; idx < ITEM_PATTERNS.length; idx++) {
        const m = line.match(ITEM_PATTERNS[idx]); if (!m) continue;
        const g = m.groups; const desc = (g.desc || "").replace(/^[ \-=:.]+|[ \-=:.]+$/g, "");
        if (!/[A-Za-z]/.test(desc)) continue;
        if (idx === ITEM_PATTERNS.length - 1 && !(bullet || explicitMoney(g.amt))) continue;
        const qty = num(g.qty) || 1; let unit = num(g.unit); let amt = num(g.amt);
        if (amt === null && unit !== null) amt = Math.round(qty * unit * 100) / 100;
        if (amt === null) continue;
        if (unit === null && qty === 1) unit = amt;
        items.push({ description: desc, quantity: qty, unit_price: unit, amount: amt });
        break;
      }
    }
    return items;
  }
  function summary(items) {
    return items.length ? items.map((li) => (li.quantity && li.quantity !== 1 ? `${li.quantity}x ` : "") + li.description).join(", ") : "No summary available";
  }

  function extract(rawText) {
    const text = (rawText || "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n").map((l) => l.replace(/\t/g, "    ").replace(/\|/g, "  ").replace(/ /g, " ").trimEnd());
    const ne = lines.filter((l) => l.trim());
    const [inv, dueRaw] = dates(ne);
    let due = dueRaw;
    if (!due && inv) { const m = text.match(NET); if (m) { const days = +(m[1] || m[2] || m[3]); const d = new Date(inv + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + days); due = d.toISOString().slice(0, 10); } }
    const items = lineItems(ne);
    const subtotal = labeled(ne, "subtotal"), tax = labeled(ne, "tax");
    let total = labeled(ne, "total");
    if (total === null) total = subtotal !== null ? Math.round((subtotal + (tax || 0)) * 100) / 100 : (items.length ? Math.round(items.reduce((a, b) => a + b.amount, 0) * 100) / 100 : 0);
    return {
      vendor_name: vendor(ne) || "Unknown Vendor", invoice_number: invoiceNumber(ne), invoice_date: inv || "Unknown Date", due_date: due,
      bill_to: billTo(lines), currency: currency(text), subtotal, tax, total_amount: total || 0, line_items: items,
      line_items_summary: summary(items), anomaly_detected: false, anomalies: [], extraction_method: "rules", confidence: 0,
    };
  }

  const close = (a, b) => Math.abs(a - b) <= Math.max(TOL, 0.001 * Math.max(Math.abs(a), Math.abs(b)));
  function check(d, dupLookup) {
    const r = [];
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    if (d.vendor_name === "Unknown Vendor") r.push("Vendor name is missing");
    if (d.invoice_date === "Unknown Date") r.push("Invoice date is missing");
    if (!(d.total_amount > 0)) r.push("No positive total amount found");
    if (!d.line_items.length) r.push("No line items could be identified");
    const sum = Math.round(d.line_items.reduce((a, b) => a + (+b.amount || 0), 0) * 100) / 100;
    for (const li of d.line_items) {
      if (li.unit_price !== null && li.quantity && !close(li.unit_price * li.quantity, li.amount))
        r.push(`Line '${li.description}': ${li.quantity} x ${fmt(li.unit_price)} = ${fmt(li.unit_price * li.quantity)}, but invoice says ${fmt(li.amount)}`);
      if (li.amount < 0) r.push(`Line '${li.description}' has a negative amount (credit/discount) - check it`);
    }
    if (d.subtotal !== null && d.tax !== null && d.total_amount > 0 && !close(d.subtotal + d.tax, d.total_amount))
      r.push(`Subtotal ${fmt(d.subtotal)} + tax ${fmt(d.tax)} = ${fmt(d.subtotal + d.tax)}, but total is ${fmt(d.total_amount)}`);
    if (d.line_items.length && d.total_amount > 0) {
      const target = d.subtotal !== null ? d.subtotal : d.total_amount - (d.tax || 0);
      if (!close(sum, target) && !close(sum, d.total_amount)) r.push(`Line items add up to ${fmt(sum)}, but the invoice states ${fmt(target)}`);
    }
    const invD = d.invoice_date !== "Unknown Date" ? parseDate(d.invoice_date) : null;
    const dueD = d.due_date ? parseDate(d.due_date) : null;
    if (d.invoice_date !== "Unknown Date" && !invD) r.push(`Invoice date '${d.invoice_date}' could not be understood`);
    if (invD) {
      const t = new Date(invD + "T00:00:00Z");
      if (t - today > 86400000) r.push(`Invoice date ${invD} is in the future`);
      if (today - t > 3 * 365 * 86400000) r.push(`Invoice date ${invD} is more than 3 years old`);
    }
    if (invD && dueD && dueD < invD) r.push(`Due date ${dueD} is before the invoice date`);
    const thr = LARGE * (PER_USD[d.currency] || 1);
    if (d.total_amount >= thr) r.push(`Total ${fmt(d.total_amount)} ${d.currency} is above the review threshold (${Math.round(thr).toLocaleString()} ${d.currency})`);
    for (const dup of (dupLookup ? dupLookup(d) : []).slice(0, 3))
      r.push(`Possible duplicate of invoice #${dup.id} (${dup.vendor_name}, ${dup.invoice_date}, ${fmt(dup.total_amount)})`);
    return [...new Set(r)];
  }
  function confidence(d, anomalies) {
    let s = 0;
    if (d.vendor_name !== "Unknown Vendor") s += 0.2;
    if (d.invoice_date !== "Unknown Date") s += 0.15;
    if (d.total_amount > 0) s += 0.25;
    if (d.line_items.length) s += 0.15;
    if (d.invoice_number) s += 0.05;
    if (d.line_items.length && d.total_amount > 0) {
      const target = d.subtotal !== null ? d.subtotal : d.total_amount - (d.tax || 0);
      if (close(d.line_items.reduce((a, b) => a + (+b.amount || 0), 0), target)) s += 0.2;
    }
    s -= 0.05 * anomalies.length;
    return Math.round(Math.max(0, Math.min(1, s)) * 100) / 100;
  }
  function normalize(d) {
    const o = { ...d };
    for (const k of ["invoice_date", "due_date"]) if (o[k] && o[k] !== "Unknown Date") { const p = parseDate(o[k]); if (p) o[k] = p; }
    o.vendor_name = (o.vendor_name || "").trim() || "Unknown Vendor";
    o.invoice_date = (o.invoice_date || "").trim() || "Unknown Date";
    o.currency = (o.currency || "USD").trim().toUpperCase() || "USD";
    for (const k of ["subtotal", "tax"]) o[k] = num(o[k]);
    o.total_amount = num(o.total_amount) || 0;
    o.line_items = (o.line_items || []).map((li) => ({ description: (li.description || "Item").trim() || "Item", quantity: num(li.quantity) || 1, unit_price: num(li.unit_price), amount: num(li.amount) || 0 }));
    o.line_items_summary = summary(o.line_items);
    return o;
  }
  return { extract, check, confidence, normalize, parseDate, num };
})();

/* =====================================================================
 * Backends
 * ===================================================================== */
class ServerBackend {
  constructor() { this.kind = "server"; }
  async req(path, opts = {}) {
    const res = await fetch(path, { headers: { "Content-Type": "application/json" }, ...opts });
    const ctype = res.headers.get("content-type") || "";
    const body = ctype.includes("json") ? await res.json() : await res.text();
    if (!res.ok && res.status !== 422) throw new Error((body && body.error) || `HTTP ${res.status}`);
    return body;
  }
  health(refresh) { return this.req("/api/health" + (refresh ? "?refresh=1" : "")); }
  process(payload) { return this.req("/api/process", { method: "POST", body: JSON.stringify(payload) }); }
  list(params) { return this.req("/api/invoices?" + new URLSearchParams(params)).then((r) => r.invoices); }
  get(id) { return this.req(`/api/invoices/${id}`); }
  update(id, body) { return this.req(`/api/invoices/${id}`, { method: "PATCH", body: JSON.stringify(body) }); }
  remove(id) { return this.req(`/api/invoices/${id}`, { method: "DELETE" }); }
  stats() { return this.req("/api/stats"); }
  exportUrl(kind) { return `/api/export.${kind}`; }
}

class BrowserBackend {
  constructor() { this.kind = "browser"; this.key = "ledgerhush.invoices.v1"; }
  load() { try { return JSON.parse(localStorage.getItem(this.key) || "[]"); } catch { return []; } }
  save(rows) { try { localStorage.setItem(this.key, JSON.stringify(rows)); } catch (e) { toast("Browser storage is full or blocked", true); } }
  hash(t) { let h = 5381; const s = t.replace(/\s+/g, " ").trim().toLowerCase(); for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); }
  dups(d, raw, excludeId) {
    const h = raw ? this.hash(raw) : null;
    return this.load().filter((r) => r.id !== excludeId && (
      (h && r.doc_hash === h) ||
      (d.invoice_number && r.invoice_number === d.invoice_number && r.vendor_name.toLowerCase() === d.vendor_name.toLowerCase()) ||
      (d.vendor_name !== "Unknown Vendor" && r.vendor_name.toLowerCase() === d.vendor_name.toLowerCase() && r.invoice_date === d.invoice_date && Math.abs(r.total_amount - d.total_amount) < 0.01)));
  }
  finalize(d, raw, excludeId) {
    const data = Engine.normalize(d);
    data.anomalies = Engine.check(data, (x) => this.dups(x, raw, excludeId));
    data.anomaly_detected = data.anomalies.length > 0;
    data.confidence = Engine.confidence(data, data.anomalies);
    return data;
  }
  async health() {
    return { app: "LedgerHush", mode: "rules", orchestrator: "browser", llm: { available: false }, supported_extensions: TEXT_EXT.map((e) => "." + e) };
  }
  async process({ text, filename, persist }) {
    const trace = ["load_document", "extract", "validate", "detect_anomalies", "persist"];
    if (!text || !text.trim()) return { status: "Error: the document contains no text", error: "Empty document", trace: ["load_document"] };
    const data = this.finalize(Engine.extract(text), text);
    const status = data.anomaly_detected ? STATUS_FLAGGED : STATUS_OK;
    let invoice_id = null;
    if (persist) {
      const rows = this.load();
      invoice_id = rows.reduce((m, r) => Math.max(m, r.id), 0) + 1;
      const now = new Date().toISOString();
      rows.push({ id: invoice_id, created_at: now, updated_at: now, source_name: filename, doc_hash: this.hash(text), review_status: "pending", status, notes: null, raw_text: text, ...this.flat(data), data });
      this.save(rows);
    }
    return { status, invoice_id, extracted_data: data, raw_document: text, engines: ["rules"], info: ["Browser-only mode: rule engine running in this page"], trace };
  }
  flat(d) {
    const keys = ["vendor_name", "invoice_number", "invoice_date", "due_date", "bill_to", "currency", "subtotal", "tax", "total_amount", "anomaly_detected", "anomalies", "confidence", "extraction_method"];
    return Object.fromEntries(keys.map((k) => [k, d[k]]));
  }
  async list({ q = "", review_status = "", flagged = "" } = {}) {
    q = q.toLowerCase();
    return this.load().filter((r) =>
      (!q || [r.vendor_name, r.invoice_number, r.bill_to, r.source_name].some((v) => (v || "").toLowerCase().includes(q))) &&
      (!review_status || r.review_status === review_status) &&
      (flagged === "" || r.anomaly_detected === (flagged === "1"))).sort((a, b) => b.id - a.id);
  }
  async get(id) { return this.load().find((r) => r.id === id) || null; }
  async update(id, body) {
    const rows = this.load(); const i = rows.findIndex((r) => r.id === id); if (i < 0) throw new Error("Invoice not found");
    const r = rows[i];
    if (body.data) { const data = this.finalize({ ...r.data, ...body.data }, null, id); data.extraction_method = "manual"; Object.assign(r, this.flat(data), { data, status: data.anomaly_detected ? STATUS_FLAGGED : STATUS_OK }); }
    if (body.review_status) r.review_status = body.review_status;
    if (body.notes !== undefined) r.notes = body.notes;
    r.updated_at = new Date().toISOString();
    this.save(rows); return r;
  }
  async remove(id) { this.save(this.load().filter((r) => r.id !== id)); return { deleted: true }; }
  async stats() {
    const rows = this.load(); const by = {}; const vend = {};
    rows.forEach((r) => { by[r.currency] = by[r.currency] || { currency: r.currency, total: 0, n: 0 }; by[r.currency].total += r.total_amount; by[r.currency].n++; });
    return { count: rows.length, flagged: rows.filter((r) => r.anomaly_detected).length, pending: rows.filter((r) => r.review_status === "pending").length,
      approved: rows.filter((r) => r.review_status === "approved").length, paid: rows.filter((r) => r.review_status === "paid").length,
      totals_by_currency: Object.values(by).sort((a, b) => b.total - a.total), top_vendors: Object.values(vend) };
  }
  exportBlob(kind) {
    const rows = this.load();
    if (kind === "json") return new Blob([JSON.stringify(rows.map(({ raw_text, ...r }) => r), null, 2)], { type: "application/json" });
    const cols = ["id", "created_at", "source_name", "vendor_name", "invoice_number", "invoice_date", "due_date", "bill_to", "currency", "subtotal", "tax", "total_amount", "review_status", "status", "anomaly_detected", "anomalies", "confidence", "extraction_method", "notes"];
    const cell = (v) => { v = Array.isArray(v) ? v.join("; ") : (v ?? ""); v = String(v); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
    return new Blob([[cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n")], { type: "text/csv" });
  }
}

/* =====================================================================
 * UI
 * ===================================================================== */
let api = null;
let health = null;
const queue = []; // {id, name, state, result}

function toast(msg, isErr = false) {
  const t = $("#toast"); t.textContent = msg; t.className = "toast" + (isErr ? " err" : "");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.add("hidden"), 3200);
}

async function init() {
  const server = new ServerBackend();
  try {
    if (location.protocol === "file:") throw new Error("file");
    health = await server.health();
    if (!health || health.app !== "LedgerHush") throw new Error("not ledgerhush");
    api = server;
  } catch {
    api = new BrowserBackend();
    health = await api.health();
    const b = $("#mode-banner");
    b.innerHTML = "Browser-only mode — the rule engine runs in this page and invoices are kept in this browser. For PDFs, scans, the local LLM and a real database, run <code>python main.py serve</code> and open <code>http://127.0.0.1:8765</code>.";
    b.classList.remove("hidden");
    $("#drop-hint").textContent = "Text files (.txt, .csv, .md) in browser-only mode";
    $("#opt-mode").value = "rules";
    $("#opt-mode").disabled = true;
  }
  $("#file-input").accept = (health.supported_extensions || []).join(",");
  renderEngine();
  bind();
  refreshCount();
}

function renderEngine() {
  const pill = $("#engine-pill"), txt = $("#engine-text");
  pill.className = "engine";
  if (api.kind === "browser") { pill.classList.add("browser"); txt.textContent = "Browser-only · rule engine"; pill.title = "Run python main.py serve for full features"; return; }
  if (health.llm && health.llm.available) { pill.classList.add("llm"); txt.textContent = `Local LLM · ${health.llm.model}`; pill.title = `${health.llm.base_url} — click to re-check`; }
  else { pill.classList.add("rules"); txt.textContent = "Rule engine · LLM offline"; pill.title = `No local model at ${health.llm ? health.llm.base_url : "?"} — click to re-check`; }
}

function bind() {
  $$(".tab").forEach((t) => t.addEventListener("click", () => showView(t.dataset.view)));
  $("#btn-sample").addEventListener("click", () => { $("#input-doc").value = SAMPLE_INVOICE; $("#input-doc").focus(); });
  $("#btn-run").addEventListener("click", processPasted);
  $("#input-doc").addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") processPasted(); });
  const dz = $("#dropzone"), fi = $("#file-input");
  dz.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fi.click(); } });
  fi.addEventListener("change", () => { processFiles([...fi.files]); fi.value = ""; });
  ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("over"); }));
  ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("over"); }));
  dz.addEventListener("drop", (e) => processFiles([...e.dataTransfer.files]));
  document.addEventListener("dragover", (e) => e.preventDefault());
  document.addEventListener("drop", (e) => e.preventDefault());
  $("#engine-pill").addEventListener("click", async () => {
    if (api.kind !== "server") return;
    $("#engine-text").textContent = "Checking…";
    try { health = await api.health(true); } catch {}
    renderEngine();
  });
  let t; $("#search").addEventListener("input", () => { clearTimeout(t); t = setTimeout(loadLedger, 200); });
  $("#filter-review").addEventListener("change", loadLedger);
  $("#filter-flag").addEventListener("change", loadLedger);
  $("#btn-export-csv").addEventListener("click", () => doExport("csv"));
  $("#btn-export-json").addEventListener("click", () => doExport("json"));
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#drawer-backdrop").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeDrawer(); });
}

function showView(name) {
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  $("#view-process").classList.toggle("hidden", name !== "process");
  $("#view-invoices").classList.toggle("hidden", name !== "invoices");
  if (name === "invoices") loadLedger();
}

/* ---------- processing ---------- */
function setSteps(trace, final, error) {
  const all = $$("#steps li");
  all.forEach((li) => (li.className = ""));
  all.forEach((li) => {
    const i = trace.indexOf(li.dataset.step);
    if (i === -1) { if (trace.length) li.classList.add("skip"); return; }
    if (error && i === trace.length - 1) li.classList.add("err");
    else if (li.dataset.step === "detect_anomalies" && final === "flag") li.classList.add("warn");
    else li.classList.add("done");
  });
}
async function animateSteps(trace, final, error) {
  const all = $$("#steps li");
  for (let i = 0; i < trace.length; i++) {
    setSteps(trace.slice(0, i), final, false);
    const li = all.find((x) => x.dataset.step === trace[i]); if (li) li.className = "active";
    await sleep(140);
  }
  setSteps(trace, final, error);
}
function startSteps() { $$("#steps li").forEach((li) => (li.className = "")); $("#steps li").className = "active"; }

function readFile(file, asText) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(r.error);
    r.onload = () => resolve(asText ? r.result : String(r.result).split(",")[1] || "");
    asText ? r.readAsText(file) : r.readAsDataURL(file);
  });
}

async function processPasted() {
  const text = $("#input-doc").value;
  if (!text.trim()) { toast("Paste invoice text or drop a file first", true); return; }
  const first = text.trim().split("\n")[0].slice(0, 40) || "pasted text";
  await runJob({ name: first, payload: { text, filename: "pasted-text.txt" } });
}

async function processFiles(files) {
  if (!files.length) return;
  const maxBytes = (health.max_upload_mb || 20) * 1024 * 1024;
  for (const f of files) {
    const ext = (f.name.split(".").pop() || "").toLowerCase();
    if (f.size > maxBytes) { toast(`${f.name} is larger than ${health.max_upload_mb} MB`, true); continue; }
    if (api.kind === "browser" && !TEXT_EXT.includes(ext)) { addQueue(f.name, "err", { status: "Needs the local server (python main.py serve) for this file type", error: "unsupported" }); continue; }
    try {
      const payload = api.kind === "browser" ? { text: await readFile(f, true), filename: f.name } : { content_base64: await readFile(f, false), filename: f.name };
      await runJob({ name: f.name, payload });
    } catch (e) { addQueue(f.name, "err", { status: String(e.message || e), error: "read" }); }
  }
}

function addQueue(name, state, result) {
  const item = { id: queue.length + 1, name, state, result };
  queue.unshift(item); renderQueue(); return item;
}
function renderQueue() {
  const label = { run: "processing…", ok: "validated", flag: "flagged", err: "error" };
  $("#queue").innerHTML = queue.slice(0, 12).map((q) => `<li class="${q.state}" data-q="${q.id}"><span class="name">${esc(q.name)}</span><span class="q-state">${label[q.state]}</span></li>`).join("");
  $$("#queue li").forEach((li) => li.addEventListener("click", () => {
    const q = queue.find((x) => x.id === +li.dataset.q); if (q && q.result) showResult(q.result);
  }));
}

async function runJob({ name, payload }) {
  const btn = $("#btn-run"); btn.disabled = true;
  const item = addQueue(name, "run", null);
  startSteps();
  $("#run-meta").textContent = "";
  const t0 = performance.now();
  let result;
  try {
    result = await api.process({ ...payload, persist: $("#opt-save").checked, mode: $("#opt-mode").value });
  } catch (e) {
    result = { status: `Error: ${e.message || e}`, error: String(e), trace: ["load_document"] };
  }
  const final = result.error ? "err" : (result.extracted_data && result.extracted_data.anomaly_detected ? "flag" : "ok");
  item.state = final; item.result = result; renderQueue();
  await animateSteps(result.trace || [], final, !!result.error);
  $("#run-meta").textContent = `${((performance.now() - t0) / 1000).toFixed(2)} s · ${(result.engines || []).join(" + ") || "—"}`;
  showResult(result);
  btn.disabled = false;
  refreshCount();
}

function showResult(result) {
  const box = $("#result");
  box.classList.remove("empty");
  if (result.error || !result.extracted_data) {
    box.innerHTML = `<div class="inv-status err">${esc(result.status || "Error")}</div>`;
    return;
  }
  const rec = { id: result.invoice_id, status: result.status, review_status: result.invoice_id ? "pending" : null, data: result.extracted_data,
    raw_text: result.raw_document, info: result.info || [], source_name: null };
  box.innerHTML = "";
  box.appendChild(renderInvoice(rec, { onChange: refreshCount }));
}

/* ---------- invoice card (shared by result panel and drawer) ---------- */
function renderInvoice(rec, { onChange, inDrawer } = {}) {
  const node = $("#tpl-invoice").content.firstElementChild.cloneNode(true);
  const d = rec.data;
  const form = $(".inv-form", node);
  const flagged = d.anomaly_detected;
  const st = $(".inv-status", node);
  st.className = "inv-status " + (flagged ? "flag" : "ok");
  st.innerHTML = `${esc(rec.status || (flagged ? STATUS_FLAGGED : STATUS_OK))}<span class="conf">confidence ${Math.round((d.confidence || 0) * 100)}%</span>`;

  for (const k of ["vendor_name", "invoice_number", "invoice_date", "due_date", "bill_to", "currency"]) {
    let v = d[k]; if (v === "Unknown Vendor" || v === "Unknown Date") v = "";
    form.elements[k].value = v ?? "";
  }
  for (const k of ["subtotal", "tax", "total_amount"]) form.elements[k].value = d[k] === null || d[k] === undefined ? "" : Number(d[k]).toFixed(2);

  const tbody = $(".items tbody", node);
  const addRow = (li = { description: "", quantity: 1, unit_price: null, amount: 0 }) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td><input data-k="description" value="${esc(li.description)}"></td>
      <td class="num"><input data-k="quantity" value="${esc(li.quantity ?? 1)}" inputmode="decimal" size="4"></td>
      <td class="num"><input data-k="unit_price" value="${li.unit_price === null || li.unit_price === undefined ? "" : Number(li.unit_price).toFixed(2)}" inputmode="decimal" size="8"></td>
      <td class="num"><input data-k="amount" value="${Number(li.amount || 0).toFixed(2)}" inputmode="decimal" size="9"></td>
      <td><button class="rm" type="button" title="Remove line">✕</button></td>`;
    $(".rm", tr).addEventListener("click", () => { tr.remove(); updateSum(); });
    tbody.appendChild(tr);
  };
  const updateSum = () => {
    const sum = $$("tr", tbody).reduce((a, tr) => a + (Engine.num($("[data-k=amount]", tr).value) || 0), 0);
    $(".items-sum", node).textContent = fmt(sum, form.elements.currency.value.toUpperCase());
  };
  (d.line_items || []).forEach(addRow);
  updateSum();
  form.addEventListener("input", updateSum);
  $(".add-item", node).addEventListener("click", () => { addRow(); updateSum(); });

  const notes = [...(d.anomalies || []).map((a) => `<div>${esc(a)}</div>`), ...(rec.info || []).filter(Boolean).map((a) => `<div class="info">${esc(a)}</div>`)];
  $(".anomalies", node).innerHTML = notes.join("");
  const meta = [`engine: ${d.extraction_method}`];
  if (rec.id) meta.unshift(`ledger #${rec.id}`); else meta.unshift("not saved");
  if (rec.review_status) meta.push(`review: ${rec.review_status}`);
  if (rec.source_name) meta.push(`file: ${rec.source_name}`);
  $(".meta", node).textContent = meta.join(" · ");
  $(".raw pre", node).textContent = rec.raw_text || "";
  if (!rec.raw_text) $(".raw", node).classList.add("hidden");

  const actions = $(".actions", node);
  if (!rec.id) { actions.classList.add("hidden"); return node; }

  const collect = () => {
    const f = form.elements;
    return {
      vendor_name: f.vendor_name.value, invoice_number: f.invoice_number.value || null, invoice_date: f.invoice_date.value,
      due_date: f.due_date.value || null, bill_to: f.bill_to.value || null, currency: f.currency.value,
      subtotal: Engine.num(f.subtotal.value), tax: Engine.num(f.tax.value), total_amount: Engine.num(f.total_amount.value) || 0,
      line_items: $$("tr", tbody).map((tr) => ({ description: $("[data-k=description]", tr).value, quantity: Engine.num($("[data-k=quantity]", tr).value) || 1,
        unit_price: Engine.num($("[data-k=unit_price]", tr).value), amount: Engine.num($("[data-k=amount]", tr).value) || 0 })),
    };
  };
  const rerender = (updated) => {
    const fresh = renderInvoice({ ...updated, info: [] }, { onChange, inDrawer });
    node.replaceWith(fresh);
    if (onChange) onChange(updated);
  };
  const act = async (body, msg) => {
    try { const updated = await api.update(rec.id, body); toast(msg); rerender(updated); }
    catch (e) { toast(e.message || String(e), true); }
  };
  $(".act-save", node).addEventListener("click", () => act({ data: collect() }, "Corrections saved and re-checked"));
  $(".act-approve", node).addEventListener("click", () => act({ review_status: "approved" }, "Approved"));
  $(".act-paid", node).addEventListener("click", () => act({ review_status: "paid" }, "Marked as paid"));
  $(".act-reject", node).addEventListener("click", () => act({ review_status: "rejected" }, "Rejected"));
  $(".act-delete", node).addEventListener("click", async () => {
    if (!confirmDelete(node)) return;
    try { await api.remove(rec.id); toast(`Invoice #${rec.id} deleted`); node.innerHTML = `<p class="muted">Invoice #${rec.id} was deleted.</p>`; if (onChange) onChange(null); }
    catch (e) { toast(e.message || String(e), true); }
  });
  return node;
}

// Two-click delete (no blocking browser dialogs).
function confirmDelete(node) {
  const btn = $(".act-delete", node);
  if (btn.dataset.armed) return true;
  btn.dataset.armed = "1"; btn.textContent = "Click again to delete";
  setTimeout(() => { if (btn.isConnected) { delete btn.dataset.armed; btn.textContent = "Delete"; } }, 3000);
  return false;
}

/* ---------- ledger ---------- */
async function refreshCount() {
  try { const s = await api.stats(); $("#tab-count").textContent = s.count ? s.count : ""; } catch {}
}

async function loadLedger() {
  const params = { q: $("#search").value.trim(), review_status: $("#filter-review").value, flagged: $("#filter-flag").value };
  let rows = [], stats = null;
  try { [rows, stats] = await Promise.all([api.list(params), api.stats()]); }
  catch (e) { toast(e.message || String(e), true); return; }
  renderStats(stats);
  $("#tab-count").textContent = stats.count || "";
  const today = new Date().toISOString().slice(0, 10);
  $("#invoice-rows").innerHTML = rows.map((r) => {
    const overdue = r.due_date && /^\d{4}-\d{2}-\d{2}$/.test(r.due_date) && r.due_date < today && !["paid", "rejected"].includes(r.review_status);
    const n = (r.anomalies || []).length;
    return `<tr data-id="${r.id}">
      <td class="muted">${r.id}</td>
      <td>${esc(r.invoice_date === "Unknown Date" ? "—" : r.invoice_date)}</td>
      <td class="vendor">${esc(r.vendor_name)}<div class="muted small">${esc(r.source_name || "")}</div></td>
      <td>${esc(r.invoice_number || "—")}</td>
      <td class="num">${fmt(r.total_amount, r.currency)}</td>
      <td class="${overdue ? "overdue" : ""}">${esc(r.due_date || "—")}${overdue ? " · overdue" : ""}</td>
      <td><span class="pill ${esc(r.review_status)}">${esc(r.review_status)}</span></td>
      <td>${n ? `<span class="flag-badge">${n} issue${n > 1 ? "s" : ""}</span>` : `<span class="clean-badge">✓ clean</span>`}</td></tr>`;
  }).join("");
  $("#empty-ledger").classList.toggle("hidden", rows.length > 0);
  $$("#invoice-rows tr").forEach((tr) => tr.addEventListener("click", () => openDrawer(+tr.dataset.id)));
}

function renderStats(s) {
  if (!s) return;
  const totals = (s.totals_by_currency || []).slice(0, 3).map((t) => fmt(t.total, t.currency)).join("<br>") || "—";
  $("#stats").innerHTML = `
    <div class="stat"><div class="label">Invoices</div><div class="value">${s.count}</div><div class="sub">${s.approved} approved · ${s.paid} paid</div></div>
    <div class="stat flag"><div class="label">Flagged for review</div><div class="value">${s.flagged}</div><div class="sub">anomalies detected</div></div>
    <div class="stat"><div class="label">Awaiting review</div><div class="value">${s.pending}</div><div class="sub">pending status</div></div>
    <div class="stat"><div class="label">Total billed</div><div class="value" style="font-size:16px;line-height:1.35">${totals}</div></div>`;
}

async function openDrawer(id) {
  let rec;
  try { rec = await api.get(id); } catch (e) { toast(e.message || String(e), true); return; }
  if (!rec) { toast("Invoice not found", true); return; }
  $("#drawer-title").textContent = `Invoice #${rec.id} — ${rec.vendor_name}`;
  const body = $("#drawer-body"); body.innerHTML = "";
  body.appendChild(renderInvoice(rec, { inDrawer: true, onChange: (u) => { loadLedger(); if (u) $("#drawer-title").textContent = `Invoice #${u.id} — ${u.vendor_name}`; } }));
  $("#drawer").classList.remove("hidden"); $("#drawer-backdrop").classList.remove("hidden");
  $("#drawer").setAttribute("aria-hidden", "false");
}
function closeDrawer() {
  $("#drawer").classList.add("hidden"); $("#drawer-backdrop").classList.add("hidden");
  $("#drawer").setAttribute("aria-hidden", "true");
}

function doExport(kind) {
  const a = document.createElement("a");
  if (api.kind === "server") { a.href = api.exportUrl(kind); }
  else { a.href = URL.createObjectURL(api.exportBlob(kind)); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
  a.download = `ledgerhush-invoices.${kind}`;
  document.body.appendChild(a); a.click(); a.remove();
}

init();
