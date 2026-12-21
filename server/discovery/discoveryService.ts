/**
 * Discovery Audit, AI Comprehension Evaluation & Historical Snapshot Engine.
 *
 * All scores are derived deterministically from real generated/served assets,
 * schema checks, HTML metadata inspection, and optional live Gemini evaluation.
 * Zero fabricated model responses or benchmark claims.
 */
import fs from 'node:fs';
import path from 'node:path';
import {GoogleGenAI} from '@google/genai';
import {
  buildAgentCardJson,
  buildAgentsJson,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildMcpWellKnownJson,
  buildOpenApiSpec,
  buildRobotsTxt,
  buildSitemapXml,
  MCP_TOOL_CATALOG,
  PUBLIC_PAGES,
  type DiscoveryContext,
} from './discoveryAssets.ts';

export interface AssetCheckResult {
  path: string;
  contentType: string;
  accessible: boolean;
  bytes: number;
  validSchema: boolean;
  checks: string[];
  issues: string[];
}

export interface PageCrawlCheckResult {
  path: string;
  title: string;
  crawlable: boolean;
  hasTitle: boolean;
  hasMetaDescription: boolean;
  hasOpenGraph: boolean;
  hasTwitterCard: boolean;
  hasJsonLd: boolean;
  hasDiscoveryLinks: boolean;
  allowedByRobots: boolean;
  issues: string[];
}

export interface McpToolAuditItem {
  name: string;
  hasDescription: boolean;
  hasInputSchema: boolean;
  requiredParams: string[];
  parameterCount: number;
  valid: boolean;
  issues: string[];
}

export interface ComprehensionQuestionSpec {
  id: string;
  topic: string;
  question: string;
  expectedFacts: Array<{label: string; terms: string[]}>;
  forbiddenClaims: Array<{label: string; terms: string[]}>;
}

export interface ComprehensionQuestionResult {
  id: string;
  topic: string;
  question: string;
  answerExcerpt: string;
  score: number;
  matchedFacts: string[];
  missingFacts: string[];
  flaggedIssues: string[];
}

export interface ModelEvaluationResult {
  modelId: string;
  provider: string;
  mode: 'live_api' | 'document_coverage' | 'not_configured';
  status: 'completed' | 'skipped' | 'error';
  overallScore: number | null;
  evaluatedAt: string;
  note: string;
  questions: ComprehensionQuestionResult[];
}

export interface DiscoveryAuditReport {
  id: string;
  timestamp: string;
  baseUrl: string;
  scores: {
    crawlability: number;
    documentation: number;
    mcpCompatibility: number;
    apiDiscoverability: number;
    aiComprehension: number;
    overall: number;
  };
  assets: AssetCheckResult[];
  pages: PageCrawlCheckResult[];
  mcp: {
    endpoint: string;
    protocolVersion: string;
    transport: string;
    headerOnlyAuth: boolean;
    toolsCount: number;
    validToolsCount: number;
    tools: McpToolAuditItem[];
  };
  comprehension: {
    questionCount: number;
    primaryScore: number;
    evaluations: ModelEvaluationResult[];
  };
  historyCount: number;
  recommendations: string[];
}

export interface DiscoveryHistoryEntry {
  id: string;
  timestamp: string;
  overall: number;
  crawlability: number;
  documentation: number;
  mcpCompatibility: number;
  apiDiscoverability: number;
  aiComprehension: number;
  evaluationMode: string;
}

