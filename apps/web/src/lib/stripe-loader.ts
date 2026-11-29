import type { Stripe } from '@stripe/stripe-js';
import { loadStripe } from '@stripe/stripe-js/pure';

const stripeInstanceCache = new Map<string, Promise<Stripe | null>>();
const STRIPE_JS_URL_REGEX = /^https:\/\/js\.stripe\.com\/(v3|[a-z]+)\/stripe\.js(\?.*)?$/;

function hasExistingStripeScript(): boolean {
  if (typeof document === 'undefined') return false;
  if (typeof window !== 'undefined' && window.Stripe) return true;
  const scripts = document.querySelectorAll('script[src^="https://js.stripe.com"]');
  for (const script of scripts) {
    if (STRIPE_JS_URL_REGEX.test((script as HTMLScriptElement).src)) {
      return true;
    }
  }
  return false;
}

export function loadConfiguredStripe(
  publishableKey: string,
  options?: { advancedFraudSignals?: boolean },
): Promise<Stripe | null> {
  const cached = stripeInstanceCache.get(publishableKey);
  if (cached) return cached;

  const advancedFraudSignals = options?.advancedFraudSignals !== false;
  if (!hasExistingStripeScript()) {
    try {
      loadStripe.setLoadParameters({ advancedFraudSignals });
    } catch {
      // Already locked by an earlier call in this page lifecycle; keep existing load params.
    }
  }

  const promise = loadStripe(publishableKey).catch((err) => {
    stripeInstanceCache.delete(publishableKey);
    throw err;
  });
  stripeInstanceCache.set(publishableKey, promise);
  return promise;
}
