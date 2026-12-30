/**
 * OriginZero Model Intelligence — Universal Connector Registry & Multi-Category Catalog.
 */
import type {ConnectorGuardOptions} from './connectorGuard.ts';
import type {ConnectorManifest, OriginZeroConnector} from './types.ts';
import {GoogleDriveConnector} from './adapters/googleDriveConnector.ts';
import {NotionConnector} from './adapters/notionConnector.ts';
import {SlackConnector} from './adapters/slackConnector.ts';
import {GitHubConnector} from './adapters/githubConnector.ts';
import {SharePointConnector} from './adapters/sharepointConnector.ts';
import {PostgresConnector} from './adapters/postgresConnector.ts';
import {GenericRestConnector} from './adapters/genericRestConnector.ts';
import {ArxivConnector} from './adapters/arxivConnector.ts';
import {OpenAlexConnector} from './adapters/openalexConnector.ts';
import {SecEdgarConnector} from './adapters/secEdgarConnector.ts';
import {StackExchangeConnector} from './adapters/stackExchangeConnector.ts';
import {RedditConnector} from './adapters/redditConnector.ts';
import {YouTubeConnector} from './adapters/youtubeConnector.ts';

function isConnectorFlagEnabled(flagName: string): boolean {
  return process.env[flagName]?.trim().toLowerCase() === 'true';
}

