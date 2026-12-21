# Phase 11 — Authenticated Dashboard Experience Audit

**Document Version:** 1.0.0  
**Date:** December 20, 2026  
**Status:** Audit Complete — Pre-Implementation Baseline  
**Scope:** Authenticated Console Navigation, Component Hierarchy, AI Model Intelligence Hub, and Cross-Phase Integration

---

## Executive Summary

The OriginZero authenticated console (`/console/*` mounted in `src/components/dashboard/ConsoleShell.tsx`) contains implementations for all 10 architectural phases. However, the existing navigation renders **22 flat navigation items** in an un-categorized sidebar, creating cognitive fatigue and burying the primary commercial value of the platform.

Most critically, the current dashboard does not provide a **dedicated AI Model Intelligence Workspace** or an **AI Model Intelligence Overview**. Instead, the default `/console/overview` view focuses almost entirely on legacy **Web Intelligence** HTTP proxy telemetry (GHOST cache hits, LITE/EDGE/LIVE layer distributions, domain hostnames).

This audit documents the current state, identifies architectural deficiencies, and specifies the redesigned hierarchy required for Phase 11.

---

## Detailed Section Audit

### 1. Main Workspace Overview (`OverviewSection.tsx`)
- **Current State**: Shows 4 Web Intelligence KPIs (Total Requests, GHOST Cache Hit Rate, Latency Avg/P95, Credits Consumed), Recharts Daily Volume, Layer Routing (GHOST/LITE/EDGE/LIVE), latest execution trace, and recent request table. Recently integrated `OnboardingChecklistCard`.
- **Deficiencies**:
  - Contains zero metrics for connected data sources, indexed documents, Knowledge Spaces, connected AI models, grounded answers, or evaluation pass rates.
  - Mixes web-scraping terminology with general workspace onboarding.
- **Required Action**: Retain as the top-level **Multi-Engine Workspace Overview**, but augment it with cross-engine summary telemetry (Web Intelligence, Temporal Snapshots, and AI Model Intelligence) or route users cleanly to dedicated engine hubs.

### 2. Web Intelligence Sections
- **Sections**:
  - `playground` (`PlaygroundSection.tsx`): URL retrieval tester, cache bypass controls, policy selectors.
  - `requests` (`RequestsSection.tsx`): Trace inspection of live web retrievals.
  - `intelligence` (`IntelligenceSection.tsx`): Source Intelligence Registry (SIR) domain profiles.
  - `benchmarks` (`BenchmarksSection.tsx`): Extraction quality and latency benchmarks.
- **Deficiencies**: These 4 items are scattered throughout the flat sidebar list between AI models, billing, and system settings.
- **Required Action**: Group under a dedicated **Web Intelligence** navigation category.

### 3. Temporal Intelligence Section
- **Section**: `temporal` (`TemporalIntelligenceSection.tsx`).
- **Capabilities**: Captures snapshots, computes DOM/Markdown visual diffs, and schedules continuous change detection.
- **Deficiencies**: Appears as a single item in the middle of the sidebar with no clear contextual relationship to either Web Intelligence or Model Intelligence.
- **Required Action**: Group under a dedicated **Temporal Intelligence** navigation category with clear badges for active change tracking schedules.

### 4. AI Model Intelligence Modules (Phases 1–8)
The core Model Intelligence capabilities currently exist across 9 independent sections:
1. `connectors` (`ConnectorsSection.tsx`): Connects Google Drive, Notion, Slack, GitHub, SharePoint, PostgreSQL, and REST.
2. `vault` (`RawVaultSection.tsx`): File upload, immutable artifact storage, version lineage, and file integrity check.
3. `spaces` (`KnowledgeSpacesSection.tsx`): Multi-tenant Knowledge Spaces, access permissions, redaction rules, and training consent flags.
4. `models` (`ModelsSection.tsx`): BYOM provider configuration (OpenAI, Anthropic, Gemini, DeepSeek, Ollama, custom), CredentialVault storage, endpoint tests.
5. `workspace` (`AiWorkspaceSection.tsx`): Grounded multi-turn Q&A, Knowledge Space selection, citation verification, and automated abstention.
6. `retrieval` (`RetrievalLabSection.tsx`): Native hybrid retrieval diagnostics, BM25 lexical ranking, semantic vector search, chunk scores, and evidence lineage.
7. `training` (`TrainingStudioSection.tsx`): Q&A pair and instruction dataset generation from Knowledge Spaces, quality auditing, and JSONL/Parquet export.
8. `modelops` (`ModelOpsSection.tsx`): Model performance summaries, freshness drift monitoring, extraction health, SLA alert rules, and trace logging.
9. `evaluation`: Currently nested within TrainingStudio or ModelOps without a prominent dedicated navigation entry.

**Critical Architectural Gap**:
There is **no unified AI Model Intelligence Overview**! When an enterprise customer wants to know:
- How many data sources are currently synchronized?
- What is the total volume of indexed documents and storage footprint?
- How many Knowledge Spaces and AI models are active?
- What is the monthly retrieval and grounded answer volume?
- What is our model evaluation pass rate, faithfulness score, and citation accuracy?
- Are any data sources experiencing freshness drift or sync failures?
- What are the estimated AI inference and storage costs this billing cycle?

