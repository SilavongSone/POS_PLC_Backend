import { HttpException, HttpStatus } from '@nestjs/common';
import { localToday } from '../common/time.js';

export type AssistantLimits = {
  /** Messages per user per window. */
  userLimit: number;
  windowMs: number;
  /** Messages per company per Lao calendar day. */
  companyDaily: number;
};

/**
 * In-memory message limits for the assistant (per API instance; reset on restart). Good
 * enough for one VPS: the limits protect the Gemini quota and bill, not security.
 */
export class AssistantRateLimiter {
  private readonly users = new Map<string, number[]>();
  private readonly companies = new Map<string, { day: string; count: number }>();

  constructor(
    private readonly limits: AssistantLimits,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one message; throws 429 ASSISTANT_RATE_LIMITED (with retryAfterSeconds) when over. */
  hit(tenantId: string, userId: string): void {
    const now = this.now();
    const day = localToday(new Date(now));

    const company = this.companies.get(tenantId);
    const used = company?.day === day ? company.count : 0;
    if (used >= this.limits.companyDaily) {
      throw limited('company', secondsToLaoMidnight(now));
    }

    const key = `${tenantId}:${userId}`;
    const recent = (this.users.get(key) ?? []).filter(
      (at) => at > now - this.limits.windowMs,
    );
    if (recent.length >= this.limits.userLimit) {
      this.users.set(key, recent);
      throw limited(
        'user',
        Math.max(1, Math.ceil((recent[0] + this.limits.windowMs - now) / 1000)),
      );
    }

    recent.push(now);
    this.users.set(key, recent);
    this.companies.set(tenantId, { day, count: used + 1 });
    if (this.users.size > 10_000) this.prune(now);
  }

  private prune(now: number) {
    for (const [key, times] of this.users) {
      if (!times.some((at) => at > now - this.limits.windowMs))
        this.users.delete(key);
    }
  }
}

function limited(scope: 'user' | 'company', retryAfterSeconds: number) {
  return new HttpException(
    {
      message: 'Too many assistant messages; try again later',
      code: 'ASSISTANT_RATE_LIMITED',
      scope,
      retryAfterSeconds,
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}

/** Seconds until 00:00 in Laos (UTC+7, no daylight saving). */
function secondsToLaoMidnight(now: number): number {
  const day = 86_400_000;
  const offset = 7 * 3_600_000;
  const next = Math.floor((now + offset) / day + 1) * day - offset;
  return Math.max(1, Math.ceil((next - now) / 1000));
}
