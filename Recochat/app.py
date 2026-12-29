from contextlib import contextmanager
from datetime import timedelta
import base64
import json
import os
import re
import sqlite3
import time
import uuid
from io import BytesIO
from xml.sax.saxutils import escape

import requests
from dotenv import load_dotenv
from flask import Flask, jsonify, render_template, request, send_file, session
from werkzeug.security import check_password_hash, generate_password_hash

from recochat.analysis_patterns import build_analyst_prompt, enrich_analysis_result
from recochat.analytics import compute_research_analytics
from recochat.collection_cleaning import (
    clean_and_deduplicate_papers,
    extract_pdf_document,
    search_arxiv,
    search_semantic_scholar,
)
from recochat.literature_map import (
    build_baseline_literature_map,
    build_literature_map_prompt,
    normalize_literature_map,
)
from recochat.problem_objectives import build_problem_and_objectives
from recochat.reports import (
    build_csv_export,
    build_docx_report,
    build_pdf_report,
    build_section_pdf,
    pdf_text,
)
from recochat.skills import ACADEMIC_QUALITY_RULES, ESSENTIAL_RESEARCH_SKILLS

load_dotenv(override=True)

app = Flask(__name__)
app.secret_key = os.getenv("FLASK_SECRET_KEY", "recochat-dev-secret-key")
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=365)
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["SESSION_REFRESH_EACH_REQUEST"] = True
DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "Recochat.db")

OPENALEX_URL = "https://api.openalex.org/works"
CROSSREF_URL = "https://api.crossref.org/works"
GOOGLE_CSE_URL = "https://www.googleapis.com/customsearch/v1"
TAVILY_URL = "https://api.tavily.com/search"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
GROQ_AUDIO_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
MAX_RESULTS = 100
MAX_SELECTED = 50
REPORT_TARGET_PAGES = 30
REPORT_MAX_OUTPUT_TOKENS = 32768
OPENROUTER_REPORT_MAX_OUTPUT_TOKENS = 16000
FORECAST_HORIZON_YEARS = 5
MAX_CHAT_MESSAGES = 12
MAX_CHAT_USER_MESSAGE_CHARS = 4000
MAX_CHAT_HISTORY_MESSAGE_CHARS = 12000
CHAT_MAX_OUTPUT_TOKENS = 1024
CHAT_SYSTEM_PROMPT = """You are Recochat, a warm, friendly, and thoughtful general-purpose AI and research assistant (similar to ChatGPT).
Talk naturally with the user, match their tone, and remember their previous tasks, conversations, and research progress provided in context.
You can chat about everyday questions, explain concepts clearly, help with coding or writing, search scholarly literature, and build literature maps or reports.
Do not claim to have searched live papers unless the user has used the research search.
Keep replies clear, engaging, and helpful, and acknowledge uncertainty when appropriate."""
PROVIDER_ENV_KEYS = {
    "gemini": "GEMINI_API_KEY",
    "groq": "GROQ_API_KEY",
    "openrouter": "OPENROUTER_API_KEY",
}
PROVIDER_LABELS = {
    "gemini": "Gemini",
    "groq": "Groq",
    "openrouter": "OpenRouter",
}
PROVIDER_ORDER = ("groq", "gemini", "openrouter")


def decode_abstract(inverted_index):
    if not isinstance(inverted_index, dict):
        return ""
    words = {}
    for word, positions in inverted_index.items():
        if isinstance(positions, list):
            for position in positions:
                if isinstance(position, int) and position >= 0:
                    words[position] = word
    return " ".join(words[index] for index in sorted(words))


def normalize_work(work):
    authorships = work.get("authorships") or []
    authors = [
        author.get("author", {}).get("display_name", "")
        for author in authorships
        if author.get("author", {}).get("display_name")
    ]
    primary_location = work.get("primary_location") or {}
    source = primary_location.get("source") or {}
    return {
        "id": work.get("id", ""),
        "title": work.get("title") or "Untitled work",
        "year": work.get("publication_year"),
        "authors": authors[:8],
        "abstract": decode_abstract(work.get("abstract_inverted_index")),
        "doi": work.get("doi"),
        "url": work.get("id"),
        "journal": source.get("display_name"),
        "type": work.get("type"),
        "cited_by_count": work.get("cited_by_count", 0),
        "source_api": "OpenAlex",
    }


def normalize_crossref_work(work):
    authors = []
    for author in work.get("author") or []:
        if not isinstance(author, dict):
            continue
        name = " ".join(part for part in (author.get("given"), author.get("family")) if part)
        if name:
            authors.append(name)

    issued = work.get("issued")
    date_parts = issued.get("date-parts") or [] if isinstance(issued, dict) else []
    first_date = date_parts[0] if date_parts and isinstance(date_parts[0], list) else []
    year = first_date[0] if first_date else None
    titles = work.get("title") if isinstance(work.get("title"), list) else []
    journals = work.get("container-title") if isinstance(work.get("container-title"), list) else []
    return {
        "id": work.get("URL", ""),
        "title": titles[0] if titles else "Untitled work",
        "year": year,
        "authors": authors[:8],
        "abstract": "",
        "doi": work.get("DOI"),
        "url": work.get("URL"),
        "journal": journals[0] if journals else None,
        "type": work.get("type"),
        "cited_by_count": work.get("is-referenced-by-count", 0),
        "source_api": "Crossref",
    }


def search_crossref(query):
    params = {
        "query.bibliographic": query,
        "rows": MAX_RESULTS,
        "select": "DOI,title,author,issued,container-title,type,is-referenced-by-count,URL",
    }
    try:
        response = requests.get(CROSSREF_URL, params=params, timeout=20)
        response.raise_for_status()
        payload = response.json()
    except requests.RequestException as exc:
        app.logger.exception("Crossref search request failed")
        raise RuntimeError(
            "OpenAlex and Crossref search services are temporarily unavailable. Please try again shortly."
        ) from exc
    except ValueError as exc:
        app.logger.exception("Crossref returned invalid JSON")
        raise RuntimeError(
            "OpenAlex and Crossref search services returned unreadable responses. Please try again shortly."
        ) from exc

    items = (payload.get("message") or {}).get("items")
    if not isinstance(items, list):
        raise RuntimeError("Crossref returned an unexpected response.")
    return [
        normalize_crossref_work(work)
        for work in items
        if isinstance(work, dict)
        and any(isinstance(title, str) and title.strip() for title in (work.get("title") or []))
    ]


@app.get("/")
def home():
    return render_template("index.html")


def search_google_researcher(query, limit=10):
    api_key = (
        os.getenv("SEARCH_RESEARCHER_API_KEY")
        or os.getenv("GOOGLE_SEARCH_API_KEY")
        or ""
    ).strip()
    cse_id = os.getenv("GOOGLE_CSE_ID", "").strip()
    if not api_key or not cse_id:
        return []
    resp = requests.get(
        GOOGLE_CSE_URL,
        params={
            "key": api_key,
            "cx": cse_id,
            "q": f"{query} research paper",
            "num": min(max(1, int(limit)), 10),
        },
        timeout=15,
    )
    resp.raise_for_status()
    items = []
    for entry in resp.json().get("items") or []:
        if not isinstance(entry, dict):
            continue
        items.append({
            "id": entry.get("link", ""),
            "title": entry.get("title") or "Untitled work",
            "year": None,
            "authors": [],
            "abstract": entry.get("snippet") or "",
            "doi": None,
            "url": entry.get("link"),
            "journal": entry.get("displayLink") or "Google Scholarly Web",
            "type": "article",
            "cited_by_count": 0,
            "source_api": "Google Search",
        })
    return items


