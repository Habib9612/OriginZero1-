# OriginZero GIE-04 — Relationship Intelligence & Knowledge Graph Engine Implementation Report

**Status:** Complete (awaiting explicit approval before GIE-05)  
**Feature Flag:** `ORIGINZERO_GIE_ENABLED=false` (disabled by default; returns `503 GIE_DISABLED` when off)  
**Scope:** Strictly additive backend subsystem integrating GIE-02 (`OntologyService` / `validateTripleSignature`) and GIE-03 (`EntityService` / resolved entities). Zero legacy table or embedding changes, zero new npm dependencies, zero deployment/push.

---

## 1. Architecture & Integration Summary

### Existing Interfaces Reused (Not Duplicated)
- **GIE-02 Ontology Registry (`server/global-intelligence/ontologyService.ts` & `ontologyValidator.ts`):** Reused `resolveOntologyChain()` and `validateTripleSignature()` directly for inheritance-aware domain/range checking.
- **GIE-03 Entity Resolution (`server/global-intelligence/entity-resolution/entityService.ts`):** Reused `resolveEntity()` and `getEntityProfile()` directly; GIE-03's strict name-only anti-false-merge guard was preserved untouched.
- **Existing Database & Auth Infrastructure:** Dual-driver SQLite/PostgreSQL parameterized SQL (`?` → `$1` on Postgres), `postgresMigrations.ts` versioned migrations, `requireTenantAuth` middleware, and `GieActor` tenant/role model.
- **Unmodified Legacy Systems:** `mi_kg_entities` (including `UNIQUE(tenant_id, entity_type, normalized_name)`), `mi_kg_edges`, `mi_chunk_embeddings`, embedding storage, Raw Vault, Knowledge Spaces ACLs, `EvidenceService`, `IntelligenceEngine.retrieve()`, BYOM Gateway, `server/temporal/*`, landing page, and dashboard UI were left untouched.

### Files Created
- `/server/db/migrations/015_gid_relationships.up.sql`
- `/server/db/migrations/015_gid_relationships.down.sql`
- `/server/global-intelligence/relationships/types.ts`
- `/server/global-intelligence/relationships/relationshipConfig.ts`
- `/server/global-intelligence/relationships/ontologyExtension.ts`
- `/server/global-intelligence/relationships/relationshipValidator.ts`
- `/server/global-intelligence/relationships/relationshipExtractor.ts`
- `/server/global-intelligence/relationships/relationshipStore.ts`
- `/server/global-intelligence/relationships/graphQueryEngine.ts`
- `/server/global-intelligence/relationships/relationshipService.ts`
- `/server/global-intelligence/relationships/relationshipRoutes.ts`
- `/server/global-intelligence/relationships/index.ts`
- `/tests/gie04_relationship_intelligence.test.ts`

### Files Modified
- `/server/global-intelligence/types.ts` — optional backward-compatible metadata fields on `OntologyPredicateDefinition` (`directionality`, `isSymmetric`, `isTransitive`, `allowedProperties`, `evidenceRequired`).
- `/server/global-intelligence/config.ts` — updated `getGieConfigSummary()` phase to `'GIE-04'`.
- `/server/db/postgresMigrations.ts` — registered migration version `15` (`015_gid_relationships`).
- `/server/global-intelligence/routes.ts` — mounted `/relationships` and `/graph` sub-routers when `relationshipService` is provided.
- `/server/global-intelligence/index.ts` — exported GIE-04 modules.
- `/server.ts` — instantiated `RelationshipService` and passed it to `createGieRouter()`.
- `/tests/gie02_ontology_foundation.test.ts` — allowed `'GIE-04'` in `/api/v1/gie/status` phase check (seed ontology ID list assertion preserved untouched).
- `/tests/gie03_entity_intelligence.test.ts` — allowed `'GIE-04'` in `/api/v1/gie/status` phase check.

---

## 2. Database Schema (Migration 015 — Strictly Additive)

