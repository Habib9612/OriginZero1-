/**
 * Hand-maintained registry of explorable OriginZero API endpoints.
 *
 * IMPORTANT: New endpoints MUST be added here manually. This registry is
 * intentionally curated (not auto-generated from OpenAPI) so every form
 * field, default, SDK method name, and sample response stays accurate.
 */

export type ExplorerMethod = 'GET' | 'POST' | 'DELETE';
export type ExplorerGroup = 'Web Retrieval' | 'Model Intelligence' | 'GIE';

export interface ExplorerParam {
  name: string;
  in: 'path' | 'query';
  type: 'string' | 'number' | 'boolean' | 'enum';
  required?: boolean;
  description: string;
  defaultValue?: string | number | boolean;
  example?: string;
  options?: string[];
}

export interface ExplorerField {
  name: string;
  type: 'string' | 'number' | 'boolean' | 'enum' | 'json' | 'file';
  required?: boolean;
  description: string;
  defaultValue?: unknown;
  example?: string;
  options?: string[];
}

export interface ExplorerEndpoint {
  id: string;
  method: ExplorerMethod;
  path: string;
  group: ExplorerGroup;
  title: string;
  description: string;
  unauthenticated?: boolean;
  isMultipart?: boolean;
  docSectionId?: string;
  sdkMethodTs?: string;
  sdkMethodPy?: string;
  params: ExplorerParam[];
  bodySchema?: ExplorerField[];
  requiresFlag?: string;
  flagStatusEndpoint?: string;
  sampleResponse: object;
}

export const EXPLORER_GROUPS: ExplorerGroup[] = [
  'Web Retrieval',
  'Model Intelligence',
  'GIE',
];

