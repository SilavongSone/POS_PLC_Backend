import { z } from 'zod';
import { LANGUAGES } from '../i18n/i18n.js';

/** POST /assistant/chat: the conversation so far (oldest first), ending with the user's question. */
export const chatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'model']),
        text: z.string().trim().min(1).max(2000),
      }),
    )
    .min(1)
    .max(20)
    .refine((m) => m[m.length - 1]?.role === 'user', {
      message: 'The last message must be from the user',
    }),
  locale: z.enum(LANGUAGES),
  /** Screen the user is on, e.g. "/lo/pos" (context for how-to answers). */
  path: z.string().trim().max(200).optional(),
});
export type ChatInput = z.infer<typeof chatSchema>;