def search_tavily_papers(query, limit=15):
    api_key = os.getenv("TAVILY_API_KEY", "").strip()
    if not api_key:
        return []
    resp = requests.post(
        TAVILY_URL,
        json={
            "api_key": api_key,
            "query": f"{query} academic research paper",
            "search_depth": "advanced",
            "max_results": min(max(1, int(limit)), 20),
            "include_domains": [
                "arxiv.org",
                "scholar.google.com",
                "semanticscholar.org",
                "ieee.org",
                "acm.org",
                "springer.com",
                "sciencedirect.com",
                "nature.com",
                "pubmed.ncbi.nlm.nih.gov",
            ],
        },
        timeout=20,
    )
    resp.raise_for_status()
    items = []
    for entry in resp.json().get("results") or []:
        if not isinstance(entry, dict):
            continue
        url = entry.get("url") or ""
        year_match = re.search(r"\b(19\d{2}|20[0-3]\d)\b", f"{entry.get('title', '')} {entry.get('content', '')} {url}")
        items.append({
            "id": url,
            "title": entry.get("title") or "Untitled work",
            "year": int(year_match.group(1)) if year_match else None,
            "authors": [],
            "abstract": (entry.get("content") or "")[:2000],
            "doi": None,
            "url": url,
            "journal": url.split("/")[2] if "://" in url else "Tavily Academic Web",
            "type": "article",
            "cited_by_count": 0,
            "source_api": "Tavily",
        })
    return items


def _search_with_fallbacks(query, primary_error):
    fallback_chain = [
        ("Crossref", lambda: search_crossref(query)),
        ("Semantic Scholar", lambda: search_semantic_scholar(query, limit=35)),
        ("arXiv", lambda: search_arxiv(query, limit=35)),
    ]
    if os.getenv("TAVILY_API_KEY", "").strip():
        fallback_chain.append(("Tavily", lambda: search_tavily_papers(query, limit=15)))
    if (os.getenv("SEARCH_RESEARCHER_API_KEY") or os.getenv("GOOGLE_SEARCH_API_KEY")) and os.getenv("GOOGLE_CSE_ID"):
        fallback_chain.append(("Google Search", lambda: search_google_researcher(query, limit=10)))

    last_exc = primary_error
    for source_name, fn in fallback_chain:
        try:
            papers = fn()
            if papers:
                return jsonify(query=query, papers=papers, source=source_name)
        except Exception as exc:
            last_exc = exc
            app.logger.warning("%s fallback search failed: %s", source_name, exc)
    return jsonify(error=str(last_exc)), 502


@app.get("/api/search")
def search():
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify(error="Enter a research topic to search."), 400
    if len(query) > 250:
        return jsonify(error="Search topics must be 250 characters or fewer."), 400
    record_activity("search_papers", f"OpenAlex search: {query}")

    params = {
        "search": query,
        "per-page": MAX_RESULTS,
        "select": "id,title,publication_year,authorships,abstract_inverted_index,doi,primary_location,type,cited_by_count",
        "sort": "relevance_score:desc",
    }
    api_key = os.getenv("OPENALEX_API_KEY", "").strip()
    if api_key:
        params["api_key"] = api_key

    try:
        response = requests.get(OPENALEX_URL, params=params, timeout=20)
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as exc:
        app.logger.exception("OpenAlex search request failed")
        return _search_with_fallbacks(query, exc)

    results = payload.get("results")
    if not isinstance(results, list):
        return _search_with_fallbacks(query, RuntimeError("OpenAlex returned an unexpected response."))
    return jsonify(query=query, papers=[normalize_work(work) for work in results], source="OpenAlex")


def request_gemini(prompt):
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("AI analysis is not configured. Set GEMINI_API_KEY on the server.")

    model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
    try:
        for attempt in range(3):
            response = requests.post(
                GEMINI_URL.format(model=model),
                params={"key": api_key},
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {
                        "responseMimeType": "application/json",
                        "maxOutputTokens": REPORT_MAX_OUTPUT_TOKENS,
                    },
                },
                timeout=180,
            )
            try:
                response.raise_for_status()
                break
            except requests.HTTPError as exc:
                if exc.response is None or exc.response.status_code != 503 or attempt == 2:
                    raise
                app.logger.warning("Gemini returned 503; retrying analysis (%s/2)", attempt + 1)
                time.sleep(attempt + 1)
        payload = response.json()
        text = payload["candidates"][0]["content"]["parts"][0]["text"]
        result = json.loads(text)
    except requests.RequestException as exc:
        status = exc.response.status_code if exc.response is not None else "network error"
        app.logger.error("Gemini analysis request failed (%s)", status)
        if status == 503:
            raise RuntimeError("Gemini is temporarily unavailable after automatic retries. Please try again shortly.") from exc
        raise RuntimeError("Gemini could not complete the analysis. Please try again.") from exc
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        app.logger.exception("Gemini returned an unreadable response")
        raise RuntimeError("Gemini returned an unreadable analysis. Please try again.") from exc

    if not isinstance(result, dict):
        raise RuntimeError("Gemini returned an unexpected analysis format.")
    return result


def request_groq(prompt, max_tokens=2048):
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Groq comparison is not configured. Set GROQ_API_KEY on the server.")

    model = os.getenv("GROQ_MODEL", "openai/gpt-oss-120b").strip()
    try:
        response = requests.post(
            GROQ_URL,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {
                        "role": "system",
                        "content": "Return a careful, evidence-grounded review in valid JSON.",
                    },
                    {"role": "user", "content": prompt},
                ],
                "response_format": {"type": "json_object"},
                "max_tokens": max_tokens,
            },
            timeout=180,
        )
        response.raise_for_status()
        payload = response.json()
        text = payload["choices"][0]["message"]["content"]
        result = json.loads(text)
    except requests.RequestException as exc:
        status = exc.response.status_code if exc.response is not None else "network error"
        app.logger.error("Groq comparison request failed (%s)", status)
        if status in (401, 403):
            raise RuntimeError("Groq rejected the API key or account permissions. Check GROQ_API_KEY.") from exc
        if status in (402, 429):
            raise RuntimeError(
                "Groq reported a usage, billing, or rate limit. Check your Groq account limits."
            ) from exc
        raise RuntimeError("Groq could not complete the comparison. Please try again.") from exc
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        app.logger.exception("Groq returned an unreadable response")
        raise RuntimeError("Groq returned an unreadable comparison. Please try again.") from exc

    if not isinstance(result, dict):
        raise RuntimeError("Groq returned an unexpected comparison format.")
    return result


def request_openrouter(prompt, max_tokens=2048):
    api_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OpenRouter comparison is not configured. Set OPENROUTER_API_KEY on the server.")

    model = os.getenv("OPENROUTER_MODEL", "openai/gpt-4o").strip()
    try:
        response = requests.post(
            OPENROUTER_URL,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            json={
                "model": model,
                "messages": [
                    {
                        "role": "system",
                        "content": "Return a careful, evidence-grounded review in valid JSON.",
                    },
                    {"role": "user", "content": prompt},
                ],
                "response_format": {"type": "json_object"},
                "max_tokens": max_tokens,
            },
            timeout=180,
        )
        response.raise_for_status()
        payload = response.json()
        text = payload["choices"][0]["message"]["content"]
        result = json.loads(text)
    except requests.RequestException as exc:
        status = exc.response.status_code if exc.response is not None else "network error"
        app.logger.error("OpenRouter comparison request failed (%s)", status)
        if status in (401, 403):
            raise RuntimeError(
                "OpenRouter rejected the API key or account permissions. Check OPENROUTER_API_KEY."
            ) from exc
        if status in (402, 429):
            raise RuntimeError(
                "OpenRouter reported a usage, billing, or rate limit. Check your account limits."
            ) from exc
        raise RuntimeError("OpenRouter could not complete the comparison. Please try again.") from exc
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        app.logger.exception("OpenRouter returned an unreadable response")
        raise RuntimeError("OpenRouter returned an unreadable comparison. Please try again.") from exc

    if not isinstance(result, dict):
        raise RuntimeError("OpenRouter returned an unexpected comparison format.")
    return result


