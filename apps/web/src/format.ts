const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu 12 Nov" or "Thu 12 Nov 2026" for a YYYY-MM-DD date, computed in UTC so time zones never shift the day. */
export function fmtDate(iso: string, withYear = false): string {
  const [y, m, d] = iso.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY[wd]} ${d} ${MON[m - 1]}${withYear ? ` ${y}` : ''}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
export function eur(cents: number): string {
  const whole = Math.floor(cents / 100);
  return `€${String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${String(cents % 100).padStart(2, '0')}`;
}
const FLAG_TEXT: Record<string, string> = {
  AMOUNT_HIGHER: 'Amount about {ratioBand}× usual', NEW_CREDITOR: 'New company, first debit {daysAgo} days ago',
  DUPLICATE_IN_PERIOD: 'Collected {count} times this period', DORMANT_REACTIVATED: 'Used again after about {monthsGap} months',
};
export const flagText = (f: { code: string; params: Record<string, number | string> }) =>
  (FLAG_TEXT[f.code] ?? f.code).replace(/\{(\w+)\}/g, (_, k) => String(f.params[k] ?? ''));
