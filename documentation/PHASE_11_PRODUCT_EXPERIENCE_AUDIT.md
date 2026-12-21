# Phase 11 — Full Product Experience Audit

**Document Version:** 1.0.0  
**Date:** December 20, 2026  
**Status:** Audit Complete — Pre-Implementation Baseline  
**Scope:** Public Marketing Website, Navigation, Subpages, Developer Documentation, and Pricing

---

## Executive Summary

Across Phases 1 through 10, OriginZero evolved from an intelligent web retrieval proxy into a unified enterprise infrastructure platform comprising:
1. **Web Intelligence**: GHOST → LITE → EDGE → LIVE multi-tier web extraction and source intelligence.
2. **Temporal Intelligence**: URL snapshots, DOM/text diffs, and change monitoring.
3. **AI Model Intelligence**:
   - Raw Vault immutable document and file preservation.
   - Structured document extraction (Readability, Trafilatura, PDF, DOCX, XLSX, OCR).
   - Knowledge Spaces with multi-tenant governance, exclusion rules, and training consent controls.
   - Hybrid Retrieval (lexical BM25, semantic vector search, Reciprocal Rank Fusion, evidence attribution).
   - BYOM Gateway supporting OpenAI, Anthropic, Gemini, DeepSeek, Ollama, and custom inference models.
   - AI Workspace for grounded Q&A, citation verification, and automated abstention.
   - Universal Connector Framework (Google Drive, Notion, Slack, GitHub, SharePoint, PostgreSQL, REST).
   - Training Studio for dataset preparation, synthetic instruction generation, and JSONL/Parquet export.
   - Model Evaluation Suite for faithfulness, relevance, correctness, latency, and cost benchmarking.
   - Continuous Intelligence & ModelOps for drift detection, SLA alerts, and tracing.
4. **Commercial Platform & Developer Experience**:
   - 10-step onboarding with `first_api_request` activation milestone.
   - Unified idempotent usage metering across 12 meters.
   - Configurable database pricing tiers (`FREE`, `DEVELOPER`, `PRO`, `BUSINESS`, `ENTERPRISE`).
   - Provider-independent billing (Stripe, Paddle MoR, Manual Wire/PO).
   - Official TypeScript and Python SDKs, OpenAPI 3.1 Explorer, and Model Context Protocol (MCP) server.

### The Problem
The public marketing website (`/`, `/api`, `/mcp`, `/pricing`, `/docs`) and primary navigation currently reflect only the initial **Web Intelligence** proxy capabilities. The entire **AI Model Intelligence** product suite—accounting for 8 of the 10 completed architectural phases—is absent from the public brand narrative, navigation, and product pages.

---

## Detailed Page-by-Page Audit

### 1. Landing Page (`/` — `src/components/sections/`)

