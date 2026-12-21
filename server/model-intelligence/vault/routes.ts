/**
 * OriginZero Model Intelligence — Raw Vault REST API Router (`/api/model-intelligence/vault`).
 *
 * Endpoints:
 *  - GET    /capabilities            Supported types, upload caps, active storage driver
 *  - POST   /upload                  Streaming ingestion (multipart/form-data OR raw binary stream)
 *  - GET    /artifacts               List & search tenant/project artifacts
 *  - GET    /artifacts/:id           Artifact metadata inspection
 *  - GET    /artifacts/:id/versions  Immutable version history
 *  - GET    /artifacts/:id/download  Streaming download of exact original bytes (?version=N)
 *  - DELETE /artifacts/:id           Soft-delete (with unreferenced blob GC) or ?mode=archive
 */
import busboy from 'busboy';
import express, {type NextFunction, type Request, type Response} from 'express';
import {PassThrough} from 'node:stream';
import {getDatabase} from '../../db/index.ts';
import type {TenantContext} from '../../types.ts';
import {VaultValidationError, type VaultIngestResult} from './types.ts';
import type {RawVaultService} from './vaultService.ts';
import type {IngestionQueueService} from '../ingestion/queue.ts';

interface RequestWithTenant extends Request {
  tenant?: TenantContext;
}

function resolveTenant(req: RequestWithTenant): TenantContext {
  if (!req.tenant) {
    throw new VaultValidationError('Authentication required.', 'UNAUTHORIZED', 401);
  }
  return req.tenant;
}

async function resolveAndAuthorizeProjectId(
  tenant: TenantContext,
  requestedProjectId: string | null | undefined
): Promise<string | null> {
  const cleaned = requestedProjectId?.trim() || null;
  if (tenant.projectId) {
    if (cleaned && cleaned !== tenant.projectId) {
      throw new VaultValidationError(
        'API key cannot access a different project scope.',
        'PROJECT_SCOPE_MISMATCH',
        403
      );
    }
    return tenant.projectId;
  }
  if (!cleaned) return null;

  const proj = await getDatabase().getProject(cleaned);
  const allowedOrg = tenant.orgId || tenant.tenantId;
  if (!proj || (proj.orgId !== allowedOrg && tenant.authMode !== 'admin_key')) {
    throw new VaultValidationError(
      'Forbidden: projectId does not belong to this workspace.',
      'FORBIDDEN',
      403
    );
  }
  return proj.projectId;
}

function handleVaultError(err: unknown, res: Response) {
  if (res.headersSent) return;
  if (err instanceof VaultValidationError) {
    return res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
    });
  }
  const status = typeof (err as any)?.statusCode === 'number' ? (err as any).statusCode : 500;
  const code = typeof (err as any)?.code === 'string' ? (err as any).code : 'VAULT_ERROR';
  const message =
    status < 500 && err instanceof Error
      ? err.message
      : 'Unable to complete Raw Vault operation.';
  return res.status(status).json({error: message, code});
}

