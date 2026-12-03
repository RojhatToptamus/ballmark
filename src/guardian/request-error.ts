/** An error caused by the request: bad input, a conflicting state or a rate limit. The API answers with `status`
 *  and `{ error: message, ...extra }`; any other error is answered with 500. */
export class RequestError extends Error {
  constructor(message: string, readonly status = 400, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}
