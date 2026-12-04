import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CatalogModule } from '../catalog/catalog.module.js';
import type { Env } from '../config/env.js';
import { ReportsModule } from '../reports/reports.module.js';
import { StockModule } from '../stock/stock.module.js';
import { AssistantToolsService } from './assistant-tools.service.js';
import { AssistantController } from './assistant.controller.js';
import {
  ASSISTANT_RATE_LIMITER,
  AssistantService,
} from './assistant.service.js';
import { ASSISTANT_LLM, GeminiClient } from './llm.client.js';
import { AssistantRateLimiter } from './rate-limiter.js';

@Module({
  imports: [CatalogModule, StockModule, ReportsModule],
  controllers: [AssistantController],
  providers: [
    AssistantService,
    AssistantToolsService,
    { provide: ASSISTANT_LLM, useClass: GeminiClient },
    {
      provide: ASSISTANT_RATE_LIMITER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        new AssistantRateLimiter({
          userLimit: config.get('ASSISTANT_USER_LIMIT', { infer: true }),
          windowMs:
            config.get('ASSISTANT_USER_WINDOW_MINUTES', { infer: true }) *
            60_000,
          companyDaily: config.get('ASSISTANT_COMPANY_DAILY_LIMIT', {
            infer: true,
          }),
        }),
    },
  ],
})
export class AssistantModule {}
