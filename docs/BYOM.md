# Bring Your Own Model (BYOM) Guide

OriginZero Model Studio (`/studio/models`) lets you connect cloud providers, auto-discovered local servers, OpenAI-compatible gateways, or any arbitrary HTTP model endpoint.

For local or loopback servers (`127.0.0.1` / `localhost`), set:
```bash
ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true
```
This flag defaults to `false` so hosted deployments never probe internal or loopback networks.

---

## Wrap any model in 20 lines (FastAPI OpenAI-Compatible Shim)

If your model lives in a notebook, Python script, or custom package, wrap it in a tiny FastAPI server exposing `/v1/models` and `/v1/chat/completions`, then connect it in Model Studio as an **OpenAI-compatible endpoint**:

```python
import time, uuid
from fastapi import FastAPI
from pydantic import BaseModel

app = FastAPI()

def run_my_model(prompt: str, max_tokens: int = 512) -> str:
    # Replace with your PyTorch / vLLM / llama-cpp-python / Hugging Face call
    return f"Echo: {prompt[:max_tokens]}"

class ChatReq(BaseModel):
    model: str = "my-custom-model"
    messages: list[dict]
    max_tokens: int = 512

@app.get("/v1/models")
def list_models():
    return {"object": "list", "data": [{"id": "my-custom-model", "object": "model"}]}

@app.post("/v1/chat/completions")
def chat(req: ChatReq):
    prompt = "\n".join(m.get("content", "") for m in req.messages if m.get("role") == "user")
    text = run_my_model(prompt, req.max_tokens)
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:12]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": req.model,
        "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
    }
```

Run it locally:
```bash
pip install fastapi uvicorn
uvicorn shim:app --host 127.0.0.1 --port 8000
```
Then open **Model Studio → Models → Connect model → Auto-detect on this network** (or select **OpenAI-compatible endpoint** with `http://127.0.0.1:8000`).

---

## Custom HTTP Field Reference (`custom_http`)

When a server does **not** speak the OpenAI protocol, choose **Custom HTTP endpoint** in the connection wizard. OriginZero sends a `POST` request validated by `endpointGuard` and extracts the reply text using dot-notation.

| Field | Required | Description | Example |
|---|---|---|---|
| `endpointUrl` | **Yes** | Target `POST` URL (`https://` required unless `ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true`). | `https://models.example.com/predict` |
| `requestTemplate` | **Yes** | Valid JSON string containing the `{{prompt}}` placeholder. OriginZero JSON-escapes prompt text safely before sending. | `{"prompt": "{{prompt}}", "max_tokens": 256}` |
| `responsePath` | **Yes** | Dot-notation path to extract text, number, or boolean from the JSON response (array indices supported). | `output.text` or `choices.0.message.content` |
| `headers` | No | Optional JSON object of static HTTP headers (`host` and `content-length` are forbidden). | `{"X-Team-Id": "ml-ops"}` |
| `apiKey` | No | Optional Bearer token stored encrypted with AES-256-GCM and sent as `Authorization: Bearer <token>`. | `sk-...` |
| `method` | Fixed `POST` | `custom_http` is strictly `POST`-only (never `GET`-with-body). | `"POST"` |

### Worked Example 1 — Flask Inference Endpoint
Endpoint returns `{"prediction": {"answer": "Hello from Flask"}}` for `{"input_text": "..."}`:

- **Endpoint URL:** `http://127.0.0.1:5000/generate`
- **Request template:**
  ```json
  {"input_text": "{{prompt}}", "temperature": 0.2}
  ```
- **Response path:** `prediction.answer`
- **Headers:** `{"X-Service": "flask-llm"}`

### Worked Example 2 — Generic JSON-RPC Endpoint
Endpoint expects a JSON-RPC 2.0 envelope and returns `{"jsonrpc": "2.0", "result": {"completions": [{"text": "Done"}]}, "id": 1}`:

- **Endpoint URL:** `https://rpc.example.com/v1/llm`
- **Request template:**
  ```json
  {"jsonrpc": "2.0", "id": 1, "method": "generate", "params": {"prompt": "{{prompt}}"}}
  ```
- **Response path:** `result.completions.0.text`
- **Headers:** `{"X-RPC-Version": "2.0"}`

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| Connection refused or auto-discovery returns `discoveryEnabled: false` | Local/loopback access is disabled by default. | Set `ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true` and restart OriginZero (same network as your model server). |
| Probe or test connection times out | Server is overloaded, wrong port, or blocked by a firewall / Docker bridge network. | Confirm the endpoint responds with `curl http://127.0.0.1:<port>/v1/models` and check firewall/container networking rules. |
| Server shows as reachable, but models list is empty | The model server is running with no models downloaded or loaded. | Pull/load a model (e.g., `ollama pull llama3.2` or load a model inside LM Studio). |
| `Response path "..." not found in provider response` | `responsePath` does not match the JSON structure returned by your endpoint. | Inspect the raw JSON response and update `responsePath` using dot-notation (use numeric indices like `0` for arrays). |
| `Custom model endpoints must use https://` | Plain `http://` used for a non-local host. | Use `https://` for remote servers, or enable `ORIGINZERO_BYOM_ALLOW_LOCAL_ENDPOINTS=true` only for `127.0.0.1`/`localhost`. |
| MCP `invoke_model` reports model has not passed test | Model was saved with "Save anyway" before a passing connectivity test. | Run **Test** in **Model Studio → Models** and retry `invoke_model` once status is `ok`. |
