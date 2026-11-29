import Stripe from 'stripe';
import { getActiveStripeCredentials, getStripeSettings } from '../services/settings.service.js';
import { PublicError } from './errors.js';

export function createStripeClient(secretKey: string): Stripe {
  return new Stripe(secretKey);
}

export async function getActiveStripeContext() {
  const settings = await getStripeSettings();
  const creds = getActiveStripeCredentials(settings);
  if (!creds.secretKey) {
    throw new PublicError(`Stripe ${creds.mode} API Key 未配置，请先在后台「Stripe 设置」中填写`);
  }
  return {
    stripe: createStripeClient(creds.secretKey),
    settings,
    creds,
  };
}

export async function listStripePaymentMethodConfigs() {
  const { stripe } = await getActiveStripeContext();
  const list = await stripe.paymentMethodConfigurations.list({ limit: 50 });
  return list.data.map((pmc) => {
    const enabledMethods: string[] = [];
    for (const [key, val] of Object.entries(pmc)) {
      if (val && typeof val === 'object' && 'available' in val && (val as { available?: boolean }).available) {
        enabledMethods.push(key);
      }
    }
    return {
      id: pmc.id,
      name: pmc.name,
      active: pmc.active,
      isDefault: pmc.is_default,
      enabledMethods,
    };
  });
}

export async function testStripeConnection() {
  const { stripe, creds } = await getActiveStripeContext();
  const pmcs = await stripe.paymentMethodConfigurations.list({ limit: 1 });
  let defaultCurrency = '';
  try {
    const balance = await stripe.balance.retrieve();
    defaultCurrency = balance.available[0]?.currency ?? balance.pending[0]?.currency ?? '';
  } catch {
    // Restricted keys may omit balance read permission.
  }
  return {
    ok: true,
    mode: creds.mode,
    keyPrefix: creds.secretKey.slice(0, 7),
    defaultCurrency,
    pmcCount: pmcs.data.length,
  };
}
