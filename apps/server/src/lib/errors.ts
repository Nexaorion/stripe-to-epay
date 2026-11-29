/** Error whose message is safe to surface in HTTP API responses. */
export class PublicError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'PublicError';
    this.statusCode = statusCode;
  }
}

/**
 * Returns `err.message` only when `err` is an intentional `PublicError`;
 * logs unexpected internal errors server-side and returns `fallback`.
 */
export function toPublicErrorMessage(err: unknown, fallback: string, logTag = 'api'): string {
  if (err instanceof PublicError) {
    return err.message;
  }
  if (err !== undefined && err !== null) {
    console.error(`[${logTag}]`, err);
  }
  return fallback;
}