const PLANNED_CONNECTORS: ConnectorManifest[] = [
  {
    connectorId: 'dropbox',
    provider: 'dropbox',
    category: 'cloud_storage',
    displayName: 'Dropbox',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned cloud file storage integration for Dropbox Business folders and team spaces.',
    authTypes: ['oauth2'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['file'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 120, maxConcurrency: 4},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'onedrive',
    provider: 'onedrive',
    category: 'cloud_storage',
    displayName: 'OneDrive',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned personal and organizational OneDrive sync via Microsoft Graph.',
    authTypes: ['oauth2'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['drive_item'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 120, maxConcurrency: 4},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'microsoft_teams',
    provider: 'microsoft_teams',
    category: 'communication',
    displayName: 'Microsoft Teams',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned Microsoft Teams channels and message archive sync.',
    authTypes: ['oauth2'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['channel'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'gmail',
    provider: 'gmail',
    category: 'communication',
    displayName: 'Gmail',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned authorized Gmail label and thread ingestion.',
    authTypes: ['oauth2'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['thread'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 120, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'confluence',
    provider: 'confluence',
    category: 'knowledge_management',
    displayName: 'Confluence',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned Atlassian Confluence space and page sync.',
    authTypes: ['oauth2', 'api_token'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['page'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 100, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'gitlab',
    provider: 'gitlab',
    category: 'software_development',
    displayName: 'GitLab',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned GitLab repository docs, wikis, and issue ingestion.',
    authTypes: ['oauth2', 'pat'],
    defaultAuthType: 'pat',
    supportedResourceTypes: ['repo_file', 'issue'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 80, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'jira',
    provider: 'jira',
    category: 'software_development',
    displayName: 'Jira',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned Atlassian Jira project and issue knowledge sync.',
    authTypes: ['oauth2', 'api_token'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['issue'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 100, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'linear',
    provider: 'linear',
    category: 'software_development',
    displayName: 'Linear',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned Linear projects, documents, and issue tracking sync.',
    authTypes: ['oauth2', 'api_token'],
    defaultAuthType: 'api_token',
    supportedResourceTypes: ['issue', 'document'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 100, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'mysql',
    provider: 'mysql',
    category: 'databases',
    displayName: 'MySQL',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned read-only MySQL table ingestion.',
    authTypes: ['db_credentials'],
    defaultAuthType: 'db_credentials',
    supportedResourceTypes: ['table'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'mssql',
    provider: 'mssql',
    category: 'databases',
    displayName: 'SQL Server',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned read-only Microsoft SQL Server table ingestion.',
    authTypes: ['db_credentials'],
    defaultAuthType: 'db_credentials',
    supportedResourceTypes: ['table'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'mongodb',
    provider: 'mongodb',
    category: 'databases',
    displayName: 'MongoDB',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned read-only MongoDB collection ingestion.',
    authTypes: ['db_credentials'],
    defaultAuthType: 'db_credentials',
    supportedResourceTypes: ['collection'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 60, maxConcurrency: 2},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'salesforce',
    provider: 'salesforce',
    category: 'business_systems',
    displayName: 'Salesforce',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned Salesforce Knowledge, Cases, and Account record sync.',
    authTypes: ['oauth2'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['record'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: true,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 100, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
  {
    connectorId: 'hubspot',
    provider: 'hubspot',
    category: 'business_systems',
    displayName: 'HubSpot',
    version: '0.0.0',
    implemented: false,
    requiresCustomerConfig: true,
    description: 'Planned HubSpot CRM tickets, notes, and knowledge base sync.',
    authTypes: ['oauth2', 'api_token'],
    defaultAuthType: 'oauth2',
    supportedResourceTypes: ['record'],
    supportedSyncModes: ['full', 'incremental'],
    supportsPermissionsSync: false,
    permissionNotes: 'Planned.',
    rateLimitInfo: {requestsPerMinute: 100, maxConcurrency: 3},
    requiredConfigFields: [],
    supportedWebhookEvents: [],
  },
];

export interface ConnectorRegistryOptions {
  guardOptions?: ConnectorGuardOptions;
  allowLocalDbForTests?: boolean;
  /** Optional test override to force-enable extended connectors without mutating process.env. */
  enabledExtendedProviders?: string[] | boolean;
}

export class ConnectorRegistry {
  private readonly adapters = new Map<string, OriginZeroConnector>();
  private readonly disabledExtendedManifests: ConnectorManifest[] = [];

  constructor(options?: ConnectorRegistryOptions) {
    this.register(new GoogleDriveConnector({guardOptions: options?.guardOptions}));
    this.register(new NotionConnector({guardOptions: options?.guardOptions}));
    this.register(new SlackConnector({guardOptions: options?.guardOptions}));
    this.register(new GitHubConnector({guardOptions: options?.guardOptions}));
    this.register(new SharePointConnector({guardOptions: options?.guardOptions}));
    this.register(new PostgresConnector({allowLocalForTests: options?.allowLocalDbForTests}));
    this.register(new GenericRestConnector({guardOptions: options?.guardOptions}));

    const extended: Array<{flag: string; adapter: OriginZeroConnector}> = [
      {flag: 'ORIGINZERO_CONNECTOR_ARXIV_ENABLED', adapter: new ArxivConnector({guardOptions: options?.guardOptions})},
      {flag: 'ORIGINZERO_CONNECTOR_OPENALEX_ENABLED', adapter: new OpenAlexConnector({guardOptions: options?.guardOptions})},
      {flag: 'ORIGINZERO_CONNECTOR_SEC_EDGAR_ENABLED', adapter: new SecEdgarConnector({guardOptions: options?.guardOptions})},
      {flag: 'ORIGINZERO_CONNECTOR_STACK_EXCHANGE_ENABLED', adapter: new StackExchangeConnector({guardOptions: options?.guardOptions})},
      {flag: 'ORIGINZERO_CONNECTOR_REDDIT_ENABLED', adapter: new RedditConnector({guardOptions: options?.guardOptions})},
      {flag: 'ORIGINZERO_CONNECTOR_YOUTUBE_ENABLED', adapter: new YouTubeConnector({guardOptions: options?.guardOptions})},
    ];

    for (const item of extended) {
      const manifest = item.adapter.getManifest();
      const forceEnabled =
        options?.enabledExtendedProviders === true ||
        (Array.isArray(options?.enabledExtendedProviders) &&
          options.enabledExtendedProviders.map((p) => p.toLowerCase()).includes(manifest.provider.toLowerCase()));
      if (forceEnabled || isConnectorFlagEnabled(item.flag)) {
        this.register(item.adapter);
      } else {
        this.disabledExtendedManifests.push({
          ...manifest,
          implemented: false,
          featureFlag: item.flag,
        });
      }
    }
  }

  register(connector: OriginZeroConnector): void {
    const manifest = connector.getManifest();
    this.adapters.set(manifest.provider.toLowerCase(), connector);
  }

  getAdapter(provider: string): OriginZeroConnector | null {
    return this.adapters.get(provider.trim().toLowerCase()) ?? null;
  }

  listImplementedManifests(): ConnectorManifest[] {
    return Array.from(this.adapters.values()).map((a) => a.getManifest());
  }

  listCatalog(options?: {includePlanned?: boolean; category?: string}): ConnectorManifest[] {
    const implemented = this.listImplementedManifests();
    const combined =
      options?.includePlanned === false
        ? implemented
        : [...implemented, ...this.disabledExtendedManifests, ...PLANNED_CONNECTORS];
    if (options?.category) {
      return combined.filter((m) => m.category === options.category);
    }
    return combined;
  }
}
