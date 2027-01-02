"""
OriginZero Official Python SDK (Public v1 Endpoints Only).

Zero-external-dependency standard library client supporting:
- Web Retrieval & Cited Research
- Raw Vault, Async Ingestion & Knowledge Spaces
- Hybrid Retrieval, Embeddings Status & Evidence Inspection
- BYOM Models & AI Workspace Chat
- Universal Connectors
- Datasets & Model Evaluation
- Temporal Monitoring & ModelOps Observability
- Commercial Onboarding, Usage Metering, Quotas & Billing
- Global Intelligence Engine (Ontology, Entities, Knowledge Graph, Verification)

Explicitly excludes administrative or internal infrastructure endpoints.
"""

from __future__ import annotations

import json
import mimetypes
import urllib.error
import urllib.parse
import urllib.request
import uuid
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

    def _request_multipart(
        self,
        path: str,
        fields: Dict[str, str],
        file_field: str,
        filename: str,
        content: bytes,
        content_type: Optional[str] = None,
    ) -> Dict[str, Any]:
        boundary = f"----OriginZeroBoundary{uuid.uuid4().hex}"
        chunks: List[bytes] = []
        for k, v in fields.items():
            chunks.append(f"--{boundary}\r\n".encode("utf-8"))
            chunks.append(f'Content-Disposition: form-data; name="{k}"\r\n\r\n'.encode("utf-8"))
            chunks.append(f"{v}\r\n".encode("utf-8"))
        guessed_type = content_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
        safe_name = filename.replace('"', "_")
        chunks.append(f"--{boundary}\r\n".encode("utf-8"))
        chunks.append(
            f'Content-Disposition: form-data; name="{file_field}"; filename="{safe_name}"\r\n'.encode("utf-8")
        )
        chunks.append(f"Content-Type: {guessed_type}\r\n\r\n".encode("utf-8"))
        chunks.append(content)
        chunks.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
        data = b"".join(chunks)

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Accept": "application/json",
        }
        req = urllib.request.Request(url=f"{self.base_url}{path}", data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout_seconds) as resp:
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

    # 2. Knowledge Vault, Async Ingestion & Spaces
    def get_vault_capabilities(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/vault/capabilities")

    def upload_vault_file(
        self,
        filename: str,
        content: bytes,
        content_type: Optional[str] = None,
        project_id: Optional[str] = None,
        source_type: Optional[str] = None,
        source_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        fields: Dict[str, str] = {}
        eff_proj = project_id or self.project_id
        if eff_proj:
            fields["projectId"] = eff_proj
        if source_type:
            fields["sourceType"] = source_type
        if source_id:
            fields["sourceId"] = source_id
        return self._request_multipart(
            "/api/model-intelligence/vault/upload",
            fields=fields,
            file_field="file",
            filename=filename,
            content=content,
            content_type=content_type,
        )

    def list_vault_artifacts(
        self,
        project_id: Optional[str] = None,
        search: Optional[str] = None,
        category: Optional[str] = None,
        status: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/vault/artifacts",
            query={
                "projectId": project_id,
                "search": search,
                "category": category,
                "status": status,
                "limit": limit,
            },
        )

    def get_vault_artifact(self, artifact_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/vault/artifacts/{urllib.parse.quote(artifact_id, safe='')}"
        )

    def get_vault_artifact_versions(self, artifact_id: str) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/api/model-intelligence/vault/artifacts/{urllib.parse.quote(artifact_id, safe='')}/versions",
        )

    def delete_vault_artifact(self, artifact_id: str, mode: str = "delete") -> Dict[str, Any]:
        return self._request(
            "DELETE",
            f"/api/model-intelligence/vault/artifacts/{urllib.parse.quote(artifact_id, safe='')}",
            query={"mode": "archive"} if mode == "archive" else None,
        )

    def list_ingestion_jobs(self, limit: Optional[int] = None) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/ingestion/jobs", query={"limit": limit})

    def get_ingestion_job(self, job_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/ingestion/jobs/{urllib.parse.quote(job_id, safe='')}"
        )

    def list_spaces(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/spaces")

    def create_space(self, name: str, description: str = "", project_id: Optional[str] = None) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/model-intelligence/spaces",
            body={"name": name, "description": description, "projectId": project_id or self.project_id},
        )

    def get_space(self, space_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}"
        )

    def update_space(self, space_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        return self._request(
            "PATCH",
            f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}",
            body=patch,
        )

    def delete_space(self, space_id: str) -> Dict[str, Any]:
        return self._request(
            "DELETE", f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}"
        )

    def list_space_documents(self, space_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}/documents"
        )

    def add_space_document(
        self, space_id: str, artifact_id: str, artifact_version_id: Optional[str] = None
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"artifactId": artifact_id}
        if artifact_version_id:
            body["artifactVersionId"] = artifact_version_id
        return self._request(
            "POST",
            f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}/documents",
            body=body,
        )

    def get_space_permissions(self, space_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}/permissions"
        )

    def get_space_governance(self, space_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/spaces/{urllib.parse.quote(space_id, safe='')}/governance"
        )

    # 3. Hybrid Retrieval, Embeddings Status & Evidence
    def get_retrieval_capabilities(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/retrieval/capabilities")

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

    def search_lexical(
        self, query: str, space_ids: Optional[List[str]] = None, top_k: int = 10
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "topK": top_k}
        if space_ids:
            payload["spaceIds"] = space_ids
        return self._request("POST", "/api/model-intelligence/retrieval/search/lexical", body=payload)

    def search_semantic(
        self, query: str, space_ids: Optional[List[str]] = None, top_k: int = 10
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {"query": query, "topK": top_k}
        if space_ids:
            payload["spaceIds"] = space_ids
        return self._request("POST", "/api/model-intelligence/retrieval/search/semantic", body=payload)

    def run_indexing(
        self,
        artifact_id: str,
        artifact_version_id: str,
        extraction_id: str,
        artifact_filename: str,
        artifact_category: Optional[str] = None,
    ) -> Dict[str, Any]:
        payload: Dict[str, Any] = {
            "artifactId": artifact_id,
            "artifactVersionId": artifact_version_id,
            "extractionId": extraction_id,
            "artifactFilename": artifact_filename,
        }
        if artifact_category:
            payload["artifactCategory"] = artifact_category
        return self._request("POST", "/api/model-intelligence/indexing/run", body=payload)

    def get_indexing_status(self, job_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/indexing/status/{urllib.parse.quote(job_id, safe='')}"
        )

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
    def list_connector_catalog(
        self, include_planned: bool = True, category: Optional[str] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/connectors/catalog",
            query={"includePlanned": str(include_planned).lower(), "category": category},
        )

    def list_connectors(self, provider: Optional[str] = None) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/connectors", query={"provider": provider})

    def create_connector(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        body = dict(payload)
        if self.project_id and "projectId" not in body:
            body["projectId"] = self.project_id
        return self._request("POST", "/api/model-intelligence/connectors", body=body)

    def get_connector(self, connector_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/model-intelligence/connectors/{urllib.parse.quote(connector_id, safe='')}"
        )

    def update_connector(self, connector_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        return self._request(
            "PATCH",
            f"/api/model-intelligence/connectors/{urllib.parse.quote(connector_id, safe='')}",
            body=patch,
        )

    def delete_connector(self, connector_id: str) -> Dict[str, Any]:
        return self._request(
            "DELETE", f"/api/model-intelligence/connectors/{urllib.parse.quote(connector_id, safe='')}"
        )

    def list_connector_dead_letter(self, connector_id: Optional[str] = None) -> Dict[str, Any]:
        return self._request(
            "GET", "/api/model-intelligence/connectors/dead-letter", query={"connectorId": connector_id}
        )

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

    # 9. Global Intelligence Engine (opt-in beta: ORIGINZERO_GIE_ENABLED=true)
    def get_gie_status(self) -> Dict[str, Any]:
        return self._request("GET", "/api/v1/gie/status")

    def list_ontologies(self) -> Dict[str, Any]:
        return self._request("GET", "/api/v1/gie/ontologies")

    def get_ontology(self, ontology_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/v1/gie/ontologies/{urllib.parse.quote(ontology_id, safe='')}"
        )

    def list_ontology_versions(self, ontology_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/v1/gie/ontologies/{urllib.parse.quote(ontology_id, safe='')}/versions"
        )

    def list_source_policies(self) -> Dict[str, Any]:
        return self._request("GET", "/api/v1/gie/sources/policies")

    def list_entities(
        self,
        limit: Optional[int] = None,
        include_global: Optional[bool] = None,
        entity_type_uri: Optional[str] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/entities",
            query={
                "limit": limit,
                "includeGlobal": str(include_global).lower() if include_global is not None else None,
                "entityTypeUri": entity_type_uri,
            },
        )

    def create_entity(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/api/v1/gie/entities", body=payload)

    def get_entity(self, entity_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/v1/gie/entities/{urllib.parse.quote(entity_id, safe='')}"
        )

    def normalize_entity_name(self, name: str, language: Optional[str] = None) -> Dict[str, Any]:
        body: Dict[str, Any] = {"name": name}
        if language:
            body["language"] = language
        return self._request("POST", "/api/v1/gie/entities/normalize", body=body)

    def resolve_entity(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/api/v1/gie/entities/resolve", body=payload)

    def list_entity_reviews(
        self, status: Optional[str] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET", "/api/v1/gie/entities/reviews", query={"status": status, "limit": limit}
        )

    def decide_entity_review(
        self, review_id: str, status: str, notes: str = ""
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/entities/reviews/{urllib.parse.quote(review_id, safe='')}/decide",
            body={"status": status, "notes": notes},
        )

    def list_relationship_candidates(
        self, status: Optional[str] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/relationships/candidates",
            query={"status": status, "limit": limit},
        )

    def list_relationship_reviews(
        self, status: Optional[str] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/relationships/reviews",
            query={"status": status, "limit": limit},
        )

    def decide_relationship_review(
        self, review_id: str, status: str, notes: str = ""
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/relationships/reviews/{urllib.parse.quote(review_id, safe='')}/decide",
            body={"status": status, "notes": notes},
        )

    def get_entity_relationships(
        self,
        entity_id: str,
        direction: Optional[str] = None,
        include_evidence: Optional[bool] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/api/v1/gie/relationships/entity/{urllib.parse.quote(entity_id, safe='')}",
            query={
                "direction": direction,
                "includeEvidence": str(include_evidence).lower()
                if include_evidence is not None
                else None,
                "limit": limit,
            },
        )

    def get_relationship(self, assertion_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/v1/gie/relationships/{urllib.parse.quote(assertion_id, safe='')}"
        )

    def traverse_graph(
        self,
        start_entity_id: str,
        max_depth: Optional[int] = None,
        max_nodes: Optional[int] = None,
        max_relationships: Optional[int] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"startEntityId": start_entity_id}
        if max_depth is not None:
            body["maxDepth"] = max_depth
        if max_nodes is not None:
            body["maxNodes"] = max_nodes
        if max_relationships is not None:
            body["maxRelationships"] = max_relationships
        return self._request("POST", "/api/v1/gie/graph/traverse", body=body)

    def submit_claim(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/api/v1/gie/verification/claims", body=payload)

    def list_claims(
        self,
        status: Optional[str] = None,
        predicate_key: Optional[str] = None,
        subject_entity_id: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/verification/claims",
            query={
                "status": status,
                "predicateKey": predicate_key,
                "subjectEntityId": subject_entity_id,
                "limit": limit,
            },
        )

    def get_claim(self, claim_id: str) -> Dict[str, Any]:
        return self._request(
            "GET", f"/api/v1/gie/verification/claims/{urllib.parse.quote(claim_id, safe='')}"
        )

    def reassess_claim(
        self,
        claim_id: str,
        reason: Optional[str] = None,
        additional_evidence: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {}
        if reason:
            body["reason"] = reason
        if additional_evidence is not None:
            body["additionalEvidence"] = additional_evidence
        return self._request(
            "POST",
            f"/api/v1/gie/verification/claims/{urllib.parse.quote(claim_id, safe='')}/verify",
            body=body,
        )

    def list_contradictions(
        self, only_true: Optional[bool] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/verification/contradictions",
            query={
                "onlyTrue": str(only_true).lower() if only_true is not None else None,
                "limit": limit,
            },
        )

    def list_source_assessments(
        self, source_id: Optional[str] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/verification/sources",
            query={"sourceId": source_id, "limit": limit},
        )

    def list_verification_reviews(
        self,
        claim_id: Optional[str] = None,
        status: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/verification/reviews",
            query={"claimId": claim_id, "status": status, "limit": limit},
        )

    def decide_verification_review(
        self, review_id: str, decision: str, reason: str
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/verification/reviews/{urllib.parse.quote(review_id, safe='')}/decide",
            body={"decision": decision, "reason": reason},
        )

    def run_reasoning(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", "/api/v1/gie/verification/reasoning/derive", body=payload)

    def list_derivations(self, limit: Optional[int] = None) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/verification/reasoning/derivations",
            query={"limit": limit},
        )

    # ── GIE-06 Ontology Alignment & Promotion ─────────────────────────────────

    def compute_alignments(self, ontology_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/ontologies/{urllib.parse.quote(ontology_id, safe='')}/alignments/compute",
        )

    def list_alignments(
        self,
        ontology_id: Optional[str] = None,
        status: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/alignments",
            query={"ontologyId": ontology_id, "status": status, "limit": limit},
        )

    def decide_alignment(
        self, proposal_id: str, decision: str, reason: Optional[str] = None
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"decision": decision}
        if reason is not None:
            body["reason"] = reason
        return self._request(
            "POST",
            f"/api/v1/gie/alignments/{urllib.parse.quote(proposal_id, safe='')}/decide",
            body=body,
        )

    def create_promotion(
        self,
        ontology_id: str,
        type_uris: List[str],
        target_level: str,
        justification: str,
        target_domain_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "typeUris": type_uris,
            "targetLevel": target_level,
            "justification": justification,
        }
        if target_domain_key is not None:
            body["targetDomainKey"] = target_domain_key
        return self._request(
            "POST",
            f"/api/v1/gie/ontologies/{urllib.parse.quote(ontology_id, safe='')}/promotions",
            body=body,
        )

    def list_promotions(
        self, status: Optional[str] = None, limit: Optional[int] = None
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/promotions",
            query={"status": status, "limit": limit},
        )

    def get_promotion(self, request_id: str) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/api/v1/gie/promotions/{urllib.parse.quote(request_id, safe='')}",
        )

    def review_promotion(
        self,
        request_id: str,
        decision: str,
        target_ontology_id: Optional[str] = None,
        reason: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"decision": decision}
        if target_ontology_id is not None:
            body["targetOntologyId"] = target_ontology_id
        if reason is not None:
            body["reason"] = reason
        return self._request(
            "POST",
            f"/api/v1/gie/promotions/{urllib.parse.quote(request_id, safe='')}/review",
            body=body,
        )

    # ── GIE-07 Global Acquisition & Signals ───────────────────────────────────

    def run_acquisition(
        self,
        source_type: str,
        source_ref: str,
        html: Optional[str] = None,
        text: Optional[str] = None,
        feed_xml: Optional[str] = None,
        retrieval_layer: Optional[str] = None,
        ontology_id: Optional[str] = None,
        min_confidence: Optional[float] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {"sourceType": source_type, "sourceRef": source_ref}
        if html is not None:
            body["html"] = html
        if text is not None:
            body["text"] = text
        if feed_xml is not None:
            body["feedXml"] = feed_xml
        if retrieval_layer is not None:
            body["retrievalLayer"] = retrieval_layer
        if ontology_id is not None:
            body["ontologyId"] = ontology_id
        if min_confidence is not None:
            body["minConfidence"] = min_confidence
        return self._request("POST", "/api/v1/gie/acquisition/runs", body=body)

    def list_acquisition_runs(self, limit: Optional[int] = None) -> Dict[str, Any]:
        return self._request(
            "GET", "/api/v1/gie/acquisition/runs", query={"limit": limit}
        )

    def get_acquisition_run(self, run_id: str) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/api/v1/gie/acquisition/runs/{urllib.parse.quote(run_id, safe='')}",
        )

    def list_signals(
        self,
        status: Optional[str] = None,
        signal_type: Optional[str] = None,
        limit: Optional[int] = None,
    ) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/v1/gie/acquisition/signals",
            query={"status": status, "type": signal_type, "limit": limit},
        )

    def propose_signal(self, signal_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/acquisition/signals/{urllib.parse.quote(signal_id, safe='')}/propose",
        )

    def reject_signal(
        self, signal_id: str, reason: Optional[str] = None
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/v1/gie/acquisition/signals/{urllib.parse.quote(signal_id, safe='')}/reject",
            body={"reason": reason} if reason is not None else {},
        )

    def get_acquisition_stats(self) -> Dict[str, Any]:
        return self._request("GET", "/api/v1/gie/acquisition/stats")

    # ── Fine-Tuning & Evaluation Recommendations ──────────────────────────────

    def list_finetune_jobs(self, dataset_id: Optional[str] = None) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/finetuning/jobs",
            query={"datasetId": dataset_id},
        )

    def create_finetune_job(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/api/model-intelligence/finetuning/jobs",
            body=payload,
        )

    def get_finetune_job(self, job_id: str, sync: bool = True) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/api/model-intelligence/finetuning/jobs/{urllib.parse.quote(job_id, safe='')}",
            query={"sync": "true" if sync else "false"},
        )

    def cancel_finetune_job(self, job_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/model-intelligence/finetuning/jobs/{urllib.parse.quote(job_id, safe='')}/cancel",
        )

    def list_evaluation_recommendations(self) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/evaluation/recommendations",
        )

    # ── ModelOps Monitoring, Alerts & Diagnostics ─────────────────────────────

    def list_monitoring_rules(self) -> Dict[str, Any]:
        return self._request("GET", "/api/model-intelligence/monitoring/rules")

    def run_monitoring_rule(self, rule_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/model-intelligence/monitoring/rules/{urllib.parse.quote(rule_id, safe='')}/run",
        )

    def list_alerts(self, status: Optional[str] = None) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/alerts",
            query={"status": status},
        )

    def acknowledge_alert(self, alert_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/model-intelligence/alerts/{urllib.parse.quote(alert_id, safe='')}/acknowledge",
        )

    def resolve_alert(self, alert_id: str) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/api/model-intelligence/alerts/{urllib.parse.quote(alert_id, safe='')}/resolve",
        )

    def list_diagnostics(self, limit: Optional[int] = None) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/api/model-intelligence/diagnostics",
            query={"limit": limit},
        )

    def analyze_diagnostics(
        self,
        project_id: Optional[str] = None,
        alert_id: Optional[str] = None,
        lookback_hours: Optional[int] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {}
        if project_id is not None:
            body["projectId"] = project_id
        if alert_id is not None:
            body["alertId"] = alert_id
        if lookback_hours is not None:
            body["lookbackHours"] = lookback_hours
        return self._request(
            "POST",
            "/api/model-intelligence/diagnostics/analyze",
            body=body,
        )

