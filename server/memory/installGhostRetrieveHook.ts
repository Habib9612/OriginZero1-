/**
 * Wraps IntelligenceEngine.retrieve to persist field-level Ghost memory.
 * Safe no-op on failures; never throws into the retrieval path.
 */
import {logStructured} from '../observability/telemetry.ts';
import {ingestRetrievalIntoGhostFieldsAsync} from './ghostFieldMemory.ts';

type RetrieveFn = (input: any) => Promise<any>;

export function installGhostRetrieveHook(engine: {retrieve: RetrieveFn}): void {
  const original = engine.retrieve.bind(engine);
  engine.retrieve = async (input: any) => {
    const result = await original(input);
    try {
      const status = result?.decision?.resultStatus;
      const score = typeof result?.qualityScore === 'number' ? result.qualityScore : 0;
      if (status === 'success' && score >= 35) {
        let hostname = '';
        try {
          hostname = new URL(result.url).hostname;
        } catch {
          hostname = '';
        }
        await ingestRetrievalIntoGhostFieldsAsync({
          tenantId: input.tenantId,
          projectId: input.projectId ?? null,
          url: result.url,
          hostname,
          title:
            typeof result.structuredJson?.title === 'string'
              ? result.structuredJson.title
              : undefined,
          structuredJson: result.structuredJson ?? null,
          markdown: result.markdown,
          qualityScore: score,
          sourceLayer: result.selectedLayer,
          requestId: result.requestId,
        });
      }
    } catch (err) {
      logStructured('warn', 'ghost_field_ingest_failed', {
        tenantId: typeof input?.tenantId === 'string' ? input.tenantId : 'unknown',
        projectId: typeof input?.projectId === 'string' ? input.projectId : null,
        error: err instanceof Error ? err.message : 'Unknown ghost field ingest error',
      });
    }
    return result;
  };
}