| Section | Current Content | Deficiencies & Outdated Claims | Required Phase 11 Changes | Action |
| --- | --- | --- | --- | --- |
| **Header & Nav** (`site-header.tsx`, `navigation.ts`) | Single flat nav: Pipeline, API, MCP, Pricing, Docs. | No dropdowns. Zero mention of Temporal Intelligence or AI Model Intelligence. | Restructure into 3 clear categories: **Product** (Web Intelligence, Temporal Intelligence, AI Model Intelligence Hub + 8 capabilities), **Developers** (API, MCP, SDKs, Explorer, Docs), and **Resources** (Use Cases, Security, Pricing). | Update |
| **Hero** (`hero.tsx`) | "Web access your AI agents can rely on. One retrieval API and MCP server across GHOST, LITE, EDGE, LIVE." | Focuses exclusively on web scraping. Does not introduce private enterprise data, Knowledge Spaces, or model connectivity. | Rewrite to establish the complete 3-layer intelligence platform: Web Intelligence, Temporal Intelligence, and governed AI Model Intelligence connecting private business data to AI models. | Update |
| **The Problem & Solution** | Currently absent on landing page. Jumps directly from Hero to LogoCloud and Web Features. | Prospects do not see why AI models hallucinate or lack controlled, current, and reliable private context. | Add dedicated problem/solution section: AI models lack governed business context, verified citations, and reliable grounding. OriginZero provides the continuous intelligence infrastructure. | Create |
| **Intelligence Layers** (`platform-pathways.tsx`) | 4 boxes linking to API, MCP, Pricing, Docs. | Treats APIs and pricing as platform layers instead of describing the 3 core intelligence engines. | Redesign into the **Three Intelligence Engines**: (1) Web Intelligence, (2) Temporal Intelligence, (3) AI Model Intelligence. | Update |
| **AI Model Intelligence Workflow** | Completely missing. | No visual or technical explanation of Connectors → Raw Vault → Extraction → Knowledge Spaces → Hybrid Retrieval → BYOM Models → Grounded AI Workspace. | Add interactive/visual 6-step Model Intelligence pipeline demonstrating how private data turns into evidence-backed model inferences. | Create |
| **Connectors & Integrations** | Completely missing. | Does not advertise Google Drive, Notion, Slack, GitHub, SharePoint, PostgreSQL, or REST integrations. | Add Universal Connectors showcase with real supported protocols, incremental sync, and permission mapping. | Create |
| **Governed Knowledge & Evidence** | Completely missing. | No mention of Knowledge Spaces, redaction rules, training consent flags, or evidence lineage. | Add Governance & Evidence highlight showing citations, source verification, and training consent enforcement. | Create |
| **BYOM Connectivity** | Completely missing. | Prospects assume OriginZero is locked to one LLM vendor. | Add BYOM Gateway section showing OpenAI, Anthropic, Gemini, DeepSeek, and local Ollama model support with zero credential exposure. | Create |
| **Training & Evaluation** | Completely missing. | Fails to show that OriginZero prepares fine-tuning datasets and runs automated model benchmarks. | Add Training Studio & Evaluation highlight showing synthetic Q&A generation, faithfulness scoring, and model comparisons. | Create |
| **ModelOps & Observability** | Completely missing. | No mention of drift detection, latency percentiles, or SLA alerting. | Add Continuous Intelligence & ModelOps section showing trace monitoring, extraction failure alerts, and cost tracking. | Create |
| **Developer Quickstart & SDKs** (`sdk-section.tsx`) | Displays only `POST /api/retrieve`. | Lacks TypeScript SDK, Python SDK, OpenAPI 3.1 Explorer, and Model Intelligence endpoint examples. | Expand to show tabbed code examples across Web Retrieval, Space Hybrid Search, AI Workspace Chat, and Vault Upload in cURL, TypeScript, and Python. | Update |
| **Pricing Preview** (`pricing-preview.tsx`) | Hardcoded layer prices: $0.0001 / $0.0005 / $0.0050. | Outdated. Does not reflect Phase 10 configurable tiers (`FREE`, `DEVELOPER`, `PRO`, `BUSINESS`, `ENTERPRISE`). | Connect to real monthly/annual subscription tiers matching `mi_subscription_plans`. | Update |
| **Call to Action** (`cta.tsx`) | Interactive volume slider for web requests only. | Irrelevant for customers wanting Knowledge Spaces, document extraction, and model governance. | Offer dual pathway: "Start Free Workspace" (instant self-service onboarding) and "Explore Developer SDKs". | Update |

---

### 2. Pricing Page (`/pricing` — `src/components/pages/PricingPage.tsx`)

- **Existing Purpose**: Describe cost structure and plan tiers.
- **Current Content**: Displays static request-based cards and $0.0001/$0.0005/$0.0050 layer pricing.
- **Missing Capabilities**:
  - Missing database-driven monthly and annual billing toggles.
  - Missing resource limits: included AI tokens, Vault storage gigabytes, active connectors, Knowledge Spaces, evaluation runs, and concurrency.
  - Missing overage rates and spending cap controls.
  - Missing Paddle Merchant-of-Record (VAT/GST) and Enterprise Purchase Order options.
- **Broken / Suboptimal CTAs**: Directs all clicks to `/register` without pre-selecting tier or reflecting authenticated user status.
- **Required Changes**:
  - Update to show real database-backed plans: Free ($0), Developer ($29/mo), Pro ($79/mo), Business ($249/mo), and Enterprise (Custom).
  - Add Monthly vs Annual toggle (with 2 months free discount).
  - Include feature comparison matrix covering Web Intelligence, Vault storage, Knowledge Spaces, BYOM models, evaluation runs, and SLA support.
- **Decision**: **Retain and completely update.**

---

### 3. API Reference Page (`/api` — `src/components/pages/ApiPage.tsx`)

- **Existing Purpose**: REST API developer reference.
- **Current Content**: Explains only `POST /api/retrieve`.
- **Missing Capabilities**: Completely ignores all Phase 1–10 API routes:
  - Vault file upload (`POST /api/model-intelligence/vault/upload`) and artifacts (`GET /api/model-intelligence/vault/artifacts`)
  - Spaces CRUD and governance (`/api/model-intelligence/spaces`)
  - Hybrid search and evidence inspection (`/api/model-intelligence/retrieval/search`, `/evidence/:id`)
  - BYOM models management (`/api/model-intelligence/models`)
  - AI Workspace Q&A (`/api/model-intelligence/workspaces/:id/chat`)
  - Connector catalog and sync (`/api/model-intelligence/connectors`)
  - Training dataset generation (`/api/model-intelligence/datasets`)
  - Evaluation benchmark execution (`/api/model-intelligence/evaluation/runs`)
  - Temporal URL snapshots and diffs (`/api/temporal/snapshot`, `/api/temporal/compare`)
  - Commercial usage metering and quotas (`/api/commercial/usage/events`, `/api/commercial/quotas/check`)
- **Required Changes**: Transform into a comprehensive multi-engine API overview linking directly to the live OpenAPI 3.1 Explorer in the developer portal, with complete request/response schemas for each workflow.
- **Decision**: **Retain and completely update.**

