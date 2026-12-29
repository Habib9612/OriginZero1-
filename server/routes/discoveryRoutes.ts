import express, {type Request, type RequestHandler, type Response} from 'express';
import {
  buildAgentCardJson,
  buildAgentsJson,
  buildLlmsFullTxt,
  buildLlmsTxt,
  buildMcpWellKnownJson,
  buildOpenApiSpec,
  buildRobotsTxt,
  buildSitemapXml,
  resolveDiscoveryBaseUrl,
  type DiscoveryContext,
} from '../discovery/discoveryAssets.ts';
import {
  loadDiscoveryHistory,
  runDiscoveryAudit,
} from '../discovery/discoveryService.ts';

export interface DiscoveryRouterOptions {
  configuredPublicUrl?: string | null;
  getRuntimeState: () => Omit<DiscoveryContext, 'baseUrl'>;
  geminiApiKey?: string | null;
  geminiModel?: string;
  requireAuthForLiveEval?: RequestHandler;
}

function setPublicAssetHeaders(res: Response, contentType: string): void {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Robots-Tag', 'all');
}

export function createDiscoveryRouter(options: DiscoveryRouterOptions): express.Router {
  const router = express.Router();

  const buildCtx = (req: Request): DiscoveryContext => ({
    baseUrl: resolveDiscoveryBaseUrl(req, options.configuredPublicUrl),
    ...options.getRuntimeState(),
  });

  // 1. Machine-readable Markdown docs
  router.get(['/llms.txt', '/.well-known/llms.txt'], (req, res) => {
    setPublicAssetHeaders(res, 'text/markdown; charset=utf-8');
    return res.send(buildLlmsTxt(buildCtx(req)));
  });

  router.get('/llms-full.txt', (req, res) => {
    setPublicAssetHeaders(res, 'text/markdown; charset=utf-8');
    return res.send(buildLlmsFullTxt(buildCtx(req)));
  });

  // 2. OpenAPI 3.1 specification
  router.get(['/openapi.json', '/.well-known/openapi.json'], (req, res) => {
    setPublicAssetHeaders(res, 'application/json; charset=utf-8');
    return res.json(buildOpenApiSpec(buildCtx(req)));
  });

  // 3. Agent Discovery manifests
  router.get(['/agents.json', '/.well-known/agents.json', '/agent-discovery.json'], (req, res) => {
    setPublicAssetHeaders(res, 'application/json; charset=utf-8');
    return res.json(buildAgentsJson(buildCtx(req)));
  });

  router.get('/.well-known/agent-card.json', (req, res) => {
    setPublicAssetHeaders(res, 'application/json; charset=utf-8');
    return res.json(buildAgentCardJson(buildCtx(req)));
  });

  router.get('/.well-known/mcp.json', (req, res) => {
    setPublicAssetHeaders(res, 'application/json; charset=utf-8');
    return res.json(buildMcpWellKnownJson(buildCtx(req)));
  });

  // 4. Crawler directives & sitemap
  router.get('/sitemap.xml', (req, res) => {
    setPublicAssetHeaders(res, 'application/xml; charset=utf-8');
    return res.send(buildSitemapXml(buildCtx(req)));
  });

  router.get('/robots.txt', (req, res) => {
    setPublicAssetHeaders(res, 'text/plain; charset=utf-8');
    return res.send(buildRobotsTxt(buildCtx(req)));
  });

  // 5. Discovery Audit & Comprehension API
  router.get('/api/discovery/audit', async (req, res) => {
    try {
      const recordHistory = req.query.record === 'true';
      const report = await runDiscoveryAudit(buildCtx(req), {
        recordHistory,
        runLiveModel: false,
        geminiApiKey: options.geminiApiKey,
        geminiModel: options.geminiModel,
      });
      return res.json({
        success: true,
        ...report,
        history: loadDiscoveryHistory(),
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Discovery audit failed.',
      });
    }
  });

  router.get('/api/discovery/history', (_req, res) => {
    return res.json({
      success: true,
      history: loadDiscoveryHistory(),
    });
  });

  const evalAuthMiddlewares: RequestHandler[] = options.requireAuthForLiveEval
    ? [
        (req, res, next) => {
          if (req.body?.runLiveModel === true && options.requireAuthForLiveEval) {
            return options.requireAuthForLiveEval(req, res, next);
          }
          return next();
        },
      ]
    : [];

  router.post('/api/discovery/evaluate', ...evalAuthMiddlewares, async (req, res) => {
    try {
      const runLiveModel = Boolean(req.body?.runLiveModel);
      const report = await runDiscoveryAudit(buildCtx(req), {
        recordHistory: true,
        runLiveModel,
        geminiApiKey: options.geminiApiKey,
        geminiModel: options.geminiModel,
      });
      return res.json({
        success: true,
        ...report,
        history: loadDiscoveryHistory(),
      });
    } catch (err) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Discovery evaluation failed.',
      });
    }
  });

  return router;
}
