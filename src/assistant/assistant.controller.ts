import { Body, Controller, Get, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProduces, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { AuthUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { ApiZodResponse } from '../common/openapi.js';
import { RequestContext } from '../common/request-context.js';
import { ApiZodBody, zod } from '../common/zod-validation.pipe.js';
import { RequireFeature } from '../tenancy/require-feature.decorator.js';
import { assistantStatusSchema } from './assistant.responses.js';
import { chatSchema, type ChatInput } from './assistant.schemas.js';
import {
  AssistantService,
  AssistantTimeout,
  ClientGone,
  type AssistantEvent,
} from './assistant.service.js';

/** Whole answer, tool calls included. */
export const CHAT_TIMEOUT_MS = 45_000;

/**
 * Assistant "ນ້ອງ PLC" for every signed-in shop user. Read-only: its tools respect the
 * user's permissions and branches (see AssistantToolsService).
 */
@ApiTags('assistant')
@ApiBearerAuth()
@Controller('assistant')
export class AssistantController {
  constructor(private readonly assistant: AssistantService) {}

  @Get('status')
  @ApiZodResponse(assistantStatusSchema)
  @ApiOperation({
    summary:
      'Whether the assistant can be used: NO_KEY (server has no Gemini key) or PLAN (plan lacks aiAssistant)',
  })
  status() {
    return this.assistant.status();
  }

  @Post('chat')
  @RequireFeature('aiAssistant')
  @ApiZodBody(chatSchema)
  @ApiProduces('text/event-stream')
  @ApiOperation({
    summary:
      'Ask the assistant. Server-sent events: delta {text} · products {items[]} · done {} · error {code, message}. Errors before the stream (ASSISTANT_DISABLED 503, ASSISTANT_RATE_LIMITED 429, FEATURE_NOT_IN_PLAN 403) are JSON.',
  })
  async chat(
    @Body(zod(chatSchema)) body: ChatInput,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    // Error messages and localized names follow the chat language.
    const store = RequestContext.get();
    if (store) store.lang = body.locale;
    try {
      this.assistant.preflight(user);
    } catch (error) {
      const retry = (error as { getResponse?: () => unknown }).getResponse?.() as
        | { retryAfterSeconds?: number }
        | undefined;
      if (retry?.retryAfterSeconds)
        res.setHeader('Retry-After', String(retry.retryAfterSeconds));
      throw error;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    // no-transform also keeps the compression middleware from buffering the stream.
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new AssistantTimeout()),
      CHAT_TIMEOUT_MS,
    );
    res.on('close', () => {
      if (!res.writableEnded) controller.abort(new ClientGone());
    });
    const send = ({ event, data }: AssistantEvent) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      (res as Response & { flush?: () => void }).flush?.();
    };
    try {
      await this.assistant.chat(user, body, send, controller.signal);
    } finally {
      clearTimeout(timer);
      if (!res.writableEnded) res.end();
    }
  }
}
