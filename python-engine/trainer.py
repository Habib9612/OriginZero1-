"""
OriginZero Python Engine — Local LoRA Fine-Tuning & Adapter Inference Worker.

Security & Hardware Guarantees:
- Zero-egress defaults: adapter paths are strictly confined inside JOBS_DIR with
  path-traversal validation and sanitized job IDs.
- Honest hardware detection: inspects real CUDA availability and VRAM.
  Without CUDA, refuses models >= 1B parameters with a clear error, and only
  allows tiny (<1B) models with a loud warning.
- Resource safety: single active training job per sidecar (FIFO background queue),
  cancellation flag via threading.Event, and persistent status.json per job.
- Optional ML dependencies (torch, transformers, peft, trl) are lazy-imported so
  the extraction sidecar boots and passes checks cleanly without GPU packages.
"""
from __future__ import annotations

import json
import os
import queue
import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

JOB_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{4,80}$")
LARGE_MODEL_RE = re.compile(r"(?:^|[-_/])(\d+(?:\.\d+)?)\s*b(?:[-_/]|$)", re.IGNORECASE)
TINY_MODEL_HINTS = (
    "tiny",
    "distil",
    "smollm",
    "0.5b",
    "0.6b",
    "135m",
    "360m",
    "500m",
    "pythia-70m",
    "pythia-160m",
    "pythia-410m",
    "opt-125m",
    "opt-350m",
    "gpt2",
)
DEFAULT_JOBS_DIR = os.path.abspath(os.getenv("PYTHON_TRAIN_JOBS_DIR", "/tmp/originzero-lora-jobs"))
MAX_DATASET_RECORDS = int(os.getenv("PYTHON_TRAIN_MAX_RECORDS", "10000"))
MAX_PROMPT_CHARS = 8000


def get_jobs_dir() -> Path:
    base = Path(os.path.abspath(os.getenv("PYTHON_TRAIN_JOBS_DIR", DEFAULT_JOBS_DIR)))
    base.mkdir(parents=True, exist_ok=True)
    return base


def validate_job_id(job_id: str) -> str:
    cleaned = (job_id or "").strip()
    if not JOB_ID_RE.match(cleaned):
        raise ValueError("Invalid job_id: must match ^[a-zA-Z0-9_-]{4,80}$.")
    return cleaned


def resolve_job_dir(job_id: str) -> Path:
    safe_id = validate_job_id(job_id)
    base = get_jobs_dir().resolve()
    target = (base / safe_id).resolve()
    if not str(target).startswith(str(base) + os.sep):
        raise ValueError("Resolved job directory escapes configured jobs root.")
    return target


