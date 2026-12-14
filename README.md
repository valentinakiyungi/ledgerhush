<div align="center">

<img src="docs/logo.svg" width="72" height="72" alt="LedgerHush logo">

# LedgerHush

**Private, offline invoice intelligence.**

Read an invoice, extract every detail, check the math, catch duplicates. All of it happens in your browser, and nothing is uploaded.

[![Live app](https://img.shields.io/badge/Open%20the%20app-valentinakiyungi.github.io%2Fledgerhush-4f46e5?style=for-the-badge)](https://valentinakiyungi.github.io/ledgerhush)

![No server](https://img.shields.io/badge/server-none-15803d)
![Data](https://img.shields.io/badge/data-stays%20on%20your%20device-15803d)
![Dependencies](https://img.shields.io/badge/dependencies-zero-4f46e5)
![Stack](https://img.shields.io/badge/HTML%20·%20CSS%20·%20JavaScript-vanilla-6c6a7d)

<br>

<img src="docs/screenshot-process.png" alt="LedgerHush processing an invoice and flagging a tax mismatch" width="900">

</div>

---

## Contents

- [Why LedgerHush](#why-ledgerhush)
- [Features](#features)
- [How to use it](#how-to-use-it)
- [What gets checked](#what-gets-checked)
- [Privacy](#privacy)
- [Web app vs. desktop version](#web-app-vs-desktop-version)
- [Run it locally](#run-it-locally)
- [Project structure](#project-structure)
- [Roadmap](#roadmap)
- [License](#license)

---

## Why LedgerHush

Invoices hold sensitive financial data: names, amounts, bank details, customers. Most invoice tools ask you to upload that data to someone else's server.

LedgerHush takes the opposite approach. The parsing and validation engine runs **inside your browser tab**. There is no backend, no account, no tracking and no upload. You can disconnect from the internet after the page loads and it keeps working.

## Features

| | |
|---|---|
| **Smart extraction** | Finds vendor, invoice number, issue and due dates, customer (bill to), currency, subtotal, tax, total and every line item (quantity, unit price, amount). |
| **Understands real-world formats** | Bullet lists, aligned tables, dotted leaders (`Service ...... 150.00`), `5x Item @ $10 each` notation, European numbers (`2.400,00`), ISO codes and currency symbols (USD, EUR, GBP, UGX, KES, and more). |
| **Date intelligence** | Reads `2026-07-20`, `03.11.2026`, `November 28, 2026` and `5 Dec 2026`. It works out the due date from terms like *Net 15* or *within 30 days*. |
| **Automatic checks** | Verifies arithmetic, dates, completeness and size, and detects duplicates (see [What gets checked](#what-gets-checked)). |
| **Confidence score** | Every invoice gets a 0–100% score based on how complete and consistent it is. |
| **Edit and re-check** | Correct any field or line item. LedgerHush re-validates instantly. |
| **Review workflow** | Mark invoices *approved*, *paid* or *rejected*. Overdue invoices are highlighted. |
| **Ledger dashboard** | Search, filter by status or flag, and see totals per currency. |
| **Export** | Download the whole ledger as **CSV** (for Excel or Google Sheets) or **JSON**. |

<div align="center">
<img src="docs/screenshot-ledger.png" alt="LedgerHush ledger with totals, review status and checks" width="900">
</div>

## How to use it

1. Open **[valentinakiyungi.github.io/ledgerhush](https://valentinakiyungi.github.io/ledgerhush)**.
2. Paste the text of an invoice, or drop in `.txt`, `.csv` or `.md` files. You can drop several at once. You can also click **Load sample** to try it.
3. Click **Process**. The pipeline runs: *Load → Extract → Validate → Check → Save*.
4. Review the result. Fix anything that's wrong and click **Save corrections**.
5. Open the **Invoices** tab to approve, mark as paid, search, or export.

**Example input:**

```text
BrightPath Office Supplies
Invoice Number: BP-00981
Issued: November 28, 2026
Customer: Lakeview Dental Clinic

3 x Ergonomic Chair @ 189.99 = 569.97
10 x A4 Paper Ream @ 6.50 = 65.00
1 x Desk Lamp @ 42.00 = 42.00

Subtotal: $676.97
Sales Tax: $54.16
Total: $760.00
Terms: Net 15
```

**Result:** flagged for review. *Subtotal 676.97 + tax 54.16 = 731.13, but total is 760.00.*

## What gets checked

| Check | Example of what it catches |
|---|---|
| Line arithmetic | `3 × 10.00` written as `35.00` |
| Line items vs. totals | items add up to 676.97 but the invoice says 700.00 |
| Subtotal + tax = total | a total that was rounded or edited by hand |
| Missing information | no vendor, no date, no total, no line items |
| Date logic | invoice dated in the future, due date before issue date, invoices older than 3 years |
| Unusually large amounts | above the review threshold, adjusted for each currency |
| Duplicates | the same document twice, the same vendor and invoice number, or the same vendor, date and total |
| Negative lines | credits or discounts that need a second look |

## Privacy

- **No uploads.** Invoices are processed by JavaScript in your tab.
- **No accounts, cookies, analytics or third-party scripts.**
- **Local storage only.** The ledger is saved in your browser's own storage on your device. Other people who open the site can't see it.
- **Your data, your control.** Export at any time. Clearing your browser's site data erases the ledger.

> Because the ledger lives in one browser, it doesn't sync between devices or browsers. Export to CSV or JSON to move or back up your data.

## Web app vs. desktop version

This repository hosts the **web app**. The full **desktop version**, with a Python backend, is in **[valentinakiyungi/local-invoice-processor](https://github.com/valentinakiyungi/local-invoice-processor)**.

| Capability | Web app (this repo) | Desktop version |
|---|:---:|:---:|
| Paste text, `.txt` / `.csv` / `.md` files | ✅ | ✅ |
| All validation checks and confidence score | ✅ | ✅ |
| Review, edit and export | ✅ | ✅ |
| PDFs, Word documents, emails | — | ✅ |
| Scanned images and photos (OCR) | — | ✅ |
| Local AI model (LM Studio, Ollama) | — | ✅ |
| SQLite database, CLI, folder watcher | — | ✅ |

## Run it locally

No build step and no dependencies:

```bash
git clone https://github.com/valentinakiyungi/ledgerhush.git
cd ledgerhush
open index.html        # macOS. On Windows use: start index.html
```

Or serve the folder with any static server, for example `python3 -m http.server`.

## Project structure

```
ledgerhush/
├── index.html    # app layout
├── app.js        # extraction engine, validation rules, ledger and UI
├── style.css     # styles
├── docs/         # logo and screenshots for this README
└── .nojekyll     # tells GitHub Pages to serve the files as they are
```

**Deployment:** GitHub Pages serves the `main` branch from the repository root. Every push to `main` goes live within a minute or two.

## Roadmap

- [ ] PDF text extraction in the browser
- [ ] Optional on-device OCR for photos of receipts
- [ ] Ledger backup and restore from file
- [ ] Dark mode
- [ ] Multi-language invoice labels

## License

© 2026 valentinakiyungi. All rights reserved. No open-source license has been chosen yet.

---

<div align="center">
<sub>LedgerHush · built to keep your finances private</sub>
</div>
