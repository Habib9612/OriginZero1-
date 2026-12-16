import {GoogleGenAI} from '@google/genai';
import type {AnswerModel} from './researchService.ts';

export class GeminiAnswerModel implements AnswerModel {
  readonly name: string;
  private readonly client: GoogleGenAI;

  constructor(apiKey: string, model: string) {
    this.name = model;
    this.client = new GoogleGenAI({apiKey});
  }

  async generate(input: {
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
    signal: AbortSignal;
  }): Promise<{text: string; inputTokens?: number; outputTokens?: number}> {
    const response = await this.client.models.generateContent({
      model: this.name,
      contents: input.prompt,
      config: {
        systemInstruction: input.systemInstruction,
        maxOutputTokens: input.maxOutputTokens,
        temperature: 0.2,
        abortSignal: input.signal,
      },
    });
    return {
      text: response.text ?? '',
      inputTokens: response.usageMetadata?.promptTokenCount,
      outputTokens: response.usageMetadata?.candidatesTokenCount,
    };
  }
}
