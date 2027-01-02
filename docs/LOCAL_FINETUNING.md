# Local LoRA Fine-Tuning Sidecar (`python-engine/`)

OriginZero supports self-hosted LoRA fine-tuning via the optional `python-engine` FastAPI sidecar. This complements external provider fine-tuning (`/v1/fine_tuning/jobs`) for tenants who cannot send training data to third-party APIs.

## 1. Hardware Requirements (Read First)

Local fine-tuning is constrained by real host hardware. OriginZero reports capabilities honestly via `GET /train/capabilities` and **does not fake GPU availability**.

| Host Hardware | Status | Recommended Max Base Model | Notes |
| :--- | :--- | :--- | :--- |
| **No GPU (CPU only)** | Restricted | `< 1B` params only (e.g., `Qwen/Qwen2.5-0.5B-Instruct`, `distilgpt2`) | Loud warning emitted. Models `>= 1B` params are **refused** with an explicit error to prevent OOM crashes. Expect very slow training. |
| **CUDA GPU · 6–11 GB VRAM** | Supported | `1B–3B` (LoRA/QLoRA) | Install `bitsandbytes` for 4-bit QLoRA. |
| **CUDA GPU · 12–19 GB VRAM** | Supported | `3B–7B` (QLoRA) | Keep batch size small (1–2). |
| **CUDA GPU · 20–39 GB VRAM** | Supported | `7B–8B` | Recommended baseline for production LoRA. |
| **CUDA GPU · 40+ GB VRAM** | Supported | `14B+` | Suitable for multi-epoch SFT runs. |

Optional Python dependencies (`torch`, `transformers`, `peft`, `trl`, `accelerate`) live in `python-engine/requirements-train.txt` so the default zero-egress HTML extraction container stays lightweight.

## 2. Feature Flags & Configuration

Both flags default **OFF**:

```env
PYTHON_SERVICE_ENABLED=true
PYTHON_SERVICE_URL=http://127.0.0.1:8000
PYTHON_SERVICE_TOKEN=oz_py_<generate_with_provisionSecrets>
ORIGINZERO_LOCAL_FINETUNING_ENABLED=true
```

- `PYTHON_SERVICE_URL` is read strictly from server configuration — tenants can never supply custom sidecar URLs.
- All training and inference requests authenticate with `X-OriginZero-Python-Token`.
- When `ORIGINZERO_LOCAL_FINETUNING_ENABLED=true` and the sidecar is unreachable or missing `PYTHON_SERVICE_ENABLED=true`, `GET /api/ready` emits an explicit warning.

## 3. Sidecar Setup

```bash
cd python-engine
pip install -r requirements.txt
pip install -r requirements-train.txt   # Required only on training hosts
PYTHON_SERVICE_TOKEN="oz_py_..." uvicorn main:app --host 127.0.0.1 --port 8000
```

## 4. Lifecycle, Serving & Evaluation

1. **Capabilities check**: `GET /api/model-intelligence/finetuning/capabilities` proxies to sidecar `GET /train/capabilities`. The Training Studio modal displays real CUDA presence, VRAM, and max feasible model size.
2. **Submit job**: Select **Local (LoRA)** in Training Studio (or call `POST /api/model-intelligence/finetuning/jobs` with `provider: "local_lora"`). OriginZero exports approved, governance-cleared records via `DatasetExporter` and posts them to sidecar `POST /train`.
3. **Single-job queue & cancellation**: The sidecar executes **one training job at a time** (FIFO queue), writes progress (`step`, `total_steps`, `epoch`, `loss`, `progress_pct`) to `status.json` for Node polling, and supports cancellation via `POST /train/:id/cancel`.
4. **Model registration & evaluation**: On success, OriginZero stores the adapter path (`artifact_uri`) in the job record and registers the model under provider `local_lora` in the tenant's model registry (audit metadata includes `{type: 'lora_adapter', base_model, artifact_uri}`).
5. **Inference & Evaluation**: Registered `local_lora` models route `modelsService.complete()` through `POST /infer` on the sidecar, so tenants can evaluate their trained LoRA adapters inside the existing Evaluation Suite just like any BYOM model.

## 5. Security Controls
- Job IDs are strictly validated (`^[a-zA-Z0-9_-]{4,80}$`) and resolved adapter paths are confined inside `PYTHON_TRAIN_JOBS_DIR` with trailing-separator boundary checks.
- All sidecar endpoints (except `/health`) require constant-time verified `X-OriginZero-Python-Token`.
- All Node fine-tuning endpoints are tenant-scoped, rate-limited, and fail closed when feature flags are off.
