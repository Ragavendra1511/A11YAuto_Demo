# AccessLens — Web & PDF Accessibility Checker

**AccessLens** is a shared web application for scanning web pages (with Playwright + `axe-core` + `@guidepup/virtual-screen-reader`) and PDF documents (with `veraPDF` REST or the built-in PDF.js structural analyzer), producing one unified report format with annotated screenshots, false-positive triage, Jira defect export, custom rules, multi-URL batching, scan comparison, and WCAG 2.2 AA-compliant HTML and CSV exports.

## Features

- **Role-Based Sign-In (F1):** `tester` and `administrator` roles with `scrypt` password hashing and signed `HttpOnly` session cookies.
- **Web Scanning & Screen Reader Preview (F2, F5):** Playwright + `axe-core` (`WCAG 2.2 AA` default, `WCAG 2.1 AA` and `WCAG 2.2 AAA` selectable) with numbered high-contrast screenshot annotations (`3px` severity box + `2px` white outer edge) across standard DOM, `<dialog>`, `role="menu"`, Shadow DOM, and `<iframe>` targets. Includes a simulated **Screen reader preview** (`@guidepup/virtual-screen-reader`) that highlights reading order and flags potential announcement/sequence issues under **Needs review**.
- **PDF Scanning (F3, F6):** Supports `PDF/UA-1` (default), `PDF/UA-2`, and `WCAG 2.2 PDF` profiles. Connects to a `veraPDF` REST container (`docker-compose.yml` included) when reachable, and falls back to the built-in `pdfjs-dist` structural analyzer otherwise. Renders PDF pages to PNG with numbered highlight boxes, separating metadata/catalog issues under **Document-level**.
- **Async Queue & Cancellation (F4):** SQLite-backed job queue tracking `queued`, `running`, `completed`, `failed`, and `cancelled` with step progress and isolated per-scan error handling.
- **Triage & Exports (F7, F8):** Mark issues as `Valid` or `False positive`, add notes, and exclude false positives from severity totals, automated scores, and HTML/CSV exports.
- **Workflow & Scale (F9–F14):** Searchable/sortable scan history, encrypted saved login sessions (headers/cookies, `storageState.json`, or form login), single & bulk Jira defect creation with screenshot attachments, custom `axe-core`/PDF rules with passing/failing test verification, multi-URL batch scans (up to 50 URLs), and two-scan comparison (**New**, **Fixed**, **Remaining**).
- **Security & Privacy:** Blocks non-HTTP(S) schemes and private/loopback/link-local addresses unless allow-listed by an administrator, validates PDF magic bytes & size limits, encrypts stored credentials with AES-256-GCM, and runs configurable upload retention cleanup.

## Prerequisites

- **Node.js `>= 22.13` (Node.js 24 LTS recommended)** — required for built-in `node:sqlite`.
- **Docker** *(optional)* — only needed to run the external `veraPDF` REST service.

## Quick Start

1. **Install dependencies**
   ```bash
   npm run install:all
   ```

2. **Install Playwright Chromium browser**
   ```bash
   npx --prefix server playwright install chromium
   ```
   *(On Linux, also run `npx --prefix server playwright install-deps chromium`.)*

3. **Configure environment**
   Copy `.env.example` to `.env` and update `SESSION_SECRET` and default credentials.

4. **Start AccessLens**
   - **Development mode:**
     ```bash
     npm run dev
     ```
     - Frontend: `http://localhost:5173`
     - Backend API: `http://localhost:4000`
   - **Production mode:**
     ```bash
     npm run build
     npm start
     ```
     - App & API: `http://localhost:4000`

5. **Default seeded local accounts** *(created only when database is empty; override in `.env`)*:
   - **Tester:** `tester@accesslens.local` / `TesterPass123!`
   - **Administrator:** `admin@accesslens.local` / `AdminPass123!`

6. **Optional: Enable veraPDF REST Container**
   ```bash
   docker compose up -d
   ```

## Testing

```bash
npm test
npm run build
```
