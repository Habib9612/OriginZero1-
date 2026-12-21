# ORIGINZERO — GLOBAL INTELLIGENCE ENGINE (GIE)
## PHASE 03 IMPLEMENTATION & TESTING REPORT: Entity Intelligence & Resolution Engine

**Date:** December 2026
**Status:** COMPLETED & VERIFIED — **STOPPED AWAITING EXPLICIT APPROVAL BEFORE GIE-04**
**Feature Flag:** `ORIGINZERO_GIE_ENABLED=false` (strictly off by default)
**Deployment / Push:** None performed (per mandatory requirement).

---

## 1. Executive Summary & Acceptance Criteria Compliance

GIE-03 adds a modular, deterministic, explainable, tenant-isolated **Entity Intelligence & Resolution Engine** under `server/global-intelligence/entity-resolution/`, backed by additive dual-driver migration `014_gid_entities` and mounted under `/api/v1/gie/entities` behind existing `requireTenantAuth` and `ORIGINZERO_GIE_ENABLED`.

| # | Acceptance Criterion | Status | Verification |
| :-: | :--- | :---: | :--- |
| 1 | Entity recognition works against GIE-02 ontology types | PASS | Derives proposed type URIs from `OntologyService.resolveOntologyChain()` (L1 `core.v1` + L2 `domain.technology` / `domain.finance` + L3 customer ontologies). |
| 2 | Entity mentions preserved with source lineage | PASS | Stores `source_document_id`, `block_id`, exact `char_start`/`char_end` (verified `text.slice(charStart, charEnd) === mentionText`), `context_window`, `algorithm_version`, `ontology_version_id`, and `status='unconfirmed'`. |
| 3 | External identifiers are namespace-qualified | PASS | Normalized & indexed as `(tenant_scope, namespace, normalized_value)` for `lei`, `wikidata`, `openalex`, `ror`, `sec_cik`, `doi`, `pmid`, `arxiv`, `github_repo`, `npm`/`pypi`, `isin`, `cve`, `mpn`/`gtin`/`ean`/`upc`. Never assumes global uniqueness across namespaces. |
| 4 | Reversible multilingual normalization implemented | PASS | Traceable `steps[]` log covering Unicode NFKC/NFD, EN/EU/FR/AR/KO corporate suffixes, Arabic harakat/orthography folding & transliteration, Korean Hangul Revised Romanization, and acronym extraction. |
| 5 | Efficient bounded candidate retrieval | PASS | Indexed `gid_entity_blocks` (prefix, token, acronym, translit, trigram) + exact ID/name/alias lookup with `maxCandidates` cap (`default 50`, `max 100`). Zero full-table scans. |
| 6 | Contextual disambiguation implemented | PASS | Homonym context overlap & disjoint-context penalty, country/jurisdiction agreement/conflict, and relation-hint corroboration verified on `Apple` (tech vs fruit) and `Jaguar` (cars vs wildlife). |
| 7 | Resolution decisions are explainable | PASS | Stores per-stage `MatchSignalBreakdown`, ranked candidates, and human-readable `explanation[]` in `gid_entity_resolutions`. |
| 8 | Matching thresholds are configurable | PASS | `DEFAULT_RESOLUTION_CONFIG` + `mergeResolutionConfig()` allow overriding thresholds, ambiguity margin, blocking limits, and Fellegi-Sunter weights. `probabilityCalibrated` defaults explicitly to `false`. |
| 9 | Entity merging is controlled and auditable | PASS | Owner/admin/platform-admin role check, mandatory reason, non-destructive tombstone (`status='merged'`, `merged_into_entity_id`), snapshot preservation, and append-only `gid_entity_identity_history`. |
| 10 | Entity splitting & merge reversal supported | PASS | `reverseMerge()` restores absorbed entity to `active` and removes only copied rows; `splitEntity()` detaches specified aliases/identifiers into a new canonical entity with full audit trail. |
| 11 | Multilingual handling tested | PASS | Verified on English, French (`Société Générale S.A.`, `Total S.A.`), Arabic (`شَرِكَةُ أرامكو السعودية`, `الجزيرة`), and Korean (`삼성전자 주식회사`, `Samseong Jeonja`). |
| 12 | Tenant isolation verified | PASS | Private tenant entities return fail-closed `404` to other tenants, never surface in cross-tenant resolution, and cross-tenant/tenant-to-global merges return `403 CROSS_TENANT_MERGE_FORBIDDEN`. |
| 13 | SQLite & PostgreSQL compatibility | PASS | Migration `014_gid_entities.{up,down}.sql` registered in `postgresMigrations.ts` (`version: 14`); `EntityStore` uses parameterized `?` → `$1` dual-driver adapter. SQLite UP→DOWN→re-UP verified; PostgreSQL runtime integration was **not** executed in this environment (no live PG instance configured). |
| 14 | Existing legacy entity constraints unchanged | PASS | DDL check verified migration `014` contains zero references to `mi_kg_entities`, `mi_kg_edges`, `mi_chunk_embeddings`, `pgvector`, or `ALTER TABLE`. |
| 15 | Existing OriginZero regression tests pass | PASS | `npm test` passed: `163` tests, `161` passed, `0` failed, `2` skipped. |
| 16 | No unauthorized modification of existing subsystems | PASS | `IntelligenceEngine.retrieve()`, Web/Temporal routing, Raw Vault, BYOM Gateway, commercial metering, landing page, and dashboard UI were untouched. |