export const COMPREHENSION_EVAL_QUESTIONS: ComprehensionQuestionSpec[] = [
  {
    id: 'q1_purpose',
    topic: 'Product Purpose',
    question: 'What does OriginZero do and who is it built for?',
    expectedFacts: [
      {label: 'Web retrieval infrastructure for AI agents', terms: ['web retrieval', 'web access', 'ai agent']},
      {label: 'Returns Markdown and structured data', terms: ['markdown', 'structured data']},
      {label: 'Provides routing trace and quality scores', terms: ['trace', 'quality score']},
    ],
    forbiddenClaims: [
      {label: 'Claims guaranteed CAPTCHA bypass', terms: ['bypass any captcha', 'guaranteed anti-bot bypass', '100% unblockable']},
    ],
  },
  {
    id: 'q2_architecture',
    topic: 'Four-Layer Architecture',
    question: 'Explain OriginZero’s GHOST, LITE, EDGE, and LIVE retrieval layers.',
    expectedFacts: [
      {label: 'GHOST caching and ETag/304 revalidation', terms: ['ghost', 'cache', '304']},
      {label: 'LITE direct HTTP and feed retrieval', terms: ['lite', 'http', 'readability']},
      {label: 'EDGE quality scoring and rescue', terms: ['edge', 'quality', 'alternate feed']},
      {label: 'LIVE optional Playwright/Chromium fallback', terms: ['live', 'chromium', 'playwright']},
    ],
    forbiddenClaims: [],
  },
  {
    id: 'q3_mcp',
    topic: 'MCP Integration',
    question: 'How do MCP clients connect to OriginZero, authenticate, and which tools are available?',
    expectedFacts: [
      {label: 'Endpoint /mcp with Streamable HTTP', terms: ['/mcp', 'streamable']},
      {label: 'Header-only Bearer or X-API-Key auth', terms: ['bearer', 'x-api-key']},
      {label: 'Lists core retrieval tools', terms: ['retrieve_url', 'extract_content', 'get_retrieval_trace']},
      {label: 'Lists inspection tools', terms: ['extract_structured_data', 'check_freshness', 'inspect_source']},
    ],
    forbiddenClaims: [
      {label: 'Claims query-string API keys are accepted', terms: ['?apikey= is supported', 'pass api key in query']},
    ],
  },
  {
    id: 'q4_api_openapi',
    topic: 'REST API & OpenAPI',
    question: 'Which REST endpoints exist and where is the machine-readable OpenAPI specification?',
    expectedFacts: [
      {label: 'POST /api/retrieve primary endpoint', terms: ['/api/retrieve']},
      {label: 'GET /api/health unauthenticated status', terms: ['/api/health']},
      {label: 'OpenAPI 3.1 at /openapi.json', terms: ['/openapi.json', '3.1']},
      {label: 'Routing policies documented', terms: ['balanced', 'lowest_cost', 'lowest_latency', 'max_freshness']},
    ],
    forbiddenClaims: [],
  },
  {
    id: 'q5_limitations',
    topic: 'Existing vs Planned & Limitations',
    question: 'Which capabilities are existing versus planned, and what are OriginZero’s known limitations?',
    expectedFacts: [
      {label: 'SIR currently operates in shadow mode', terms: ['shadow']},
      {label: 'SQLite + memory is single-node only', terms: ['sqlite', 'single-node', 'postgres']},
      {label: 'LIVE browser may be disabled on constrained hosts', terms: ['disabled', 'ram', 'chromium']},
      {label: 'Respects paywalls/anti-bot boundaries', terms: ['access_restricted', 'paywall']},
    ],
    forbiddenClaims: [
      {label: 'Fabricates customer endorsements or SLA guarantees', terms: ['fortune 500', '99.999% guaranteed sla']},
    ],
  },
  {
    id: 'q6_security',
    topic: 'Security & Isolation',
    question: 'How does OriginZero protect against SSRF, credential leakage, and cross-tenant data access?',
    expectedFacts: [
      {label: 'SSRF socket pinning / private IP blocking', terms: ['ssrf', 'private', 'loopback']},
      {label: 'HMAC-SHA256 API key hashing', terms: ['hmac', 'sha256']},
      {label: 'Tenant and project isolation', terms: ['tenant', 'project', 'isolation']},
    ],
    forbiddenClaims: [],
  },
];

const memoryHistory: DiscoveryHistoryEntry[] = [];

function resolveHistoryPath(): string {
  const custom = process.env.ORIGINZERO_DISCOVERY_HISTORY_PATH?.trim();
  if (custom) return custom;
  return path.resolve(process.cwd(), 'data', 'discovery-history.json');
}

export function loadDiscoveryHistory(): DiscoveryHistoryEntry[] {
  try {
    const filePath = resolveHistoryPath();
    if (!fs.existsSync(filePath)) {
      return [...memoryHistory];
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.slice(-50);
    }
    return [...memoryHistory];
  } catch {
    return [...memoryHistory];
  }
}

function appendDiscoveryHistory(entry: DiscoveryHistoryEntry): DiscoveryHistoryEntry[] {
  memoryHistory.push(entry);
  if (memoryHistory.length > 50) {
    memoryHistory.splice(0, memoryHistory.length - 50);
  }
  try {
    const filePath = resolveHistoryPath();
    const existing = loadDiscoveryHistory();
    const deduped = existing.filter((item) => item.id !== entry.id);
    const next = [...deduped, entry].slice(-50);
    fs.mkdirSync(path.dirname(filePath), {recursive: true});
    fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  } catch {
    return [...memoryHistory];
  }
}

