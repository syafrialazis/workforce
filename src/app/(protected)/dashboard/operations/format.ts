export const link = 'rounded-sm font-medium text-primary hover:underline focus-visible:ring-2';
export const count = new Intl.NumberFormat('en-GB').format;
const percent = new Intl.NumberFormat('en-GB', { style: 'percent', maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('en-GB', { maximumFractionDigits: 2 });
export function rate(value: number | null) {
  if (value === null) return '\u2014';
  if (value > 0 && value < 0.001) return '<0.1%';
  if (value < 1 && value > 0.999) return '>99.9%';
  return percent.format(value);
}
export function average(value: number | null) {
  if (value === null) return '\u2014';
  return value > 0 && value < 0.01 ? '<0.01' : decimal.format(value);
}
export function duration(ms: number | null) {
  if (ms === null) return '\u2014';
  if (ms === 0) return '0s';
  if (ms < 1000) return '<1s';
  const seconds = Math.floor(ms / 1000);
  const parts = [
    Math.floor(seconds / 86400),
    Math.floor(seconds / 3600) % 24,
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ];
  return parts
    .map((n, i) => (n ? count(n) + ['d', 'h', 'm', 's'][i]! : null))
    .filter(Boolean)
    .join(' ');
}