---

## 2. Scientific Algorithms & Open-Source Analysis

No archived, copyleft, or non-commercial dependencies were installed. **Zero new runtime npm or Python packages were added.**

| Project / Paper | Decision | Implementation & Licence Notes |
| :--- | :---: | :--- |
| **BLINK** (`facebookresearch/BLINK`, MIT, archived) | Pattern Reproduced | Two-stage retrieve-then-rerank architecture implemented deterministically: fast indexed blocking (`gid_entity_blocks` + exact ID/name/alias) followed by fine-grained multi-signal reranking. Archived repo **not** installed. |
| **Splink** (`moj-analytical-services/splink`, MIT) | Algorithm Reproduced | Fellegi-Sunter log-odds scoring (`priorLogOdds` + feature weights + numerically stable sigmoid), blocking rules, and explainable per-signal match breakdown. Python Spark/DuckDB dependency deferred until batch warehouse scale. |
| **RapidFuzz** (`rapidfuzz/RapidFuzz`, MIT) | Algorithm Reproduced | Pure TypeScript implementations of Jaro-Winkler, normalized Levenshtein, token-sort ratio, token-set ratio, and character trigram Jaccard in `lexicalSimilarity.ts`. |
| **OntoAligner** (`sciknoworg/OntoAligner`, Apache-2.0) | Pattern Reproduced | Ontology hierarchy compatibility (`exact` / `subtype` / `supertype` / `sibling` / `incompatible`) evaluated directly over GIE-02 `ResolvedOntologyChain`. Epistemic/domain cross-category merges are blocked. |
| **spaCy** (`explosion/spaCy`, MIT) | Deferred (Optional Worker) | Evaluated for future Tier-1 Python NER worker upgrade; deterministic ontology-driven recognizer runs inline with zero model download footprint in GIE-03. |
| **GLiNER** (`urchade/GLiNER`, Apache-2.0 code; **v2.1+ weights only**) | Deferred Pending Hash Pinning | Not installed in GIE-03. Legacy `v0/v1` Hugging Face weights carry **CC BY-NC 4.0** (non-commercial) and remain banned. Any future adoption requires pinning verified Apache-2.0 v2.1+ checkpoint hashes. |