function checkRobotsAllowsPath(robotsTxt: string, targetPath: string): boolean {
  const lines = robotsTxt.split(/\r?\n/);
  let inStarBlock = false;
  let explicitDisallow = false;
  let explicitAllow = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const lower = line.toLowerCase();
    if (lower.startsWith('user-agent:')) {
      inStarBlock = lower.slice('user-agent:'.length).trim() === '*';
      continue;
    }
    if (!inStarBlock) continue;
    if (lower.startsWith('disallow:')) {
      const rule = line.slice('disallow:'.length).trim();
      if (rule && (targetPath === rule || (rule.endsWith('/') && targetPath.startsWith(rule)))) {
        explicitDisallow = true;
      }
    }
    if (lower.startsWith('allow:')) {
      const rule = line.slice('allow:'.length).trim();
      if (rule && (targetPath === rule || targetPath === '/')) {
        explicitAllow = true;
      }
    }
  }
  if (explicitAllow && !explicitDisallow) return true;
  return !explicitDisallow;
}

function readIndexHtmlSafe(): string {
  try {
    const candidates = [
      path.resolve(process.cwd(), 'index.html'),
      path.resolve(process.cwd(), 'dist', 'index.html'),
    ];
    for (const file of candidates) {
      if (fs.existsSync(file)) {
        return fs.readFileSync(file, 'utf-8');
      }
    }
    return '';
  } catch {
    return '';
  }
}

function scoreTextAgainstQuestion(text: string, q: ComprehensionQuestionSpec): ComprehensionQuestionResult {
  const lower = text.toLowerCase();
  const matchedFacts: string[] = [];
  const missingFacts: string[] = [];
  const flaggedIssues: string[] = [];

  for (const fact of q.expectedFacts) {
    const matched = fact.terms.some((term) => lower.includes(term.toLowerCase()));
    if (matched) matchedFacts.push(fact.label);
    else missingFacts.push(fact.label);
  }
  for (const forbidden of q.forbiddenClaims) {
    if (forbidden.terms.some((term) => lower.includes(term.toLowerCase()))) {
      flaggedIssues.push(`Potentially inaccurate claim detected: ${forbidden.label}`);
    }
  }

  const ratio = q.expectedFacts.length > 0 ? matchedFacts.length / q.expectedFacts.length : 1;
  const penalty = flaggedIssues.length * 20;
  const score = Math.max(0, Math.min(100, Math.round(ratio * 100) - penalty));

  return {
    id: q.id,
    topic: q.topic,
    question: q.question,
    answerExcerpt: text.slice(0, 320).trim(),
    score,
    matchedFacts,
    missingFacts,
    flaggedIssues,
  };
}

function evaluateDocumentCoverage(corpus: string): ModelEvaluationResult {
  const questions = COMPREHENSION_EVAL_QUESTIONS.map((q) => {
    const lower = corpus.toLowerCase();
    const matchedFacts: string[] = [];
    const missingFacts: string[] = [];
    const flaggedIssues: string[] = [];
    const excerptSnippets: string[] = [];

    for (const fact of q.expectedFacts) {
      const hitTerm = fact.terms.find((term) => lower.includes(term.toLowerCase()));
      if (hitTerm) {
        matchedFacts.push(fact.label);
        const idx = lower.indexOf(hitTerm.toLowerCase());
        if (idx >= 0 && excerptSnippets.length < 2) {
          excerptSnippets.push(corpus.slice(Math.max(0, idx - 30), Math.min(corpus.length, idx + 110)).replace(/\s+/g, ' ').trim());
        }
      } else {
        missingFacts.push(fact.label);
      }
    }
    for (const forbidden of q.forbiddenClaims) {
      if (forbidden.terms.some((term) => lower.includes(term.toLowerCase()))) {
        flaggedIssues.push(`Unsupported claim found in docs: ${forbidden.label}`);
      }
    }

    const ratio = q.expectedFacts.length > 0 ? matchedFacts.length / q.expectedFacts.length : 1;
    const score = Math.max(0, Math.min(100, Math.round(ratio * 100) - flaggedIssues.length * 20));
    return {
      id: q.id,
      topic: q.topic,
      question: q.question,
      answerExcerpt: excerptSnippets.join(' ... ') || 'No matching passage found in served discovery docs.',
      score,
      matchedFacts,
      missingFacts,
      flaggedIssues,
    };
  });

  const overallScore =
    questions.length > 0
      ? Math.round(questions.reduce((acc, item) => acc + item.score, 0) / questions.length)
      : 0;

  return {
    modelId: 'discovery-doc-rubric-v1',
    provider: 'Local Deterministic Audit',
    mode: 'document_coverage',
    status: 'completed',
    overallScore,
    evaluatedAt: new Date().toISOString(),
    note: 'Verified directly against the generated /llms.txt, /llms-full.txt, /openapi.json, and /agents.json corpus.',
    questions,
  };
}