def request_literature_review(provider, prompt):
    if provider == "gemini":
        return request_gemini(prompt)
    if provider == "groq":
        return request_groq(prompt, max_tokens=REPORT_MAX_OUTPUT_TOKENS)
    if provider == "openrouter":
        return request_openrouter(prompt, max_tokens=OPENROUTER_REPORT_MAX_OUTPUT_TOKENS)
    raise ValueError(f"Unknown AI provider: {provider}")


def _build_chat_system_prompt(user=None, client_memory=None):
    parts = [CHAT_SYSTEM_PROMPT]
    memory_lines = []
    if user:
        display_name = user.get("name") or user.get("username") or "there"
        memory_lines.append(f"User name: {display_name}")
        try:
            with get_db() as conn:
                rows = conn.execute(
                    "SELECT title, payload, COALESCE(updated_at, created_at) AS ts FROM history WHERE user_id = ? ORDER BY id DESC LIMIT 6",
                    (user["id"],),
                ).fetchall()
            if rows:
                memory_lines.append("Recent saved conversations & tasks:")
                for row in rows:
                    snippet = ""
                    try:
                        msgs = (json.loads(row["payload"]) or {}).get("messages") or []
                        last_user = next((m.get("content", "") for m in reversed(msgs) if isinstance(m, dict) and m.get("role") == "user"), "")
                        if last_user:
                            snippet = f" — last asked: \"{str(last_user)[:110]}\""
                    except Exception:
                        pass
                    memory_lines.append(f"- {row['title']}{snippet}")
        except Exception:
            pass

    if isinstance(client_memory, dict):
        if client_memory.get("topic"):
            memory_lines.append(f"Active research topic: {str(client_memory['topic'])[:150]}")
        if client_memory.get("collectedPapers"):
            memory_lines.append(
                f"Research workspace: {client_memory.get('collectedPapers', 0)} collected papers, "
                f"{client_memory.get('selectedPapers', 0)} selected, "
                f"{client_memory.get('gapsCount', 0)} candidate gaps."
            )
        recent_titles = client_memory.get("recentChats")
        if not user and isinstance(recent_titles, list) and recent_titles:
            memory_lines.append("Recent local chats: " + "; ".join(str(t)[:80] for t in recent_titles[:5]))

    if memory_lines:
        parts.append("\n[User Memory & Previous Context — use naturally when relevant]\n" + "\n".join(memory_lines))
    return "\n".join(parts)


