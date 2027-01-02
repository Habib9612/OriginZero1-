import { apiRequest } from './apiClient';

export interface StudioCapabilities {
  litellm: boolean;
  llamafactory: boolean;
  syntheticData: boolean;
  comparisonEval: boolean;
  finetuning: boolean;
  localFinetuning: boolean;
  factStream: boolean;
  watchScheduler: boolean;
  datasetLineage: boolean;
  driftTriggers: boolean;
  distillation: boolean;
  datasetFreshness: boolean;
  licenseTracking: boolean;
  verifiedDatasets: boolean;
  gie: boolean;
  noProviderMode: boolean;
  mcpExtendedTools: boolean;
  degradedFeatures: string[];
}

export const DEFAULT_STUDIO_CAPABILITIES: StudioCapabilities = {
  litellm: false,
  llamafactory: false,
  syntheticData: false,
  comparisonEval: false,
  finetuning: false,
  localFinetuning: false,
  factStream: false,
  watchScheduler: false,
  datasetLineage: false,
  driftTriggers: false,
  distillation: false,
  datasetFreshness: false,
  licenseTracking: false,
  verifiedDatasets: false,
  gie: false,
  noProviderMode: false,
  mcpExtendedTools: false,
  degradedFeatures: [],
};

export async function fetchStudioCapabilities(): Promise<StudioCapabilities> {
  try {
    const res = await apiRequest<Partial<StudioCapabilities>>('/api/studio/capabilities');
    return {
      litellm: Boolean(res?.litellm),
      llamafactory: Boolean(res?.llamafactory),
      syntheticData: Boolean(res?.syntheticData),
      comparisonEval: Boolean(res?.comparisonEval),
      finetuning: Boolean(res?.finetuning),
      localFinetuning: Boolean(res?.localFinetuning),
      factStream: Boolean(res?.factStream),
      watchScheduler: Boolean(res?.watchScheduler),
      datasetLineage: Boolean(res?.datasetLineage),
      driftTriggers: Boolean(res?.driftTriggers),
      distillation: Boolean(res?.distillation),
      datasetFreshness: Boolean(res?.datasetFreshness),
      licenseTracking: Boolean(res?.licenseTracking),
      verifiedDatasets: Boolean(res?.verifiedDatasets),
      gie: Boolean(res?.gie),
      noProviderMode: Boolean(res?.noProviderMode),
      mcpExtendedTools: Boolean(res?.mcpExtendedTools),
      degradedFeatures: Array.isArray(res?.degradedFeatures)
        ? res.degradedFeatures.filter((x): x is string => typeof x === 'string')
        : [],
    };
  } catch {
    return { ...DEFAULT_STUDIO_CAPABILITIES };
  }
}