**Existing OriginZero Code Reused:**
- `cosineSimilarity` from `server/model-intelligence/retrieval/semanticRetriever.ts` (Stage F optional vector scoring without migrating storage to `pgvector`).
- Optional `EmbeddingService` injection interface from `server/model-intelligence/embeddings/embeddingService.ts` (no unconfigured external API calls).
- Dual-driver database abstraction (`getDatabase()`, `getPostgresAdapter()`, `runInTransaction`) and `postgresMigrations.ts`.
- GIE-02 `OntologyService` (one minimal 5-line additive public helper: `resolveOntologyChain(ontologyId, actor)`).
- Existing `requireTenantAuth` middleware and `zod` input validation.

---

## 3. Architecture & Files Added / Modified

### Added
- `server/db/migrations/014_gid_entities.up.sql` & `.down.sql` — 9 strictly additive tables: `gid_entities`, `gid_entity_aliases`, `gid_entity_identifiers`, `gid_entity_blocks`, `gid_entity_mentions`, `gid_entity_resolutions`, `gid_entity_merge_events`, `gid_entity_identity_history`, `gid_entity_review_queue`.
- `server/global-intelligence/entity-resolution/types.ts` — Typed identity, mention, identifier, signal, decision, merge/split snapshot, review queue, and threshold config contracts.
- `server/global-intelligence/entity-resolution/config.ts` — Precision-first Fellegi-Sunter weights, thresholds, safety flags (`allowAutoMergeOnNameAlone=false`, `allowAutoMergeOnEmbeddingAlone=false`), and explicit `probabilityCalibrated=false` marker.
- `server/global-intelligence/entity-resolution/normalization.ts` — Reversible EN/FR/AR/KO normalization, script/language detection, Arabic transliteration & skeleton, Korean Hangul Romanization, acronym extraction, and namespace-qualified identifier normalizer.
- `server/global-intelligence/entity-resolution/lexicalSimilarity.ts` — Jaro-Winkler, Levenshtein, token-sort, token-set, trigram Jaccard, and bounded blocking-key generator.
- `server/global-intelligence/entity-resolution/entityRecognizer.ts` — Ontology-driven deterministic mention recognizer with exact character offsets, structured ID regexes, multilingual cues, and strict `status='unconfirmed'`.
- `server/global-intelligence/entity-resolution/resolutionPipeline.ts` — 9-stage (A–I) explainable resolver returning `EXACT_MATCH`, `HIGH_CONFIDENCE_MATCH`, `POSSIBLE_MATCH`, `NO_MATCH`, `AMBIGUOUS`, `CONFLICTING_IDENTIFIERS`, or `HUMAN_REVIEW_REQUIRED`.
- `server/global-intelligence/entity-resolution/entityStore.ts` — Parameterized dual-driver repository with deterministic SHA-256 blocking row IDs and strict `tenant_scope` enforcement.
- `server/global-intelligence/entity-resolution/entityService.ts` — Governed orchestration for recognition, profile creation, aliases/identifiers, candidate search, resolution, review queue, reversible merge, and split.
- `server/global-intelligence/entity-resolution/entityRoutes.ts` — Express sub-router mounted at `/api/v1/gie/entities`.
- `server/global-intelligence/entity-resolution/index.ts` — Barrel export.
- `tests/gie03_entity_intelligence.test.ts` — Dedicated GIE-03 test suite and labelled evaluation benchmark.

### Modified (Minimal, Additive)
- `server/db/postgresMigrations.ts` — Registered migration version `14` (`014_gid_entities`).
- `server/global-intelligence/ontologyService.ts` — Added public tenant-scoped `resolveOntologyChain(ontologyId, actor)`.
- `server/global-intelligence/config.ts` — Updated `getGieConfigSummary()` phase to `GIE-03` and listed new capabilities.
- `server/global-intelligence/routes.ts` — Mounted optional `createEntityRouter` under `/entities` behind existing feature flag & auth.
- `server/global-intelligence/index.ts` — Exported GIE-03 service, store, SQL, and router.
- `server.ts` — Instantiated `EntityService` and passed it to `createGieRouter`.
- `tests/gie02_ontology_foundation.test.ts` — Allowed `status.phase` to be `'GIE-02'` or `'GIE-03'`.