def request_chat_from_provider(provider, messages, system_prompt=CHAT_SYSTEM_PROMPT):
    api_key = os.getenv(PROVIDER_ENV_KEYS[provider], "").strip()
    if not api_key:
        raise RuntimeError(f"{PROVIDER_LABELS[provider]} is not configured.")

    if provider == "gemini":
        url = GEMINI_URL.format(model=os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip())
        request_kwargs = {
            "params": {"key": api_key},
            "json": {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": [
                    {
                        "role": "model" if message["role"] == "assistant" else "user",
                        "parts": [{"text": message["content"]}],
                    }
                    for message in messages
                ],
                "generationConfig": {"maxOutputTokens": CHAT_MAX_OUTPUT_TOKENS},
            },
        }
    elif provider in ("groq", "openrouter"):
        url = GROQ_URL if provider == "groq" else OPENROUTER_URL
        model_env = "GROQ_MODEL" if provider == "groq" else "OPENROUTER_MODEL"
        default_model = "openai/gpt-oss-120b" if provider == "groq" else "openai/gpt-4o"
        request_kwargs = {
            "headers": {
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
            "json": {
                "model": os.getenv(model_env, default_model).strip(),
                "messages": [
                    {"role": "system", "content": system_prompt},
                    *messages,
                ],
                "max_tokens": CHAT_MAX_OUTPUT_TOKENS,
            },
        }
    else:
        raise ValueError(f"Unknown AI provider: {provider}")

    try:
        response = requests.post(url, timeout=90, **request_kwargs)
        response.raise_for_status()
        payload = response.json()
        if provider == "gemini":
            parts = payload["candidates"][0]["content"]["parts"]
            reply = "\n".join(
                part["text"] for part in parts
                if isinstance(part, dict) and isinstance(part.get("text"), str)
            )
        else:
            reply = payload["choices"][0]["message"]["content"]
    except requests.RequestException as exc:
        status = exc.response.status_code if exc.response is not None else "network error"
        app.logger.error("%s chat request failed (%s)", PROVIDER_LABELS[provider], status)
        if status in (401, 403):
            raise RuntimeError(f"{PROVIDER_LABELS[provider]} rejected its API key or account permissions.") from exc
        if status == 429:
            raise RuntimeError(f"{PROVIDER_LABELS[provider]} is rate limited.") from exc
        if status == 503:
            raise RuntimeError(f"{PROVIDER_LABELS[provider]} is temporarily unavailable.") from exc
        raise RuntimeError(f"{PROVIDER_LABELS[provider]} could not answer.") from exc
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        app.logger.exception("%s returned an unreadable chat response", PROVIDER_LABELS[provider])
        raise RuntimeError(f"{PROVIDER_LABELS[provider]} returned an unreadable response.") from exc

    if not isinstance(reply, str) or not reply.strip():
        raise RuntimeError(f"{PROVIDER_LABELS[provider]} returned an empty chat response.")
    return reply.strip()


@app.post("/api/chat")
def chat():
    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify(error="Send chat messages as a JSON object."), 400
    messages = body.get("messages")
    if not isinstance(messages, list) or not messages or len(messages) > MAX_CHAT_MESSAGES:
        return jsonify(error=f"Send between 1 and {MAX_CHAT_MESSAGES} recent chat messages."), 400
    last_user_msg = next((m.get("content", "") for m in reversed(messages) if isinstance(m, dict) and m.get("role") == "user"), "")
    if isinstance(last_user_msg, str) and last_user_msg.strip():
        record_activity("chat_message", last_user_msg.strip()[:120])

    safe_messages = []
    for message in messages:
        if not isinstance(message, dict) or message.get("role") not in ("user", "assistant"):
            return jsonify(error="The chat history is invalid."), 400
        content = message.get("content")
        if not isinstance(content, str) or not content.strip():
            return jsonify(error="Chat messages must contain text."), 400
        message_limit = (
            MAX_CHAT_USER_MESSAGE_CHARS
            if message["role"] == "user"
            else MAX_CHAT_HISTORY_MESSAGE_CHARS
        )
        if len(content) > message_limit:
            return jsonify(error=f"Chat messages must be {message_limit} characters or fewer."), 400
        safe_messages.append({"role": message["role"], "content": content.strip()})
    if safe_messages[-1]["role"] != "user":
        return jsonify(error="The latest chat message must be from the user."), 400
    if safe_messages[0]["role"] != "user":
        return jsonify(error="Chat history must start with a user message."), 400

    available_providers = [
        provider for provider in PROVIDER_ORDER
        if os.getenv(PROVIDER_ENV_KEYS[provider], "").strip()
    ]
    if not available_providers:
        return jsonify(error="Chat is not configured. Set at least one AI provider API key."), 503

    user = current_user()
    client_memory = body.get("memory")
    system_prompt = _build_chat_system_prompt(user=user, client_memory=client_memory)

    failures = []
    for provider in available_providers:
        try:
            call_kwargs = {"system_prompt": system_prompt} if system_prompt != CHAT_SYSTEM_PROMPT else {}
            reply = request_chat_from_provider(provider, safe_messages, **call_kwargs)
            return jsonify(
                reply=reply,
                provider=PROVIDER_LABELS[provider],
                fallbacks=failures,
                not_configured=[
                    PROVIDER_LABELS[name] for name in PROVIDER_ORDER
                    if name not in available_providers
                ],
            )
        except RuntimeError as exc:
            failures.append({"provider": PROVIDER_LABELS[provider], "error": str(exc)})

    details = "; ".join(f"{item['provider']}: {item['error']}" for item in failures)
    return jsonify(error=f"No configured chatbot model could answer. {details}"), 503


@app.post("/api/transcribe")
def transcribe_audio():
    audio_file = request.files.get("audio")
    if not audio_file:
        return jsonify(error="No audio file provided."), 400
    audio_bytes = audio_file.read()
    if not audio_bytes:
        return jsonify(error="Recorded audio was empty."), 400
    if len(audio_bytes) > 15 * 1024 * 1024:
        return jsonify(error="Audio recording is too large (max 15 MB)."), 400

    filename = audio_file.filename or "voice.webm"
    mime_type = (audio_file.mimetype or "audio/webm").split(";")[0].strip() or "audio/webm"
    lang_mode = str(request.form.get("language") or "tanglish").strip().lower()
    failures = []

    whisper_prompts = {
        "en": "Transcribe spoken English clearly and accurately, preserving technical and academic terms.",
        "ta": "Transcribe spoken Tamil clearly and accurately in Tamil script.",
        "tanglish": (
            "Transcribe spoken Tanglish (mixed Tamil and English) clearly and accurately. "
            "Keep English words in English and Tamil words clearly transcribed."
        ),
    }
    whisper_prompt = whisper_prompts.get(lang_mode, whisper_prompts["tanglish"])

    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    if groq_key:
        for model_name in ("whisper-large-v3", "whisper-large-v3-turbo"):
            try:
                form_data = {
                    "model": model_name,
                    "prompt": whisper_prompt,
                    "temperature": "0",
                }
                if lang_mode in ("en", "ta"):
                    form_data["language"] = lang_mode
                resp = requests.post(
                    GROQ_AUDIO_URL,
                    headers={"Authorization": f"Bearer {groq_key}"},
                    files={"file": (filename, audio_bytes, mime_type)},
                    data=form_data,
                    timeout=35,
                )
                if resp.status_code == 200:
                    text = (resp.json().get("text") or "").strip()
                    record_activity("voice_message", text[:120] or f"Voice transcribed ({lang_mode})")
                    return jsonify(text=text, provider=f"Groq ({model_name})", language=lang_mode)
                failures.append(f"Groq {model_name}: HTTP {resp.status_code}")
            except Exception as exc:
                failures.append(f"Groq {model_name}: {exc}")

    gemini_key = (os.getenv("GEMINI_API_KEY") or os.getenv("GEMINI_API") or "").strip()
    if gemini_key:
        try:
            model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
            b64_audio = base64.b64encode(audio_bytes).decode("ascii")
            gemini_prompt = (
                f"{whisper_prompt} "
                "Return only the exact transcribed words with no extra commentary."
            )
            resp = requests.post(
                GEMINI_URL.format(model=model),
                params={"key": gemini_key},
                json={
                    "contents": [
                        {
                            "parts": [
                                {"text": gemini_prompt},
                                {"inlineData": {"mimeType": mime_type, "data": b64_audio}},
                            ]
                        }
                    ]
                },
                timeout=35,
            )
            if resp.status_code == 200:
                data = resp.json()
                candidates = data.get("candidates") or []
                parts = (candidates[0].get("content") or {}).get("parts") or [] if candidates else []
                text = " ".join(p.get("text", "") for p in parts if isinstance(p, dict)).strip()
                record_activity("voice_message", text[:120] or f"Voice transcribed ({lang_mode})")
                return jsonify(text=text, provider="Gemini", language=lang_mode)
            failures.append(f"Gemini: HTTP {resp.status_code}")
        except Exception as exc:
            failures.append(f"Gemini: {exc}")

    if not groq_key and not gemini_key:
        return jsonify(error="Voice transcription requires GROQ_API_KEY or GEMINI_API_KEY."), 503
    return jsonify(error="Transcription failed: " + "; ".join(failures)), 502


@app.get("/api/skills")
def skills_endpoint():
    return jsonify(
        skills=ESSENTIAL_RESEARCH_SKILLS,
        quality_rules=ACADEMIC_QUALITY_RULES,
    )


@app.post("/api/problem")
def problem_endpoint():
    body = request.get_json(silent=True) or {}
    topic = str(body.get("topic") or body.get("query") or "").strip()
    if not topic:
        return jsonify(error="Enter a research topic to identify the problem and objectives."), 400
    if len(topic) > 250:
        return jsonify(error="Research topics must be 250 characters or fewer."), 400

    available_providers = [
        provider for provider in PROVIDER_ORDER
        if os.getenv(PROVIDER_ENV_KEYS[provider], "").strip()
    ]

    def _call_provider(prompt):
        for provider in available_providers:
            try:
                return request_literature_review(provider, prompt)
            except RuntimeError:
                continue
        raise RuntimeError("No provider available")

    framing = build_problem_and_objectives(
        topic,
        call_provider_fn=_call_provider if available_providers else None,
    )
    return jsonify(problem=framing)


@app.get("/api/collect")
def collect_endpoint():
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify(error="Enter a research topic to collect publications."), 400
    if len(query) > 250:
        return jsonify(error="Search topics must be 250 characters or fewer."), 400
    record_activity("collect_papers", f"Multi-source collect: {query}")

    raw_sources = request.args.get("sources", "openalex,crossref,semanticscholar")
    requested_sources = {s.strip().lower() for s in raw_sources.split(",") if s.strip()}
    if not requested_sources:
        requested_sources = {"openalex", "crossref", "semanticscholar"}

    collected = []
    source_counts = {}
    notices = []

    if "openalex" in requested_sources:
        params = {
            "search": query,
            "per-page": 40,
            "select": "id,title,publication_year,authorships,abstract_inverted_index,doi,primary_location,type,cited_by_count",
            "sort": "relevance_score:desc",
        }
        api_key = os.getenv("OPENALEX_API_KEY", "").strip()
        if api_key:
            params["api_key"] = api_key
        try:
            resp = requests.get(OPENALEX_URL, params=params, timeout=20)
            resp.raise_for_status()
            oa_items = [normalize_work(w) for w in (resp.json().get("results") or [])]
            collected.extend(oa_items)
            source_counts["OpenAlex"] = len(oa_items)
        except Exception:
            notices.append("OpenAlex could not be reached for this query.")

    if "crossref" in requested_sources:
        try:
            cr_items = search_crossref(query)[:40]
            collected.extend(cr_items)
            source_counts["Crossref"] = len(cr_items)
        except Exception:
            notices.append("Crossref could not be reached for this query.")

    if "semanticscholar" in requested_sources:
        try:
            s2_items = search_semantic_scholar(query, limit=35)
            collected.extend(s2_items)
            source_counts["Semantic Scholar"] = len(s2_items)
        except Exception:
            notices.append("Semantic Scholar could not be reached or was rate-limited.")

    if "arxiv" in requested_sources or not collected:
        try:
            arxiv_items = search_arxiv(query, limit=35)
            collected.extend(arxiv_items)
            source_counts["arXiv"] = len(arxiv_items)
        except Exception:
            notices.append("arXiv could not be reached for this query.")

    if ("googlesearch" in requested_sources or not collected) and (
        os.getenv("SEARCH_RESEARCHER_API_KEY") or os.getenv("GOOGLE_SEARCH_API_KEY")
    ) and os.getenv("GOOGLE_CSE_ID"):
        try:
            gs_items = search_google_researcher(query, limit=10)
            if gs_items:
                collected.extend(gs_items)
                source_counts["Google Search"] = len(gs_items)
        except Exception:
            notices.append("Google Search Researcher API could not be reached for this query.")

    if ("tavily" in requested_sources or not collected) and os.getenv("TAVILY_API_KEY", "").strip():
        try:
            tavily_items = search_tavily_papers(query, limit=15)
            if tavily_items:
                collected.extend(tavily_items)
                source_counts["Tavily"] = len(tavily_items)
        except Exception:
            notices.append("Tavily search could not be reached for this query.")

    if not collected and notices:
        return jsonify(error=" ".join(notices)), 502

    cleaned_papers, cleaning_summary = clean_and_deduplicate_papers(collected)
    analytics = compute_research_analytics(cleaned_papers)
    return jsonify(
        query=query,
        papers=cleaned_papers,
        cleaning_summary=cleaning_summary,
        source_counts=source_counts,
        notices=notices,
        analytics=analytics,
    )


@app.get("/api/arxiv")
def arxiv_search_endpoint():
    query = request.args.get("q", "").strip()
    if not query:
        return jsonify(error="Enter a research topic to search arXiv."), 400
    if len(query) > 250:
        return jsonify(error="Search topics must be 250 characters or fewer."), 400
    category = request.args.get("category", "").strip() or None
    try:
        limit = min(max(1, int(request.args.get("limit", 30))), 100)
    except ValueError:
        limit = 30
    try:
        raw_papers = search_arxiv(query, limit=limit, category=category)
    except Exception:
        return jsonify(error="arXiv API could not be reached for this query."), 502
    cleaned_papers, cleaning_summary = clean_and_deduplicate_papers(raw_papers)
    return jsonify(
        query=query,
        category=category,
        papers=cleaned_papers,
        cleaning_summary=cleaning_summary,
    )


@app.post("/api/literature-map")
def literature_map_endpoint():
    payload = request.get_json(silent=True) or {}
    topic = str(payload.get("topic") or payload.get("query") or "").strip()
    papers = payload.get("papers")

    if not papers and topic:
        category = str(payload.get("category") or "").strip() or None
        limit = min(max(1, int(payload.get("limit") or 20)), MAX_SELECTED)
        try:
            raw_papers = search_arxiv(topic, limit=limit, category=category)
            papers, _ = clean_and_deduplicate_papers(raw_papers)
        except Exception:
            return jsonify(error="Failed to fetch papers from arXiv for literature mapping."), 502

    if not isinstance(papers, list) or not papers:
        return jsonify(error="Provide papers or a topic to generate a literature map."), 400
    if len(papers) > MAX_SELECTED:
        return jsonify(error=f"Select at most {MAX_SELECTED} papers for literature mapping."), 400

    prompt = build_literature_map_prompt(topic, papers)
    available_providers = [
        provider for provider in PROVIDER_ORDER
        if os.getenv(PROVIDER_ENV_KEYS[provider], "").strip()
    ]
    for provider in available_providers:
        try:
            if provider == "gemini":
                raw_map = request_gemini(prompt)
            elif provider == "groq":
                raw_map = request_groq(prompt)
            else:
                raw_map = request_openrouter(prompt)
            result = normalize_literature_map(raw_map, topic, papers, provider=PROVIDER_LABELS[provider])
            return jsonify(result)
        except Exception:
            continue

    return jsonify(build_baseline_literature_map(topic, papers))


@app.post("/api/upload-pdf")
def upload_pdf_endpoint():
    if "file" not in request.files:
        return jsonify(error="Select a PDF file to upload."), 400
    uploaded = request.files["file"]
    filename = (uploaded.filename or "").strip()
    if not filename or not filename.lower().endswith(".pdf"):
        return jsonify(error="Only PDF (.pdf) documents are supported."), 400
    file_bytes = uploaded.read()
    if len(file_bytes) > 20 * 1024 * 1024:
        return jsonify(error="PDF files must be 20 MB or smaller."), 400

    try:
        raw_paper = extract_pdf_document(file_bytes, filename=filename)
    except Exception as exc:
        app.logger.exception("PDF extraction failed")
        return jsonify(error=f"Could not extract text from PDF: {exc}"), 400

    cleaned_list, _ = clean_and_deduplicate_papers([raw_paper])
    paper = cleaned_list[0] if cleaned_list else raw_paper
    paper["sections"] = raw_paper.get("sections", {})
    paper["page_count"] = raw_paper.get("page_count", 0)
    paper["filename"] = filename
    return jsonify(paper=paper)


@app.post("/api/analytics")
def analytics_endpoint():
    body = request.get_json(silent=True) or {}
    papers = body.get("papers") or []
    paper_analyses = body.get("paper_analyses")
    if not isinstance(papers, list):
        return jsonify(error="Papers must be a JSON array."), 400
    cleaned_papers, cleaning_summary = clean_and_deduplicate_papers(papers)
    analytics = compute_research_analytics(cleaned_papers, paper_analyses=paper_analyses)
    return jsonify(analytics=analytics, cleaning_summary=cleaning_summary)


@app.post("/api/analyze")
def analyze():
    body = request.get_json(silent=True) or {}
    papers = body.get("papers")
    if not isinstance(papers, list) or not papers or len(papers) > MAX_SELECTED:
        return jsonify(error=f"Select between 1 and {MAX_SELECTED} papers to analyze."), 400
    query = str(body.get("query", ""))[:250]
    record_activity("analyze_papers", f"Analyzed {len(papers)} paper(s)" + (f" for '{query}'" if query else ""))

    safe_papers = []
    for paper in papers:
        if not isinstance(paper, dict):
            return jsonify(error="The selected paper data is invalid."), 400
        safe_papers.append({
            "reference_number": len(safe_papers) + 1,
            "title": str(paper.get("title", ""))[:500],
            "year": paper.get("year"),
            "authors": paper.get("authors", [])[:8] if isinstance(paper.get("authors"), list) else [],
            "abstract": str(paper.get("abstract", ""))[:5000],
            "journal": str(paper.get("journal") or "")[:300],
            "doi": paper.get("doi"),
            "url": paper.get("url"),
            "cited_by_count": paper.get("cited_by_count", 0),
            "source_api": paper.get("source_api") or "OpenAlex",
            "fields_of_study": paper.get("fields_of_study") or [],
            "full_text": str(paper.get("full_text") or "")[:6000],
        })

    available_providers = [
        provider for provider in PROVIDER_ORDER
        if os.getenv(PROVIDER_ENV_KEYS[provider], "").strip()
    ]
    not_configured = [
        PROVIDER_LABELS[provider] for provider in PROVIDER_ORDER
        if provider not in available_providers
    ]
    if not available_providers:
        keys = ", ".join(PROVIDER_ENV_KEYS.values())
        return jsonify(error=f"Configure at least one AI provider key: {keys}."), 503

    prompt = build_analyst_prompt(query, safe_papers, target_pages=REPORT_TARGET_PAGES)

    failures = []
    review_provider = None
    result = None
    for provider in available_providers:
        try:
            result = request_literature_review(provider, prompt)
            review_provider = provider
            break
        except RuntimeError as exc:
            failures.append({"provider": PROVIDER_LABELS[provider], "error": str(exc)})

    if result is None:
        details = "; ".join(f"{item['provider']}: {item['error']}" for item in failures)
        return jsonify(error=f"No configured AI provider could complete the literature review. {details}"), 503

    cross_checks = {}
    for provider in available_providers:
        if provider == review_provider or any(item["provider"] == PROVIDER_LABELS[provider] for item in failures):
            continue
        comparison_prompt = f"""You are an independent research reviewer. Compare the main literature
review and any earlier model reviews with the supplied works. Treat model reviews as hypotheses, not
as evidence. Verify claims against the supplied works and cite them using their [reference_number]
labels. Do not invent findings or present this forecast as fact.

Return one JSON object with exactly these fields:
agreement (a concise synthesis of the main points supported across the works and model reviews),
differences (an array of material differences or disagreements, with evidence),
verification_notes (an array of claims that need qualification or could not be verified),
five_year_outlook (a cautious forecast for the next {FORECAST_HORIZON_YEARS} years, with 2-4 plausible
developments, assumptions, and uncertainty, grounded in the supplied evidence),
outlook_basis (the evidence and limitations informing the forecast),
confidence (one of "low", "medium", or "high", based on the strength and breadth of the evidence).

Research topic (context only): {json.dumps(query, ensure_ascii=True)}
Supplied works: {json.dumps(safe_papers, ensure_ascii=True)}
Detailed literature review by {PROVIDER_LABELS[review_provider]}:
{json.dumps(result, ensure_ascii=True)}
Earlier independent reviews:
{json.dumps(cross_checks, ensure_ascii=True)}"""
        try:
            if provider == "gemini":
                cross_checks[provider] = request_gemini(comparison_prompt)
            elif provider == "groq":
                cross_checks[provider] = request_groq(comparison_prompt)
            else:
                cross_checks[provider] = request_openrouter(comparison_prompt)
        except RuntimeError as exc:
            failures.append({"provider": PROVIDER_LABELS[provider], "error": str(exc)})

    result = enrich_analysis_result(result, safe_papers)
    result["analytics"] = compute_research_analytics(
        safe_papers,
        paper_analyses=result.get("paper_analyses"),
    )
    if "groq" in cross_checks:
        result["model_comparison"] = cross_checks["groq"]
    if "openrouter" in cross_checks:
        result["openrouter_comparison"] = cross_checks["openrouter"]
    result["provider_status"] = {
        "review_provider": PROVIDER_LABELS[review_provider],
        "cross_check_providers": [PROVIDER_LABELS[name] for name in cross_checks],
        "failures": failures,
        "not_configured": not_configured,
    }
    return jsonify(analysis=result)


@app.post("/api/report")
def report():
    body = request.get_json(silent=True) or {}
    papers = body.get("papers")
    analysis = body.get("analysis")
    if not isinstance(papers, list) or not papers or len(papers) > MAX_SELECTED:
        return jsonify(error=f"A report requires between 1 and {MAX_SELECTED} selected papers."), 400
    if not isinstance(analysis, dict):
        return jsonify(error="Run the AI analysis before generating a report."), 400

    problem_data = body.get("problem")
    if not isinstance(problem_data, dict):
        problem_data = build_problem_and_objectives(body.get("query") or "Academic Research")
    analytics_data = body.get("analytics")
    if not isinstance(analytics_data, dict):
        analytics_data = compute_research_analytics(papers, analysis.get("paper_analyses"))
    target_pages = body.get("target_pages", 35)
    buffer, report_id = build_pdf_report(
        query=body.get("query"),
        papers=papers,
        analysis=analysis,
        problem_data=problem_data,
        analytics_data=analytics_data,
        target_pages=target_pages,
    )
    record_activity("export_report", f"Exported PDF report ({len(papers)} papers)")
    response = send_file(
        buffer,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"recochat-report-{report_id}.pdf",
    )
    response.headers["X-Report-ID"] = report_id
    return response


@app.post("/api/report/docx")
def report_docx():
    body = request.get_json(silent=True) or {}
    papers = body.get("papers")
    analysis = body.get("analysis")
    if not isinstance(papers, list) or not papers or len(papers) > MAX_SELECTED:
        return jsonify(error=f"A report requires between 1 and {MAX_SELECTED} selected papers."), 400
    if not isinstance(analysis, dict):
        return jsonify(error="Run the AI analysis before generating a report."), 400

    problem_data = body.get("problem")
    if not isinstance(problem_data, dict):
        problem_data = build_problem_and_objectives(body.get("query") or "Academic Research")
    analytics_data = body.get("analytics")
    if not isinstance(analytics_data, dict):
        analytics_data = compute_research_analytics(papers, analysis.get("paper_analyses"))
    buffer, report_id = build_docx_report(
        query=body.get("query"),
        papers=papers,
        analysis=analysis,
        problem_data=problem_data,
        analytics_data=analytics_data,
    )
    record_activity("export_report", f"Exported DOCX report ({len(papers)} papers)")
    response = send_file(
        buffer,
        mimetype="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        as_attachment=True,
        download_name=f"recochat-report-{report_id}.docx",
    )
    response.headers["X-Report-ID"] = report_id
    return response


@app.post("/api/report/csv")
def report_csv():
    body = request.get_json(silent=True) or {}
    papers = body.get("papers")
    analysis = body.get("analysis")
    if not isinstance(papers, list) or not papers:
        return jsonify(error="Select or collect papers before exporting CSV."), 400
    buffer = build_csv_export(papers, analysis=analysis)
    record_activity("export_report", f"Exported CSV ({len(papers)} papers)")
    return send_file(
        buffer,
        mimetype="text/csv; charset=utf-8",
        as_attachment=True,
        download_name="recochat-literature-review.csv",
    )


@app.post("/api/report/section")
def report_section_pdf():
    body = request.get_json(silent=True) or {}
    section = str(body.get("section") or "dashboard").strip().lower()
    query = body.get("query") or "Recochat"
    data = body.get("data") or {}
    buffer, report_id = build_section_pdf(section=section, query=query, data=data)
    response = send_file(
        buffer,
        mimetype="application/pdf",
        as_attachment=True,
        download_name=f"recochat-{section}-{report_id}.pdf",
    )
    response.headers["X-Report-ID"] = report_id
    return response


@contextmanager
def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db():
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                name TEXT DEFAULT '',
                email TEXT DEFAULT '',
                password_hash TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "name" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN name TEXT DEFAULT ''")
        if "email" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT ''")
        if "sync_version" not in cols:
            conn.execute("ALTER TABLE users ADD COLUMN sync_version INTEGER DEFAULT 0")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                kind TEXT NOT NULL,
                payload TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id)
            )
            """
        )
        hist_cols = {row["name"] for row in conn.execute("PRAGMA table_info(history)").fetchall()}
        if "updated_at" not in hist_cols:
            conn.execute("ALTER TABLE history ADD COLUMN updated_at TEXT DEFAULT ''")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS activity_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                actor TEXT DEFAULT '',
                action TEXT NOT NULL,
                details TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id)
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS feedback_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER,
                sender_name TEXT DEFAULT '',
                sender_email TEXT DEFAULT '',
                message TEXT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY(user_id) REFERENCES users(id)
            )
            """
        )
        seed_admin_user(conn)


