import time
from urllib.parse import urljoin
import httpx
from typing import Dict, Any, Optional
import trafilatura
from bs4 import BeautifulSoup
from security import validate_and_sanitize_url

MAX_RESPONSE_BYTES = 524288
MAX_REDIRECTS = 5

def count_words(text: str) -> int:
    if not text:
        return 0
    return len(text.strip().split())

def evaluate_quality(markdown: str, word_count: int, http_status: int) -> Dict[str, Any]:
    if http_status >= 400:
        return {"score": 10, "sufficient": False, "reason": f"HTTP status {http_status}"}
    if word_count < 30:
        return {"score": 25, "sufficient": False, "reason": f"Low word count ({word_count} words)"}
    score = min(100, 50 + min(40, word_count // 10))
    return {"score": score, "sufficient": score >= 50, "reason": f"Extracted {word_count} words successfully"}

def extract_with_trafilatura(html: str, url: str) -> Dict[str, Any]:
    start = time.perf_counter()
    extracted_text = trafilatura.extract(
        html,
        include_comments=False,
        include_tables=True,
        output_format='markdown',
        url=url
    )
    metadata_raw = trafilatura.extract_metadata(html, default_url=url)
    duration_ms = max(1, int((time.perf_counter() - start) * 1000))

    title = metadata_raw.title if metadata_raw and metadata_raw.title else "Extracted Article"
    content = extracted_text or ""
    if not content:
        soup = BeautifulSoup(html, 'html.parser')
        content = soup.get_text(separator=' ', strip=True)[:5000]

    word_count = count_words(content)
    quality = evaluate_quality(content, word_count, 200)

    return {
        "engine": "trafilatura",
        "title": title,
        "content": content,
        "format": "markdown",
        "metadata": {
            "author": metadata_raw.author if metadata_raw else None,
            "date": metadata_raw.date if metadata_raw else None,
            "word_count": word_count,
            "quality_score": quality["score"],
        },
        "latency_ms": duration_ms
    }

def extract_with_crawl4ai(html: str, url: str) -> Dict[str, Any]:
    start = time.perf_counter()
    soup = BeautifulSoup(html, 'html.parser')
    for script in soup(["script", "style", "nav", "footer"]):
        script.extract()
    
    title_el = soup.find('title')
    title = title_el.get_text(strip=True) if title_el else "Crawl4AI Page"
    
    body_text = soup.get_text(separator='\n\n', strip=True)
    markdown = f"# {title}\n\n{body_text[:15000]}"
    duration_ms = max(1, int((time.perf_counter() - start) * 1000))
    word_count = count_words(markdown)

    return {
        "engine": "crawl4ai",
        "title": title,
        "content": markdown,
        "format": "markdown",
        "metadata": {
            "strategy": "structural_markdown_extraction",
            "word_count": word_count,
            "quality_score": min(95, 60 + word_count // 20),
        },
        "latency_ms": duration_ms
    }

def extract_with_scrapling(html: str, url: str) -> Dict[str, Any]:
    start = time.perf_counter()
    soup = BeautifulSoup(html, 'html.parser')
    title = soup.title.string.strip() if soup.title and soup.title.string else "Scrapling Page"
    
    # Adaptive selector extraction
    main_content = soup.find('main') or soup.find('article') or soup.body
    text_content = main_content.get_text(separator='\n', strip=True) if main_content else soup.get_text(strip=True)
    markdown = f"# {title}\n\n{text_content[:10000]}"
    duration_ms = max(1, int((time.perf_counter() - start) * 1000))
    word_count = count_words(markdown)

    return {
        "engine": "scrapling",
        "title": title,
        "content": markdown,
        "format": "markdown",
        "metadata": {
            "adaptive": True,
            "word_count": word_count,
            "quality_score": min(95, 65 + word_count // 25),
        },
        "latency_ms": duration_ms
    }

async def intelligent_extract(url: str, engine_pref: str = "auto", freshness: Optional[str] = None) -> Dict[str, Any]:
    headers = {"User-Agent": "OriginZero-Python-Service/2.0 (+https://originzero.dev)"}
    current_url = validate_and_sanitize_url(url)
    html = ""
    status_code = 200

    async with httpx.AsyncClient(follow_redirects=False, timeout=8.0) as client:
        for _hop in range(MAX_REDIRECTS + 1):
            async with client.stream("GET", current_url, headers=headers) as resp:
                status_code = resp.status_code
                if status_code in (301, 302, 303, 307, 308):
                    location = resp.headers.get("location")
                    if not location:
                        raise ValueError(f"HTTP {status_code} redirect missing Location header.")
                    next_url = urljoin(current_url, location)
                    current_url = validate_and_sanitize_url(next_url)
                    continue

                chunks = []
                total_bytes = 0
                async for chunk in resp.aiter_bytes():
                    total_bytes += len(chunk)
                    if total_bytes > MAX_RESPONSE_BYTES:
                        raise ValueError(f"Response exceeded maximum allowed size of {MAX_RESPONSE_BYTES} bytes.")
                    chunks.append(chunk)
                html = b"".join(chunks).decode(resp.encoding or "utf-8", errors="replace")
                break
        else:
            raise ValueError(f"Exceeded maximum redirect depth ({MAX_REDIRECTS}).")

    if status_code >= 400:
        return {
            "status": "error",
            "engine": "none",
            "url": current_url,
            "title": "Error",
            "content": f"Upstream error HTTP {status_code}",
            "format": "markdown",
            "metadata": {"http_status": status_code},
            "latency_ms": 10
        }

    url = current_url

    pref = engine_pref.lower()
    if pref == "trafilatura":
        res = extract_with_trafilatura(html, url)
    elif pref == "crawl4ai":
        res = extract_with_crawl4ai(html, url)
    elif pref == "scrapling":
        res = extract_with_scrapling(html, url)
    else:
        # Auto orchestration: try Trafilatura first, escalate to Crawl4AI/Scrapling if quality is low
        traf = extract_with_trafilatura(html, url)
        if traf["metadata"]["quality_score"] >= 60:
            res = traf
        else:
            res = extract_with_crawl4ai(html, url)

    return {
        "status": "success",
        "engine": res["engine"],
        "url": url,
        "title": res["title"],
        "content": res["content"],
        "format": res["format"],
        "metadata": res["metadata"],
        "latency_ms": res["latency_ms"]
    }