export const API_EXPLORER_ENDPOINTS: ExplorerEndpoint[] = [
  // ── Web Retrieval ──────────────────────────────────────────────────────────
  {
    id: 'health',
    method: 'GET',
    path: '/api/health',
    group: 'Web Retrieval',
    title: 'Check server health',
    description:
      'Returns service status, active storage driver, and feature availability without requiring an API key.',
    unauthenticated: true,
    params: [],
    sampleResponse: {
      status: 'ok',
      service: 'originzero',
      version: '0.2.0',
      databaseDriver: 'sqlite',
      uptimeSeconds: 1482,
    },
  },
  {
    id: 'retrieve',
    method: 'POST',
    path: '/api/retrieve',
    group: 'Web Retrieval',
    title: 'Fetch a web page',
    description:
      'Extracts clean Markdown and metadata from a URL across edge cache, direct HTTP, and sandboxed browser layers.',
    docSectionId: 'web-retrieval',
    sdkMethodTs: 'retrieveUrl',
    sdkMethodPy: 'retrieve_url',
    params: [],
    bodySchema: [
      {
        name: 'url',
        type: 'string',
        required: true,
        description: 'Public HTTP or HTTPS URL to fetch.',
        defaultValue: 'https://example.com',
        example: 'https://example.com',
      },
      {
        name: 'policy',
        type: 'enum',
        description: 'Routing strategy balancing latency, freshness, and cost.',
        defaultValue: 'balanced',
        options: ['balanced', 'lowest_cost', 'lowest_latency', 'max_freshness'],
      },
      {
        name: 'allowBrowser',
        type: 'boolean',
        description: 'Allow headless browser rendering fallback when static HTTP is blocked.',
        defaultValue: true,
      },
      {
        name: 'bypassCache',
        type: 'boolean',
        description: 'Skip edge cache and fetch directly from the origin.',
        defaultValue: false,
      },
      {
        name: 'maxAgeSeconds',
        type: 'number',
        description: 'Optional maximum cache age in seconds (0 to 86400).',
        example: '300',
      },
    ],
    sampleResponse: {
      requestId: 'oz_9f81a7b2-3c1',
      url: 'https://example.com',
      status: 'success',
      selectedLayer: 'lite_http',
      cacheStatus: 'MISS',
      httpStatus: 200,
      qualityScore: 92,
      latencyMs: 118,
      title: 'Example Domain',
      markdown: '# Example Domain\n\nThis domain is for use in illustrative examples in documents.',
    },
  },
  {
    id: 'requests',
    method: 'GET',
    path: '/api/requests',
    group: 'Web Retrieval',
    title: 'List traced web requests',
    description:
      'Fetches recent retrieval history for the active tenant with optional status, layer, and search filters.',
    docSectionId: 'web-retrieval',
    params: [
      {
        name: 'limit',
        in: 'query',
        type: 'number',
        description: 'Maximum rows to return (1 to 100).',
        defaultValue: 10,
      },
      {
        name: 'status',
        in: 'query',
        type: 'enum',
        description: 'Filter by outcome status.',
        options: ['', 'success', 'error'],
      },
      {
        name: 'layer',
        in: 'query',
        type: 'string',
        description: 'Filter by execution layer (e.g. ghost_cache, lite_http, live_browser).',
        example: 'lite_http',
      },
      {
        name: 'search',
        in: 'query',
        type: 'string',
        description: 'Substring filter on URL or domain.',
        example: 'example.com',
      },
    ],
    sampleResponse: {
      items: [
        {
          requestId: 'oz_9f81a7b2-3c1',
          url: 'https://example.com',
          selectedLayer: 'lite_http',
          cacheStatus: 'HIT',
          httpStatus: 200,
          latencyMs: 24,
          createdAt: '2026-12-27T18:10:00.000Z',
        },
      ],
      total: 1,
    },
  },

  // ── Model Intelligence ─────────────────────────────────────────────────────
  {
    id: 'spaces-list',
    method: 'GET',
    path: '/api/model-intelligence/spaces',
    group: 'Model Intelligence',
    title: 'List knowledge spaces',
    description:
      'Returns all governed knowledge spaces accessible to your tenant or active API key.',
    docSectionId: 'spaces',
    sdkMethodTs: 'listSpaces',
    sdkMethodPy: 'list_spaces',
    params: [],
    sampleResponse: {
      spaces: [
        {
          spaceId: 'spc_support_docs',
          name: 'Support Knowledge Base',
          description: 'Help center articles and refund policies',
          visibility: 'private',
          status: 'active',
          documentCount: 12,
        },
      ],
    },
  },
  {
    id: 'spaces-create',
    method: 'POST',
    path: '/api/model-intelligence/spaces',
    group: 'Model Intelligence',
    title: 'Create a knowledge space',
    description:
      'Creates a new permissioned knowledge space to organize uploaded documents and governance rules.',
    docSectionId: 'spaces',
    sdkMethodTs: 'createSpace',
    sdkMethodPy: 'create_space',
    params: [],
    bodySchema: [
      {
        name: 'name',
        type: 'string',
        required: true,
        description: 'Human-readable name for the knowledge space.',
        defaultValue: 'Product Documentation',
        example: 'Product Documentation',
      },
      {
        name: 'description',
        type: 'string',
        description: 'Optional short summary of what belongs in this space.',
        defaultValue: 'Customer-facing guides and policy docs',
      },
      {
        name: 'visibility',
        type: 'enum',
        description: 'Access scope within your organization.',
        defaultValue: 'private',
        options: ['private', 'workspace', 'public'],
      },
    ],
    sampleResponse: {
      space: {
        spaceId: 'spc_7a91c2b4d8e0',
        name: 'Product Documentation',
        description: 'Customer-facing guides and policy docs',
        visibility: 'private',
        status: 'active',
        createdAt: '2026-12-27T18:15:00.000Z',
      },
    },
  },
  {
    id: 'spaces-delete',
    method: 'DELETE',
    path: '/api/model-intelligence/spaces/:spaceId',
    group: 'Model Intelligence',
    title: 'Delete a knowledge space',
    description:
      'Archives or deletes a knowledge space by ID without erasing immutable Raw Vault artifacts (requires admin role or workspace owner session).',
    docSectionId: 'spaces',
    sdkMethodTs: 'deleteSpace',
    sdkMethodPy: 'delete_space',
    params: [
      {
        name: 'spaceId',
        in: 'path',
        type: 'string',
        required: true,
        description: 'ID of the knowledge space to delete.',
        example: 'spc_7a91c2b4d8e0',
      },
    ],
    sampleResponse: {
      deleted: true,
      spaceId: 'spc_7a91c2b4d8e0',
    },
  },
  {
    id: 'vault-artifacts',
    method: 'GET',
    path: '/api/model-intelligence/vault/artifacts',
    group: 'Model Intelligence',
    title: 'List uploaded documents',
    description:
      'Lists content-addressed Raw Vault artifacts with SHA-256 digests, MIME types, and statuses.',
    docSectionId: 'vault',
    sdkMethodTs: 'listVaultArtifacts',
    sdkMethodPy: 'list_vault_artifacts',
    params: [
      {
        name: 'limit',
        in: 'query',
        type: 'number',
        description: 'Maximum artifacts to return.',
        defaultValue: 20,
      },
      {
        name: 'status',
        in: 'query',
        type: 'enum',
        description: 'Artifact lifecycle filter.',
        defaultValue: 'active',
        options: ['active', 'archived', 'all'],
      },
      {
        name: 'search',
        in: 'query',
        type: 'string',
        description: 'Filter artifacts by filename.',
        example: 'handbook',
      },
    ],
    sampleResponse: {
      artifacts: [
        {
          artifactId: 'art_1948',
          filename: 'handbook.pdf',
          mimeType: 'application/pdf',
          category: 'document',
          latestVersionNumber: 1,
          status: 'active',
        },
      ],
    },
  },
  {
    id: 'vault-upload',
    method: 'POST',
    path: '/api/model-intelligence/vault/upload',
    group: 'Model Intelligence',
    title: 'Upload a document',
    description:
      'Uploads a file via multipart form-data, computes its SHA-256 digest, and queues text extraction.',
    isMultipart: true,
    docSectionId: 'vault',
    sdkMethodTs: 'uploadVaultFile',
    sdkMethodPy: 'upload_vault_file',
    params: [],
    bodySchema: [
      {
        name: 'file',
        type: 'file',
        required: true,
        description: 'Select a PDF, Markdown, CSV, JSON, or plain-text document to ingest.',
      },
      {
        name: 'sourceType',
        type: 'string',
        description: 'Origin label for provenance tracking.',
        defaultValue: 'upload',
      },
      {
        name: 'projectId',
        type: 'string',
        description: 'Optional project ID scope.',
        example: 'proj_123',
      },
    ],
    sampleResponse: {
      artifact: {
        artifactId: 'art_1948',
        filename: 'handbook.pdf',
        category: 'document',
      },
      version: {
        versionNumber: 1,
        sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      },
      status: 'queued',
    },
  },
  {
    id: 'retrieval-search',
    method: 'POST',
    path: '/api/model-intelligence/retrieval/search',
    group: 'Model Intelligence',
    title: 'Search your data',
    description:
      'Runs permission-checked hybrid search (BM25 lexical + semantic embeddings) across your knowledge spaces.',
    docSectionId: 'retrieval',
    sdkMethodTs: 'searchHybrid',
    sdkMethodPy: 'search_hybrid',
    params: [],
    bodySchema: [
      {
        name: 'query',
        type: 'string',
        required: true,
        description: 'Natural language question or keyword query.',
        defaultValue: 'What is our refund policy?',
        example: 'What is our refund policy?',
      },
      {
        name: 'mode',
        type: 'enum',
        description: 'Search ranking strategy.',
        defaultValue: 'hybrid',
        options: ['hybrid', 'keyword', 'semantic', 'structured'],
      },
      {
        name: 'topK',
        type: 'number',
        description: 'Number of ranked passages to return (1 to 100).',
        defaultValue: 5,
      },
      {
        name: 'spaceIds',
        type: 'json',
        description: 'Optional JSON array of knowledge space IDs to restrict search.',
        example: '["spc_support_docs"]',
      },
    ],
    sampleResponse: {
      retrievalId: 'ret_9012',
      mode: 'hybrid',
      hitsCount: 1,
      results: [
        {
          chunkId: 'chk_331',
          document: 'Refund Policy.md',
          retrieval: { score: 0.914, method: 'hybrid' },
          text: 'Annual plans qualify for a prorated refund within 30 days.',
        },
      ],
    },
  },
  {
    id: 'datasets-list',
    method: 'GET',
    path: '/api/model-intelligence/datasets',
    group: 'Model Intelligence',
    title: 'List training datasets',
    description:
      'Lists Q&A and instruction datasets curated from your knowledge spaces along with approval counts.',
    docSectionId: 'training',
    sdkMethodTs: 'listDatasets',
    sdkMethodPy: 'list_datasets',
    params: [],
    sampleResponse: {
      datasets: [
        {
          datasetId: 'ds_support_v1',
          name: 'Support Q&A Dataset',
          datasetType: 'qa',
          status: 'active',
          recordCount: 100,
          approvedCount: 84,
        },
      ],
    },
  },
  {
    id: 'workspaces-list',
    method: 'GET',
    path: '/api/model-intelligence/workspaces',
    group: 'Model Intelligence',
    title: 'List AI workspaces',
    description:
      'Returns your configured AI chat workspaces so you can grab a workspaceId for grounded chat calls.',
    docSectionId: 'workspace',
    sdkMethodTs: 'listWorkspaces',
    sdkMethodPy: 'list_workspaces',
    params: [
      {
        name: 'includeArchived',
        in: 'query',
        type: 'boolean',
        description: 'Include archived workspaces in the list.',
        defaultValue: false,
      },
    ],
    sampleResponse: {
      workspaces: [
        {
          workspaceId: 'ws_finance',
          name: 'Finance Compliance Assistant',
          modelId: 'mdl_gpt4o_mini',
          spaceIds: ['spc_fin_q4'],
        },
      ],
    },
  },
  {
    id: 'workspaces-chat',
    method: 'POST',
    path: '/api/model-intelligence/workspaces/:workspaceId/chat',
    group: 'Model Intelligence',
    title: 'Chat with your data',
    description:
      'Sends a prompt to a workspace model grounded in its linked knowledge spaces, returning cited passages.',
    docSectionId: 'workspace',
    sdkMethodTs: 'chatWorkspace',
    sdkMethodPy: 'chat_workspace',
    params: [
      {
        name: 'workspaceId',
        in: 'path',
        type: 'string',
        required: true,
        description: 'Workspace ID bound to your model and knowledge spaces.',
        example: 'ws_finance',
      },
    ],
    bodySchema: [
      {
        name: 'question',
        type: 'string',
        required: true,
        description: 'User question to answer from workspace documents.',
        defaultValue: 'Summarize our Q4 covenant compliance with citations.',
      },
      {
        name: 'conversationId',
        type: 'string',
        description: 'Optional existing conversation ID to continue a thread.',
        example: 'conv_784',
      },
      {
        name: 'modelId',
        type: 'string',
        description: 'Optional registered BYOM model ID override.',
        example: 'mdl_gpt4o_mini',
      },
    ],
    sampleResponse: {
      conversationId: 'conv_784',
      answer: 'All financial covenants were met in Q4, with leverage at 2.4x [1].',
      citations: [
        {
          evidenceId: 'ev_331',
          title: 'Q4 Credit Agreement.pdf',
        },
      ],
    },
  },

  // ── Global Intelligence Engine (GIE) ───────────────────────────────────────
  {
    id: 'gie-status',
    method: 'GET',
    path: '/api/v1/gie/status',
    group: 'GIE',
    title: 'Check Global Intelligence status',
    description:
      'Reports whether ORIGINZERO_GIE_ENABLED is active on this server and lists enabled GIE capabilities.',
    docSectionId: 'retrieval',
    sdkMethodTs: 'getGieStatus',
    sdkMethodPy: 'get_gie_status',
    params: [],
    sampleResponse: {
      enabled: true,
      phase: 'GIE-07',
      capabilities: [
        'three_level_ontology',
        'entity_resolution',
        'temporal_relationships',
        'verification_and_contradictions',
        'ontology_alignment_and_promotion',
        'global_acquisition_and_signals',
      ],
      deferredCapabilities: [],
    },
  },
  {
    id: 'gie-ontologies',
    method: 'GET',
    path: '/api/v1/gie/ontologies',
    group: 'GIE',
    title: 'List ontologies',
    description:
      'Lists Core (L1), Domain (L2), and tenant Customer (L3) ontologies registered in the Global Intelligence Engine.',
    requiresFlag: 'ORIGINZERO_GIE_ENABLED',
    flagStatusEndpoint: '/api/v1/gie/status',
    docSectionId: 'retrieval',
    sdkMethodTs: 'listOntologies',
    sdkMethodPy: 'list_ontologies',
    params: [],
    sampleResponse: {
      ontologies: [
        {
          ontologyId: 'oz.core',
          level: 'core',
          namespaceUri: 'https://schema.originzero.ai/core/v1',
          displayName: 'OriginZero Core Ontology',
        },
      ],
    },
  },
  {
    id: 'gie-entities',
    method: 'GET',
    path: '/api/v1/gie/entities',
    group: 'GIE',
    title: 'List resolved entities',
    description:
      'Queries canonical entities in the knowledge graph scoped to your tenant (and optionally global canonical entities).',
    requiresFlag: 'ORIGINZERO_GIE_ENABLED',
    flagStatusEndpoint: '/api/v1/gie/status',
    docSectionId: 'retrieval',
    sdkMethodTs: 'listEntities',
    sdkMethodPy: 'list_entities',
    params: [
      {
        name: 'limit',
        in: 'query',
        type: 'number',
        description: 'Maximum entities to return (1 to 200).',
        defaultValue: 25,
      },
      {
        name: 'includeGlobal',
        in: 'query',
        type: 'boolean',
        description: 'Include shared global canonical entities alongside tenant-owned ones.',
        defaultValue: true,
      },
      {
        name: 'entityTypeUri',
        in: 'query',
        type: 'string',
        description: 'Optional ontology type URI filter.',
        example: 'https://schema.originzero.ai/core/v1#Organization',
      },
    ],
    sampleResponse: {
      entities: [
        {
          entityId: 'ent_9c210e4a',
          canonicalName: 'OriginZero',
          entityTypeUri: 'https://schema.originzero.ai/core/v1#Organization',
          verificationState: 'verified',
        },
      ],
    },
  },
];

export function findExplorerEndpoint(id: string | null | undefined): ExplorerEndpoint {
  if (!id) return API_EXPLORER_ENDPOINTS[1]; // default to POST /api/retrieve
  const cleaned = id.trim().toLowerCase();
  return (
    API_EXPLORER_ENDPOINTS.find((ep) => ep.id === cleaned) ??
    API_EXPLORER_ENDPOINTS[1]
  );
}