def _module_available(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:
        return False


def estimate_model_params_billions(model_name: str) -> Optional[float]:
    lower = (model_name or "").strip().lower()
    m = LARGE_MODEL_RE.search(lower)
    if m:
        try:
            return float(m.group(1))
        except ValueError:
            pass
    for hint in TINY_MODEL_HINTS:
        if hint in lower:
            return 0.5
    return None


def get_training_capabilities() -> Dict[str, Any]:
    torch_installed = _module_available("torch")
    transformers_installed = _module_available("transformers")
    peft_installed = _module_available("peft")
    trl_installed = _module_available("trl")
    deps_ready = torch_installed and transformers_installed and peft_installed and trl_installed

    has_cuda = False
    gpu_name: Optional[str] = None
    vram_bytes = 0
    vram_gb = 0.0
    device_count = 0

    if torch_installed:
        try:
            import torch  # type: ignore

            has_cuda = bool(torch.cuda.is_available())
            if has_cuda:
                device_count = int(torch.cuda.device_count())
                gpu_name = str(torch.cuda.get_device_name(0))
                props = torch.cuda.get_device_properties(0)
                vram_bytes = int(getattr(props, "total_memory", 0))
                vram_gb = round(vram_bytes / (1024 ** 3), 2)
        except Exception:
            has_cuda = False

    if not deps_ready:
        max_size = "none"
        feasibility_note = (
            "Training dependencies (torch, transformers, peft, trl) are not installed in this sidecar. "
            "Install requirements-train.txt on a GPU host to run LoRA training."
        )
    elif has_cuda:
        if vram_gb >= 40:
            max_size = "14B+"
        elif vram_gb >= 20:
            max_size = "8B"
        elif vram_gb >= 12:
            max_size = "3B-7B (QLoRA)"
        elif vram_gb >= 6:
            max_size = "3B (QLoRA)"
        else:
            max_size = "1B"
        feasibility_note = f"CUDA GPU detected ({gpu_name}, {vram_gb} GB VRAM). Recommended max LoRA base model: {max_size}."
    else:
        max_size = "<1B (CPU only — very slow)"
        feasibility_note = (
            "WARNING: No CUDA GPU detected. CPU training is restricted to tiny models (<1B parameters) "
            "and will be very slow. Models >= 1B parameters will be refused."
        )

    return {
        "cuda_available": has_cuda,
        "gpu_count": device_count,
        "gpu_name": gpu_name,
        "vram_bytes": vram_bytes,
        "vram_gb": vram_gb,
        "dependencies_installed": deps_ready,
        "packages": {
            "torch": torch_installed,
            "transformers": transformers_installed,
            "peft": peft_installed,
            "trl": trl_installed,
        },
        "max_feasible_model_size": max_size,
        "cpu_only_tiny_models_allowed": True,
        "note": feasibility_note,
        "active_job_id": _manager.get_active_job_id(),
        "queue_depth": _manager.queue_depth(),
    }


def validate_hardware_for_model(base_model: str, caps: Optional[Dict[str, Any]] = None) -> Optional[str]:
    """
    Returns an optional loud warning string if training is allowed on CPU,
    or raises RuntimeError if the host cannot safely train the requested model.
    """
    info = caps if caps is not None else get_training_capabilities()
    if not info.get("dependencies_installed"):
        raise RuntimeError(
            "Local LoRA dependencies (torch, transformers, peft, trl) are not installed in python-engine. "
            "Install requirements-train.txt on a training host before submitting jobs."
        )

    if info.get("cuda_available"):
        return None

    est_b = estimate_model_params_billions(base_model)
    if est_b is None:
        raise RuntimeError(
            f"No CUDA GPU detected and parameter count for '{base_model}' could not be confirmed as <1B. "
            "CPU training is restricted strictly to tiny models (<1B parameters) to prevent OOM crashes."
        )
    if est_b >= 1.0:
        raise RuntimeError(
            f"No CUDA GPU detected. Refusing to train '{base_model}' (~{est_b}B params) on CPU. "
            "Attach a CUDA GPU host or select a tiny model (<1B parameters, e.g., Qwen/Qwen2.5-0.5B-Instruct)."
        )
    return (
        f"CPU_ONLY_WARNING: Training tiny model '{base_model}' (~{est_b}B params) without CUDA GPU. "
        "Expect significantly slower throughput."
    )


def parse_jsonl_records(dataset_jsonl: str) -> List[Dict[str, str]]:
    if not dataset_jsonl or not dataset_jsonl.strip():
        raise ValueError("dataset_jsonl must not be empty.")
    records: List[Dict[str, str]] = []
    for idx, line in enumerate(dataset_jsonl.splitlines(), start=1):
        stripped = line.strip()
        if not stripped:
            continue
        if len(records) >= MAX_DATASET_RECORDS:
            raise ValueError(f"Dataset exceeds max allowed records ({MAX_DATASET_RECORDS}).")
        try:
            obj = json.loads(stripped)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSONL at line {idx}: {exc.msg}") from exc
        if not isinstance(obj, dict):
            raise ValueError(f"Line {idx} must be a JSON object.")

        if isinstance(obj.get("messages"), list):
            parts = []
            for m in obj["messages"]:
                if isinstance(m, dict):
                    role = str(m.get("role", "user"))
                    content = str(m.get("content", "")).strip()
                    if content:
                        parts.append(f"{role}: {content}")
            text = "\n".join(parts)[:MAX_PROMPT_CHARS]
        elif "instruction" in obj or "prompt" in obj:
            prompt = str(obj.get("instruction") or obj.get("prompt") or "").strip()
            completion = str(obj.get("output") or obj.get("completion") or obj.get("response") or "").strip()
            ctx = str(obj.get("input") or obj.get("context") or "").strip()
            text = "\n".join(p for p in (f"User: {prompt}", f"Context: {ctx}" if ctx else "", f"Assistant: {completion}") if p)
            text = text[:MAX_PROMPT_CHARS]
        elif "text" in obj:
            text = str(obj["text"])[:MAX_PROMPT_CHARS]
        else:
            raise ValueError(f"Line {idx} lacks recognized fields ('messages', 'prompt'/'completion', or 'text').")

        if text.strip():
            records.append({"text": text})
    if not records:
        raise ValueError("dataset_jsonl contained zero usable training examples.")
    return records


def write_status_file(job_dir: Path, status_data: Dict[str, Any]) -> None:
    job_dir.mkdir(parents=True, exist_ok=True)
    status_path = job_dir / "status.json"
    tmp_path = job_dir / "status.json.tmp"
    payload = {**status_data, "updated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    tmp_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    tmp_path.replace(status_path)


def read_status_file(job_id: str) -> Optional[Dict[str, Any]]:
    try:
        job_dir = resolve_job_dir(job_id)
    except ValueError:
        return None
    status_path = job_dir / "status.json"
    if not status_path.exists():
        return None
    try:
        return json.loads(status_path.read_text(encoding="utf-8"))
    except Exception:
        return None


@dataclass
class _QueuedJob:
    job_id: str
    dataset_jsonl: str
    base_model: str
    method: str
    hyperparams: Dict[str, Any]
    warning: Optional[str] = None
    cancel_event: threading.Event = field(default_factory=threading.Event)


class TrainingJobManager:
    """Single-worker FIFO queue so at most one LoRA training job executes at a time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._queue: "queue.Queue[_QueuedJob]" = queue.Queue()
        self._jobs: Dict[str, _QueuedJob] = {}
        self._active_job_id: Optional[str] = None
        self._worker_started = False

    def _ensure_worker(self) -> None:
        with self._lock:
            if self._worker_started:
                return
            t = threading.Thread(target=self._worker_loop, name="oz-lora-worker", daemon=True)
            t.start()
            self._worker_started = True

    def get_active_job_id(self) -> Optional[str]:
        with self._lock:
            return self._active_job_id

    def queue_depth(self) -> int:
        return self._queue.qsize()

    def submit(
        self,
        job_id: str,
        dataset_jsonl: str,
        base_model: str,
        method: str = "lora",
        hyperparams: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        safe_id = validate_job_id(job_id)
        if method != "lora":
            raise ValueError(f"Unsupported training method '{method}'; only 'lora' is supported.")
        records = parse_jsonl_records(dataset_jsonl)
        caps = get_training_capabilities()
        warning = validate_hardware_for_model(base_model, caps)

        job_dir = resolve_job_dir(safe_id)
        job_dir.mkdir(parents=True, exist_ok=True)
        (job_dir / "dataset.jsonl").write_text(dataset_jsonl, encoding="utf-8")

        initial_status: Dict[str, Any] = {
            "job_id": safe_id,
            "status": "queued",
            "base_model": base_model,
            "method": method,
            "record_count": len(records),
            "step": 0,
            "total_steps": 0,
            "epoch": 0.0,
            "loss": None,
            "progress_pct": 0,
            "adapter_path": None,
            "metrics": {},
            "warning": warning,
            "error": None,
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        }
        write_status_file(job_dir, initial_status)

        queued = _QueuedJob(
            job_id=safe_id,
            dataset_jsonl=dataset_jsonl,
            base_model=base_model,
            method=method,
            hyperparams=dict(hyperparams or {}),
            warning=warning,
        )
        with self._lock:
            self._jobs[safe_id] = queued
        self._queue.put(queued)
        self._ensure_worker()
        return initial_status

    def get_status(self, job_id: str) -> Optional[Dict[str, Any]]:
        return read_status_file(job_id)

    def cancel(self, job_id: str) -> Optional[Dict[str, Any]]:
        safe_id = validate_job_id(job_id)
        with self._lock:
            job = self._jobs.get(safe_id)
        if job:
            job.cancel_event.set()
        current = read_status_file(safe_id)
        if current is None:
            return None
        if current.get("status") in ("succeeded", "failed", "cancelled"):
            return current
        updated = {**current, "status": "cancelled", "error": "Cancelled by operator."}
        write_status_file(resolve_job_dir(safe_id), updated)
        return updated

    def _worker_loop(self) -> None:
        while True:
            job = self._queue.get()
            try:
                if job.cancel_event.is_set():
                    current = read_status_file(job.job_id) or {"job_id": job.job_id}
                    write_status_file(resolve_job_dir(job.job_id), {**current, "status": "cancelled"})
                    continue
                with self._lock:
                    self._active_job_id = job.job_id
                self._execute_job(job)
            finally:
                with self._lock:
                    if self._active_job_id == job.job_id:
                        self._active_job_id = None
                    self._jobs.pop(job.job_id, None)
                self._queue.task_done()

    def _execute_job(self, job: _QueuedJob) -> None:
        job_dir = resolve_job_dir(job.job_id)
        adapter_dir = job_dir / "adapter"
        status_state: Dict[str, Any] = read_status_file(job.job_id) or {
            "job_id": job.job_id,
            "base_model": job.base_model,
            "method": job.method,
        }
        status_state.update({"status": "running", "warning": job.warning, "error": None})
        write_status_file(job_dir, status_state)

        try:
            records = parse_jsonl_records(job.dataset_jsonl)
            epochs = int(job.hyperparams.get("n_epochs") or job.hyperparams.get("epochs") or 1)
            epochs = max(1, min(10, epochs))
            batch_size = int(job.hyperparams.get("batch_size") or 1)
            batch_size = max(1, min(16, batch_size))
            lr = float(job.hyperparams.get("learning_rate") or 2e-4)
            lora_r = max(2, min(64, int(job.hyperparams.get("lora_r") or 8)))
            lora_alpha = max(4, min(128, int(job.hyperparams.get("lora_alpha") or lora_r * 2)))

            import torch  # type: ignore
            from peft import LoraConfig, get_peft_model  # type: ignore
            from transformers import (  # type: ignore
                AutoModelForCausalLM,
                AutoTokenizer,
                TrainerCallback,
                TrainingArguments,
            )
            from trl import SFTTrainer  # type: ignore

            class _DatasetList:
                def __init__(self, rows: List[Dict[str, str]]) -> None:
                    self._rows = rows

                def __len__(self) -> int:
                    return len(self._rows)

                def __getitem__(self, idx: int) -> Dict[str, str]:
                    return self._rows[idx]

            use_cuda = bool(torch.cuda.is_available())
            tokenizer = AutoTokenizer.from_pretrained(job.base_model)
            if tokenizer.pad_token is None:
                tokenizer.pad_token = tokenizer.eos_token

            model = AutoModelForCausalLM.from_pretrained(
                job.base_model,
                torch_dtype=torch.float16 if use_cuda else torch.float32,
                device_map="auto" if use_cuda else None,
            )
            lora_cfg = LoraConfig(
                r=lora_r,
                lora_alpha=lora_alpha,
                lora_dropout=0.05,
                bias="none",
                task_type="CAUSAL_LM",
            )
            model = get_peft_model(model, lora_cfg)

            total_steps = max(1, (len(records) * epochs + batch_size - 1) // batch_size)
            status_state["total_steps"] = total_steps
            write_status_file(job_dir, status_state)

            class _ProgressCallback(TrainerCallback):
                def on_log(self, _args, state, _control, logs=None, **_kwargs):
                    if job.cancel_event.is_set():
                        _control.should_training_stop = True
                        return _control
                    loss_val = logs.get("loss") if isinstance(logs, dict) else None
                    pct = int(min(99, round((state.global_step / max(1, state.max_steps or total_steps)) * 100)))
                    status_state.update(
                        {
                            "step": int(state.global_step),
                            "total_steps": int(state.max_steps or total_steps),
                            "epoch": round(float(state.epoch or 0.0), 3),
                            "loss": round(float(loss_val), 5) if isinstance(loss_val, (int, float)) else status_state.get("loss"),
                            "progress_pct": pct,
                        }
                    )
                    write_status_file(job_dir, status_state)
                    return _control

                def on_step_end(self, _args, _state, control, **_kwargs):
                    if job.cancel_event.is_set():
                        control.should_training_stop = True
                    return control

            train_args = TrainingArguments(
                output_dir=str(job_dir / "checkpoints"),
                num_train_epochs=epochs,
                per_device_train_batch_size=batch_size,
                learning_rate=lr,
                logging_steps=1,
                save_strategy="no",
                fp16=use_cuda,
                use_cpu=not use_cuda,
                report_to=[],
            )
            trainer = SFTTrainer(
                model=model,
                args=train_args,
                train_dataset=_DatasetList(records),
                tokenizer=tokenizer,
                callbacks=[_ProgressCallback()],
            )
            train_out = trainer.train()

            if job.cancel_event.is_set():
                status_state.update({"status": "cancelled", "error": "Cancelled during training."})
                write_status_file(job_dir, status_state)
                return

            adapter_dir.mkdir(parents=True, exist_ok=True)
            model.save_pretrained(str(adapter_dir))
            tokenizer.save_pretrained(str(adapter_dir))

            metrics = dict(getattr(train_out, "metrics", {}) or {})
            final_loss = metrics.get("train_loss")
            (job_dir / "metrics.json").write_text(json.dumps(metrics, indent=2), encoding="utf-8")

            status_state.update(
                {
                    "status": "succeeded",
                    "progress_pct": 100,
                    "step": status_state.get("total_steps", total_steps),
                    "loss": round(float(final_loss), 5) if isinstance(final_loss, (int, float)) else status_state.get("loss"),
                    "adapter_path": str(adapter_dir),
                    "metrics": metrics,
                    "error": None,
                }
            )
            write_status_file(job_dir, status_state)
        except Exception as exc:
            status_state.update(
                {
                    "status": "failed",
                    "error": f"{type(exc).__name__}: {str(exc)[:400]}",
                }
            )
            write_status_file(job_dir, status_state)


def infer_with_adapter(
    job_id: str,
    prompt: str,
    max_new_tokens: int = 256,
    temperature: float = 0.2,
) -> Dict[str, Any]:
    """Load base model + trained LoRA adapter from the confined job directory and generate text."""
    caps = get_training_capabilities()
    if not caps.get("dependencies_installed"):
        raise RuntimeError(
            "Local inference dependencies (torch, transformers, peft) are not installed in python-engine."
        )
    status_data = read_status_file(job_id)
    if not status_data or status_data.get("status") != "succeeded":
        raise FileNotFoundError(f"No completed LoRA adapter found for job_id '{job_id}'.")

    job_dir = resolve_job_dir(job_id)
    adapter_dir = (job_dir / "adapter").resolve()
    if not str(adapter_dir).startswith(str(job_dir.resolve()) + os.sep) or not adapter_dir.exists():
        raise FileNotFoundError("LoRA adapter directory is missing or outside the confined job root.")

    base_model = str(status_data["base_model"])
    import torch  # type: ignore
    from peft import PeftModel  # type: ignore
    from transformers import AutoModelForCausalLM, AutoTokenizer  # type: ignore

    use_cuda = bool(torch.cuda.is_available())
    tokenizer = AutoTokenizer.from_pretrained(base_model)
    model = AutoModelForCausalLM.from_pretrained(
        base_model,
        torch_dtype=torch.float16 if use_cuda else torch.float32,
        device_map="auto" if use_cuda else None,
    )
    model = PeftModel.from_pretrained(model, str(adapter_dir))
    model.eval()

    inputs = tokenizer(prompt, return_tensors="pt")
    if use_cuda:
        inputs = {k: v.to(model.device) for k, v in inputs.items()}
    with torch.no_grad():
        output_ids = model.generate(
            **inputs,
            max_new_tokens=max(1, min(1024, int(max_new_tokens))),
            temperature=max(0.0, min(2.0, float(temperature))),
            do_sample=temperature > 0,
        )
    generated_ids = output_ids[0][inputs["input_ids"].shape[1]:]
    content = tokenizer.decode(generated_ids, skip_special_tokens=True)
    return {
        "job_id": job_id,
        "base_model": base_model,
        "content": content,
        "input_tokens": int(inputs["input_ids"].shape[1]),
        "output_tokens": int(generated_ids.shape[0]),
    }


_manager = TrainingJobManager()


def get_manager() -> TrainingJobManager:
    return _manager