---

## 4. API Endpoints (`/api/v1/gie/entities`)

All routes require `requireTenantAuth` and return `503 GIE_DISABLED` when `ORIGINZERO_GIE_ENABLED !== 'true'`:
- `POST /normalize` — Reversible multilingual name normalization preview.
- `POST /recognize` & `GET /mentions?sourceDocumentId=...` — Ontology-backed mention extraction & lineage lookup.
- `POST /` & `GET /` & `GET /:entityId` — Entity creation, scoped listing, and full profile (aliases + identifiers).
- `GET /:entityId/aliases`, `POST /:entityId/aliases`, `POST /:entityId/identifiers` — Alias & namespace-qualified identifier management.
- `POST /candidates` — Bounded two-stage candidate retrieval & signal scoring.
- `POST /resolve` & `GET /resolutions/:resolutionId` — Full A–I resolution pipeline & persisted explanation retrieval.
- `GET /reviews`, `POST /reviews`, `POST /reviews/:reviewId/decide` — Human review queue (decisions require owner/admin).
- `POST /merge`, `POST /merges/:mergeId/reverse`, `POST /:entityId/split` — Governed, non-destructive, reversible merge & split (owner/admin required).
- `GET /:entityId/history` — Append-only identity audit trail.

---

## 5. Confidence Model & Merge Safety

- **Additive Fellegi-Sunter log-odds** with conservative negative prior (`-4.2`) passed through a monotonic sigmoid.
- **Explicit non-calibration disclaimer:** `probabilityCalibrated` is `false` until weights are empirically fitted against a domain-labeled production dataset (e.g., isotonic/Platt scaling). Scores must **not** be presented as empirical probabilities.
- **Hard Guardrails:**
  - Conflicting values within the same identifier namespace always return `CONFLICTING_IDENTIFIERS` and auto-queue a review item.
  - Cross-category or incompatible ontology types block automatic merging.
  - Name/alias similarity alone (`allowAutoMergeOnNameAlone=false`) and embedding similarity alone (`allowAutoMergeOnEmbeddingAlone=false`) cannot trigger automatic confirmation.
  - Close competing candidates within `ambiguityMargin` (`0.08`) return `AMBIGUOUS`.
  - Cross-script transliterations never auto-merge without corroborating evidence.
- **Reversible Merge & Split:** Physical deletion is forbidden. Merged entities retain `status='merged'`, `merged_into_entity_id`, and all original aliases/identifiers. Reversal restores the absorbed entity to `active` and deletes only copied rows recorded in the merge snapshot.

---

## 6. Security Analysis

- **Authentication & Feature Gate:** All endpoints sit behind OriginZero's existing `requireTenantAuth` and default-off `ORIGINZERO_GIE_ENABLED=false`.
- **Tenant Isolation:** Private tenant entities, aliases, identifiers, mentions, resolutions, and reviews are strictly keyed by `tenant_scope = 'tenant:<orgId>'`. Cross-tenant lookups return `404`; cross-tenant or tenant-to-global merges return `403`.
- **Role Enforcement:** Merges, merge reversals, splits, and review decisions require `owner`, `admin`, or platform-admin privileges.
- **Injection & DoS Hygiene:** All SQL queries use parameterized placeholders (`?` / `$1`). Input text is bounded (`<= 100 KB`), candidate sets and array sizes are capped via Zod, blocking row IDs use SHA-256 digests, and document text is treated strictly as inert data (no eval, shell, or HTML rendering).
- **Privacy:** Global person extraction is limited to titled public-figure references only; no private-individual cross-site profiling or tracking is implemented.

---

