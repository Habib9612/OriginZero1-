"""Pure HTML extraction engines for OriginZero Python service.

Security invariant: This module NEVER performs outbound HTTP or DNS requests.
All raw HTML must be fetched, SSRF-validated, DNS-pinned, redirect-checked,
and byte-capped by the Node.js LITE/LIVE layer before submission.
"""

import importlib.util
import time
from typing import Any, Dict, List

try:
    import trafilatura
except ImportError:  # pragma: no cover - guarded by runtime detection
    trafilatura = None  # type: ignore[assignment]

try:
    from bs4 import BeautifulSoup
except ImportError:  # pragma: no cover
    BeautifulSoup = None  # type: ignore[assignment]


class UnsupportedEngineError(ValueError):
    """Raised when the caller requests an engine that is not installed or supported."""


def get_available_engines() -> List[str]:
    """Return only genuinely installed, implemented extraction engines."""
    engines: List[str] = []
    if trafilatura is not None or importlib.util.find_spec("trafilatura") is not None:
        engines.append("trafilatura")
    return engines


def count_words(text: str) -> int:
    if not text or not text.strip():
        return 0
    return len(text.strip().split())


def evaluate_quality(markdown: str, word_count: int) -> Dict[str, Any]:
    if word_count == 0:
        return {"score": 0, "sufficient": False, "reason": "Empty extracted text"}
    if word_count < 30:
        return {"score": 25, "sufficient": False, "reason": f"Low word count ({word_count} words)"}
    score = min(100, 50 + min(40, word_count // 10))
    return {"score": score, "sufficient": score >= 50, "reason": f"Extracted {word_count} words"}


def _fallback_title(html: str) -> str:
    if BeautifulSoup is None or not html:
        return ""
    try:
        soup = BeautifulSoup(html, "html.parser")
        if soup.title and soup.title.string:
            return soup.title.string.strip()
        h1 = soup.find("h1")
        if h1:
            return h1.get_text(" ", strip=True)
    except Exception:
        return ""
    return ""


def extract_with_trafilatura(html: str, url: str) -> Dict[str, Any]:
    if trafilatura is None:
        raise UnsupportedEngineError("trafilatura is not installed in this Python environment.")

    start = time.perf_counter()
    if not html or not html.strip():
        duration_ms = max(1, int((time.perf_counter() - start) * 1000))
        return {
            "status": "error",
            "engine": "trafilatura",
            "url": url,
            "title": "",
            "content": "",
            "format": "markdown",
            "metadata": {
                "error": "empty_html",
                "word_count": 0,
                "quality_score": 0,
            },
            "latency_ms": duration_ms,
        }

    try:
        extracted_text = trafilatura.extract(
            html,
            include_comments=False,
            include_tables=True,
            include_formatting=True,
            deduplicate=True,
            output_format="markdown",
            url=url,
        )
    except Exception:
        extracted_text = None

    try:
        metadata_raw = trafilatura.extract_metadata(html, default_url=url)
    except Exception:
        metadata_raw = None

    duration_ms = max(1, int((time.perf_counter() - start) * 1000))

    title = (
        metadata_raw.title.strip()
        if metadata_raw and metadata_raw.title and metadata_raw.title.strip()
        else _fallback_title(html)
    )
    content = (extracted_text or "").strip()
    word_count = count_words(content)
    quality = evaluate_quality(content, word_count)

    if word_count == 0:
        return {
            "status": "error",
            "engine": "trafilatura",
            "url": url,
            "title": title,
            "content": "",
            "format": "markdown",
            "metadata": {
                "error": "no_extractable_content",
                "description": metadata_raw.description if metadata_raw else None,
                "author": metadata_raw.author if metadata_raw else None,
                "date": metadata_raw.date if metadata_raw else None,
                "language": getattr(metadata_raw, "language", None) if metadata_raw else None,
                "canonical_url": metadata_raw.url if metadata_raw and metadata_raw.url else url,
                "word_count": 0,
                "quality_score": 0,
            },
            "latency_ms": duration_ms,
        }

    return {
        "status": "success",
        "engine": "trafilatura",
        "url": url,
        "title": title or "Untitled Document",
        "content": content,
        "format": "markdown",
        "metadata": {
            "description": metadata_raw.description if metadata_raw else None,
            "author": metadata_raw.author if metadata_raw else None,
            "date": metadata_raw.date if metadata_raw else None,
            "sitename": metadata_raw.sitename if metadata_raw else None,
            "language": getattr(metadata_raw, "language", None) if metadata_raw else None,
            "canonical_url": metadata_raw.url if metadata_raw and metadata_raw.url else url,
            "word_count": word_count,
            "quality_score": quality["score"],
        },
        "latency_ms": duration_ms,
    }


def extract_from_html(
    html: str,
    url: str,
    engine_pref: str = "auto",
) -> Dict[str, Any]:
    """Run offline extraction over pre-fetched HTML. Never touches the network."""
    pref = (engine_pref or "auto").strip().lower()
    available = get_available_engines()

    if pref in ("auto", "trafilatura"):
        if "trafilatura" not in available:
            raise UnsupportedEngineError("No supported extraction engines are installed.")
        return extract_with_trafilatura(html, url)

    raise UnsupportedEngineError(
        f"Engine '{pref}' is not enabled or installed. Available engines: {', '.join(available) or 'none'}."
    )
