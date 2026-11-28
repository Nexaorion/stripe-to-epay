export interface CurrencyMeta {
  code: string;
  symbol: string;
  name: string;
  decimals: number;
}

export const ZERO_DECIMAL_CURRENCIES = new Set([
  'bif',
  'clp',
  'djf',
  'gnf',
  'jpy',
  'kmf',
  'krw',
  'mga',
  'pyg',
  'rwf',
  'ugx',
  'vnd',
  'vuv',
  'xaf',
  'xof',
  'xpf',
]);

export const SUPPORTED_CURRENCIES: CurrencyMeta[] = [
  { code: 'cny', symbol: '¥', name: '人民币 (CNY)', decimals: 2 },
  { code: 'usd', symbol: '$', name: '美元 (USD)', decimals: 2 },
  { code: 'hkd', symbol: 'HK$', name: '港币 (HKD)', decimals: 2 },
  { code: 'eur', symbol: '€', name: '欧元 (EUR)', decimals: 2 },
  { code: 'gbp', symbol: '£', name: '英镑 (GBP)', decimals: 2 },
  { code: 'jpy', symbol: '¥', name: '日元 (JPY)', decimals: 0 },
  { code: 'sgd', symbol: 'S$', name: '新加坡元 (SGD)', decimals: 2 },
  { code: 'twd', symbol: 'NT$', name: '新台币 (TWD)', decimals: 2 },
  { code: 'cad', symbol: 'CA$', name: '加元 (CAD)', decimals: 2 },
  { code: 'aud', symbol: 'A$', name: '澳元 (AUD)', decimals: 2 },
  { code: 'krw', symbol: '₩', name: '韩元 (KRW)', decimals: 0 },
];

export function getCurrencyDecimals(currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase()) ? 0 : 2;
}

export function getCurrencySymbol(currency: string): string {
  const code = currency.toLowerCase();
  return SUPPORTED_CURRENCIES.find((c) => c.code === code)?.symbol ?? `${code.toUpperCase()} `;
}

export function toMinorUnits(amount: number, currency: string): number {
  const decimals = getCurrencyDecimals(currency);
  const factor = 10 ** decimals;
  return Math.round((amount + Number.EPSILON) * factor);
}

export function fromMinorUnits(minor: number, currency: string): number {
  const decimals = getCurrencyDecimals(currency);
  const factor = 10 ** decimals;
  return minor / factor;
}

export function formatMoneyFixed(amount: number, currency = 'cny'): string {
  return amount.toFixed(getCurrencyDecimals(currency));
}

export function formatMoney(amount: number, currency: string): string {
  const code = currency.toLowerCase();
  const decimals = getCurrencyDecimals(code);
  const symbol = getCurrencySymbol(code);
  const formatted = amount.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${symbol}${formatted}`;
}

export function formatMinorMoney(minor: number, currency: string): string {
  return formatMoney(fromMinorUnits(minor, currency), currency);
}