---

### 4. MCP Protocol Page (`/mcp` — `src/components/pages/McpPage.tsx`)

- **Existing Purpose**: Setup guide for Model Context Protocol assistants (Claude Desktop, Cursor).
- **Current Content**: Describes basic web retrieval tool.
- **Missing Capabilities**: OriginZero's production MCP server (`server/mcp/mcpServer.ts`) exposes 6 tools:
  1. `web_retrieve`: Intelligent multi-tier web retrieval.
  2. `capture_temporal_snapshot`: Historical preservation.
  3. `diff_temporal_snapshots`: Structural change detection.
  4. `search_knowledge_spaces`: Hybrid search across private Knowledge Spaces.
  5. `get_evidence_record`: Granular citation and chunk lineage.
  6. `ask_workspace`: Grounded AI Workspace queries with evidence validation.
- **Required Changes**: Update tool catalog, provide copy-paste JSON configurations for Claude Desktop and Cursor, and document Bearer token authentication.
- **Decision**: **Retain and update.**

---

### 5. Documentation Hub (`/docs` — `src/components/pages/DocsPage.tsx`)

- **Existing Purpose**: Developer documentation and integration guides.
- **Current Content**: 5 tabs (Quickstart, Auth, Retrieval L1-L3, MCP, Database).
- **Missing Capabilities**: Zero documentation for:
  - Raw Vault & Document Extraction (OCR, Office, PDFs).
  - Knowledge Spaces & Governance policies (confidentiality, redaction, training consent).
  - Hybrid Retrieval Engine (BM25, vector embeddings, RRF, evidence scoring).
  - BYOM Model Setup (API keys, endpoints, credential vault security).
  - AI Workspace implementation and confidence abstention.
  - Universal Connectors (OAuth, webhooks, delta sync).
  - Training Studio (dataset generation, format exports).
  - Model Evaluation (faithfulness, correctness, citation benchmarks).
  - Continuous ModelOps (freshness drift, latency percentiles, alerts).
  - TypeScript SDK (`OriginZeroClient`) and Python SDK (`OriginZeroClient`).
  - OpenAPI 3.1 Specification (`/openapi.json`).
  - Commercial usage metering, idempotency keys, and spending caps.
- **Required Changes**: Expand into a categorized documentation portal covering all 10 architectural layers with runnable code samples and SDK methods.
- **Decision**: **Retain and completely update.**

---

### 6. New Dedicated Product Subpages to Create

To establish OriginZero as a serious enterprise AI infrastructure platform, create the following dedicated product subpages:

1. **`/product/web-intelligence`**: GHOST, LITE, EDGE, LIVE architecture, intelligent routing, anti-bot handling, and cache revalidation.
2. **`/product/temporal-intelligence`**: URL snapshot preservation, structural diffs, content drift detection, and automated change tracking.
3. **`/product/model-intelligence`**: Unified overview of the AI Model Intelligence suite connecting private data to LLMs.
4. **`/product/data-vault`**: Raw Vault immutable storage, SHA-256 verification, version history, and multi-format document extraction.
5. **`/product/knowledge-spaces`**: Governed Knowledge Spaces, access control lists, exclusion filters, redaction rules, and training consent enforcement.
6. **`/product/retrieval-engine`**: Native Hybrid Retrieval engine (lexical BM25, semantic vector search, Reciprocal Rank Fusion, evidence attribution).
7. **`/product/ai-workspace`**: Grounded Q&A interface, evidence inspection, citation verification, and automated abstention policies.
8. **`/product/connectors`**: Universal Connector framework (Google Drive, Notion, Slack, GitHub, SharePoint, PostgreSQL, REST).
9. **`/product/training-studio`**: Dataset preparation, synthetic Q&A generation, quality review, and JSONL/Parquet exports for fine-tuning.
10. **`/product/evaluation`**: Automated model evaluation runs, faithfulness scoring, citation accuracy, and comparative cost/latency analytics.
11. **`/product/model-ops`**: Continuous operational monitoring, freshness drift tracking, extraction health, and SLA alerting.
12. **`/developers/typescript-sdk`**: Official TypeScript SDK guide with installation, client configuration, and all 9 workflow methods.
13. **`/developers/python-sdk`**: Official zero-dependency Python 3 client guide with installation and workflow methods.
14. **`/developers/api-explorer`**: OpenAPI 3.1 specification viewer and interactive endpoint sandbox.
15. **`/resources/use-cases`**: Enterprise scenarios (internal knowledge search, customer support RAG, compliance research, automated agent browsing).
16. **`/resources/security`**: Enterprise security overview (SSRF guards, scrypt API keys, AES-256 credential encryption, zero card storage, RBAC, audit logging).

---

## Conclusion & Proposed Actions
All outdated claims will be updated. Broken links will be replaced with real routes. The navigation will be transformed into an enterprise-grade hierarchical menu. Every subpage will explain the problem it solves, how it works in OriginZero, live backend endpoints used, and a clear CTA into the console.