Currently, the customer must manually jump across 9 different screens to assemble this picture.

### 5. Developer Portal Sections
- **Sections**:
  - `keys` (`ApiKeysSection.tsx`): Scoped tenant API keys, scrypt hashing, rotation, and revocation.
  - `playground` (OpenAPI Explorer tab): Live OpenAPI 3.1 specification viewer with curl/TS/Python code snippets.
  - `mcp` (`McpSection.tsx`): Streamable HTTP MCP server setup for Claude Desktop and Cursor.
  - `discovery` (`AiDiscoverySection.tsx`): `llms.txt`, `agents.json`, and machine-readable metadata.
- **Required Action**: Group under a dedicated **Developer Portal** navigation category.

### 6. Operations & Commercial Sections
- **Sections**:
  - `billing` (`BillingSection.tsx`): Phase 10 usage metering across 12 meters, configurable plan upgrades/downgrades, spending caps, estimated unbilled period charges, finalized invoices, and PSP status.
  - `commercial-admin` (`CommercialAdminSection.tsx`): Administrator-only console for tenant accounts, plan modifications, quota overrides, and credit adjustments (strictly restricted to `user.role === 'admin'`).
  - `settings` (`SettingsSection.tsx`): Organization profile, audit logs, team members, security.
- **Required Action**: Group under a dedicated **Workspace & Operations** navigation category.

---

## Proposed Dashboard Information Architecture

To transform the console into an enterprise-grade AI infrastructure experience (inspired by Linear, Stripe, and Langfuse), the navigation hierarchy must be organized into logical product workspaces:

```text
ORIGINZERO WORKSPACE
│
├── PLATFORM OVERVIEW
│   ├── Workspace Overview (/console/overview)
│   └── Projects (/console/projects)
│
├── AI MODEL INTELLIGENCE (Primary Enterprise Workspace)
│   ├── Model Intelligence Hub (/console/model-intelligence) [NEW DEDICATED OVERVIEW]
│   ├── Data Sources (/console/connectors)
│   ├── Raw Vault (/console/vault)
│   ├── Knowledge Spaces (/console/spaces)
│   ├── AI Models (/console/models)
│   ├── AI Workspace (/console/workspace)
│   ├── Retrieval Engine (/console/retrieval)
│   ├── Training Studio (/console/training)
│   ├── Model Evaluation (/console/evaluation) [DEDICATED SECTION]
│   └── ModelOps & Observability (/console/modelops)
│
├── WEB INTELLIGENCE
│   ├── Web Playground (/console/playground)
│   ├── Traced Requests (/console/requests)
│   ├── Source Intelligence (/console/intelligence)
│   └── Web Benchmarks (/console/benchmarks)
│
├── TEMPORAL INTELLIGENCE
│   └── Snapshots & Diffs (/console/temporal)
│
├── DEVELOPER PORTAL
│   ├── API Keys (/console/keys)
│   ├── API Explorer & SDKs (/console/playground?tab=api)
│   ├── MCP Server (/console/mcp)
│   └── AI Discovery (/console/discovery)
│
└── WORKSPACE & OPERATIONS
    ├── Usage & Billing (/console/billing)
    ├── Commercial Admin (/console/commercial-admin) [Admin Only]
    └── Settings (/console/settings)
```

---

## Key Implementation Requirements for the AI Model Intelligence Hub

The new **AI Model Intelligence Overview** component (`ModelIntelligenceOverviewSection.tsx` mounted at `/console/model-intelligence`) must display real, live platform metrics:
1. **Summary KPI Grid**:
   - Total Connected Data Sources (active connectors from `mi_connectors`)
   - Total Indexed Documents & Artifacts (count from `mi_raw_artifacts`)
   - Total Raw Vault Storage Footprint (bytes formatted in MB/GB)
   - Active Knowledge Spaces (count from `mi_knowledge_spaces`)
   - Connected AI Models (count from `mi_model_configs`)
   - Grounded Q&A Messages with Citations (count from `mi_workspace_messages`)
   - Average Model Evaluation Score & Faithfulness (from `mi_evaluation_runs`)
   - Active SLA Alerts & Freshness Drift Warnings (from `mi_monitoring_rules`)
2. **Pipeline Status Flow**: Visual status indicators showing health across Connectors → Vault → Spaces → Models → Retrieval → Workspace.
3. **Active Connectors & Data Freshness**: Real sync status, resource counts, and last synchronization timestamps.
4. **Knowledge Space Governance Summary**: Distribution of spaces by visibility, encryption status, and training consent flags.
5. **BYOM Model Fleet**: List of connected model providers with average inference latency, token volume, and health check status.
6. **Recent Model Intelligence Activity**: Real-time log of recent document uploads, connector synchronizations, evaluations, and grounded workspace turns.
7. **Zero Fake Metrics**: All numbers must be computed directly from existing database tables and backend services.

---

## Conclusion
This architectural realignment elevates AI Model Intelligence to its rightful place as the core commercial foundation of OriginZero, while maintaining complete backward compatibility for existing Web Intelligence and Temporal Intelligence users.