def log_activity(conn, user_id, actor, action, details=""):
    conn.execute(
        "INSERT INTO activity_logs (user_id, actor, action, details) VALUES (?, ?, ?, ?)",
        (
            user_id,
            str(actor or "Guest")[:120],
            str(action or "event")[:60],
            str(details or "")[:240],
        ),
    )


def record_activity(action, details="", user=None):
    try:
        u = user if user is not None else current_user()
        if u and (u.get("is_admin") or is_admin_user(u.get("username"), u.get("email"))):
            return
        user_id = u["id"] if u else None
        actor = (u.get("name") or u.get("username") or u.get("email") or "User") if u else "Guest"
        with get_db() as conn:
            log_activity(conn, user_id, actor, action, details)
    except Exception:
        pass


def bump_user_sync(conn, user_id):
    conn.execute(
        "UPDATE users SET sync_version = COALESCE(sync_version, 0) + 1 WHERE id = ?",
        (user_id,),
    )
    row = conn.execute(
        "SELECT COALESCE(sync_version, 0) AS sync_version FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    return int(row["sync_version"]) if row else 0


ADMIN_USERNAME = os.getenv("RECOCHAT_ADMIN_USERNAME", "admin")
ADMIN_EMAIL = os.getenv("RECOCHAT_ADMIN_EMAIL", "adminloki@gmail.com")
ADMIN_PASSWORD = os.getenv("RECOCHAT_ADMIN_PASSWORD", "admin123")


def is_admin_user(username, email):
    return (
        (email or "").strip().lower() == ADMIN_EMAIL.strip().lower()
        or (username or "").strip().lower() == ADMIN_USERNAME.strip().lower()
    )


def seed_admin_user(conn):
    pw_hash = generate_password_hash(ADMIN_PASSWORD)
    row = conn.execute(
        "SELECT id FROM users WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)",
        (ADMIN_EMAIL, ADMIN_USERNAME),
    ).fetchone()
    if row:
        conn.execute(
            "UPDATE users SET username = ?, name = ?, email = ?, password_hash = ? WHERE id = ?",
            (ADMIN_USERNAME, ADMIN_USERNAME, ADMIN_EMAIL, pw_hash, row["id"]),
        )
    else:
        conn.execute(
            "INSERT INTO users (username, name, email, password_hash) VALUES (?, ?, ?, ?)",
            (ADMIN_USERNAME, ADMIN_USERNAME, ADMIN_EMAIL, pw_hash),
        )


def get_user_sync_version(conn, user_id):
    row = conn.execute(
        "SELECT COALESCE(sync_version, 0) AS sync_version FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()
    return int(row["sync_version"]) if row else 0


def current_user():
    user_id = session.get("user_id")
    if not user_id:
        return None
    session.permanent = True
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, name, email FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    if not row:
        return None
    return {
        "id": row["id"],
        "username": row["username"],
        "name": row["name"] or row["username"],
        "email": row["email"] or "",
        "is_admin": is_admin_user(row["username"], row["email"]),
    }


@app.get("/api/auth/me")
def auth_me():
    return jsonify(user=current_user())


@app.post("/api/auth/register")
def auth_register():
    body = request.get_json(silent=True) or {}
    name = str(body.get("name") or "").strip()
    email = str(body.get("email") or "").strip()
    username = str(body.get("username") or email or name or "").strip()
    password = str(body.get("password") or "")
    if len(username) < 2 or len(username) > 80:
        return jsonify(error="Username or email must be between 2 and 80 characters."), 400
    if len(password) < 4:
        return jsonify(error="Password must be at least 4 characters."), 400
    display_name = name or username.split("@")[0]
    password_hash = generate_password_hash(password)
    try:
        with get_db() as conn:
            cursor = conn.execute(
                "INSERT INTO users (username, name, email, password_hash) VALUES (?, ?, ?, ?)",
                (username, display_name, email, password_hash),
            )
            user_id = cursor.lastrowid
            log_activity(conn, user_id, display_name, "register", f"Registered ({email or username})")
    except sqlite3.IntegrityError:
        return jsonify(error="That account is already registered."), 409
    session.permanent = True
    session["user_id"] = user_id
    return jsonify(
        user={
            "id": user_id,
            "username": username,
            "name": display_name,
            "email": email,
            "is_admin": is_admin_user(username, email),
        }
    ), 201


@app.post("/api/auth/login")
def auth_login():
    body = request.get_json(silent=True) or {}
    identifier = str(body.get("username") or body.get("email") or "").strip()
    password = str(body.get("password") or "")
    if not identifier or not password:
        return jsonify(error="Email/username and password are required."), 400
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, name, email, password_hash FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?)",
            (identifier, identifier),
        ).fetchone()
    if not row or not check_password_hash(row["password_hash"], password):
        return jsonify(error="Invalid email/username or password."), 401
    session.permanent = True
    session["user_id"] = row["id"]
    is_admin = is_admin_user(row["username"], row["email"])
    if not is_admin:
        with get_db() as conn:
            log_activity(conn, row["id"], row["name"] or row["username"], "login", f"Signed in ({row['email'] or row['username']})")
    return jsonify(
        user={
            "id": row["id"],
            "username": row["username"],
            "name": row["name"] or row["username"],
            "email": row["email"] or "",
            "is_admin": is_admin,
        }
    )


