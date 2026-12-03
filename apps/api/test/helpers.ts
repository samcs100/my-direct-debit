import { loadConfig } from '../src/config.ts';
import { buildApp, type Deps } from '../src/app.ts';
import { SyntheticDataSource } from '../src/data.ts';
import { MemoryStore } from '../src/store.ts';
import { createModel } from '../src/providers.ts';

export const BASE_ENV = { NODE_ENV: 'test', LOG_LEVEL: 'silent', ALLOW_CLOCK_OVERRIDE: 'true', DEMO_FEATURES: 'true' };

export async function makeApp(env: Record<string, string> = {}, extra: Partial<Deps> = {}) {
  const cfg = loadConfig({ ...BASE_ENV, ...env });
  const data = new SyntheticDataSource(cfg.DEMO_CUSTOMER_ID);
  const app = await buildApp({ cfg, data, store: new MemoryStore(), model: (log) => createModel(cfg, log), ...extra });
  await app.ready();
  return app;
}