Eight new `gid_relationship_*` tables (zero `ALTER TABLE`, zero references to `mi_kg_entities`, `mi_kg_edges`, `mi_chunk_embeddings`, or `pgvector`):
1. `gid_relationship_mentions` — raw extracted mentions with verbatim quote, offsets, language/script, provenance, licence metadata, and SHA-256 content fingerprint.
2. `gid_relationship_candidates` — ontology-mapped proposed triples with separate confidence dimensions (`extractionConfidence`, `entityLinkingConfidence`, `evidenceQuality`, `probabilityCalibrated: false`), validation issues, and review status.
3. `gid_relationship_assertions` — canonical deduplicated graph edges scoped by `tenant_scope` with bi-temporal bounds (`observed_at`, `valid_from`, `valid_until`, `first_observed_at`, `last_observed_at`, `last_verified_at`), verification status (`unverified`, `corroborated`, `verified`, `contested`, `deprecated`), and corroboration/contradiction counters.
4. `gid_relationship_evidence` — immutable provenance pointers (`raw_artifact_id`, `raw_artifact_version_id`, `evidence_record_id`, `temporal_snapshot_id`), polarity (`supports`/`contradicts`), reliability tier, exact quote, and source rights metadata.
5. `gid_relationship_observations` — individual supporting/contradicting sightings with `is_independent` and `dedup_reason` for syndication/echo-chamber protection.
6. `gid_relationship_properties` — typed assertion properties backed by `source_evidence_id`.
7. `gid_relationship_history` — non-destructive audit log of creation, corroboration, deduplication, contradiction, temporal ending, and review decisions.
8. `gid_relationship_review_queue` — governed human-steward review items (`ambiguous_predicate`, `unknown_predicate`, `ontology_violation`, `conflicting_evidence`, `weak_source_support`, `temporal_uncertainty`, `duplicate_suspect`, `high_impact_assertion`, `unsupported_inference`).

---

## 3. Core Capabilities Implemented

- **Governed L2 Ontology Extension (`domain.relationships`):** Defines `Patent` and `Project` types plus predicates `FOUNDED`, `FOUNDED_BY`, `MANUFACTURES`, `SUPPLIES`, `SUPPLIED_BY`, `FUNDED`, `COMPATIBLE_WITH` (symmetric), `DESCRIBES`, `OCCURRED_IN`, and `ACQUIRED_BY` (inverse of core `ACQUIRES`). Installed explicitly via `installRelationshipOntologyExtension()` using the official `createOntology` → `createDraftVersion` → `publishVersion(manualReviewConfirmed: true)` workflow requiring a platform admin.
- **Validation (`relationshipValidator.ts`):** Reuses GIE-02 `validateTripleSignature()`, validates allowed property schemas, enforces `validFrom <= validUntil`, and canonicalizes symmetric edge endpoints so `(A, COMPATIBLE_WITH, B)` and `(B, COMPATIBLE_WITH, A)` deduplicate to one assertion.
- **Deterministic Multilingual Extraction (`relationshipExtractor.ts`):** Zero mandatory LLM dependency. Extracts EN, FR, AR, and KO direct relationship patterns with optional `RelationshipExtractorPlugin` hook, parses temporal year bounds, detects hedging/negation, strips control characters, and preserves verbatim quotes.
- **Evidence, Syndication Dedup & Contradictions (`relationshipService.ts`):**
  - Missing `exactQuote` rejected with `400 EVIDENCE_REQUIRED`.
  - Single weak source (`weak_unverified`) never auto-accepts; queued for review.
  - Syndicated reprints (identical content fingerprint or same `sourceGroupKey` + polarity) are recorded for audit without inflating `independentCorroborationCount`.
  - Multiple independent sources promote `unverified` → `corroborated`.
  - Contradictions preserve all prior supporting evidence and transition the assertion to `contested`.
- **Non-Destructive Bi-Temporal History:** Supports `endRelationship()` (admin/owner role required, rejects `validUntil < validFrom`), `asOf` historical filtering, and full audit history.
- **Bounded, Cycle-Safe Graph Query Engine (`graphQueryEngine.ts`):** Indexed BFS over SQLite/PostgreSQL (no Neo4j/AGE/recursive SQL) with hard-clamped budgets (`maxDepth <= 5`, `maxNodes <= 250`, `maxRelationships <= 500`, `timeoutMs <= 5000`), path cycle prevention, predicate & temporal filters, symmetric edge handling, strict tenant scoping, and batched evidence hydration (no N+1 queries).
- **HTTP API (`/api/v1/gie/relationships/*` and `/api/v1/gie/graph/traverse`):** Feature-flag gated (`503 GIE_DISABLED` when off), authenticated via `requireTenantAuth`, Zod-validated, role-guarded (`403` for viewers on mutations/reviews), and tenant-isolated (`404` cross-tenant).

---

## 4. Verification & Test Results

