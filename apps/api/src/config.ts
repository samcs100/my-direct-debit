import { z } from 'zod';

const bool = (def: boolean) =>
  z.enum(['true', 'false', '1', '0']).optional().transform((v) => (v === undefined ? def : v === 'true' || v === '1'));
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD');
const optStr = z.string().trim().min(1).optional();

/** Every setting comes from environment variables. Secrets are never logged and have no defaults. */
const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  TRUST_PROXY: bool(false),
  CORS_ORIGINS: z.string().default('').transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)),
  WEB_DIST_DIR: optStr,

  AUTH_MODE: z.enum(['none', 'oidc']).default('none'),
  ALLOW_ANONYMOUS_DEMO: bool(false),
  OIDC_ISSUER: optStr,
  OIDC_AUDIENCE: optStr,
  OIDC_JWKS_URL: z.string().url().optional(),

  DATA_SOURCE: z.enum(['synthetic']).default('synthetic'),
  DEMO_CUSTOMER_ID: z.string().default('cust-demo-001'),
  DEMO_FEATURES: bool(false),
  CLOCK_MODE: z.enum(['fixed', 'system']).default('fixed'),
  CLOCK_FIXED_DATE: isoDate.default('2026-11-12'),
  ALLOW_CLOCK_OVERRIDE: bool(false),
  NOTICE_LEAD_DAYS: z.coerce.number().int().min(1).max(14).default(2),

  MODEL_PROVIDER: z.enum(['none', 'mock', 'azure-openai', 'openai-compatible', 'anthropic']).default('none'),
  ALLOW_MOCK_MODEL: bool(false),
  MODEL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300000).default(30000),
  MODEL_MAX_TOKENS: z.coerce.number().int().min(100).max(8000).default(800),
  AZURE_OPENAI_ENDPOINT: z.string().url().optional(),
  AZURE_OPENAI_DEPLOYMENT: optStr,
  AZURE_OPENAI_API_VERSION: z.string().default('2024-10-21'),
  AZURE_OPENAI_API_KEY: optStr,
  OPENAI_BASE_URL: z.string().url().optional(),
  OPENAI_MODEL: optStr,
  OPENAI_API_KEY: optStr,
  ANTHROPIC_BASE_URL: z.string().url().default('https://api.anthropic.com'),
  ANTHROPIC_MODEL: optStr,
  ANTHROPIC_API_KEY: optStr,

  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  INVESTIGATION_RATE_PER_MINUTE: z.coerce.number().int().min(1).default(5),
}).superRefine((c, ctx) => {
  const need = (ok: unknown, key: string, why: string) => { if (!ok) ctx.addIssue({ code: 'custom', path: [key], message: `required ${why}` }); };
  if (c.AUTH_MODE === 'oidc') {
    need(c.OIDC_ISSUER, 'OIDC_ISSUER', 'when AUTH_MODE=oidc');
    need(c.OIDC_AUDIENCE, 'OIDC_AUDIENCE', 'when AUTH_MODE=oidc');
    need(c.OIDC_JWKS_URL, 'OIDC_JWKS_URL', 'when AUTH_MODE=oidc');
  }
  if (c.NODE_ENV === 'production' && c.AUTH_MODE === 'none' && !c.ALLOW_ANONYMOUS_DEMO) {
    ctx.addIssue({ code: 'custom', path: ['AUTH_MODE'], message: 'AUTH_MODE=none is refused in production unless ALLOW_ANONYMOUS_DEMO=true' });
  }
  if (c.MODEL_PROVIDER === 'mock' && c.NODE_ENV === 'production' && !c.ALLOW_MOCK_MODEL) {
    ctx.addIssue({ code: 'custom', path: ['MODEL_PROVIDER'], message: 'the scripted mock model is refused in production unless ALLOW_MOCK_MODEL=true' });
  }
  if (c.MODEL_PROVIDER === 'azure-openai') {
    need(c.AZURE_OPENAI_ENDPOINT, 'AZURE_OPENAI_ENDPOINT', 'for azure-openai');
    need(c.AZURE_OPENAI_DEPLOYMENT, 'AZURE_OPENAI_DEPLOYMENT', 'for azure-openai');
    need(c.AZURE_OPENAI_API_KEY, 'AZURE_OPENAI_API_KEY', 'for azure-openai');
  }
  if (c.MODEL_PROVIDER === 'openai-compatible') {
    need(c.OPENAI_BASE_URL, 'OPENAI_BASE_URL', 'for openai-compatible');
    need(c.OPENAI_MODEL, 'OPENAI_MODEL', 'for openai-compatible');
  }
  if (c.MODEL_PROVIDER === 'anthropic') {
    need(c.ANTHROPIC_MODEL, 'ANTHROPIC_MODEL', 'for anthropic');
    need(c.ANTHROPIC_API_KEY, 'ANTHROPIC_API_KEY', 'for anthropic');
  }
});

export type Config = z.infer<typeof Schema>;

export class ConfigError extends Error {
  readonly issues: string[];
  constructor(issues: string[]) { super(`Invalid configuration:\n- ${issues.join('\n- ')}`); this.issues = issues; }
}

/** Parse and validate. Error messages name the variable but never echo its value. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Schema.safeParse(env);
  if (!r.success) throw new ConfigError(r.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`));
  return r.data;
}
