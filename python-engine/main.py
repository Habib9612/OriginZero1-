from typing import Any, Dict, List, Literal, Optional
from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from extractors import UnsupportedEngineError, extract_from_html, get_available_engines
from synthesizer import SUPPORTED_MODES, is_distilabel_installed, synthesize_dataset
from trainer import get_manager, get_training_capabilities, infer_with_adapter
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
    version="2.6.0",
    description="Zero-egress pure HTML extraction and optional local LoRA fine-tuning microservice for OriginZero Core v2.",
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


class SeedRecord(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=4000)
    completion: str = Field(..., min_length=1, max_length=8000)
    context: Optional[str] = Field(None, max_length=8000)


class SynthesizeDatasetRequest(BaseModel):
    mode: Literal["instruction_augmentation", "hard_negative_mining", "claim_backed_qa"] = Field(
        "instruction_augmentation"
    )
    count: int = Field(10, ge=1, le=200)
    dataset_name: Optional[str] = Field(None, max_length=200)
    seeds: List[SeedRecord] = Field(default_factory=list, max_length=100)
    eval_run_id: Optional[str] = Field(None, max_length=120)
    injected_completions: Optional[List[str]] = Field(None, max_length=200)


class TrainLoraRequest(BaseModel):
    job_id: str = Field(..., min_length=4, max_length=80)
    dataset_jsonl: str = Field(..., min_length=1)
    base_model: str = Field(..., min_length=1, max_length=256)
    method: Literal["lora"] = Field("lora")
    hyperparams: Dict[str, Any] = Field(default_factory=dict)


class InferLoraRequest(BaseModel):
    job_id: str = Field(..., min_length=4, max_length=80)
    prompt: str = Field(..., min_length=1, max_length=16000)
    max_new_tokens: int = Field(256, ge=1, le=1024)
    temperature: float = Field(0.2, ge=0.0, le=2.0)


@app.get("/health")
def health_check() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "originzero-python-engine",
        "mode": "pure_html_extraction",
        "egress_enabled": False,
        "engines": get_available_engines(),
        "synthesizer_modes": SUPPORTED_MODES,
        "distilabel_installed": is_distilabel_installed(),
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


@app.post("/v1/synthesize-dataset", dependencies=[Depends(verify_internal_token)])
def synthesize_dataset_endpoint(payload: SynthesizeDatasetRequest) -> Dict[str, Any]:
    """Generate synthetic training record candidates strictly zero-egress."""
    try:
        return synthesize_dataset(
            mode=payload.mode,
            count=payload.count,
            seeds=[s.model_dump() for s in payload.seeds],
            dataset_name=payload.dataset_name,
            injected_completions=payload.injected_completions,
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Synthetic generation failed: {type(exc).__name__}",
        ) from exc


@app.get("/train/capabilities", dependencies=[Depends(verify_internal_token)])
def training_capabilities_endpoint() -> Dict[str, Any]:
    """Honestly report GPU presence, VRAM, installed ML deps, and feasible model size."""
    return get_training_capabilities()


@app.post("/train", dependencies=[Depends(verify_internal_token)])
def start_training_endpoint(payload: TrainLoraRequest) -> Dict[str, Any]:
    """Queue a local LoRA fine-tuning job (one active job at a time per sidecar)."""
    try:
        return get_manager().submit(
            job_id=payload.job_id,
            dataset_jsonl=payload.dataset_jsonl,
            base_model=payload.base_model,
            method=payload.method,
            hyperparams=payload.hyperparams,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc


@app.get("/train/{job_id}", dependencies=[Depends(verify_internal_token)])
def get_training_status_endpoint(job_id: str) -> Dict[str, Any]:
    status_data = get_manager().get_status(job_id)
    if status_data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training job not found.")
    return status_data


@app.post("/train/{job_id}/cancel", dependencies=[Depends(verify_internal_token)])
def cancel_training_endpoint(job_id: str) -> Dict[str, Any]:
    try:
        status_data = get_manager().cancel(job_id)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    if status_data is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Training job not found.")
    return status_data


@app.post("/infer", dependencies=[Depends(verify_internal_token)])
def infer_adapter_endpoint(payload: InferLoraRequest) -> Dict[str, Any]:
    try:
        return infer_with_adapter(
            job_id=payload.job_id,
            prompt=payload.prompt,
            max_new_tokens=payload.max_new_tokens,
            temperature=payload.temperature,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
