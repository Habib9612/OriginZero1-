/**
 * Wraps IntelligenceEngine.retrieve to persist field-level Ghost memory.
 * Safe no-op on failures; never throws into the retrieval path.
 */
import {ingestRetrievalIntoGhostFields} from './ghostFieldMemory.ts';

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
        ingestRetrievalIntoGhostFields({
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
    } catch {
      // Field memory must never break the retrieval path
    }
    return result;
  };
}
