import OpenAI from 'openai';
import { z } from 'zod';
import { config, EMBEDDING_DIMENSIONS } from '../config.js';
import { ANSWER, PLAN, VERIFY } from './prompts.js';
import type { AI } from './types.js';

const PlanSchema = z.object({
  question: z.string(),
  searches: z.array(z.string()),
  mode: z.enum(['lookup', 'overview']),
});
const DraftSchema = z.object({
  claims: z.array(
    z.object({ text: z.string(), evidence: z.array(z.object({ source: z.string(), quote: z.string() })) }),
  ),
  coverage: z.enum(['full', 'partial', 'none']),
});
const VerifySchema = z.object({
  results: z.array(z.object({ index: z.number().int(), supported: z.boolean() })),
});

/** OpenAI and Gemini, both through the OpenAI wire format. */
export function createLlm(): AI {
  const { apiKey, baseURL, answerModel, fastModel, embeddingModel, provider } = config.ai;
  const client = new OpenAI({ apiKey, baseURL, maxRetries: 3, timeout: 90_000 });

  async function ask<T extends z.ZodType>(model: string, system: string, input: unknown, schema: T): Promise<z.infer<T>> {
    const { $schema: _unused, ...jsonSchema } = z.toJSONSchema(schema);
    for (let attempt = 1; ; attempt++) {
      const res = await client.chat.completions.create({
        model,
        reasoning_effort: 'low',
        messages: [
          { role: 'system', content: system },
          // JSON encoding keeps document text inside its string: it cannot close the list of sources
          // and pretend to be something else.
          { role: 'user', content: JSON.stringify(input) },
        ],
        response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema: jsonSchema } },
        ...(provider === 'openai' ? { store: false } : {}),
      });
      try {
        return schema.parse(JSON.parse(res.choices[0]?.message.content ?? ''));
      } catch {
        if (attempt === 2) throw new Error(`${model} returned a reply that does not match the schema`);
      }
    }
  }

  return {
    embeddingModel,

    async embed(texts) {
      const out: number[][] = [];
      for (let i = 0; i < texts.length; i += 64) {
        const res = await client.embeddings.create({
          model: embeddingModel,
          input: texts.slice(i, i + 64),
          dimensions: EMBEDDING_DIMENSIONS,
          encoding_format: 'float',
        });
        out.push(...res.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
      }
      if (out.length !== texts.length) throw new Error('The embedding service returned the wrong number of results');
      return out;
    },

    async plan(question, history, documents) {
      const plan = await ask(fastModel, PLAN, { chat: history, question, documents }, PlanSchema);
      return { ...plan, searches: plan.searches.filter(Boolean).slice(0, 3) };
    },

    answer: (question, sources, mode) => ask(answerModel, ANSWER, { question, mode, sources }, DraftSchema),

    async verify(claims) {
      const items = claims.map((c, index) => ({ index, statement: c.text, evidence: c.evidence }));
      const { results } = await ask(answerModel, VERIFY, items, VerifySchema);
      const supported = new Set(results.filter((r) => r.supported).map((r) => r.index));
      const rejected = new Set(results.filter((r) => !r.supported).map((r) => r.index));
      return claims.map((_, i) => supported.has(i) && !rejected.has(i)); // silence counts as "no"
    },
  };
}
