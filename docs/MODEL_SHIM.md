# Custom Model HTTP Shim (`docs/MODEL_SHIM.md`)

If you have a custom Python, PyTorch, vLLM, or proprietary model that does not already expose an HTTP API, you can wrap it in a minimal ~20-line FastAPI server that matches the OpenAI Chat Completions format (`/v1/chat/completions` + `/v1/models`).

Once running, connect it to OriginZero using either **OpenAI-Compatible** (zero-template setup) or **Custom HTTP Endpoint** (custom payload / auth header).

---

## 1. Minimal OpenAI-Compatible FastAPI Wrapper (~20 lines)

Save as `shim.py`:

```python
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

app = FastAPI()

class ChatReq(BaseModel):
    model: str = "my-custom-model"
    messages: list[dict]
    max_tokens: int | None = 512

def run_my_model(prompt: str, max_tokens: int | None = 512) -> str:
    # Replace with your local inference call (torch, transformers, onnxruntime, etc.)
    return f"echo: {prompt}"

@app.get("/v1/models")
def list_models():
    return {"object": "list", "data": [{"id": "my-custom-model", "object": "model"}]}

@app.post("/v1/chat/completions")
def chat(req: ChatReq, authorization: str | None = Header(default=None)):
    prompt = "\n".join(m.get("content", "") for m in req.messages if m.get("content"))
    text = run_my_model(prompt, req.max_tokens)
    return {"choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}]}
```

Install and run locally:

```bash
pip install fastapi uvicorn
uvicorn shim:app --host 127.0.0.1 --port 8090
```

> **Security note:** Never bind `0.0.0.0` without authentication if exposed beyond localhost. If you require a shared token, check `authorization != f"Bearer {EXPECTED_TOKEN}"` and raise `HTTPException(status_code=401)`.

---

## 2. Connect to OriginZero

### Option A — `openai_compatible` (Recommended for this shim)
1. Enable loopback connections when running OriginZero on the same host:
   ```bash
   ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true
   ```
2. In **Model Studio → Models → Connect model**, choose **OpenAI-compatible endpoint** (or **Configure manually → OpenAI-Compatible**).
3. Enter:
   - **Model identifier**: `my-custom-model`
   - **Endpoint URL**: `http://127.0.0.1:8090/v1`
   - **API Key**: optional (leave blank if unauthenticated locally)
4. Click **Test & connect**.

### Option B — `custom_http` (For any arbitrary JSON endpoint)
If your existing model server uses a custom JSON body (e.g., `POST /predict` expecting `{"input": "..."}` returning `{"output": {"text": "..."}}`):

1. Choose **Custom HTTP endpoint** in the Connection Wizard.
2. Configure:
   - **Endpoint URL**: `http://127.0.0.1:8090/v1/chat/completions` (or your `POST /predict` URL)
   - **Authentication header**: `Bearer`, `Custom header name` (e.g. `X-API-Key`), or `None`
   - **Request template**:
     ```json
     {"model": "my-custom-model", "messages": [{"role": "user", "content": "{{prompt}}"}]}
     ```
     *(or click **OpenAI chat preset** in Step 2)*
   - **Response path**: `choices.0.message.content` *(or `output.text` for custom JSON)*
3. Click **Test & connect** to verify via OriginZero's SSRF-protected `endpointGuard` and make the model callable via `invoke_model` in MCP.