function formatContentDisposition(filename: string): string {
  const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function createRawVaultRouter(
  service: RawVaultService,
  options: {
    beforeMutate?: (req: Request, res: Response, next: NextFunction) => void;
    beforeRead?: (req: Request, res: Response, next: NextFunction) => void;
    ingestionQueue?: IngestionQueueService | null;
    getIngestionQueue?: () => IngestionQueueService | null;
  } = {}
) {
  const router = express.Router();
  const mutateGuard = options.beforeMutate ?? ((_req, _res, next) => next());
  const readGuard = options.beforeRead ?? ((_req, _res, next) => next());
  const resolveQueue = (): IngestionQueueService | null =>
    options.getIngestionQueue ? options.getIngestionQueue() : (options.ingestionQueue ?? null);

  // GET /api/model-intelligence/vault/capabilities
  router.get('/capabilities', readGuard, (_req: Request, res: Response) => {
    return res.json(service.getCapabilities());
  });

  // POST /api/model-intelligence/vault/upload
  router.post('/upload', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const maxUploadBytes = service.config.maxUploadBytes;
      const contentLengthHeader = Number(req.header('content-length'));
      if (Number.isFinite(contentLengthHeader) && contentLengthHeader > maxUploadBytes + 128 * 1024) {
        return res.status(413).json({
          error: `Upload exceeds maximum allowed size of ${maxUploadBytes} bytes.`,
          code: 'FILE_TOO_LARGE',
        });
      }

      const contentType = (req.header('content-type') || '').toLowerCase();

      if (contentType.includes('multipart/form-data')) {
        const result = (await handleMultipartUpload(req, tenant, service)) as VaultIngestResult;
        const activeQueue = resolveQueue();
        if (activeQueue && activeQueue.isActive()) {
          const enqueued = await activeQueue.enqueue({
            tenantId: tenant.tenantId,
            fileId: result.artifact.artifactId,
            vaultObjectKey: result.version.storageKey,
          });
          return res.status(202).json({
            ...result,
            jobId: enqueued.jobId,
            status: enqueued.status,
          });
        }
        return res.status(201).json(result);
      }

      // Direct binary stream upload (e.g. application/octet-stream)
      const rawFilename =
        (typeof req.header('x-file-name') === 'string' && req.header('x-file-name')) ||
        (typeof req.query.filename === 'string' && req.query.filename) ||
        '';
      const requestedProject =
        (typeof req.header('x-project-id') === 'string' && req.header('x-project-id')) ||
        (typeof req.query.projectId === 'string' && req.query.projectId) ||
        null;
      const projectId = await resolveAndAuthorizeProjectId(tenant, requestedProject);

      const sourceType =
        (typeof req.query.sourceType === 'string' && req.query.sourceType) || 'upload';
      const sourceId = typeof req.query.sourceId === 'string' ? req.query.sourceId : null;
      const artifactIdHint =
        typeof req.query.artifactId === 'string' ? req.query.artifactId : null;

      let metadata: Record<string, unknown> = {};
      if (typeof req.header('x-vault-metadata') === 'string') {
        try {
          const parsed = JSON.parse(req.header('x-vault-metadata')!);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            metadata = parsed;
          }
        } catch {
          throw new VaultValidationError('Invalid JSON in X-Vault-Metadata header.', 'VALIDATION_ERROR', 400);
        }
      }

      const result = await service.ingestStream({
        tenant,
        projectId,
        filename: rawFilename,
        declaredMimeType: contentType || null,
        sourceType,
        sourceId,
        artifactIdHint,
        metadata,
        stream: req,
        ipAddress: req.ip ?? null,
      });
      const activeQueue = resolveQueue();
      if (activeQueue && activeQueue.isActive()) {
        const enqueued = await activeQueue.enqueue({
          tenantId: tenant.tenantId,
          fileId: result.artifact.artifactId,
          vaultObjectKey: result.version.storageKey,
        });
        return res.status(202).json({
          ...result,
          jobId: enqueued.jobId,
          status: enqueued.status,
        });
      }
      return res.status(201).json(result);
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  // GET /api/model-intelligence/vault/artifacts
  router.get('/artifacts', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const requestedProject =
        typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
      const effectiveProjectId = await resolveAndAuthorizeProjectId(tenant, requestedProject);

      const rawStatus = typeof req.query.status === 'string' ? req.query.status : 'active';
      const status =
        rawStatus === 'archived' || rawStatus === 'all' ? rawStatus : 'active';

      const limitRaw = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
      const offsetRaw = typeof req.query.offset === 'string' ? Number(req.query.offset) : 0;

      const list = await service.listArtifacts({
        tenantId: tenant.tenantId,
        projectId: effectiveProjectId,
        search: typeof req.query.search === 'string' ? req.query.search.trim() : undefined,
        fileCategory: typeof req.query.category === 'string' ? req.query.category.trim() : undefined,
        fileExtension: typeof req.query.extension === 'string' ? req.query.extension.trim() : undefined,
        status,
        limit: Number.isFinite(limitRaw) ? Math.max(1, Math.min(200, Math.trunc(limitRaw))) : 50,
        offset: Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0,
      });

      return res.json(list);
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  // GET /api/model-intelligence/vault/artifacts/:id
  router.get('/artifacts/:id', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.id || '').trim();
      if (!artifactId || artifactId.length > 64) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      const artifact = await service.getArtifact(tenant, artifactId);
      return res.json({artifact});
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  // GET /api/model-intelligence/vault/artifacts/:id/versions
  router.get('/artifacts/:id/versions', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.id || '').trim();
      if (!artifactId || artifactId.length > 64) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      const data = await service.listVersions(tenant, artifactId);
      return res.json({
        artifactId: data.artifact.artifactId,
        latestVersionNumber: data.artifact.latestVersionNumber,
        versions: data.versions,
      });
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  // GET /api/model-intelligence/vault/artifacts/:id/download
  router.get('/artifacts/:id/download', readGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.id || '').trim();
      if (!artifactId || artifactId.length > 64) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      let versionNumber: number | null = null;
      if (typeof req.query.version === 'string' && req.query.version.trim()) {
        const parsedVer = Number(req.query.version.trim());
        if (!Number.isInteger(parsedVer) || parsedVer < 1) {
          return res.status(400).json({error: 'Invalid version parameter.', code: 'VALIDATION_ERROR'});
        }
        versionNumber = parsedVer;
      }

      const {artifact, version, stream} = await service.openDownload({
        tenant,
        artifactId,
        versionNumber,
        ipAddress: req.ip ?? null,
      });

      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', formatContentDisposition(artifact.sanitizedFilename));
      res.setHeader('Content-Length', String(version.byteSize));
      res.setHeader('ETag', `"${version.sha256}"`);
      res.setHeader('X-OriginZero-Artifact-Id', artifact.artifactId);
      res.setHeader('X-OriginZero-Version-Id', version.versionId);
      res.setHeader('X-OriginZero-Sha256', version.sha256);
      res.setHeader('X-OriginZero-Detected-Mime', version.mimeType);

      stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({error: 'Failed to stream artifact bytes.', code: 'STREAM_ERROR'});
        } else {
          res.destroy();
        }
      });

      res.on('close', () => {
        if (!res.writableFinished) {
          stream.destroy();
        }
      });

      stream.pipe(res);
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  // DELETE /api/model-intelligence/vault/artifacts/:id
  router.delete('/artifacts/:id', mutateGuard, async (req: RequestWithTenant, res: Response) => {
    try {
      const tenant = resolveTenant(req);
      const artifactId = String(req.params.id || '').trim();
      if (!artifactId || artifactId.length > 64) {
        return res.status(400).json({error: 'Invalid artifact ID.', code: 'INVALID_ID'});
      }
      const modeParam = typeof req.query.mode === 'string' ? req.query.mode.trim().toLowerCase() : 'delete';
      const mode = modeParam === 'archive' ? 'archived' : 'deleted';

      const outcome = await service.deleteOrArchive({
        tenant,
        artifactId,
        mode,
        ipAddress: req.ip ?? null,
      });

      return res.json({
        ok: true,
        artifactId,
        mode: outcome.mode,
        blobsDeletedCount: outcome.blobsDeletedCount,
        artifact: outcome.artifact,
      });
    } catch (err) {
      return handleVaultError(err, res);
    }
  });

  return router;
}

