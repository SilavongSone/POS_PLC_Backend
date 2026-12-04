import { z } from 'zod';
import { apiSchema } from '../common/openapi.js';

/** GET /assistant/status: whether the chat bubble should be offered. */
export const assistantStatusSchema = apiSchema(
  'AssistantStatus',
  z.strictObject({
    enabled: z.boolean(),
    /** NO_KEY = the server has no GEMINI_API_KEY · PLAN = the company's plan lacks aiAssistant. */
    reason: z.enum(['NO_KEY', 'PLAN']).optional(),
  }),
);

/** One product card in the `products` stream event. */
export const assistantProductSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  sku: z.string(),
  /** LAK selling price, decimal string. */
  price: z.string(),
  /** On hand over the user's branches. */
  stockQty: z.number(),
  imageUrl: z.string().nullable(),
});
export type AssistantProduct = z.infer<typeof assistantProductSchema>;
