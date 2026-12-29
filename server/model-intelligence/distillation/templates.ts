/**
 * OriginZero Model Intelligence — Phase 10 Distillation Task Templates.
 *
 * Single versioned source of truth for grounded teacher-generation prompts.
 * Every built-in template instructs the teacher model to base outputs strictly
 * on the provided source context so generated records inherit provenance.
 */
import {DistillationError, type DistillationTaskType} from './types.ts';

export const TEMPLATE_VERSION = '1.0.0';

export interface BuiltinTemplateDefinition {
  id: DistillationTaskType;
  version: string;
  label: string;
  description: string;
  template: string;
}

export const BUILTIN_TEMPLATES: Record<DistillationTaskType, BuiltinTemplateDefinition> = {
  instruction: {
    id: 'instruction',
    version: TEMPLATE_VERSION,
    label: 'Instruction Following',
    description: 'Generate a grounded instruction and answer pair derived strictly from the source context.',
    template: [
      'You are creating a high-quality fine-tuning example grounded ONLY in the provided context.',
      'Rules:',
      '1. Use ONLY facts explicitly present in the context below. Do NOT invent or extrapolate facts.',
      '2. Return valid JSON ONLY with keys "prompt" and "completion".',
      '3. The "prompt" should be a clear, specific user instruction or request answerable from the context.',
      '4. The "completion" should be a concise, accurate response strictly grounded in the context.',
      '',
      'Context:',
      '"""',
      '{{context}}',
      '"""',
    ].join('\n'),
  },
  chat: {
    id: 'chat',
    version: TEMPLATE_VERSION,
    label: 'Multi-Turn Chat',
    description: 'Generate a grounded multi-turn user/assistant conversation based strictly on the context.',
    template: [
      'You are creating a multi-turn chat training example grounded ONLY in the provided context.',
      'Rules:',
      '1. Base every assistant claim strictly on the context below. Do NOT fabricate details.',
      '2. Return valid JSON ONLY with key "messages": an array of 2 to 4 alternating {"role":"user"|"assistant","content":"..."} turns.',
      '3. Start with a user question and end with an assistant answer.',
      '',
      'Context:',
      '"""',
      '{{context}}',
      '"""',
    ].join('\n'),
  },
  qa: {
    id: 'qa',
    version: TEMPLATE_VERSION,
    label: 'Extractive Q&A',
    description: 'Generate a direct factual question and extractive answer supported verbatim by the context.',
    template: [
      'You are creating an extractive question-answering training example grounded ONLY in the provided context.',
      'Rules:',
      '1. Ask one specific factual question that can be answered directly from the context.',
      '2. Provide an answer copied or closely extracted from the context with zero external knowledge.',
      '3. Return valid JSON ONLY with keys "prompt" (the question) and "completion" (the extractive answer).',
      '',
      'Context:',
      '"""',
      '{{context}}',
      '"""',
    ].join('\n'),
  },
};

export interface RenderedTemplate {
  templateId: string;
  templateVersion: string;
  renderedPrompt: string;
}

export interface ParsedTeacherExample {
  prompt: string;
  completion: string;
  messages?: Array<{role: 'user' | 'assistant'; content: string}>;
}

export function validateCustomTemplate(customTemplate: string): string {
  const trimmed = customTemplate.trim();
  if (!trimmed) {
    throw new DistillationError(
      'customTemplate cannot be empty when provided.',
      400,
      'INVALID_TEMPLATE'
    );
  }
  if (!trimmed.includes('{{context}}')) {
    throw new DistillationError(
      'customTemplate must include the {{context}} placeholder for grounded provenance.',
      400,
      'INVALID_TEMPLATE'
    );
  }
  if (trimmed.length > 8000) {
    throw new DistillationError(
      'customTemplate exceeds the 8,000 character limit.',
      400,
      'INVALID_TEMPLATE'
    );
  }
  return trimmed;
}

export function renderDistillationPrompt(input: {
  taskType: DistillationTaskType;
  context: string;
  customTemplate?: string | null;
}): RenderedTemplate {
  const safeContext = String(input.context ?? '').trim().slice(0, 12_000);
  if (!safeContext) {
    throw new DistillationError(
      'Source record context is empty and cannot be distilled.',
      400,
      'EMPTY_CONTEXT'
    );
  }

  if (input.customTemplate !== undefined && input.customTemplate !== null && input.customTemplate.trim() !== '') {
    const validated = validateCustomTemplate(input.customTemplate);
    return {
      templateId: 'custom',
      templateVersion: TEMPLATE_VERSION,
      renderedPrompt: validated.split('{{context}}').join(safeContext),
    };
  }

  const def = BUILTIN_TEMPLATES[input.taskType];
  if (!def) {
    throw new DistillationError(`Unsupported taskType "${String(input.taskType)}".`, 400, 'INVALID_TASK_TYPE');
  }

  return {
    templateId: def.id,
    templateVersion: def.version,
    renderedPrompt: def.template.split('{{context}}').join(safeContext),
  };
}

function tryExtractJson(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Strip ```json ... ``` fences if present
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Attempt substring extraction between first { and last }
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(candidate.slice(start, end + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export function parseTeacherOutput(
  rawText: string,
  taskType: DistillationTaskType
): ParsedTeacherExample {
  const trimmed = String(rawText ?? '').trim();
  if (!trimmed) {
    return {prompt: '', completion: ''};
  }

  const parsed = tryExtractJson(trimmed);
  if (parsed) {
    if (taskType === 'chat' && Array.isArray(parsed.messages)) {
      const msgs = parsed.messages
        .filter(
          (m): m is {role: string; content: string} =>
            Boolean(m && typeof m === 'object' && typeof (m as any).content === 'string')
        )
        .map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'user' | 'assistant',
          content: m.content.trim(),
        }))
        .filter((m) => m.content.length > 0);
      if (msgs.length >= 2) {
        const firstUser = msgs.find((m) => m.role === 'user') ?? msgs[0];
        const lastAssistant = [...msgs].reverse().find((m) => m.role === 'assistant') ?? msgs[msgs.length - 1];
        return {
          prompt: firstUser.content,
          completion: lastAssistant.content,
          messages: msgs,
        };
      }
    }

    const promptVal =
      typeof parsed.prompt === 'string'
        ? parsed.prompt
        : typeof parsed.question === 'string'
          ? parsed.question
          : typeof parsed.instruction === 'string'
            ? parsed.instruction
            : '';
    const completionVal =
      typeof parsed.completion === 'string'
        ? parsed.completion
        : typeof parsed.answer === 'string'
          ? parsed.answer
          : typeof parsed.response === 'string'
            ? parsed.response
            : typeof parsed.output === 'string'
              ? parsed.output
              : '';
    if (promptVal.trim() || completionVal.trim()) {
      return {
        prompt: promptVal.trim(),
        completion: completionVal.trim(),
      };
    }
  }

  // Fallback for plain text "Question: ... Answer: ..." or "Q: ... A: ..."
  const qaMatch = trimmed.match(/(?:^|\n)\s*(?:Q|Question|Prompt|Instruction)\s*:\s*([\s\S]+?)\n\s*(?:A|Answer|Completion|Response)\s*:\s*([\s\S]+)/i);
  if (qaMatch) {
    return {
      prompt: qaMatch[1].trim(),
      completion: qaMatch[2].trim(),
    };
  }

  // Unstructured fallback: treat whole output as completion with a missing prompt so quality scoring can evaluate/reject honestly
  return {
    prompt: '',
    completion: trimmed,
  };
}
