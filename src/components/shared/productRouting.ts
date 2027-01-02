import type { CustomerOrg, CustomerUser, ProductIntent } from '@/src/contexts/CustomerAuthContext';

export const MOVED_TO_STUDIO: Record<string, string> = {
  'model-intelligence': '/studio/model-intelligence',
  connectors: '/studio/connectors',
  vault: '/studio/vault',
  spaces: '/studio/spaces',
  retrieval: '/studio/retrieval',
  models: '/studio/models',
  workspace: '/studio/workspace',
  training: '/studio/training',
  evaluation: '/studio/evaluation',
  modelops: '/studio/modelops',
  temporal: '/studio/temporal',
  'gie-ontology': '/studio/gie-ontology',
  'gie-entities': '/studio/gie-entities',
  'gie-graph': '/studio/gie-graph',
  'gie-verification': '/studio/gie-verification',
  'gie-acquisition': '/studio/gie-acquisition',
};

export const MOVED_TO_CONSOLE: Record<string, string> = {
  overview: '/console/overview',
  projects: '/console/projects',
  playground: '/console/playground',
  requests: '/console/requests',
  intelligence: '/console/intelligence',
  benchmarks: '/console/benchmarks',
  keys: '/console/keys',
  mcp: '/console/mcp',
  integrations: '/console/integrations',
  discovery: '/console/discovery',
  'commercial-admin': '/console/commercial-admin',
};

export function parseProductParam(search: string): ProductIntent | null {
  const val = new URLSearchParams(search).get('product')?.trim().toLowerCase();
  if (val === 'agents' || val === 'models') return val;
  return null;
}

/**
 * Computes the post-authentication dashboard path with strict priority order:
 * 1. Explicit URL query param `?product=agents|models` (the user clicked a product-specific link).
 * 2. Optional `fallbackIntent` (e.g. arriving directly at `/studio`).
 * 3. `productIntent` of the org matching `user.defaultOrgId` (or `activeOrg.productIntent`).
 * 4. `organizations[0].productIntent`.
 * 5. Default to `'/console'` (Agent Console).
 */
export function resolvePostAuthPath(options: {
  search?: string;
  explicitIntent?: ProductIntent | null;
  fallbackIntent?: ProductIntent | null;
  user?: Pick<CustomerUser, 'defaultOrgId'> | null;
  activeOrg?: Pick<CustomerOrg, 'orgId' | 'productIntent'> | null;
  organizations?: Array<Pick<CustomerOrg, 'orgId' | 'productIntent'>>;
}): '/studio' | '/console' {
  const searchStr =
    options.search ?? (typeof window !== 'undefined' ? window.location.search : '');

  // 1. Explicit URL ?product=agents|models wins
  const urlIntent = options.explicitIntent ?? parseProductParam(searchStr);
  if (urlIntent === 'models') return '/studio';
  if (urlIntent === 'agents') return '/console';

  // 2. Caller fallback intent (e.g. defaultProduct="models" from /studio login screen)
  if (options.fallbackIntent === 'models') return '/studio';
  if (options.fallbackIntent === 'agents') return '/console';

  // 3. Organization matching user.defaultOrgId (never assume organizations[0] is default)
  const orgs = options.organizations ?? [];
  const defaultOrgId = options.user?.defaultOrgId ?? options.activeOrg?.orgId ?? null;
  if (defaultOrgId) {
    const matchedOrg = orgs.find((org) => org.orgId === defaultOrgId);
    if (matchedOrg?.productIntent === 'models') return '/studio';
    if (matchedOrg?.productIntent === 'agents') return '/console';
    if (options.activeOrg?.orgId === defaultOrgId) {
      if (options.activeOrg.productIntent === 'models') return '/studio';
      if (options.activeOrg.productIntent === 'agents') return '/console';
    }
  } else if (options.activeOrg?.productIntent === 'models') {
    return '/studio';
  } else if (options.activeOrg?.productIntent === 'agents') {
    return '/console';
  }

  // 4. Fallback to organizations[0].productIntent
  const firstIntent = orgs[0]?.productIntent ?? null;
  if (firstIntent === 'models') return '/studio';

  // 5. Final default: Agent Console
  return '/console';
}