async function handleMultipartUpload(
  req: Request,
  tenant: TenantContext,
  service: RawVaultService
) {
  return await new Promise((resolve, reject) => {
    const fields: Record<string, string> = {};
    let fileCount = 0;
    let ingestPromise: Promise<unknown> | null = null;
    let settled = false;

    let resolveFieldsReady!: () => void;
    let rejectFieldsReady!: (err: Error) => void;
    const fieldsReadyPromise = new Promise<void>((res, rej) => {
      resolveFieldsReady = res;
      rejectFieldsReady = rej;
    });
    // Prevent unhandled rejection if multipart fails before post-spool resolution runs
    fieldsReadyPromise.catch(() => {});

    const fail = (err: unknown) => {
      if (settled) return;
      settled = true;
      rejectFieldsReady(err instanceof Error ? err : new Error(String(err)));
      try {
        req.unpipe(bb);
      } catch {}
      reject(err);
    };

    const headerProject =
      (typeof req.header('x-project-id') === 'string' && req.header('x-project-id')) || undefined;
    const headerFilename =
      (typeof req.header('x-file-name') === 'string' && req.header('x-file-name')) || undefined;
    const queryProjectId =
      typeof req.query.projectId === 'string' ? req.query.projectId : undefined;
    const querySourceType =
      typeof req.query.sourceType === 'string' ? req.query.sourceType : undefined;
    const querySourceId =
      typeof req.query.sourceId === 'string' ? req.query.sourceId : undefined;
    const queryArtifactId =
      typeof req.query.artifactId === 'string' ? req.query.artifactId : undefined;

    const bb = busboy({
      headers: req.headers,
      limits: {
        files: 1,
        fields: 16,
        fieldSize: 16 * 1024,
        fileSize: service.config.maxUploadBytes,
      },
    });

    bb.on('field', (name, value) => {
      if (Object.keys(fields).length < 16) {
        fields[name] = value;
      }
    });

    bb.on('file', (_fieldname, fileStream, info) => {
      fileCount += 1;
      if (fileCount > 1) {
        fileStream.resume();
        return;
      }

      const proxyStream = new PassThrough();
      // Attach error listener immediately so pre-pipeline destruction never causes uncaughtException
      proxyStream.on('error', () => {});
      fileStream.on('limit', () => {
        const limitErr = new VaultValidationError(
          `Upload exceeds maximum allowed size of ${service.config.maxUploadBytes} bytes.`,
          'FILE_TOO_LARGE',
          413
        );
        fileStream.unpipe(proxyStream);
        proxyStream.destroy(limitErr);
      });
      fileStream.on('error', (err) => proxyStream.destroy(err));
      fileStream.pipe(proxyStream);

      const effectiveFilename = info.filename || fields.filename || headerFilename || '';

      ingestPromise = service.ingestStream({
        tenant,
        projectId: null,
        filename: effectiveFilename,
        declaredMimeType: info.mimeType || null,
        sourceType: 'upload',
        sourceId: null,
        artifactIdHint: null,
        metadata: {},
        stream: proxyStream,
        ipAddress: req.ip ?? null,
        resolvePostSpoolParams: async () => {
          await fieldsReadyPromise;
          const projectId = await resolveAndAuthorizeProjectId(
            tenant,
            fields.projectId || queryProjectId || headerProject || null
          );
          let metadata: Record<string, unknown> = {};
          if (fields.metadata) {
            try {
              const parsed = JSON.parse(fields.metadata);
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                metadata = parsed;
              }
            } catch {
              throw new VaultValidationError('Invalid JSON in metadata field.', 'VALIDATION_ERROR', 400);
            }
          }
          return {
            projectId,
            sourceType: fields.sourceType || querySourceType || 'upload',
            sourceId: fields.sourceId || querySourceId || null,
            artifactIdHint: fields.artifactId || queryArtifactId || null,
            metadata,
          };
        },
      });

      ingestPromise.catch((err) => {
        fileStream.unpipe(proxyStream);
        proxyStream.destroy();
        fileStream.resume();
        fail(err);
      });
    });

    bb.on('filesLimit', () => {
      fail(new VaultValidationError('Only one file per upload request is supported.', 'TOO_MANY_FILES', 400));
    });

    bb.on('error', (err) => {
      fail(new VaultValidationError(err instanceof Error ? err.message : 'Malformed multipart upload.', 'MULTIPART_ERROR', 400));
    });

    bb.on('finish', () => {
      resolveFieldsReady();
      if (settled) return;
      if (!ingestPromise || fileCount === 0) {
        fail(new VaultValidationError('No file part was provided in multipart upload.', 'MISSING_FILE', 400));
        return;
      }
      ingestPromise.then(
        (res) => {
          if (!settled) {
            settled = true;
            resolve(res);
          }
        },
        (err) => fail(err)
      );
    });

    req.on('aborted', () => {
      fail(new VaultValidationError('Upload stream was aborted by client.', 'UPLOAD_ABORTED', 499));
    });

    req.pipe(bb);
  });
}
