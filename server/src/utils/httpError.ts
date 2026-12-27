// Error type that maps cleanly onto the API error shape:
// { error: { code, message } } with an HTTP status.
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export const badRequest = (code: string, message: string): HttpError =>
  new HttpError(400, code, message);
export const unauthorized = (code = 'unauthorized', message = 'Authentication required'): HttpError =>
  new HttpError(401, code, message);
export const forbidden = (code: string, message: string): HttpError =>
  new HttpError(403, code, message);
export const notFound = (what = 'Resource'): HttpError =>
  new HttpError(404, 'not_found', `${what} not found`);
