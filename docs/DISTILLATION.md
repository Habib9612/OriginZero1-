# OriginZero Distillation Bridge

The **Distillation Bridge** lets customers turn verified Knowledge Spaces or governed datasets into a fine-tuned model they own:

1. **Generate** — Pull governance-approved source records and prompt any connected teacher model using grounded, versioned templates.
2. **Validate** — Score every generated record with `DatasetQualityEngine`, auto-reject below `qualityThreshold` (default `60`), and deduplicate by SHA-256 content hash.
3. **Dataset** — Write a new dataset version stamped with full provenance (`sourceRecordIds`, `teacherModelId`, `templateUsed`, `templateVersion`, `distillationJobId`, `generatedAt`). **All generated records enter as `pending_review`** and require human governance approval before training export.
4. **Train (optional)** — When `autoTrain: true` and `LLAMAFACTORY_ENABLED=true`, export approved records in `alpaca` or `sharegpt` format and submit a LoRA job to the existing `FinetuningService` (`provider: 'llamafactory'`).
5. **Evaluate (optional)** — When `autoEval: true`, run `EvaluationService` against both the trained student model and the teacher model on the same dataset version to compute side-by-side retention metrics.

---

## Feature Flags & Environment Variables

All distillation behavior is **OFF by default**. With flags unset, routes return `404` and zero existing behavior changes.

| Variable | Default | Description |
| --- | --- | --- |
| `ORIGINZERO_DISTILLATION_ENABLED` | `false` | Enables `/api/model-intelligence/distillation/*`, the Distillation UI tab, and the `create_distillation_job` MCP tool. |
| `ORIGINZERO_DISTILLATION_MAX_CONCURRENT` | `2` | Maximum concurrent active distillation jobs per tenant (remaining jobs stay `queued` in DB). |
| `ORIGINZERO_DISTILLATION_BATCH_CONCURRENCY` | `4` | Bounded parallel teacher requests per job. |
| `LLAMAFACTORY_ENABLED` | `false` | Required for `autoTrain: true` LoRA training submission. |
| `LLAMAFACTORY_API_URL` | — | OpenAI-compatible LLaMA-Factory sidecar URL. |
| `ORIGINZERO_DATASET_LINEAGE_ENABLED` | `false` | Enables Phase 5 staleness badges (`"N source records changed since this dataset was generated"`). |

---

## Teacher Options & ToS-Neutral Framing

OriginZero accepts **any connected model** as teacher — it does not restrict providers or inspect vendor Terms of Service. You are responsible for ensuring your selected teacher's license permits distillation/synthetic output usage.

For UI labeling only, `teacherType` is derived from the model's provider:

| Provider | `teacherType` | UI Hint |
| --- | --- | --- |
| `ollama`, `llamafactory` | `local` | Zero licensing risk |
| `openai_compatible` (e.g., vLLM, LM Studio, llama.cpp) | `open_weight` | Zero licensing risk |
| `custom_http` | `custom` | User-managed endpoint |
| `openai`, `anthropic`, `gemini`, `litellm` | `provider_api` | Check your vendor agreement |

### Cost Tracking

Teacher invocation spend is accumulated in `teacherCostCents` on each job using the following precedence:

1. `actualCostUsd` captured from LiteLLM (`x-litellm-response-cost` header)
2. `estimatedCostUsd` from customer-configured pricing
3. Token-count fallback (`$0.002 / 1k tokens`)

---

## API Reference

All endpoints require tenant authentication and return `404` when `ORIGINZERO_DISTILLATION_ENABLED != 'true'`:

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/model-intelligence/distillation/jobs` | Create & enqueue a distillation job |
| `GET` | `/api/model-intelligence/distillation/jobs` | List tenant jobs (with Phase 5 staleness badge when applicable) |
| `GET` | `/api/model-intelligence/distillation/jobs/:id` | Fetch job status, counters, linked IDs, and staleness info |
| `POST` | `/api/model-intelligence/distillation/jobs/:id/cancel` | Cancel a queued or active job (best-effort cancels linked fine-tune job) |
| `GET` | `/api/model-intelligence/distillation/jobs/:id/comparison` | Side-by-side student vs teacher evaluation report |

---

## Queue & Concurrency Architecture (v1)

v1 uses an **in-process per-tenant FIFO queue** backed by persistent SQLite/PostgreSQL job status (`queued → generating → validating → dataset_ready → training → evaluating → completed | failed | cancelled`). This keeps single-node deployments free of a mandatory Valkey/BullMQ runtime dependency while enforcing `ORIGINZERO_DISTILLATION_MAX_CONCURRENT` (default `2`) per tenant. For multi-node horizontal scale-out, move job dispatch to the BullMQ queue worker.

---

## GPU Requirements for `autoTrain`

- **Data generation (`autoTrain: false`)**: Runs on CPU; requires only access to your connected teacher model endpoint.
- **LoRA fine-tuning (`autoTrain: true`)**: Requires the `llamafactory` sidecar (`LLAMAFACTORY_ENABLED=true`) with an NVIDIA GPU:
  - **7B–8B models (QLoRA / 4-bit)**: 16–24 GB VRAM (e.g., L4 / A10G / RTX 4090)
  - **7B–8B models (LoRA / bf16)**: 24–40 GB VRAM
  - **14B–32B models (QLoRA)**: 40–80 GB VRAM (e.g., A100 / H100)
- **Human Review Gate**: Distilled records enter as `pending_review`. If `autoTrain: true` is set immediately after generation before any records are approved, the job stops honestly at `dataset_ready` with a clear message instructing you to approve records in Training Studio before submitting fine-tuning.

---

## Reference Frameworks

Design informed by:
- `argilla-io/distilabel` — instruction-generation task framing and generate → validate → dedup flow (kept out of `requirements.txt`; Python sidecar deterministic fallback preserved).
- `huggingface/llama-factory` — LoRA job configuration and OpenAI-compatible serving API (delegated via existing `FinetuningService`).
- `huggingface/trl` — `prompt`/`completion` vs `messages` dataset formats.
- `BerriAI/litellm` — teacher routing and `x-litellm-response-cost` spend metering.
