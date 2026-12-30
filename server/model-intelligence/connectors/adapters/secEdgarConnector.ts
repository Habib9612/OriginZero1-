/**
 * OriginZero Model Intelligence — SEC EDGAR API Connector Adapter.
 * Official API: https://data.sec.gov (submissions & filing index JSON)
 * Fair-Access Policy: Requires User-Agent header containing contact email.
 * License: public-domain (U.S. government / public SEC filings)
 */
import {safeConnectorFetch, type ConnectorGuardOptions} from '../connectorGuard.ts';
import type {
  ConnectorAuthType,
  ConnectorCheckpoint,
  ConnectorManifest,
  ConnectorRuntimeContext,
  DiscoveredResource,
  FetchedResource,
  OriginZeroConnector,
  ResourceChangeEvent,
} from '../types.ts';
import {buildSafeFilename, checkHttpOk, sanitizeBaseUrl} from './baseHttp.ts';

const DEFAULT_API_BASE = 'https://data.sec.gov';
const ALLOWED_HOSTS = ['data.sec.gov', 'www.sec.gov'];
export const SEC_EDGAR_LICENSE = 'public-domain';

function padCik(raw: string): string {
  return raw.replace(/\D/g, '').padStart(10, '0');
}

export class SecEdgarConnector implements OriginZeroConnector {
  private readonly guardOptions?: ConnectorGuardOptions;

  constructor(options?: {guardOptions?: ConnectorGuardOptions}) {
    this.guardOptions = options?.guardOptions;
  }

  private apiBase(): string {
    return sanitizeBaseUrl(this.guardOptions?.apiBaseOverrides?.sec_edgar ?? '', DEFAULT_API_BASE);
  }

  private secHeaders(ctx: ConnectorRuntimeContext): Record<string, string> {
    const email = String(ctx.config.userAgentEmail ?? '').trim();
    return {
      Accept: 'application/json',
      'User-Agent': `OriginZero-Connector/1.0 (${email || 'compliance@originzero.local'})`,
    };
  }

  getManifest(): ConnectorManifest {
    return {
      connectorId: 'sec_edgar',
      provider: 'sec_edgar',
      category: 'regulatory',
      displayName: 'SEC EDGAR',
      version: '1.0.0',
      implemented: true,
      requiresCustomerConfig: true,
      license: SEC_EDGAR_LICENSE,
      featureFlag: 'ORIGINZERO_CONNECTOR_SEC_EDGAR_ENABLED',
      description:
        'Ingests corporate SEC submissions and filing index JSON via data.sec.gov with mandatory contact User-Agent compliance and accession-number checkpointing.',
      authTypes: ['none'],
      defaultAuthType: 'none',
      supportedResourceTypes: ['sec_filing'],
      supportedSyncModes: ['full', 'incremental'],
      supportsPermissionsSync: false,
      permissionNotes: 'SEC EDGAR filings are public-domain regulatory disclosures.',
      rateLimitInfo: {
        requestsPerMinute: 300,
        maxConcurrency: 2,
        requestsPerSecond: 5,
      },
      requiredConfigFields: [
        {
          key: 'cik',
          label: 'Company CIK (e.g. 0000320193)',
          type: 'text',
          required: true,
          placeholder: '0000320193',
        },
        {
          key: 'userAgentEmail',
          label: 'SEC Contact Email (Required by SEC Fair Access Policy)',
          type: 'text',
          required: true,
          placeholder: 'compliance@company.com',
        },
        {
          key: 'forms',
          label: 'Form Types Filter (optional comma-separated)',
          type: 'text',
          required: false,
          placeholder: '10-K,10-Q,8-K',
        },
      ],
      supportedWebhookEvents: [],
    };
  }

  validateConfiguration(config: Record<string, unknown>, authType: ConnectorAuthType) {
    if (authType !== 'none') {
      return {valid: false, error: 'SEC EDGAR public API uses authType "none" with User-Agent contact email.'};
    }
    const email = typeof config.userAgentEmail === 'string' ? config.userAgentEmail.trim() : '';
    if (!email || !email.includes('@')) {
      return {
        valid: false,
        error: 'SEC EDGAR policy requires a valid userAgentEmail contact address for the User-Agent header.',
      };
    }
    const cik = typeof config.cik === 'string' ? config.cik.trim() : String(config.cik ?? '').trim();
    if (!/^\d{1,10}$/.test(cik)) {
      return {valid: false, error: 'cik must be a 1-to-10 digit SEC Central Index Key.'};
    }
    return {valid: true};
  }

