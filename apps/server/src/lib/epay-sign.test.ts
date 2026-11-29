import { describe, expect, it } from 'vitest';
import {
  buildEpaySignString,
  generateRsaKeyPair,
  isTimestampFresh,
  signEpayMd5,
  signEpayRsa2,
  verifyEpayMd5,
  verifyEpayRsa2,
} from './epay-sign.js';

describe('epay-sign', () => {
  it('builds sorted sign string excluding empty values and sign fields', () => {
    const s = buildEpaySignString({
      pid: '1001',
      money: '19.90',
      empty: '',
      nil: null,
      sign: 'abc',
      sign_type: 'MD5',
      name: 'Pro Plan',
    });
    expect(s).toBe('money=19.90&name=Pro Plan&pid=1001');
  });

  it('signs and verifies V1 MD5 payloads', () => {
    const payload = { pid: '1001', out_trade_no: 'ORD-1', money: '88.00', name: 'VIP' };
    const sign = signEpayMd5(payload, 'secret_key_123');
    expect(sign).toHaveLength(32);
    expect(verifyEpayMd5(payload, 'secret_key_123', sign)).toBe(true);
    expect(verifyEpayMd5(payload, 'wrong_key', sign)).toBe(false);
  });

  it('signs and verifies V2 RSA2 payloads', () => {
    const { publicKey, privateKey } = generateRsaKeyPair();
    const payload = { pid: '1001', out_trade_no: 'ORD-2', money: '99.00', timestamp: '1700000000' };
    const sign = signEpayRsa2(payload, privateKey);
    expect(verifyEpayRsa2(payload, publicKey, sign)).toBe(true);
    expect(verifyEpayRsa2({ ...payload, money: '100.00' }, publicKey, sign)).toBe(false);
  });

  it('validates timestamp freshness window', () => {
    const nowSec = Math.floor(Date.now() / 1000);
    expect(isTimestampFresh(nowSec)).toBe(true);
    expect(isTimestampFresh(nowSec - 290)).toBe(true);
    expect(isTimestampFresh(nowSec - 400)).toBe(false);
  });

  it('signs and verifies V1 MD5 and V2 RSA2 payloads containing customer_email and unicode product name', () => {
    const payload = {
      pid: '1001',
      out_trade_no: 'XB202611290001',
      name: '旗舰版订阅 (年付) + 100% 流量',
      money: '199.00',
      customer_email: 'alice+vip@example.com',
      notify_url: 'https://xboard.example.com/api/v1/guest/payment/notify/StripeToEpay/abc12345',
      return_url: 'https://xboard.example.com/#/order/XB202611290001',
    };

    const signString = buildEpaySignString(payload);
    expect(signString).toContain('customer_email=alice+vip@example.com');
    expect(signString).toContain('name=旗舰版订阅 (年付) + 100% 流量');

    const md5Sign = signEpayMd5(payload, 'xboard_secret');
    expect(verifyEpayMd5(payload, 'xboard_secret', md5Sign)).toBe(true);
    expect(verifyEpayMd5({ ...payload, customer_email: 'evil@example.com' }, 'xboard_secret', md5Sign)).toBe(false);

    const { publicKey, privateKey } = generateRsaKeyPair();
    const v2Payload = { ...payload, timestamp: '1700000000' };
    const rsaSign = signEpayRsa2(v2Payload, privateKey);
    expect(verifyEpayRsa2(v2Payload, publicKey, rsaSign)).toBe(true);
    expect(verifyEpayRsa2({ ...v2Payload, customer_email: 'evil@example.com' }, publicKey, rsaSign)).toBe(false);
  });
});
