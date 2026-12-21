"""
OriginZero Official Python SDK (Public v1 Endpoints Only).

Zero-external-dependency standard library client supporting:
- Web Retrieval & Cited Research
- Raw Vault & Knowledge Spaces
- Hybrid Retrieval & Evidence Inspection
- BYOM Models & AI Workspace Chat
- Universal Connectors
- Datasets & Model Evaluation
- Temporal Monitoring & ModelOps Observability
- Commercial Onboarding, Usage Metering, Quotas & Billing

Explicitly excludes administrative or internal infrastructure endpoints.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, List, Optional


class OriginZeroApiError(Exception):
    def __init__(self, message: str, status: int, code: str = "API_ERROR", retryable: bool = False) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.retryable = retryable


class OriginZeroClient:
    def __init__(
        self,
        base_url: str,
        api_key: str,
        project_id: Optional[str] = None,
        timeout_seconds: float = 30.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.project_id = project_id
        self.timeout_seconds = timeout_seconds
        self.last_rate_limit: Optional[Dict[str, Optional[int]]] = None

    def _request(
        self,
        method: str,
        path: str,
        body: Optional[Dict[str, Any]] = None,
        query: Optional[Dict[str, Any]] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        if query:
            filtered = {k: str(v) for k, v in query.items() if v is not None and v != ""}
            if filtered:
                url = f"{url}?{urllib.parse.urlencode(filtered)}"

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key

        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(url=url, data=data, headers=headers, method=method)

        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
                limit = resp.headers.get("X-RateLimit-Limit")
                remaining = resp.headers.get("X-RateLimit-Remaining")
                reset = resp.headers.get("X-RateLimit-Reset")
                if limit is not None or remaining is not None:
                    self.last_rate_limit = {
                        "limit": int(limit) if limit and limit.isdigit() else None,
                        "remaining": int(remaining) if remaining and remaining.isdigit() else None,
                        "reset": int(reset) if reset and reset.isdigit() else None,
                    }
                raw = resp.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            raw_err = exc.read().decode("utf-8") if exc.fp else "{}"
            try:
                parsed = json.loads(raw_err)
            except Exception:
                parsed = {}
            raise OriginZeroApiError(
                parsed.get("error", f"OriginZero HTTP {exc.code}"),
                exc.code,
                parsed.get("code", "API_ERROR"),
                bool(parsed.get("retryable", False)),
            ) from exc

    # 1. Web Retrieval & Research
    def retrieve_url(
        self,
        url: str,
        policy: str = "balanced",
        bypass_cache: bool = False,
        allow_browser: bool = True,
        max_age_seconds: Optional[int] = None,
        project_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "url": url,
            "policy": policy,
            "bypassCache": bypass_cache,
            "allowBrowser": allow_browser,
        }
        if max_age_seconds is not None:
            payload["maxAgeSeconds"] = max_age_seconds
        eff_proj = project_id or self.project_id
        if eff_proj:
            payload["projectId"] = eff_proj
        return self._request("POST", "/api/retrieve", body=payload)

    def research(self, question: str, urls: List[str]) -> Dict[str, Any]:
        return self._request("POST", "/api/research", body={"question": question, "urls": urls})

    # 2. Knowledge Vault & Spaces
    def list_vault_artifacts(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/vault/artifacts")

    def list_spaces(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/spaces")

    def create_space(self, name: str, description: str = "", project_id: Optional[str] = None) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/model-intelligence/spaces",
            body={"name": name, "description": description, "projectId": project_id or self.project_id},
        )

    # 3. Hybrid Retrieval & Evidence
    def search_hybrid(
        self,
        query: str,
        space_ids: Optional[List[str]] = None,
        mode: str = "hybrid",
        top_k: int = 10,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "mode": mode, "topK": top_k}
        if space_ids:
            payload["spaceIds"] = space_ids
        return self._request("POST", "/api/model-intelligence/retrieval/search", body=payload)

    def build_retrieval_context(
        self, query: str, space_ids: Optional[List[str]] = None, max_tokens: int = 4000
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "maxTokens": max_tokens}
        if space_ids:
            payload["spaceIds"] = space_ids
        return self._request("POST", "/api/model-intelligence/retrieval/context", body=payload)

    def get_evidence(self, evidence_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/retrieval/evidence/{urllib.parse.quote(evidence_id, safe='')}"
        )

    # 4. BYOM & AI Workspace
    def list_models(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/models")

    def list_workspaces(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/workspaces")

    def chat_workspace(
        self, workspace_id: str, message: str, conversation_id: Optional[str] = None, top_k: int = 8
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"message": message, "topK": top_k}
        if conversation_id:
            payload["conversationId"] = conversation_id
        return self._request(
            "POST",
            f"/api/model-intelligence/workspaces/{urllib.parse.quote(workspace_id, safe='')}/chat",
            body=payload,
        )

    # 5. Connectors
    def list_connector_catalog(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/connectors/catalog")

    def list_connectors(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/connectors")

    def sync_connector(self, connector_id: str, mode: str = "incremental") -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/model-intelligence/connectors/{urllib.parse.quote(connector_id, safe='')}/sync",
            body={"mode": mode},
        )

    # 6. Training Datasets & Evaluation
    def list_datasets(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/datasets")

    def run_evaluation(self, dataset_id: str, model_id: str, name: Optional[str] = None) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"datasetId": dataset_id, "modelId": model_id}
        if name:
            payload["name"] = name
        return self._request("POST", "/api/model-intelligence/evaluation/runs", body=payload)

    # 7. Temporal Monitoring & ModelOps Observability
    def capture_snapshot(self, url: str, policy: str = "balanced") -> Dict[str, Any]:
        return self._request("POST", "/api/temporal/snapshot", body={"url": url, "policy": policy})

    def compare_snapshots(
        self,
        previous_snapshot_id: Optional[str] = None,
        current_snapshot_id: Optional[str] = None,
        url: Optional[str] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {}
        if previous_snapshot_id:
            payload["previousSnapshotId"] = previous_snapshot_id
        if current_snapshot_id:
            payload["currentSnapshotId"] = current_snapshot_id
        if url:
            payload["url"] = url
        return self._request("POST", "/api/temporal/compare", body=payload)

    def get_observability_overview(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/observability/overview")

    # 8. Commercial Onboarding, Metering, Quotas & Billing
    def get_onboarding(self) -> Dict[str, Any]:
        return self._request("GET", "/api/commercial/onboarding")

    def list_plans(self) -> Dict[str, Any]:
        return self._request("GET", "/api/commercial/plans")

    def get_subscription(self) -> Dict[str, Any]:
        return self._request("GET", "/api/commercial/subscription")

    def get_usage_breakdown(self, period_key: Optional[str] = None) -> Dict[str, Any]:
        return self._request("GET", "/api/commercial/usage", query={"periodKey": period_key})

    def record_usage_event(
        self,
        usage_category: str,
        operation_id: str,
        idempotency_key: str,
        quantity: float = 1.0,
        project_id: Optional[str] = None,
        provider_name: str = "",
        enforce_quota: bool = False,
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/commercial/usage/events",
            body={
                "usageCategory": usage_category,
                "operationId": operation_id,
                "idempotencyKey": idempotency_key,
                "quantity": quantity,
                "projectId": project_id or self.project_id or "",
                "providerName": provider_name,
                "enforceQuota": enforce_quota,
            },
            idempotency_key=idempotency_key,
        )

    def check_quota(
        self,
        projected_requests: Optional[int] = None,
        projected_tokens: Optional[int] = None,
        projected_storage_bytes: Optional[int] = None,
        projected_spend_cents: Optional[float] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {}
        if projected_requests is not None:
            payload["projectedRequests"] = projected_requests
        if projected_tokens is not None:
            payload["projectedTokens"] = projected_tokens
        if projected_storage_bytes is not None:
            payload["projectedStorageBytes"] = projected_storage_bytes
        if projected_spend_cents is not None:
            payload["projectedSpendCents"] = projected_spend_cents
        return self._request("POST", "/api/commercial/quotas/check", body=payload)

    def list_invoices(self) -> Dict[str, Any]:
        return self._request("GET", "/api/commercial/invoices")