### GIE Test Suite (`node --test tests/gie02_ontology_foundation.test.ts tests/gie03_entity_intelligence.test.ts tests/gie04_relationship_intelligence.test.ts`)
- **Result:** **21 / 21 passed, 0 failed** (duration: `4116 ms`)
  - GIE-02: `6 / 6` passed
  - GIE-03: `7 / 7` passed
  - GIE-04: `8 / 8` passed (migration UP/DOWN/re-UP idempotency, ontology extension & validation, EN/FR/AR/KO extraction & GIE-03 guardrail, evidence/syndication/contradictions, bi-temporal `asOf`, bounded cycle-safe traversal & tenant isolation, HTTP API security & prompt-injection inertness, synthetic benchmark)

### Full Existing Regression Suite (`npm test`)
- **Result:** Exit code `0` — **`163` total, `161` passed, `0` failed, `2` skipped** (duration: `81182 ms`).

### Synthetic Reproducible Benchmark (NOT Real-World Evaluation)
> **Disclosure:** The measurements below are from an automated, in-memory SQLite synthetic benchmark (`10` curated multilingual sentences and a `40`-node / `39`-edge synthetic graph). They are **not** real-world corpus accuracy or production PostgreSQL throughput metrics.

| Metric | Measured Value |
|---|---|
| Documents (synthetic) | `10` (EN, FR, AR, KO) |
| Extraction Precision | `1.0000` |
| Extraction Recall | `1.0000` |
| Predicate Accuracy | `1.0000` |
| Total Extraction Time | `0.488 ms` |
| Graph Nodes / Edges | `40` / `39` |
| Avg 4-Hop Traversal Latency (with evidence) | `1.152 ms` (10 runs) |
| Heap Delta | `-1.928 MB` |

### PostgreSQL Runtime Status
- **Tested on live PostgreSQL:** **No** (no live PostgreSQL instance is provisioned in this workspace). Migration `015_gid_relationships.up.sql` is registered in `postgresMigrations.ts` with `$1` parameterized queries for dual-driver parity, and UP/DOWN/re-UP idempotency was verified on SQLite (`node:sqlite`).

---

## 5. Deviations & Known Limitations

- **Explicit Ontology Extension Install:** `domain.relationships` is intentionally not auto-seeded inside `OntologyService.ensureSeeded()` to preserve GIE-02's locked seed ontology contract (`core.v1`, `domain.technology`, `domain.finance`). It is installed via `installRelationshipOntologyExtension()` or `POST /api/v1/gie/relationships/extension/install` (platform admin only).
- **Document-Level `entityHints`:** Added optional `entityHints` to `extractFromText()` so callers that resolve entities with GIE-03 identifiers/context can pass resolved IDs without lowering GIE-03's name-only anti-false-merge guard.
- **Arabic & Hedged Verb Fixes During Testing:** Updated Arabic object regex to avoid truncating object spans and added modal-guarded base English verbs (`might/may/could acquire|supply|manufacture|fund`) so hedged mentions route to review as inferred candidates.
- **Known Limitations:**
  - Lightweight sentence splitting (`[^.!?\n؛。]+`) can split on periods inside corporate abbreviations like `Inc.` or `S.A.` in raw prose.
  - Deterministic regex extraction covers common EN/FR/AR/KO patterns; broader linguistic coverage requires optional `RelationshipExtractorPlugin` adapters in future phases.
  - Confidence dimensions are heuristic (`probabilityCalibrated: false`), not empirically calibrated probabilities.
  - No live PostgreSQL load/concurrency test was executed in this environment.

---

## 6. Security & Isolation Summary

- **Parameterized Queries:** All SQLite and PostgreSQL statements bind values via parameters (`?` / `$1`); untrusted text and SQL-like payloads remain inert data.
- **Authentication & Role Controls:** Inherited `requireTenantAuth` middleware, strict `tenant_scope` checks (`404` on cross-tenant access), admin/owner checks on temporal updates and review decisions (`403` for viewers), and platform-admin check for installing L2 ontology extensions.
- **Resource & Injection Guardrails:** Zod input size caps, hard-clamped graph traversal depth/node/relationship/timeout limits, cycle detection, feature flag disabled by default (`ORIGINZERO_GIE_ENABLED=false`), and prompt-injection/control-character sanitization in extracted quotes.
- **No Hardcoded Secrets or New Runtime Dependencies:** Zero new packages added and zero credentials stored in source code.

---

**Next Action:** Stopped at end of GIE-04. Awaiting explicit approval before proceeding to GIE-05.
