# Recochat — AI Academic Research Analyst & Assistant

An evidence-based, full-stack **Academic Research Analyst** and **Conversational AI** web application built with **Flask**, modular Python research pipelines, multi-source scholarly APIs (**OpenAlex**, **Crossref**, **Semantic Scholar**, **arXiv**), multi-provider AI synthesis with automatic fallback (**Groq**, **Gemini**, **OpenRouter**), HD multilingual voice input (**English**, **Tamil**, **Tanglish**), interactive visual analytics, and **30–50 page publication-ready PDF / DOCX / CSV** research paper exports with **APA 7** citations.

![Recochat Web Application Screenshot](docs/screenshot.png)

---

## Table of Contents

- [Key Features](#key-features)
- [Systematic Research Workflow](#systematic-research-workflow)
- [Analyst Workspace (7 Interactive Tabs)](#analyst-workspace-7-interactive-tabs)
- [Multi-Provider AI & Scholarly APIs](#multi-provider-ai--scholarly-apis)
- [Voice Input (English, Tamil & Tanglish)](#voice-input-english-tamil--tanglish)
- [Cross-Device Live Sync & Admin Dashboard](#cross-device-live-sync--admin-dashboard)
- [Project Structure](#project-structure)
- [API Endpoints](#api-endpoints)
- [Run Locally (Windows PowerShell)](#run-locally-windows-powershell)
- [Environment Variables](#environment-variables)
- [Deploy to Render](#deploy-to-render)
- [Run Tests](#run-tests)

---

## Key Features

- **Conversational Research Assistant (`Ask Recochat`)** — Chat naturally, upload PDFs or folders, generate literature maps, or discover scholarly papers directly from the chat composer.
- **HD Multilingual Voice Input** — One-click microphone capture with echo cancellation, noise suppression, and auto-gain control (`48 kHz`), transcribed accurately via **Groq Whisper (`whisper-large-v3`)** with **Gemini** fallback across **English**, **Tamil**, and **Tanglish** without needing a manual language toggle.
- **Multi-Source Paper Discovery** — Searches **OpenAlex**, **Crossref**, **Semantic Scholar**, **arXiv**, and optional **Google Custom Search**, then deduplicates by DOI/title, normalizes metadata, and flags missing fields.
- **30–50 Page Academic Research Paper Export** — Automatically collects Topic & Objectives, Comparative Analysis, Research Gaps, and Statistical Analytics to generate structured **PDF** reports (with ReportLab vector workflow diagrams, bar charts, comparative matrices, per-paper profiles, APA 7 references, and corpus audit appendices), **DOCX** manuscripts, and **CSV** tables.
- **Automatic Multi-API Fallback** — If one AI provider or scholarly API fails or hits rate limits, Recochat automatically falls back to the next configured provider so chats and reports keep working uninterrupted.
- **Responsive Desktop & Mobile UI** — Adapts cleanly across large desktops, tablets, notched phones (`env(safe-area-inset-*)`), and compact mobile viewports with light and dark themes.
- **Persistent Login & Live Cross-Device Sync** — Optional SQLite-backed accounts keep you signed in across browser restarts (`365-day` persistent sessions) and automatically sync chats, renames, and deletions across desktop and mobile devices.
- **Admin Dashboard** — Protected admin view for monitoring registered users, chat counts, and real-time user activities (logins, searches, chats, exports) with per-user filtering.

---

## Systematic Research Workflow

Recochat enforces an evidence-first academic pipeline:

```text
Topic & Objectives ─▶ Paper Discovery ─▶ Comparative Analysis ─▶ Research Gaps ─▶ Research Analytics ─▶ 30–50p Research Paper (PDF/DOCX/CSV)
```

1. **Topic & Objectives (`recochat/problem_objectives.py`)** — Frames the academic domain, keywords, problem statement, scope, boundaries, primary/secondary objectives, and target research questions (`RQ1–RQ4`).
2. **Multi-Source Collection & Cleaning (`recochat/collection_cleaning.py`)** — Aggregates records from OpenAlex, Crossref, Semantic Scholar, arXiv, and uploaded PDFs; validates DOIs; deduplicates by DOI and normalized title; normalizes authors and dates.
3. **Comparative Analysis & Candidate Gaps (`recochat/analysis_patterns.py`)** — Extracts per-paper objectives, methodologies, algorithms, datasets, evaluation metrics, results, and limitations (marking missing details explicitly as `"Not reported"`).
4. **Statistical Analytics (`recochat/analytics.py`)** — Computes descriptive statistics (citation totals/mean/median, year span, metadata completeness) and chart-ready distributions.
5. **Report Preparation (`recochat/reports.py`)** — Builds full **30–50 page PDF** papers with vector diagrams and charts, individual **Section PDFs**, **DOCX** manuscripts, and **CSV** datasets with **APA 7** citations.
6. **Academic Integrity Rules (`recochat/skills.py`)** — Prevents fabricated papers, DOIs, or results; separates verified source evidence from AI interpretation; frames gaps strictly as *candidate* research gaps.

---

## Analyst Workspace (7 Interactive Tabs)

Open **🔬 Analyst** from the top bar to access the full research workspace:

| Tab | Capabilities | Exports |
| --- | --- | --- |
| **Dashboard** | Live counts (collected papers, selected, gaps) & pipeline diagram | Dashboard PDF, Overall 30–50p PDF |
| **Topic & Objectives** | Domain, problem statement, keywords, scope, objectives & RQs | Copy Text, Section PDF |
| **Paper Discovery** | Multi-source search, source distribution graph & paper selection | Copy Text, Section PDF |
| **Comparative Analysis** | Thematic cluster graph, methodology/dataset comparison & matrix | Copy Text, Section PDF |
| **Research Gaps** | Candidate research gaps with evidence strength graph & notes | Copy Text, Section PDF |
| **Research Analytics** | 4 visual bar charts (Year, Methodology, Domain, Algorithm) | Copy Text, Section PDF |
| **Report** | Auto-collects all stages to export complete research deliverables | 30–50p PDF, DOCX, CSV, Summary PDF, Copy Text |

---

## Multi-Provider AI & Scholarly APIs

Recochat chains providers in priority order (`Groq → Gemini → OpenRouter`):

- **Primary AI (`Groq`)**: Powers fast chat responses, structured comparative analysis, and Whisper audio transcription (`whisper-large-v3` / `whisper-large-v3-turbo`).
- **Secondary & Cross-Check AI (`Gemini`)**: Provides independent review cross-checks, 5-year outlooks, and automatic fallback for chat, analysis, and transcription.
- **Fallback AI (`OpenRouter`)**: Automatically steps in when Groq or Gemini are unavailable or rate-limited.
- **Scholarly Sources**: **OpenAlex** (`OPENALEX_API_KEY` supported), **Crossref**, **Semantic Scholar**, **arXiv**, and optional **Google Custom Search**.

---

## Voice Input (English, Tamil & Tanglish)

Clicking the microphone button in **Ask Recochat**:

1. Captures clean mono audio (`48 kHz`, echo cancellation, noise suppression, auto-gain control) via `MediaRecorder`.
2. Sends the recording to `POST /api/transcribe`.
3. Transcribes **English**, **Tamil (`தமிழ்`)**, and **Tanglish** (mixed Tamil + English) accurately using **Groq Whisper (`whisper-large-v3`)** with **Gemini** fallback, placing the recognized text directly into the composer.

---

## Cross-Device Live Sync & Admin Dashboard

- **Live Sync (`GET /api/sync`)**: Signed-in sessions poll lightweight `sync_version` counters every 3 seconds when visible (plus `BroadcastChannel` for instant multi-tab updates), keeping chat history, new messages, renames, and deletions synchronized across desktop and mobile.
- **Persistent Sessions**: Login sessions remain active across browser/app restarts (`PERMANENT_SESSION_LIFETIME = 365 days`) until explicitly logged out (with confirmation modal).
- **Admin Dashboard (`GET /api/admin/overview`)**: Admin users can inspect non-admin user counts, saved chats, and activity logs filtered by user, without exposing admin login noise.

---

## Project Structure

```text
Recochat/
├── app.py                     # Flask application, API routes, auth, live sync & SQLite setup
├── Recochat.db                # SQLite database (users, history, activity_logs, feedback_messages)
├── requirements.txt           # Python dependencies (Flask, Gunicorn, ReportLab, python-docx, pypdf)
├── .env.example               # Sample environment variable configuration
├── docs/
│   └── screenshot.png         # Web application screenshot
├── recochat/
│   ├── __init__.py
│   ├── analysis_patterns.py   # Per-paper extraction, APA 7 formatting & synthesis prompts
│   ├── analytics.py           # Descriptive statistics & chart-ready distributions
│   ├── collection_cleaning.py # Semantic Scholar, arXiv, PDF extraction & deduplication
│   ├── literature_map.py      # Literature map clustering & normalization
│   ├── problem_objectives.py  # Topic framing, objectives & research questions
│   ├── reports.py             # 30–50p PDF (vector charts/diagrams), section PDF, DOCX & CSV
│   └── skills.py              # 12 Essential Research Skills & academic quality rules
├── static/
│   ├── app.js                 # Frontend state, chat, voice capture, analyst workspace & live sync
│   └── styles.css             # Responsive light/dark theme for desktop, tablet & mobile
├── templates/
│   └── index.html             # Single-page dashboard, modals & analyst workspace
└── tests/
    ├── test_app.py            # Core chat, provider fallback, search & report tests
    ├── test_arxiv_literature_map.py # arXiv & literature mapping tests
    └── test_researchmate.py   # Pipeline, cleaning, analytics, auth & export tests
```

---

## API Endpoints

| Method & Path | Description |
| --- | --- |
| `GET /` | Main Recochat web interface |
| `POST /api/chat` | General & research chat with automatic AI provider fallback |
| `POST /api/transcribe` | Multilingual voice-to-text transcription (English, Tamil, Tanglish) |
| `GET /api/search?q=...` | OpenAlex scholarly search with Crossref fallback |
| `GET /api/collect?q=...` | Multi-source paper collection, cleaning, deduplication & analytics |
| `GET /api/arxiv?q=...` | Direct arXiv Atom search & normalization |
| `POST /api/literature-map` | Thematic clustering & gap mapping |
| `POST /api/problem` | Research problem, objectives & RQ framing |
| `POST /api/analytics` | Descriptive statistics & chart distributions |
| `POST /api/analyze` | Multi-provider comparative synthesis & candidate research gaps |
| `POST /api/upload-pdf` | Extracts text, sections, DOI & metadata from `.pdf` files |
| `POST /api/report` | Exports full 30–50 page academic PDF report |
| `POST /api/report/section` | Exports individual section PDFs (`dashboard`, `topic`, `discovery`, `comparative`, `gaps`, `analytics`) |
| `POST /api/report/docx` | Exports editable `.docx` research manuscript |
| `POST /api/report/csv` | Exports structured `.csv` literature dataset |
| `POST /api/auth/register` / `login` / `logout` / `GET /api/auth/me` | Account authentication & persistent sessions |
| `GET / POST / PATCH / DELETE /api/history` | Saved chat & research history CRUD |
| `GET /api/sync` | Cross-device live sync state endpoint |
| `POST /api/feedback` | Saves user feedback messages |
| `GET /api/admin/overview` | Admin-only user & activity dashboard |

---

## Run Locally (Windows PowerShell)

```powershell
cd "$HOME\Downloads\Recochat"
python -m pip install -r requirements.txt
Copy-Item .env.example .env
python app.py
```

Open **http://127.0.0.1:5000** in your browser.

---

## Environment Variables

Configure your keys in `.env` (or in your hosting provider's Environment settings):

```env
FLASK_SECRET_KEY=replace-with-a-strong-random-secret
OPENALEX_API_KEY=your_openalex_api_key
GROQ_API_KEY=your_groq_api_key
GROQ_MODEL=openai/gpt-oss-120b
GEMINI_API_KEY=your_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
OPENROUTER_API_KEY=your_openrouter_api_key
OPENROUTER_MODEL=openrouter/free
```

---

## Deploy to Render

1. Push this repository to **GitHub** (ensure `.env` is excluded via `.gitignore`).
2. In the [Render Dashboard](https://dashboard.render.com), select **New + → Web Service** and connect your GitHub repository.
3. Configure the service settings:
   - **Root Directory**: `Recochat` *(leave blank if `app.py` and `requirements.txt` are at the repo root)*
   - **Runtime**: `Python 3`
   - **Build Command**: `pip install -r requirements.txt`
   - **Start Command**: `gunicorn app:app --bind 0.0.0.0:$PORT --timeout 120`
4. Add your environment variables (`FLASK_SECRET_KEY`, `GROQ_API_KEY`, `GROQ_MODEL`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENROUTER_MODEL`, `OPENALEX_API_KEY`) in the **Environment** tab.
5. Click **Create Web Service** (or **Deploy latest commit**).

> **Note on SQLite Persistence:** Render's Free tier uses an ephemeral filesystem, so `Recochat.db` resets on redeploy/restart unless you attach a persistent Render Disk.

---

## Run Tests

```powershell
python -m pytest -v
```