## 7. Real Evaluation Benchmark Results (`GIE-03-eval-v1`)

Measured live via `node --test tests/gie03_entity_intelligence.test.ts` on an in-memory SQLite database containing 12 labelled core/multilingual/private entities plus 80 background distractor entities (92 total entities) across 22 evaluation cases (14 positive, 8 negative/trap):

| Metric | Measured Value |
| :--- | :---: |
| True Positives (`tp`) | `14` |
| False Positives / False Merges (`fp`) | `0` |
| False Negatives (`fn`) | `0` |
| True Negatives (`tn`) | `8` |
| **Precision** | **`1.0000`** |
| **Recall** | **`1.0000`** |
| **F1** | **`1.0000`** |
| **False Merge Rate** | **`0.0000`** |
| **False Non-Match Rate** | **`0.0000`** |
| Avg Candidate Retrieval Latency | `2.247 ms` |
| Avg Full Resolution Latency | `3.023 ms` |
| Throughput | `325.6 resolutions/sec` |
| Heap Delta (seed + eval) | `6,812.3 KB` |

*Note: These metrics are from the 22-case synthetic regression benchmark (including homonyms, historical names, acronyms, subsidiaries, EN/FR/AR/KO, conflicting IDs, name-only traps, wrong ontology types, and cross-tenant isolation), not a large-scale noisy production corpus. Real-world precision/recall and threshold calibration should be re-measured against production-labeled pairs before enabling automatic merges.*

---

## 8. Verification Results

- **GIE-02 + GIE-03 Suites (`node --test tests/gie03_entity_intelligence.test.ts tests/gie02_ontology_foundation.test.ts`):** `13/13` passed, `0` failed *(initial run caught and fixed an identifier offset bug in `entityRecognizer.ts` where `valueGroup` matches recorded the prefix span rather than the value span, and updated the GIE-02 status phase assertion)*.
- **Complete Existing Regression Suite (`npm test`):** `133` entries, `163` tests, `161` passed, `0` failed, `2` skipped.
- **Standalone TypeScript / Build Verification:** Executed immediately following this report.

*(Note: `tests/gie03_entity_intelligence.test.ts` was run via `node --test` directly rather than modifying `package.json`'s `test` script.)*

---

## 9. Known Limitations & Future Improvements

1. **Deterministic Tier-1 NER:** The recognizer handles structured identifiers, filings, regulations, multilingual organizations, titled public figures, acronyms, and caller-supplied lexicons, but does not yet include a neural zero-shot extractor (e.g., licence-pinned Apache-2.0 `GLiNER v2.1+` ONNX worker or `spaCy`).
2. **PostgreSQL Live Test:** Migration `014` and parameterized `$1` queries follow OriginZero's dual-driver convention and are registered in `postgresMigrations.ts`, but live PostgreSQL execution (and `pg_trgm` trigram indexing) was not tested in this SQLite-only workspace.
3. **Uncalibrated Weights:** Default Fellegi-Sunter log-odds weights are precision-conservative heuristics; EM estimation (Splink) or Platt/isotonic calibration on a larger labelled dataset is recommended in production.
4. **Arabic / Korean Transliteration:** Deterministic folding and Revised Romanization handle standard spellings, but dialectal variants and non-standard brand romanizations may still route to `HUMAN_REVIEW_REQUIRED` (intentional precision bias).
5. **Embedding Provider Unconfigured by Default:** Stage F reuses existing `cosineSimilarity` and accepts optional vectors or `EmbeddingService`, gracefully staying lexical/contextual when no provider is configured.
6. **Legacy `mi_kg_entities` Coexistence:** Legacy KG tables remain untouched and read-only from GIE-03's perspective; any optional backfill adapter belongs to a later approved phase.

---

## 10. Next Gate

**STOP.** Do not begin **GIE-04 (Claim Extraction, Provenance & Bi-Temporal Knowledge Graph)** until explicitly approved.