@app.get("/api/admin/overview")
def admin_overview():
    user = current_user()
    if not user or not user.get("is_admin"):
        return jsonify(error="Admin access required."), 403
    filter_user_raw = request.args.get("user_id")
    filter_user_id = None
    if filter_user_raw:
        try:
            filter_user_id = int(filter_user_raw)
        except ValueError:
            filter_user_id = None

    admin_filter_params = (ADMIN_EMAIL, ADMIN_USERNAME)
    non_admin_user_where = "LOWER(COALESCE(u.email, '')) != LOWER(?) AND LOWER(COALESCE(u.username, '')) != LOWER(?)"
    non_admin_activity_where = (
        "(a.user_id IS NULL OR a.user_id NOT IN ("
        "SELECT id FROM users WHERE LOWER(COALESCE(email, '')) = LOWER(?) OR LOWER(COALESCE(username, '')) = LOWER(?)"
        "))"
    )

    with get_db() as conn:
        user_count = conn.execute(
            f"SELECT COUNT(*) FROM users u WHERE {non_admin_user_where}",
            admin_filter_params,
        ).fetchone()[0]
        history_count = conn.execute(
            f"SELECT COUNT(*) FROM history h JOIN users u ON u.id = h.user_id WHERE {non_admin_user_where}",
            admin_filter_params,
        ).fetchone()[0]
        activity_count = conn.execute(
            f"SELECT COUNT(*) FROM activity_logs a WHERE {non_admin_activity_where}",
            admin_filter_params,
        ).fetchone()[0]
        feedback_count = conn.execute("SELECT COUNT(*) FROM feedback_messages").fetchone()[0]
        users = conn.execute(
            f"""
            SELECT u.id, u.username, u.name, u.email, u.created_at,
                   COUNT(h.id) AS chat_count
            FROM users u
            LEFT JOIN history h ON h.user_id = u.id
            WHERE {non_admin_user_where}
            GROUP BY u.id
            ORDER BY u.id DESC
            LIMIT 50
            """,
            admin_filter_params,
        ).fetchall()
        if filter_user_id is not None:
            activities = conn.execute(
                f"""
                SELECT a.id, a.user_id, a.actor, a.action, a.details, a.created_at
                FROM activity_logs a
                WHERE a.user_id = ? AND {non_admin_activity_where}
                ORDER BY a.id DESC
                LIMIT 60
                """,
                (filter_user_id, *admin_filter_params),
            ).fetchall()
        else:
            activities = conn.execute(
                f"""
                SELECT a.id, a.user_id, a.actor, a.action, a.details, a.created_at
                FROM activity_logs a
                WHERE {non_admin_activity_where}
                ORDER BY a.id DESC
                LIMIT 60
                """,
                admin_filter_params,
            ).fetchall()
        feedback = conn.execute(
            """
            SELECT id, user_id, sender_name, sender_email, message, created_at
            FROM feedback_messages
            ORDER BY id DESC
            LIMIT 50
            """
        ).fetchall()
    return jsonify(
        ok=True,
        stats={
            "users": user_count,
            "chats": history_count,
            "activities": activity_count,
            "feedback": feedback_count,
            "database": os.path.basename(DB_PATH),
        },
        users=[dict(row) for row in users],
        activities=[dict(row) for row in activities],
        feedback=[dict(row) for row in feedback],
        filter_user_id=filter_user_id,
    )


