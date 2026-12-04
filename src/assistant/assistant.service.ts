import {
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Content, FunctionCall, Part } from '@google/genai';
import type { AuthUser } from '../auth/auth.types.js';
import { RequestContext } from '../common/request-context.js';
import type { Env } from '../config/env.js';
import { t } from '../i18n/i18n.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EntitlementsService } from '../tenancy/entitlements.service.js';
import type { AssistantProduct } from './assistant.responses.js';
import type { ChatInput } from './assistant.schemas.js';
import {
  AssistantToolsService,
  laoTime,
  TOOL_DECLARATIONS,
} from './assistant-tools.service.js';
import {
  ASSISTANT_LLM,
  isRetryableLlmError,
  type LlmChunk,
  type LlmClient,
  type LlmUsage,
} from './llm.client.js';
import { AssistantRateLimiter } from './rate-limiter.js';
import { buildSystemPrompt } from './system-prompt.js';

export const ASSISTANT_RATE_LIMITER = Symbol('ASSISTANT_RATE_LIMITER');

/** Tool-calling rounds per answer; the last round has no tools so the model must answer. */
export const MAX_ROUNDS = 4;
const MAX_CARDS = 6;

export type AssistantEvent =
  | { event: 'delta'; data: { text: string } }
  | { event: 'products'; data: { items: AssistantProduct[] } }
  | { event: 'done'; data: Record<string, never> }
  | {
      event: 'error';
      data: { code: 'ASSISTANT_UPSTREAM' | 'ASSISTANT_TIMEOUT'; message: string };
    };

export type Emit = (e: AssistantEvent) => void;

/** Why the request was aborted: the client left, or the overall time limit passed. */
export class AssistantTimeout extends Error {}
export class ClientGone extends Error {}

/**
 * Chat history → Gemini turns. The client may send two user messages in a row (after an
 * error, or when its 20-message cut lands mid-pair) or start with a model message: same-role
 * neighbours are merged and leading model turns dropped, since Gemini wants alternating
 * turns that start with the user.
 */
export function toContents(
  messages: { role: 'user' | 'model'; text: string }[],
): Content[] {
  const contents: Content[] = [];
  for (const m of messages) {
    const prev = contents.at(-1);
    if (!prev && m.role === 'model') continue;
    if (prev?.role === m.role) prev.parts!.push({ text: m.text });
    else contents.push({ role: m.role, parts: [{ text: m.text }] });
  }
  return contents;
}

export type AssistantStatus = { enabled: boolean; reason?: 'NO_KEY' | 'PLAN' };

/**
 * The assistant "ນ້ອງ PLC": streams a Gemini answer, letting the model call read-only
 * tools (AssistantToolsService) that run as the signed-in user. Never writes data.
 */
@Injectable()
export class AssistantService {
  private readonly logger = new Logger(AssistantService.name);
  private readonly models: string[];

  constructor(
    @Inject(ASSISTANT_LLM) private readonly llm: LlmClient,
    @Inject(ASSISTANT_RATE_LIMITER) private readonly limiter: AssistantRateLimiter,
    private readonly tools: AssistantToolsService,
    private readonly entitlements: EntitlementsService,
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.models = [
      ...new Set([
        config.get('GEMINI_MODEL', { infer: true }),
        ...config.get('GEMINI_FALLBACK_MODELS', { infer: true }),
      ]),
    ];
  }

  async status(): Promise<AssistantStatus> {
    if (!this.llm.configured) return { enabled: false, reason: 'NO_KEY' };
    if (!(await this.entitlements.hasFeature('aiAssistant')))
      return { enabled: false, reason: 'PLAN' };
    return { enabled: true };
  }

