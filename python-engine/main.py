from typing import Any, Dict, Literal
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from extractors import UnsupportedEngineError, extract_from_html, get_available_engines
from security import (
    allow_loopback_metadata_urls,
    get_max_html_bytes,
    validate_and_sanitize_url,
    validate_html_payload,
    verify_internal_token,
)

JSON_ENVELOPE_SLACK_BYTES = 64 * 1024

app = FastAPI(
    title="OriginZero Python Extraction Engine",
    version="2.5.0",
    description="Zero-egress pure HTML extraction microservice for OriginZero Core v2.",
)


@app.middleware("http")
async def enforce_request_body_limit(request: Request, call_next):
    max_body = get_max_html_bytes() + JSON_ENVELOPE_SLACK_BYTES
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > max_body:
                return JSONResponse(
                    status_code=getattr(status, "HTTP_413_CONTENT_TOO_LARGE", 413),
                    content={"detail": f"Request body exceeds maximum allowed size ({max_body} bytes)."},
                )
        except ValueError:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"detail": "Invalid Content-Length header."},
            )
    return await call_next(request)


class ExtractHtmlRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048, description="Base URL of pre-fetched HTML document")
    html: str = Field(..., description="Already-fetched, size-limited HTML string from Node.js LITE/LIVE")
    engine: str = Field("auto", description="Selection: auto, trafilatura")
    output_format: Literal["markdown", "json"] = Field("markdown", description="Output format")


class LegacyExtractUrlRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048)
    engine: str = Field("auto")
    output_format: str = Field("markdown")


@app.get("/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "originzero-python-engine",
        "mode": "pure_html_extraction",
        "egress_enabled": False,
        "engines": get_available_engines(),
        "max_html_bytes": get_max_html_bytes(),
    }


@app.post("/v1/extract-html", dependencies=[Depends(verify_internal_token)])
def extract_html_endpoint(payload: ExtractHtmlRequest) -> Dict[str, Any]:
    safe_url = validate_and_sanitize_url(
        payload.url,
        allow_loopback=allow_loopback_metadata_urls(),
    )
    validate_html_payload(payload.html)

    try:
        return extract_from_html(
            html=payload.html,
            url=safe_url,
            engine_pref=payload.engine,
        )
    except UnsupportedEngineError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"HTML extraction failed: {type(exc).__name__}",
        ) from exc


@app.post("/v1/extract", dependencies=[Depends(verify_internal_token)])
def deprecated_extract_url_endpoint(_payload: LegacyExtractUrlRequest) -> Dict[str, Any]:
    """Explicitly reject direct URL fetching; Node.js LITE is the sole HTTP egress path."""
    raise HTTPException(
        status_code=status.HTTP_410_GONE,
        detail=(
            "Direct URL fetching is disabled in originzero-python-engine. "
            "Node.js LITE is the sole controlled HTTP egress path; "
            "submit already-fetched HTML to POST /v1/extract-html."
        ),
    )