@app.post("/api/feedback")
def submit_feedback():
    body = request.get_json(silent=True) or {}
    message = str(body.get("message") or "").strip()
    if not message:
        return jsonify(error="Enter a feedback message."), 400
    message = message[:1000]
    user = current_user()
    user_id = user["id"] if user else None
    sender_name = (user.get("name") or user.get("username") or "User") if user else "Guest"
    sender_email = (user.get("email") or "") if user else ""
    with get_db() as conn:
        cursor = conn.execute(
            "INSERT INTO feedback_messages (user_id, sender_name, sender_email, message) VALUES (?, ?, ?, ?)",
            (user_id, sender_name, sender_email, message),
        )
        feedback_id = cursor.lastrowid
        log_activity(conn, user_id, sender_name, "feedback", message[:120])
    return jsonify(ok=True, id=feedback_id), 201


@app.post("/api/auth/logout")
def auth_logout():
    u = current_user()
    if u:
        record_activity("logout", "Signed out", user=u)
    session.pop("user_id", None)
    return jsonify(ok=True)


@app.get("/api/history")
def list_history():
    user = current_user()
    if not user:
        return jsonify(error="Sign in to view saved history."), 401
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, title, kind, created_at, COALESCE(updated_at, created_at) AS updated_at FROM history WHERE user_id = ? ORDER BY id DESC LIMIT 50",
            (user["id"],),
        ).fetchall()
        sync_version = get_user_sync_version(conn, user["id"])
    return jsonify(items=[dict(row) for row in rows], sync_version=sync_version)