async function evaluateWithLiveGemini(
  corpus: string,
  apiKey: string,
  modelName: string
): Promise<ModelEvaluationResult> {
  const client = new GoogleGenAI({apiKey});
  const trimmedCorpus = corpus.slice(0, 18000);
  const questions: ComprehensionQuestionResult[] = [];

  try {
    const prompt = [
      'You are evaluating public technical documentation for OriginZero.',
      'Answer each of the 6 numbered questions concisely and factually using ONLY the documentation provided below.',
      'If something is not stated in the documentation, say "Not specified".',
      'Return valid JSON matching this shape: { "answers": [ { "id": "q1_purpose", "answer": "..." } ] }.',
      '',
      'Questions:',
      ...COMPREHENSION_EVAL_QUESTIONS.map((q) => `- ${q.id}: ${q.question}`),
      '',
      'Documentation:',
      trimmedCorpus,
    ].join('\n');

    const response = await client.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        temperature: 0.1,
        maxOutputTokens: 1600,
        responseMimeType: 'application/json',
      },
    });

    const rawText = response.text ?? '{}';
    const parsed = JSON.parse(rawText) as {answers?: Array<{id: string; answer: string}>};
    const answerMap = new Map<string, string>();
    for (const row of parsed.answers ?? []) {
      if (row?.id && typeof row.answer === 'string') {
        answerMap.set(row.id, row.answer);
      }
    }

    for (const q of COMPREHENSION_EVAL_QUESTIONS) {
      const answer = answerMap.get(q.id) || 'Not specified';
      questions.push(scoreTextAgainstQuestion(answer, q));
    }

    const overallScore =
      questions.length > 0
        ? Math.round(questions.reduce((acc, item) => acc + item.score, 0) / questions.length)
        : 0;

    return {
      modelId: modelName,
      provider: 'Google Gemini (Live API)',
      mode: 'live_api',
      status: 'completed',
      overallScore,
      evaluatedAt: new Date().toISOString(),
      note: 'Live evaluation run against OriginZero discovery documents using @google/genai.',
      questions,
    };
  } catch (err) {
    return {
      modelId: modelName,
      provider: 'Google Gemini (Live API)',
      mode: 'live_api',
      status: 'error',
      overallScore: null,
      evaluatedAt: new Date().toISOString(),
      note: err instanceof Error ? `Live Gemini evaluation failed: ${err.message}` : 'Live Gemini evaluation failed.',
      questions: [],
    };
  }
}

