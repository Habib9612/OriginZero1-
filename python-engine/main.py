from fastapi import FastAPI, Depends, HTTPException, status
from pydantic import BaseModel, Field
from typing import Optional, Dict, Any
from security import validate_and_sanitize_url, verify_internal_token
from extractors import intelligent_extract

app = FastAPI(
    title="OriginZero Python Retrieval Engine",
    version="2.0.0",
    description="Modular Python retrieval microservice for Trafilatura, Crawl4AI, and Scrapling."
)

class ExtractRequest(BaseModel):
    url: str = Field(..., min_length=1, max_length=2048)
    engine: str = Field("auto", description="Selection: auto, trafilatura, crawl4ai, scrapling")
    output_format: str = Field("markdown", description="Output format: markdown, json")
    freshness: Optional[str] = Field(None, description="Freshness window e.g. 1h")

@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "originzero-python-engine",
        "engines": ["trafilatura", "crawl4ai", "scrapling"]
    }

@app.post("/v1/extract", dependencies=[Depends(verify_internal_token)])
async def extract_endpoint(payload: ExtractRequest) -> Dict[str, Any]:
    safe_url = validate_and_sanitize_url(payload.url)
    try:
        result = await intelligent_extract(
            url=safe_url,
            engine_pref=payload.engine,
            freshness=payload.freshness
        )
        return result
    except Exception as e:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Extraction failed: {str(e)}"
        )
