import { z } from 'zod';

const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);
const optional = z.preprocess(emptyToUndefined, z.string().optional());

const Env = z.object({
  AI_PROVIDER: z.preprocess(emptyToUndefined, z.enum(['openai', 'gemini', 'demo']).default('demo')),
  OPENAI_API_KEY: optional,
  GEMINI_API_KEY: optional,
  ANSWER_MODEL: optional,
  FAST_MODEL: optional,
  EMBEDDING_MODEL: optional,
  DATABASE_ADMIN_URL: z.string(),
  DATABASE_URL: z.string(),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  COOKIE_SECURE: z.preprocess(emptyToUndefined, z.enum(['true', 'false']).default('false')),
});

const env = Env.parse(process.env);

// Both real providers are reached through the OpenAI wire format, so one client covers them.
const PROVIDERS = {
  openai: {
    apiKey: env.OPENAI_API_KEY,
    baseURL: 'https://api.openai.com/v1',
    answer: 'gpt-6.1-terra',
    fast: 'gpt-6-luna',
    embedding: 'text-embedding-3-small',
  },
  gemini: {
    apiKey: env.GEMINI_API_KEY,
    baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    answer: 'gemini-3.8-flash',
    fast: 'gemini-3.8-flash',
    embedding: 'gemini-embedding-001',
  },
  demo: { apiKey: undefined, baseURL: '', answer: 'demo', fast: 'demo', embedding: 'demo-hash-v1' },
} as const;

const provider = PROVIDERS[env.AI_PROVIDER];
if (env.AI_PROVIDER !== 'demo' && !provider.apiKey) {
  throw new Error(
    `AI_PROVIDER is "${env.AI_PROVIDER}" but ${env.AI_PROVIDER.toUpperCase()}_API_KEY is empty. ` +
      'Add the key to .env, or set AI_PROVIDER=demo.',
  );
}

export const config = {
  port: env.PORT,
  webOrigin: env.WEB_ORIGIN,
  cookieSecure: env.COOKIE_SECURE === 'true',
  adminDatabaseUrl: env.DATABASE_ADMIN_URL,
  databaseUrl: env.DATABASE_URL,
  ai: {
    provider: env.AI_PROVIDER,
    apiKey: provider.apiKey,
    baseURL: provider.baseURL,
    answerModel: env.ANSWER_MODEL ?? provider.answer,
    fastModel: env.FAST_MODEL ?? provider.fast,
    embeddingModel: env.EMBEDDING_MODEL ?? provider.embedding,
  },
  limits: {
    fileBytes: 30 * 1024 * 1024,
    pages: 1500,
    documentsPerUser: 200,
    parseTimeoutMs: 180_000,
    questionChars: 2000,
  },
};

/** pgvector column width. Both embedding models are asked for exactly this many dimensions. */
export const EMBEDDING_DIMENSIONS = 1536;