  async testConnection(ctx: ConnectorRuntimeContext) {
    const start = Date.now();
    const padded = padCik(String(ctx.config.cik ?? ''));
    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/submissions/CIK${padded}.json`,
      headers: this.secHeaders(ctx),
      timeoutMs: ctx.timeoutMs,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    if (!res.ok) {
      return {ok: false, latencyMs: Date.now() - start, error: `SEC EDGAR returned HTTP ${res.status}.`};
    }
    const data = res.json<any>();
    return {
      ok: true,
      latencyMs: Date.now() - start,
      details: {entityName: data?.name ?? padded, cik: padded},
    };
  }

  async discoverResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    const padded = padCik(String(ctx.config.cik ?? ''));
    const limit = Math.max(1, Math.min(100, options?.limit ?? 40));
    const formFilterRaw = typeof ctx.config.forms === 'string' ? ctx.config.forms.trim() : '';
    const allowedForms = formFilterRaw
      ? new Set(formFilterRaw.split(',').map((f) => f.trim().toUpperCase()).filter(Boolean))
      : null;

    const res = await safeConnectorFetch({
      url: `${this.apiBase()}/submissions/CIK${padded}.json`,
      headers: this.secHeaders(ctx),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'SEC EDGAR');
    const data = res.json<any>();
    const recent = data?.filings?.recent ?? {};
    const accessions: string[] = Array.isArray(recent.accessionNumber) ? recent.accessionNumber : [];
    const forms: string[] = Array.isArray(recent.form) ? recent.form : [];
    const filingDates: string[] = Array.isArray(recent.filingDate) ? recent.filingDate : [];
    const primaryDocs: string[] = Array.isArray(recent.primaryDocument) ? recent.primaryDocument : [];
    const descriptions: string[] = Array.isArray(recent.primaryDocDescription) ? recent.primaryDocDescription : [];
    const entityName = data?.name ? String(data.name) : `CIK ${padded}`;

    const resources: DiscoveredResource[] = [];
    for (let i = 0; i < accessions.length && resources.length < limit; i++) {
      const acc = String(accessions[i] ?? '').trim();
      const form = String(forms[i] ?? '').trim();
      if (!acc) continue;
      if (allowedForms && !allowedForms.has(form.toUpperCase())) continue;

      const filingDate = String(filingDates[i] ?? '').trim() || null;
      const primaryDocument = String(primaryDocs[i] ?? '').trim();
      const accNoDashes = acc.replace(/-/g, '');
      const sourceUrl = primaryDocument
        ? `https://www.sec.gov/Archives/edgar/data/${Number(padded)}/${accNoDashes}/${primaryDocument}`
        : `https://www.sec.gov/Archives/edgar/data/${Number(padded)}/${accNoDashes}/index.json`;

      resources.push({
        externalResourceId: acc,
        resourceType: 'sec_filing',
        name: `${entityName} ${form} (${filingDate ?? acc})`,
        sourceUrl,
        sourceOwner: entityName,
        sourceModifiedAt: filingDate,
        etag: `${acc}:${filingDate ?? ''}`,
        mimeType: 'text/markdown',
        byteSize: null,
        metadata: {
          license: SEC_EDGAR_LICENSE,
          cik: padded,
          entityName,
          accessionNumber: acc,
          form,
          filingDate,
          primaryDocument,
          description: descriptions[i] ? String(descriptions[i]) : null,
        },
      });
    }

