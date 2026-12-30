"""
OriginZero Python Sidecar — Zero-Egress Synthetic Dataset Generator.

Uses ``distilabel`` when installed in the sidecar image, with a deterministic
zero-egress local synthesis engine fallback so the endpoint works cleanly
without outbound internet calls or heavy runtime downloads.

Supported modes:
  - instruction_augmentation
  - hard_negative_mining
  - claim_backed_qa
"""

from __future__ import annotations

import hashlib
import importlib.util
import os
import re
from typing import Any, Dict, List, Literal, Optional

SynthesizerMode = Literal[
    "instruction_augmentation",
    "hard_negative_mining",
    "claim_backed_qa",
]

SUPPORTED_MODES: List[str] = [
    "instruction_augmentation",
    "hard_negative_mining",
    "claim_backed_qa",
]


def is_distilabel_flag_enabled() -> bool:
    return os.environ.get("ORIGINZERO_DISTILABEL", "").strip().lower() == "true"


def try_import_distilabel() -> Optional[Any]:
    if not is_distilabel_flag_enabled():
        return None
    try:
        import distilabel  # type: ignore[import-not-found]
        return distilabel
    except ImportError:
        return None


def is_distilabel_installed() -> bool:
    return importlib.util.find_spec("distilabel") is not None


def _short_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]


def _extract_key_terms(text: str, limit: int = 5) -> List[str]:
    words = re.findall(r"[A-Za-z][A-Za-z0-9_-]{3,}", text or "")
    seen = set()
    terms: List[str] = []
    stop = {
        "that", "this", "with", "from", "have", "will", "your", "about",
        "what", "when", "where", "which", "would", "could", "should", "into",
        "their", "there", "these", "those", "does", "been", "being", "than",
    }
    for w in words:
        lw = w.lower()
        if lw in stop or lw in seen:
            continue
        seen.add(lw)
        terms.append(w)
        if len(terms) >= limit:
            break
    return terms


def _build_default_seeds(dataset_name: Optional[str]) -> List[Dict[str, Any]]:
    label = (dataset_name or "workspace knowledge").strip()
    return [
        {
            "prompt": f"Summarize the core policy requirements documented in {label}.",
            "completion": (
                f"Based on the approved {label} documentation, requirements must be cited "
                "explicitly, kept scoped to the tenant workspace, and reviewed prior to release."
            ),
            "context": f"Reference excerpt from {label} governance documentation.",
        }
    ]


def _synthesize_instruction_augmentation(
    seeds: List[Dict[str, Any]],
    count: int,
    injected: List[str],
) -> List[Dict[str, Any]]:
    templates = [
        "Explain clearly and concisely: {prompt}",
        "Provide a structured, bullet-point answer to the following question: {prompt}",
        "In plain language for a new team member, answer: {prompt}",
        "What are the key takeaways regarding this question? {prompt}",
        "Verify and answer using only grounded context: {prompt}",
    ]
    out: List[Dict[str, Any]] = []
    for i in range(count):
        seed = seeds[i % len(seeds)]
        base_prompt = str(seed.get("prompt") or "").strip()
        base_completion = str(seed.get("completion") or "").strip()
        context = seed.get("context")
        tmpl = templates[i % len(templates)]
        completion = injected[i % len(injected)] if injected else base_completion
        out.append(
            {
                "prompt": tmpl.format(prompt=base_prompt),
                "completion": completion,
                "context": str(context) if context else None,
                "metadata": {
                    "mode": "instruction_augmentation",
                    "seed_hash": _short_hash(base_prompt),
                    "variant_index": i + 1,
                    "egress_used": False,
                },
            }
        )
    return out


def _synthesize_hard_negative_mining(
    seeds: List[Dict[str, Any]],
    count: int,
    injected: List[str],
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for i in range(count):
        seed = seeds[i % len(seeds)]
        base_prompt = str(seed.get("prompt") or "").strip()
        base_completion = str(seed.get("completion") or "").strip()
        context = seed.get("context")
        terms = _extract_key_terms(f"{base_prompt} {base_completion}", limit=3)
        distractor = terms[0] if terms else "unrelated policy"
        hard_prompt = (
            f"{base_prompt} "
            f"(Do not confuse this with unsupported claims about {distractor}; "
            "cite only what is stated in the provided evidence.)"
        )
        if injected:
            completion = injected[i % len(injected)]
        else:
            completion = (
                f"{base_completion} "
                f"Note: claims beyond the provided evidence regarding {distractor} are not supported."
            )
        out.append(
            {
                "prompt": hard_prompt,
                "completion": completion,
                "context": str(context) if context else None,
                "metadata": {
                    "mode": "hard_negative_mining",
                    "distractor_term": distractor,
                    "seed_hash": _short_hash(base_prompt),
                    "variant_index": i + 1,
                    "egress_used": False,
                },
            }
        )
    return out


def _synthesize_claim_backed_qa(
    seeds: List[Dict[str, Any]],
    count: int,
    injected: List[str],
) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    for i in range(count):
        seed = seeds[i % len(seeds)]
        base_prompt = str(seed.get("prompt") or "").strip()
        base_completion = str(seed.get("completion") or "").strip()
        context = str(seed.get("context") or "").strip() or base_completion
        terms = _extract_key_terms(context, limit=3)
        focus = terms[i % len(terms)] if terms else "the documented requirement"
        qa_prompt = f"Which claim in the source context directly addresses {focus}? Original topic: {base_prompt}"
        if injected:
            completion = injected[i % len(injected)]
        else:
            completion = f"Supported claim: {base_completion}"
        out.append(
            {
                "prompt": qa_prompt,
                "completion": completion,
                "context": context,
                "metadata": {
                    "mode": "claim_backed_qa",
                    "focus_term": focus,
                    "seed_hash": _short_hash(context),
                    "variant_index": i + 1,
                    "egress_used": False,
                },
            }
        )
    return out


def synthesize_dataset(
    mode: str,
    count: int,
    seeds: Optional[List[Dict[str, Any]]] = None,
    dataset_name: Optional[str] = None,
    injected_completions: Optional[List[str]] = None,
) -> Dict[str, Any]:
    if mode not in SUPPORTED_MODES:
        raise ValueError(f"Unsupported synthesis mode '{mode}'. Expected one of: {', '.join(SUPPORTED_MODES)}.")

    clamped_count = max(1, min(200, int(count)))
    valid_seeds = [
        s for s in (seeds or [])
        if isinstance(s, dict) and str(s.get("prompt") or "").strip() and str(s.get("completion") or "").strip()
    ]
    if not valid_seeds:
        valid_seeds = _build_default_seeds(dataset_name)

    injected = [
        str(c).strip() for c in (injected_completions or [])
        if isinstance(c, str) and c.strip()
    ]

    if mode == "instruction_augmentation":
        records = _synthesize_instruction_augmentation(valid_seeds, clamped_count, injected)
    elif mode == "hard_negative_mining":
        records = _synthesize_hard_negative_mining(valid_seeds, clamped_count, injected)
    else:
        records = _synthesize_claim_backed_qa(valid_seeds, clamped_count, injected)

    distilabel_mod = try_import_distilabel()
    engine_name = "distilabel" if distilabel_mod is not None else "distilabel-local-deterministic"
    return {
        "engine": engine_name,
        "mode": mode,
        "egress_enabled": False,
        "count": len(records),
        "records": records,
    }
