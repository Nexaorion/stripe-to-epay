import type { MiddlewareHandler } from 'hono';

const CSP_VALUE = [
  "default-src 'self'",
  "script-src 'self' https://js.stripe.com https://*.js.stripe.com https://*.stripe.com https://m.stripe.network https://*.link.com https://hcaptcha.com https://*.hcaptcha.com",
  "style-src 'self' 'unsafe-inline' https://*.stripe.com https://hcaptcha.com https://*.hcaptcha.com",
  "img-src 'self' data: blob: https: https://*.stripe.com https://*.link.com https://*.hcaptcha.com",
  "font-src 'self' data: https://*.stripe.com",
  "connect-src 'self' https://api.stripe.com https://m.stripe.com https://m.stripe.network https://*.stripe.com https://*.link.com https://hcaptcha.com https://*.hcaptcha.com",
  "frame-src 'self' https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com https://m.stripe.com https://m.stripe.network https://*.stripe.com https://*.link.com https://hcaptcha.com https://*.hcaptcha.com",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
].join('; ');

function isHttpsRequest(c: Parameters<MiddlewareHandler>[0]): boolean {
  if (c.req.url.startsWith('https://')) return true;
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return forwardedProto === 'https';
}

export const securityHeadersMiddleware: MiddlewareHandler = async (c, next) => {
  await next();
  if (!c.res.headers.has('Content-Security-Policy')) {
    c.header('Content-Security-Policy', CSP_VALUE);
  }
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (isHttpsRequest(c)) {
    c.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
};