    return {resources, nextCursor: null};
  }

  async listResources(ctx: ConnectorRuntimeContext, options?: {limit?: number; cursor?: string | null}) {
    return this.discoverResources(ctx, options);
  }

  async fetchResource(
    ctx: ConnectorRuntimeContext,
    externalResourceId: string,
    hint?: DiscoveredResource
  ): Promise<FetchedResource> {
    const padded = padCik(String(hint?.metadata?.cik ?? ctx.config.cik ?? ''));
    const accNoDashes = externalResourceId.replace(/-/g, '');
    const indexUrl = `${this.apiBase()}/submissions/CIK${padded}.json`;
    let filingIndexJson: unknown = null;

    // Fetch submissions JSON (or filing index if configured in data/www override) with required SEC User-Agent
    const res = await safeConnectorFetch({
      url: indexUrl,
      headers: this.secHeaders(ctx),
      timeoutMs: ctx.timeoutMs,
      maxBytes: ctx.maxResourceBytes,
      signal: ctx.signal,
      allowedHosts: ALLOWED_HOSTS,
      guardOptions: this.guardOptions,
    });
    checkHttpOk(res.status, 'SEC EDGAR');
    const subData = res.json<any>();
    const recent = subData?.filings?.recent ?? {};
    const idx = Array.isArray(recent.accessionNumber)
      ? recent.accessionNumber.indexOf(externalResourceId)
      : -1;
    const form = idx >= 0 ? String(recent.form?.[idx] ?? '') : String(hint?.metadata?.form ?? '');
    const filingDate = idx >= 0 ? String(recent.filingDate?.[idx] ?? '') : String(hint?.sourceModifiedAt ?? '');
    const primaryDocument =
      idx >= 0 ? String(recent.primaryDocument?.[idx] ?? '') : String(hint?.metadata?.primaryDocument ?? '');
    const entityName = String(subData?.name ?? hint?.sourceOwner ?? padded);

    filingIndexJson = {
      cik: padded,
      entityName,
      accessionNumber: externalResourceId,
      form,
      filingDate,
      primaryDocument,
    };

    const md = [
      `# ${entityName} — SEC Form ${form || 'Filing'}`,
      '',
      `- **CIK:** ${padded}`,
      `- **Accession Number:** ${externalResourceId}`,
      `- **Filing Date:** ${filingDate}`,
      `- **Primary Document:** ${primaryDocument}`,
      `- **License:** ${SEC_EDGAR_LICENSE}`,
      hint?.sourceUrl ? `- **Archive URL:** ${hint.sourceUrl}` : '',
      '',
      '```json',
      JSON.stringify(filingIndexJson, null, 2),
      '```',
      '',
    ]
      .filter(Boolean)
      .join('\n');

    return {
      externalResourceId,
      resourceType: 'sec_filing',
      filename: buildSafeFilename(`sec_${padded}_${externalResourceId}`, 'md'),
      mimeType: 'text/markdown',
      content: Buffer.from(md, 'utf8'),
      sourceUrl: hint?.sourceUrl ?? null,
      sourceOwner: entityName,
      sourceModifiedAt: filingDate || null,
      etag: `${externalResourceId}:${filingDate}`,
      metadata: {
        license: SEC_EDGAR_LICENSE,
        cik: padded,
        entityName,
        accessionNumber: externalResourceId,
        form,
        filingDate,
        primaryDocument,
      },
    };
  }

  async fetchResourceChanges(ctx: ConnectorRuntimeContext, checkpoint: ConnectorCheckpoint | null) {
    const lastAccession = checkpoint?.cursorValue ?? null;
    const discovered = await this.discoverResources(ctx, {limit: ctx.maxResourcesPerSync ?? 50});

    const newResources: DiscoveredResource[] = [];
    for (const r of discovered.resources) {
      if (lastAccession && r.externalResourceId === lastAccession) {
        break;
      }
      newResources.push(r);
    }

    const newestAccession = discovered.resources[0]?.externalResourceId ?? lastAccession;
    const changes: ResourceChangeEvent[] = newResources.map((r) => ({
      type: 'upsert',
      externalResourceId: r.externalResourceId,
      resource: r,
    }));

    return {
      changes,
      nextCheckpoint: {
        scopeKey: 'default',
        cursorValue: newestAccession,
        changeToken: newestAccession,
        metadata: {discovered: discovered.resources.length, changes: changes.length},
      },
    };
  }

  async getPermissions() {
    return {
      supported: false,
      entries: [],
      note: 'SEC EDGAR filings are public-domain regulatory records.',
    };
  }
}
