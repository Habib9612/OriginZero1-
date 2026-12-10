import time
from typing import Any, Dict, List
import trafilatura
from bs4 import BeautifulSoup


class UnsupportedEngineError(ValueError):
    pass


def get_available_engines() -> List[str]:
    return ["trafilatura"]


def count_words(text: str) -> int:
    if not text:
        return 0
    return len(text.strip().split())


def evaluate_quality(word_count: int, http_status: int = 200) -> Dict[str, Any]:
    if http_status >= 400:
        return {"score": 10, "sufficient": False, "reason": f"HTTP status {http_status}"}
    if word_count == 0:
        return {"score": 0, "sufficient": False, "reason": "Empty HTML response"}
    if word_count < 30:
        return {"score": 25, "sufficient": False, "reason": f"Low word count ({word_count} words)"}
    score = min(100, 50 + min(40, word_count // 10))
    return {
        "score": score,
        "sufficient": score >= 50,
        "reason": f"Extracted {word_count} words successfully",
    }


def extract_with_trafilatura(html: str, url: str) -> Dict[str, Any]:
    start = time.perf_counter()
    if not html or not html.strip():
        duration_ms = max(1, int((time.perf_counter() - start) * 1000))
        return {
            "status": "error",
            "engine": "trafilatura",
            "url": url,
            "title": "Empty Response",
            "content": "",
            "format": "markdown",
            "metadata": {
                "author": None,
                "date": None,
                "word_count": 0,
                "quality_score": 0,
                "empty_response": True,
            },
            "latency_ms": duration_ms,
        }

    extracted_text = trafilatura.extract(
        html,
        include_comments=False,
        include_tables=True,
        output_format="markdown",
        url=url,
    )
    metadata_raw = trafilatura.extract_metadata(html, default_url=url)
    duration_ms = max(1, int((time.perf_counter() - start) * 1000))

    soup = BeautifulSoup(html, "html.parser")
    soup_title = soup.title.string.strip() if soup.title and soup.title.string else ""
    title = (
        metadata_raw.title.strip()
        if metadata_raw and metadata_raw.title
        else (soup_title or "Extracted Article")
    )

    content = (extracted_text or "").strip()
    if not content:
        for hidden in soup(["script", "style", "noscript"]):
            hidden.extract()
        content = soup.get_text(separator=" ", strip=True)[:5000].strip()

    word_count = count_words(content)
    quality = evaluate_quality(word_count, 200)

    return {
        "status": "success" if word_count > 0 else "error",
        "engine": "trafilatura",
        "url": url,
        "title": title if word_count > 0 else "Empty Response",
        "content": content,
        "format": "markdown",
        "metadata": {
            "author": metadata_raw.author if metadata_raw else None,
            "date": metadata_raw.date if metadata_raw else None,
            "word_count": word_count,
            "quality_score": quality["score"],
            **({"empty_response": True} if word_count == 0 else {}),
        },
        "latency_ms": duration_ms,
    }


def extract_from_html(html: str, url: str, engine_pref: str = "auto") -> Dict[str, Any]:
    pref = (engine_pref or "auto").strip().lower()
    if pref not in ("auto", "trafilatura"):
        raise UnsupportedEngineError(
            f"Unsupported extraction engine '{engine_pref}'. Available engines: trafilatura."
        )
    return extract_with_trafilatura(html=html, url=url)
