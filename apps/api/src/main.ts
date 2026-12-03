import { loadConfig, ConfigError } from './config.ts';
import { buildApp } from './app.ts';
import { SyntheticDataSource } from './data.ts';
import { MemoryStore } from './store.ts';
import { createModel } from './providers.ts';

async function main() {
  let cfg;
  try { cfg = loadConfig(); } catch (e) {
    if (e instanceof ConfigError) { console.error(e.message); process.exit(1); }
    throw e;
  }
  const data = new SyntheticDataSource(cfg.DEMO_CUSTOMER_ID);
  const app = await buildApp({ cfg, data, store: new MemoryStore(), model: (log) => createModel(cfg, log) });
  const close = async (signal: string) => { app.log.info({ signal }, 'shutting down'); await app.close(); process.exit(0); };
  process.on('SIGTERM', () => void close('SIGTERM'));
  process.on('SIGINT', () => void close('SIGINT'));
  await app.listen({ host: cfg.HOST, port: cfg.PORT });
  app.log.info({ dataSource: data.kind, modelProvider: cfg.MODEL_PROVIDER, auth: cfg.AUTH_MODE }, 'my-direct-debits api started');
}

main().catch((e) => { console.error(e); process.exit(1); });
