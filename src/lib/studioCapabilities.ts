import { apiRequest } from './apiClient';

export interface StudioCapabilities {
  litellm: boolean;
  llamafactory: boolean;
  syntheticData: boolean;
  comparisonEval: boolean;
  finetuning: boolean;
}

export const DEFAULT_STUDIO_CAPABILITIES: StudioCapabilities = {
  litellm: false,
  llamafactory: false,
  syntheticData: false,
  comparisonEval: false,
  finetuning: false,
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
    };
  } catch {
    return { ...DEFAULT_STUDIO_CAPABILITIES };
  }
}
