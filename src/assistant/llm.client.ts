import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiError,
  GoogleGenAI,
  type Content,
  type FunctionDeclaration,
  type Part,
} from '@google/genai';
import type { Env } from '../config/env.js';

/** DI token of the model client, so tests can inject a fake one. */
export const ASSISTANT_LLM = Symbol('ASSISTANT_LLM');

export type LlmUsage = {
  promptTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
};

export type LlmChunk = { parts: Part[]; usage?: LlmUsage };

export type LlmRequest = {
  model: string;
  systemInstruction: string;
  contents: Content[];
  /** Empty = no function calling (the last round must answer in text). */
  tools: FunctionDeclaration[];
  signal: AbortSignal;
};

/** Streams one model turn. Rejects (or throws while iterating) on upstream errors. */
export interface LlmClient {
  readonly configured: boolean;
  stream(request: LlmRequest): Promise<AsyncIterable<LlmChunk>>;
}

/**
 * Google answers 503 UNAVAILABLE ("high demand") or 429 RESOURCE_EXHAUSTED when a model is
 * overloaded or over quota: the next fallback model is tried.
 */
export function isRetryableLlmError(error: unknown): boolean {
  const status =
    error instanceof ApiError
      ? error.status
      : (error as { status?: unknown } | null)?.status;
  if (status === 503 || status === 429) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /\b(UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand)\b/i.test(
    message,
  );
}

/** The real client: Google Gemini through the official @google/genai SDK. */
@Injectable()
export class GeminiClient implements LlmClient {
  private client?: GoogleGenAI;
  private readonly apiKey: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    this.apiKey = config.get('GEMINI_API_KEY', { infer: true }) || undefined;
  }

  get configured(): boolean {
    return Boolean(this.apiKey);
  }

  async stream(request: LlmRequest): Promise<AsyncIterable<LlmChunk>> {
    if (!this.apiKey) throw new Error('GEMINI_API_KEY is not set');
    this.client ??= new GoogleGenAI({ apiKey: this.apiKey });
    const response = await this.client.models.generateContentStream({
      model: request.model,
      contents: request.contents,
      config: {
        systemInstruction: request.systemInstruction,
        ...(request.tools.length && {
          tools: [{ functionDeclarations: request.tools }],
        }),
        temperature: 0.4,
        maxOutputTokens: 1024,
        abortSignal: request.signal,
      },
    });
    return (async function* () {
      for await (const chunk of response) {
        const u = chunk.usageMetadata;
        yield {
          parts: chunk.candidates?.[0]?.content?.parts ?? [],
          usage: u && {
            promptTokens: u.promptTokenCount,
            outputTokens: u.candidatesTokenCount,
            totalTokens: u.totalTokenCount,
          },
        };
      }
    })();
  }
}
