import { count } from 'drizzle-orm';
import { getDb } from './index.js';
import { merchants, paymentChannelMappings } from './schema.js';
import { encryptSecret, randomHex } from '../lib/crypto.js';
import { generateRsaKeyPair } from '../lib/epay-sign.js';

export async function seedInitialData(): Promise<void> {
  const db = getDb();

  const [channelCount] = await db.select({ total: count() }).from(paymentChannelMappings);
  if ((channelCount?.total ?? 0) === 0) {
    await db.insert(paymentChannelMappings).values([
      {
        epayType: 'card',
        displayName: '银行卡',
        icon: 'i-lucide-credit-card',
        enabled: true,
        sortOrder: 10,
        stripePaymentMethodKey: 'card',
        excludedMethods: [],
      },
      {
        epayType: 'alipay',
        displayName: '支付宝',
        icon: 'i-lucide-wallet',
        enabled: true,
        sortOrder: 20,
        stripePaymentMethodKey: 'alipay',
        excludedMethods: [],
      },
      {
        epayType: 'wxpay',
        displayName: '微信支付',
        icon: 'i-lucide-message-circle',
        enabled: true,
        sortOrder: 30,
        stripePaymentMethodKey: 'wechat_pay',
        excludedMethods: [],
      },
      {
        epayType: 'link',
        displayName: 'Stripe Link',
        icon: 'i-lucide-link-2',
        enabled: true,
        sortOrder: 40,
        stripePaymentMethodKey: 'link',
        excludedMethods: [],
      },
    ]);
  }

  const [merchantCount] = await db.select({ total: count() }).from(merchants);
  if ((merchantCount?.total ?? 0) === 0) {
    const rsa = generateRsaKeyPair();
    await db.insert(merchants).values({
      pid: '1001',
      name: '默认商户',
      md5Key: randomHex(16),
      platformPublicKey: rsa.publicKey,
      platformPrivateKeyEnc: encryptSecret(rsa.privateKey),
      status: 'active',
      epayVersion: 'both',
      remark: '系统初始化自动创建，可在后台修改密钥',
    });
  }
}
