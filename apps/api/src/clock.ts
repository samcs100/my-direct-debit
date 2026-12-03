import type { Config } from './config.ts';

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The business date. Synthetic data is anchored in Nov 2026, so the default is a fixed date. */
export function businessDate(cfg: Config, override?: string, now: () => Date = () => new Date()): string {
  if (override !== undefined && cfg.ALLOW_CLOCK_OVERRIDE && ISO.test(override) && !Number.isNaN(Date.parse(override))) return override;
  return cfg.CLOCK_MODE === 'fixed' ? cfg.CLOCK_FIXED_DATE : now().toISOString().slice(0, 10);
}