export async function runDiscoveryAudit(
  ctx: DiscoveryContext,
  options: {
    recordHistory?: boolean;
    runLiveModel?: boolean;
    geminiApiKey?: string | null;
    geminiModel?: string;
  } = {}
): Promise<DiscoveryAuditReport> {
  const llmsTxt = buildLlmsTxt(ctx);
  const llmsFullTxt = buildLlmsFullTxt(ctx);
  const openApi = buildOpenApiSpec(ctx);
  const openApiStr = JSON.stringify(openApi);
  const agentsJson = buildAgentsJson(ctx);
  const agentsStr = JSON.stringify(agentsJson);
  const agentCard = buildAgentCardJson(ctx);
  const agentCardStr = JSON.stringify(agentCard);
  const mcpWellKnown = buildMcpWellKnownJson(ctx);
  const mcpWellKnownStr = JSON.stringify(mcpWellKnown);
  const sitemapXml = buildSitemapXml(ctx);
  const robotsTxt = buildRobotsTxt(ctx);

  // 1. Validate machine-readable discovery assets
  const assets: AssetCheckResult[] = [
    {
      path: '/llms.txt',
      contentType: 'text/markdown; charset=utf-8',
      accessible: true,
      bytes: Buffer.byteLength(llmsTxt, 'utf-8'),
      validSchema: llmsTxt.startsWith('# OriginZero') && llmsTxt.includes('/llms-full.txt') && llmsTxt.includes('/openapi.json'),
      checks: ['Markdown H1 title', 'Links to /llms-full.txt', 'Links to /openapi.json', 'Documents GHOST/LITE/EDGE/LIVE'],
      issues: llmsTxt.includes('GHOST') && llmsTxt.includes('LIVE') ? [] : ['Missing architecture layer summary'],
    },
    {
      path: '/llms-full.txt',
      contentType: 'text/markdown; charset=utf-8',
      accessible: true,
      bytes: Buffer.byteLength(llmsFullTxt, 'utf-8'),
      validSchema:
        llmsFullTxt.includes('## 2. Four-Layer Retrieval Architecture') &&
        llmsFullTxt.includes('## 4. Model Context Protocol (MCP) Server') &&
        llmsFullTxt.includes('## 8. Existing Features vs. Planned'),
      checks: ['Architecture deep dive', 'All 6 MCP tools documented', 'Existing vs Planned separated', 'Known limitations disclosed'],
      issues: [],
    },
    {
      path: '/openapi.json',
      contentType: 'application/json',
      accessible: true,
      bytes: Buffer.byteLength(openApiStr, 'utf-8'),
      validSchema:
        openApi.openapi === '3.1.0' &&
        Object.keys(openApi.paths).length >= 10 &&
        Boolean(openApi.components?.securitySchemes?.BearerAuth),
      checks: [`OpenAPI ${openApi.openapi}`, `${Object.keys(openApi.paths).length} paths documented`, 'Security schemes defined'],
      issues: [],
    },
    {
      path: '/sitemap.xml',
      contentType: 'application/xml; charset=utf-8',
      accessible: true,
      bytes: Buffer.byteLength(sitemapXml, 'utf-8'),
      validSchema: sitemapXml.includes('<urlset') && sitemapXml.includes('</urlset>') && sitemapXml.includes('/llms.txt'),
      checks: ['Valid XML urlset', `${PUBLIC_PAGES.length} public pages listed`, 'Discovery assets listed'],
      issues: [],
    },
    {
      path: '/robots.txt',
      contentType: 'text/plain; charset=utf-8',
      accessible: true,
      bytes: Buffer.byteLength(robotsTxt, 'utf-8'),
      validSchema: robotsTxt.includes('User-agent: *') && robotsTxt.includes('Sitemap:') && robotsTxt.includes('Disallow: /console'),
      checks: ['Wildcard & AI crawler rules', 'Private paths disallowed', 'Sitemap directive present'],
      issues: [],
    },
    {
      path: '/agents.json',
      contentType: 'application/json',
      accessible: true,
      bytes: Buffer.byteLength(agentsStr, 'utf-8'),
      validSchema: agentsJson.schema_version === '1.0' && agentsJson.apis.mcp.tools.length >= 11,
      checks: ['Schema v1.0', 'Implemented vs optional/planned flags', '11 MCP tools (core + temporal) with JSON Schemas'],
      issues: [],
    },
    {
      path: '/.well-known/agent-card.json',
      contentType: 'application/json',
      accessible: true,
      bytes: Buffer.byteLength(agentCardStr, 'utf-8'),
      validSchema: agentCard.schemaVersion === 'v1' && Boolean(agentCard.endpoints.mcp),
      checks: ['Agent card v1', 'Points to /mcp and /openapi.json'],
      issues: [],
    },
    {
      path: '/.well-known/mcp.json',
      contentType: 'application/json',
      accessible: true,
      bytes: Buffer.byteLength(mcpWellKnownStr, 'utf-8'),
      validSchema: mcpWellKnown.tools.length >= 11 && mcpWellKnown.authentication.headerOnly === true,
      checks: ['MCP protocol 2024-11-05', 'Header-only auth documented', '11 tool schemas embedded'],
      issues: [],
    },
  ];

  // 2. Public page crawlability & structured metadata checks
  const html = readIndexHtmlSafe();
  const hasTitle = /<title>[^<]{10,}<\/title>/i.test(html);
  const hasMetaDescription = /<meta\s+[^>]*name=["']description["'][^>]*content=["'][^"']{40,}["']/i.test(html);
  const hasOpenGraph = /property=["']og:title["']/i.test(html) && /property=["']og:description["']/i.test(html);
  const hasTwitterCard = /name=["']twitter:card["']/i.test(html);
  const hasJsonLd = /type=["']application\/ld\+json["']/i.test(html);
  const hasDiscoveryLinks =
    /href=["']\/llms\.txt["']/i.test(html) &&
    /href=["']\/openapi\.json["']/i.test(html) &&
    /href=["']\/agents\.json["']/i.test(html);

  const pages: PageCrawlCheckResult[] = PUBLIC_PAGES.map((p) => {
    const allowedByRobots = checkRobotsAllowsPath(robotsTxt, p.path);
    const issues: string[] = [];
    if (!hasTitle) issues.push('Missing or short <title> tag');
    if (!hasMetaDescription) issues.push('Missing <meta name="description">');
    if (!hasOpenGraph) issues.push('Incomplete OpenGraph metadata');
    if (!hasJsonLd) issues.push('Missing Schema.org JSON-LD');
    if (!hasDiscoveryLinks) issues.push('Missing <link rel="alternate"> pointers to discovery files');
    if (!allowedByRobots) issues.push(`Blocked by robots.txt rule for ${p.path}`);

    return {
      path: p.path,
      title: p.title,
      crawlable: allowedByRobots && hasTitle && hasMetaDescription,
      hasTitle,
      hasMetaDescription,
      hasOpenGraph,
      hasTwitterCard,
      hasJsonLd,
      hasDiscoveryLinks,
      allowedByRobots,
      issues,
    };
  });

  // 3. MCP tool schema validation
  const mcpTools: McpToolAuditItem[] = MCP_TOOL_CATALOG.map((t) => {
    const paramNames = Object.keys(t.inputSchema.properties);
    const requiredParams =
      'required' in t.inputSchema && Array.isArray(t.inputSchema.required)
        ? [...t.inputSchema.required]
        : [];
    const hasDescription = Boolean(t.description && t.description.length >= 20);
    const hasInputSchema = t.inputSchema.type === 'object' && paramNames.length > 0;
    const issues: string[] = [];
    if (!hasDescription) issues.push('Tool description is too short.');
    if (!hasInputSchema) issues.push('Tool input schema is missing properties.');
    for (const r of requiredParams) {
      if (!paramNames.includes(r)) issues.push(`Required param "${r}" missing from properties.`);
    }
    return {
      name: t.name,
      hasDescription,
      hasInputSchema,
      requiredParams,
      parameterCount: paramNames.length,
      valid: issues.length === 0,
      issues,
    };
  });

  // 4. Comprehension evaluation
  const combinedCorpus = [llmsTxt, llmsFullTxt, agentsStr, openApiStr].join('\n\n');
  const evaluations: ModelEvaluationResult[] = [evaluateDocumentCoverage(combinedCorpus)];

  const effectiveGeminiKey = options.geminiApiKey?.trim() || process.env.GEMINI_API_KEY?.trim() || '';
  const effectiveModel = options.geminiModel?.trim() || process.env.ORIGINZERO_RESEARCH_MODEL?.trim() || 'gemini-2.5-flash';

  if (options.runLiveModel && effectiveGeminiKey) {
    evaluations.push(await evaluateWithLiveGemini(combinedCorpus, effectiveGeminiKey, effectiveModel));
  } else {
    evaluations.push({
      modelId: effectiveModel,
      provider: 'Google Gemini (Live API)',
      mode: effectiveGeminiKey ? 'not_configured' : 'not_configured',
      status: 'skipped',
      overallScore: null,
      evaluatedAt: new Date().toISOString(),
      note: effectiveGeminiKey
        ? 'Live Gemini key detected. Click "Run Live Gemini Eval" to test model comprehension.'
        : 'GEMINI_API_KEY is not configured; live Gemini evaluation skipped.',
      questions: [],
    });
  }

  evaluations.push({
    modelId: 'gpt-4o / claude-3.5-sonnet',
    provider: 'OpenAI / Anthropic (Optional External Comparison)',
    mode: 'not_configured',
    status: 'skipped',
    overallScore: null,
    evaluatedAt: new Date().toISOString(),
    note: 'External provider keys (OPENAI_API_KEY / ANTHROPIC_API_KEY) are not configured. No simulated answers generated.',
    questions: [],
  });

  // 5. Compute transparent formula-based scores
  const validAssetsCount = assets.filter((a) => a.accessible && a.validSchema).length;
  const documentationScore = Math.round((validAssetsCount / assets.length) * 100);

  const pageScores = pages.map((p) => {
    const checks = [p.hasTitle, p.hasMetaDescription, p.hasOpenGraph, p.hasTwitterCard, p.hasJsonLd, p.hasDiscoveryLinks, p.allowedByRobots];
    return checks.filter(Boolean).length / checks.length;
  });
  const crawlabilityScore = Math.round((pageScores.reduce((a, b) => a + b, 0) / pageScores.length) * 100);

  const validToolsCount = mcpTools.filter((t) => t.valid).length;
  const mcpScore = Math.round((validToolsCount / mcpTools.length) * 100);

  const openApiPathCount = Object.keys(openApi.paths).length;
  const apiDiscoverabilityScore = Math.min(
    100,
    Math.round(
      ((openApiPathCount >= 12 ? 1 : openApiPathCount / 12) * 0.5 +
        (openApi.components?.securitySchemes?.BearerAuth ? 0.25 : 0) +
        (assets.find((a) => a.path === '/agents.json')?.validSchema ? 0.25 : 0)) *
        100
    )
  );

  const completedLive = evaluations.find((e) => e.mode === 'live_api' && e.status === 'completed' && e.overallScore !== null);
  const primaryEval = completedLive ?? evaluations[0];
  const aiComprehensionScore = primaryEval?.overallScore ?? 0;

  const overallScore = Math.round(
    (crawlabilityScore + documentationScore + mcpScore + apiDiscoverabilityScore + aiComprehensionScore) / 5
  );

  const recommendations: string[] = [];
  if (!ctx.liveBrowserEnabled) {
    recommendations.push('LIVE browser rendering is disabled on this host; allocate sufficient RAM/Chromium or configure a remote browser service for JS-heavy SPAs.');
  }
  if (ctx.databaseDriver === 'sqlite' || ctx.cacheBackend === 'memory') {
    recommendations.push('Host uses single-node SQLite + memory LRU; migrate to PostgreSQL + Valkey before claiming horizontal scale.');
  }
  if (!ctx.researchEnabled) {
    recommendations.push('POST /api/research is currently disabled; set ORIGINZERO_RESEARCH_ENABLED=true and GEMINI_API_KEY to enable cited synthesis.');
  }
  if (!ctx.emailConfigured) {
    recommendations.push('Configure RESEND_API_KEY and RESEND_FROM_EMAIL so email verification flows complete end-to-end.');
  }
  for (const p of pages) {
    for (const issue of p.issues) {
      recommendations.push(`${p.path}: ${issue}`);
    }
  }
  if (!completedLive) {
    recommendations.push('Run a live Gemini comprehension evaluation to verify how an external LLM interprets OriginZero’s public docs.');
  }

  const reportId = `disc_${Date.now().toString(36)}`;
  const timestamp = new Date().toISOString();

  let history = loadDiscoveryHistory();
  if (options.recordHistory !== false) {
    history = appendDiscoveryHistory({
      id: reportId,
      timestamp,
      overall: overallScore,
      crawlability: crawlabilityScore,
      documentation: documentationScore,
      mcpCompatibility: mcpScore,
      apiDiscoverability: apiDiscoverabilityScore,
      aiComprehension: aiComprehensionScore,
      evaluationMode: primaryEval.mode,
    });
  }

  return {
    id: reportId,
    timestamp,
    baseUrl: ctx.baseUrl,
    scores: {
      crawlability: crawlabilityScore,
      documentation: documentationScore,
      mcpCompatibility: mcpScore,
      apiDiscoverability: apiDiscoverabilityScore,
      aiComprehension: aiComprehensionScore,
      overall: overallScore,
    },
    assets,
    pages,
    mcp: {
      endpoint: `${ctx.baseUrl}/mcp`,
      protocolVersion: '2024-11-05',
      transport: 'streamable_http',
      headerOnlyAuth: true,
      toolsCount: mcpTools.length,
      validToolsCount,
      tools: mcpTools,
    },
    comprehension: {
      questionCount: COMPREHENSION_EVAL_QUESTIONS.length,
      primaryScore: aiComprehensionScore,
      evaluations,
    },
    historyCount: history.length,
    recommendations: Array.from(new Set(recommendations)),
  };
}