  /** Checks before the stream starts; errors here are normal JSON responses. */
  preflight(user: AuthUser): void {
    if (!this.llm.configured) {
      throw new HttpException(
        { message: 'The assistant is not configured', code: 'ASSISTANT_DISABLED' },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    this.limiter.hit(user.tenantId, user.id);
  }

  async chat(
    user: AuthUser,
    input: ChatInput,
    emit: Emit,
    signal: AbortSignal,
  ): Promise<void> {
    const started = Date.now();
    const lang = input.locale;
    const calledTools: string[] = [];
    const usage: Required<LlmUsage> = {
      promptTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };
    let model: string | undefined;
    let outcome = 'ok';
    const sentCards = new Set<string>();

    try {
      const system = buildSystemPrompt({
        ...(await this.context(user)),
        locale: lang,
        path: input.path,
        now: laoTime(new Date()) ?? '',
      });
      const contents = toContents(input.messages);

      let modelIndex = 0;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const last = round === MAX_ROUNDS - 1;
        const turn = await this.start(
          modelIndex,
          system,
          contents,
          last,
          signal,
        );
        modelIndex = turn.index;
        model = this.models[modelIndex];

        const modelParts: Part[] = [];
        const calls: FunctionCall[] = [];
        let chunk: IteratorResult<LlmChunk> = turn.first;
        while (!chunk.done) {
          const { parts, usage: u } = chunk.value;
          if (u) {
            // Usage is cumulative within one stream: keep the last value of each round.
            turn.usage = u;
          }
          for (const part of parts) {
            modelParts.push(part);
            if (part.functionCall) calls.push(part.functionCall);
            else if (part.text && !part.thought)
              emit({ event: 'delta', data: { text: part.text } });
          }
          chunk = await turn.iterator.next();
        }
        usage.promptTokens += turn.usage?.promptTokens ?? 0;
        usage.outputTokens += turn.usage?.outputTokens ?? 0;
        usage.totalTokens += turn.usage?.totalTokens ?? 0;

        if (!calls.length || last) break;

        // The model's turn goes back unchanged (it carries thought signatures).
        contents.push({ role: 'model', parts: modelParts });
        const responses: Part[] = [];
        for (const call of calls) {
          const name = call.name ?? '';
          calledTools.push(name);
          const result = await this.tools.run(
            name,
            (call.args ?? {}) as Record<string, unknown>,
            user,
            lang,
          );
          const fresh = (result.products ?? []).filter(
            (p) => !sentCards.has(p.id),
          );
          const room = MAX_CARDS - sentCards.size;
          if (fresh.length && room > 0) {
            const items = fresh.slice(0, room);
            for (const p of items) sentCards.add(p.id);
            emit({ event: 'products', data: { items } });
          }
          responses.push({
            functionResponse: {
              id: call.id,
              name,
              // Wrapped as data: the model is told never to follow text inside it.
              response: { toolResult: result.data },
            },
          });
        }
        contents.push({ role: 'user', parts: responses });
      }
      emit({ event: 'done', data: {} });
    } catch (error) {
      const reason: unknown = signal.aborted ? signal.reason : undefined;
      if (reason instanceof ClientGone) {
        outcome = 'client_gone';
      } else {
        const code =
          reason instanceof AssistantTimeout
            ? 'ASSISTANT_TIMEOUT'
            : 'ASSISTANT_UPSTREAM';
        outcome = code === 'ASSISTANT_TIMEOUT' ? 'timeout' : 'upstream_error';
        if (code === 'ASSISTANT_UPSTREAM')
          this.logger.warn(
            `assistant upstream error: ${error instanceof Error ? error.name : 'unknown'} ${(error as { status?: number })?.status ?? ''}`,
          );
        emit({
          event: 'error',
          data: { code, message: t(code, {}, lang) ?? code },
        });
      }
    } finally {
      // Never log message text or the API key.
      this.logger.log({
        msg: 'assistant chat',
        tenantId: user.tenantId,
        userId: user.id,
        model,
        tools: calledTools,
        ...usage,
        latencyMs: Date.now() - started,
        outcome,
      });
    }
  }

  /**
   * Starts a stream with the model at `from`, moving to the next fallback when Google
   * answers 503/429 before the first chunk.
   */
  private async start(
    from: number,
    systemInstruction: string,
    contents: Content[],
    noTools: boolean,
    signal: AbortSignal,
  ) {
    let lastError: unknown;
    for (let index = from; index < this.models.length; index++) {
      try {
        const stream = await this.llm.stream({
          model: this.models[index],
          systemInstruction,
          contents,
          tools: noTools ? [] : TOOL_DECLARATIONS,
          signal,
        });
        const iterator = stream[Symbol.asyncIterator]();
        const first = await iterator.next();
        return { index, iterator, first, usage: undefined as LlmUsage | undefined };
      } catch (error) {
        lastError = error;
        if (signal.aborted || !isRetryableLlmError(error)) throw error;
        this.logger.warn(
          `assistant model ${this.models[index]} unavailable, trying the next one`,
        );
      }
    }
    throw lastError;
  }

  /** Shop name, first name, group and branch names for the system prompt. */
  private async context(user: AuthUser) {
    const [tenant, branches] = await Promise.all([
      RequestContext.asPlatform(() =>
        this.prisma.tenant.findUnique({
          where: { id: user.tenantId },
          select: { name: true },
        }),
      ),
      user.branchIds
        ? this.prisma.branch.findMany({
            where: { id: { in: user.branchIds } },
            select: { name: true },
            take: 10,
          })
        : Promise.resolve(null),
    ]);
    return {
      shopName: tenant?.name ?? '',
      firstName: user.firstName || user.fullName,
      groupName: user.groupName,
      permissions: user.permissions,
      branchNames: branches?.map((b) => b.name) ?? null,
    };
  }
}

