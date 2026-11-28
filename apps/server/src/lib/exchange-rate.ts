import type { ExchangeRateMode } from '@stripe-to-epay/shared';

interface CachedRate {
  rate: number;
  fetchedAt: number;
  source: string;
}

const rateCache = new Map<string, CachedRate>();
const CACHE_TTL_MS = 30 * 60_000;

export interface ResolvedRate {
  rate: number;
  baseRate: number;
  source: 'passthrough' | 'fixed' | 'live' | 'fallback';
  fetchedAt?: number;
}

export async function fetchLiveExchangeRate(fromCurrency: string, toCurrency: string): Promise<number> {
  const from = fromCurrency.toUpperCase();
  const to = toCurrency.toUpperCase();
  if (from === to) return 1;

  const res = await fetch(`https://open.er-api.com/v6/latest/${encodeURIComponent(from)}`, {
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    throw new Error(`Exchange rate API HTTP ${res.status}`);
  }
  const data = (await res.json()) as { result?: string; rates?: Record<string, number> };
  const rate = data.rates?.[to];
  if (!rate || !Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Missing rate for ${from} -> ${to}`);
  }
  return rate;
}

export async function resolveExchangeRate(params: {
  fromCurrency: string;
  toCurrency: string;
  mode: ExchangeRateMode;
  fixedRate: number;
  markupPercent: number;
  forceRefresh?: boolean;
}): Promise<ResolvedRate> {
  const from = params.fromCurrency.toLowerCase();
  const to = params.toCurrency.toLowerCase();
  const markupFactor = 1 + Math.max(0, params.markupPercent) / 100;

  if (from === to || params.mode === 'passthrough') {
    return { rate: 1, baseRate: 1, source: 'passthrough' };
  }

  if (params.mode === 'fixed') {
    const baseRate = params.fixedRate > 0 ? params.fixedRate : 1;
    return {
      rate: Number((baseRate * markupFactor).toFixed(6)),
      baseRate,
      source: 'fixed',
    };
  }

  const cacheKey = `${from}:${to}`;
  const cached = rateCache.get(cacheKey);
  if (!params.forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      rate: Number((cached.rate * markupFactor).toFixed(6)),
      baseRate: cached.rate,
      source: 'live',
      fetchedAt: cached.fetchedAt,
    };
  }

  try {
    const liveRate = await fetchLiveExchangeRate(from, to);
    const now = Date.now();
    rateCache.set(cacheKey, { rate: liveRate, fetchedAt: now, source: 'open.er-api.com' });
    return {
      rate: Number((liveRate * markupFactor).toFixed(6)),
      baseRate: liveRate,
      source: 'live',
      fetchedAt: now,
    };
  } catch {
    if (cached) {
      return {
        rate: Number((cached.rate * markupFactor).toFixed(6)),
        baseRate: cached.rate,
        source: 'fallback',
        fetchedAt: cached.fetchedAt,
      };
    }
    const fallbackBase = params.fixedRate > 0 ? params.fixedRate : 1;
    return {
      rate: Number((fallbackBase * markupFactor).toFixed(6)),
      baseRate: fallbackBase,
      source: 'fallback',
    };
  }
}
