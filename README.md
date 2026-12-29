# Scriptura (IHSNexus360) — Local-First Bible Study Web App

A private, offline-capable Progressive Web App (PWA) for deep personal Bible study, built for **GitHub Pages** with **Zero Cloud AI** and **per-user End-to-End Encrypted Google Drive sync**.

## Key Features
- **Multi-Translation Bible Reader**: Full KJV, BSB, WEB, and ASV bundled offline + side-by-side parallel mode + custom JSON Bible importer.
- **STEPBible Interlinear & Exact Strong's Lexicon**: Word-by-word Hebrew, Aramaic, and Greek (`TAGNT` & `TAHOT`, CC BY 4.0) across all 31,210 verses with morphology, hover sync, and exact Strong's occurrence counts in Word Studies.
- **Thompson Chain-Reference Topics**: 5,333 Thompson-numbered topics with canonical verse chains, relevance-ranked search, bidirectional related topics, and duplicate-protected topic creation.
- **Classic Commentaries & Spurgeon Devotionals**: 23,512 Jamieson-Fausset-Brown & Matthew Henry commentary entries + all 366 days of Charles H. Spurgeon's *Morning and Evening*.
- **Personal Notes & Research Library**: Rich editorial reading preview by default, automatic Scripture & topic linking, local in-browser PDF/Image OCR (Tesseract.js WASM), and full-library + in-document search.
- **Interactive Knowledge Graph & Zoomable Timeline**: Mind Map / Radial / Hierarchy graph with 35%–300% zoom & pan; chronological timeline across 10 biblical eras with click-to-center preserving zoom; interactive Leaflet map for 1,296 biblical places and 2,621 deduplicated biblical people.
- **Sequential Background Job Queue**: Study Synthesis, Local AI queries, Document OCR, and Drive Sync queue cleanly one at a time with a persistent bottom status bar and completion notifications.
- **Per-User Encrypted Google Drive Sync**: Each user signs into their *own* Google account (`drive.appdata` scope). Notes, highlights, bookmarks, custom topics, and timeline events are encrypted locally with **AES-256-GCM + PBKDF2** before upload.
- **Optional 100% Local AI (Zero Cloud AI)**:
  - **Deterministic Local Engine** (works offline with zero AI setup).
  - **In-Browser WebGPU LLM** (runs quantized Gemma / Llama / Qwen directly on your GPU).
  - **Local Loopback Server** (`Ollama` `127.0.0.1:11434`, `LM Studio` `127.0.0.1:1234`, `llama.cpp` `127.0.0.1:8080`).

## Local Development
```bash
npm install
npm run dev
```

## Deploying to GitHub Pages
1. Push this repository to `main` on GitHub (`barnettjr/IHSNexus360`).
2. In GitHub repo **Settings → Pages → Source**, choose **GitHub Actions**.
3. The included `.github/workflows/deploy.yml` automatically builds and publishes to `https://barnettjr.github.io/IHSNexus360/`.

## Setting Up Per-User Google Drive Sync
1. In Google Cloud Console, enable the **Google Drive API** and create an **OAuth 2.0 Web Client ID**.
2. Add `https://barnettjr.github.io` (and `http://localhost:5173` for local dev) under **Authorized JavaScript origins**.
3. Paste the Client ID into **Settings → Personal Google Drive Sync**, set your personal encryption passphrase, and sign in.