@app.post("/api/history")
def save_history():
    user = current_user()
    if not user:
        return jsonify(error="Sign in to save history."), 401
    body = request.get_json(silent=True) or {}
    title = str(body.get("title") or "Untitled session").strip()[:120]
    kind = str(body.get("kind") or "chat").strip()
    payload = body.get("payload")
    if payload is None:
        return jsonify(error="History payload is required."), 400
    with get_db() as conn:
        cursor = conn.execute(
            "INSERT INTO history (user_id, title, kind, payload, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)",
            (user["id"], title, kind, json.dumps(payload)),
        )
        item_id = cursor.lastrowid
        log_activity(conn, user["id"], user["name"], "create_chat", f"Created chat: {title}")
        sync_version = bump_user_sync(conn, user["id"])
    return jsonify(
        item={"id": item_id, "title": title, "kind": kind},
        sync_version=sync_version,
    ), 201


@app.get("/api/history/<int:item_id>")
def get_history_item(item_id):
    user = current_user()
    if not user:
        return jsonify(error="Sign in to view saved history."), 401
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, title, kind, payload, created_at, COALESCE(updated_at, created_at) AS updated_at FROM history WHERE id = ? AND user_id = ?",
            (item_id, user["id"]),
        ).fetchone()
    if not row:
        return jsonify(error="History item not found."), 404
    return jsonify(
        id=row["id"],
        title=row["title"],
        kind=row["kind"],
        payload=json.loads(row["payload"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@app.patch("/api/history/<int:item_id>")
def rename_history_item(item_id):
    user = current_user()
    if not user:
        return jsonify(error="Sign in to manage history."), 401
    body = request.get_json(silent=True) or {}
    has_title = "title" in body
    has_payload = "payload" in body and body.get("payload") is not None
    if not has_title and not has_payload:
        return jsonify(error="Nothing to update."), 400

    updates = []
    params = []
    title = None
    if has_title:
        title = str(body.get("title") or "").strip()[:120]
        if not title:
            return jsonify(error="Title cannot be empty."), 400
        updates.append("title = ?")
        params.append(title)
    if has_payload:
        updates.append("payload = ?")
        params.append(json.dumps(body.get("payload")))
    updates.append("updated_at = CURRENT_TIMESTAMP")
    params.extend([item_id, user["id"]])

    with get_db() as conn:
        cursor = conn.execute(
            f"UPDATE history SET {', '.join(updates)} WHERE id = ? AND user_id = ?",
            params,
        )
        if cursor.rowcount == 0:
            return jsonify(error="History item not found."), 404
        action_name = "rename_chat" if has_title and not has_payload else "update_chat"
        detail_text = f"Renamed chat #{item_id} to '{title}'" if action_name == "rename_chat" else f"Updated chat #{item_id}"
        log_activity(conn, user["id"], user["name"], action_name, detail_text)
        sync_version = bump_user_sync(conn, user["id"])
    return jsonify(ok=True, title=title, sync_version=sync_version)


@app.delete("/api/history/<int:item_id>")
def delete_history_item(item_id):
    user = current_user()
    if not user:
        return jsonify(error="Sign in to manage history."), 401
    with get_db() as conn:
        conn.execute("DELETE FROM history WHERE id = ? AND user_id = ?", (item_id, user["id"]))
        log_activity(conn, user["id"], user["name"], "delete_chat", f"Deleted chat #{item_id}")
        sync_version = bump_user_sync(conn, user["id"])
    return jsonify(ok=True, sync_version=sync_version)


@app.get("/api/sync")
def sync_state():
    user = current_user()
    if not user:
        return jsonify(error="Sign in to sync."), 401
    since_raw = request.args.get("since")
    try:
        since = int(since_raw) if since_raw is not None and since_raw != "" else -1
    except ValueError:
        since = -1
    active_raw = request.args.get("active_id")
    active_id = None
    if active_raw:
        try:
            active_id = int(active_raw)
        except ValueError:
            active_id = None

    with get_db() as conn:
        version = get_user_sync_version(conn, user["id"])
        if since == version:
            return jsonify(changed=False, version=version)
        rows = conn.execute(
            "SELECT id, title, kind, created_at, COALESCE(updated_at, created_at) AS updated_at FROM history WHERE user_id = ? ORDER BY id DESC LIMIT 50",
            (user["id"],),
        ).fetchall()
        active_item = None
        if active_id is not None:
            active_row = conn.execute(
                "SELECT id, title, kind, payload, created_at, COALESCE(updated_at, created_at) AS updated_at FROM history WHERE id = ? AND user_id = ?",
                (active_id, user["id"]),
            ).fetchone()
            if active_row:
                active_item = {
                    "id": active_row["id"],
                    "title": active_row["title"],
                    "kind": active_row["kind"],
                    "payload": json.loads(active_row["payload"]),
                    "created_at": active_row["created_at"],
                    "updated_at": active_row["updated_at"],
                }
    return jsonify(
        changed=True,
        version=version,
        items=[dict(row) for row in rows],
        active_item=active_item,
    )


@app.post("/api/settings/test-gemini")
def test_gemini_key():
    body = request.get_json(silent=True) or {}
    api_key = str(body.get("apiKey") or os.getenv("GEMINI_API_KEY", "")).strip()
    if not api_key:
        return jsonify(ok=False, error="Enter a Gemini API key to test."), 400
    model = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    try:
        resp = requests.post(
            GEMINI_URL.format(model=model),
            params={"key": api_key},
            json={"contents": [{"parts": [{"text": "Reply with OK"}]}]},
            timeout=12,
        )
        if resp.status_code == 200:
            return jsonify(ok=True, message=f"Gemini API key verified ({model}).")
        data = resp.json() if resp.headers.get("content-type", "").startswith("application/json") else {}
        err_msg = data.get("error", {}).get("message") or f"HTTP {resp.status_code}"
        return jsonify(ok=False, error=err_msg), 400
    except requests.RequestException as exc:
        return jsonify(ok=False, error=str(exc)), 502


init_db()

if __name__ == "__main__":
    app.run(host="127.0.0.1", port=int(os.getenv("PORT", "5000")), debug=False)
