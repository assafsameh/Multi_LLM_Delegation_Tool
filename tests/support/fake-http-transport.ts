import type {
  HttpPostOptions,
  HttpResponse,
  HttpTransport,
} from '../../src/transports/http/http-transport.js';

export interface FakeHttpCall {
  url: string;
  body: unknown;
  options: HttpPostOptions;
}

export type HttpResponder = (url: string, body: unknown) => HttpResponse;

/** Deterministic HTTP transport for credential-free provider tests. */
export class FakeHttpTransport implements HttpTransport {
  readonly calls: FakeHttpCall[] = [];
  private responder: HttpResponder;

  constructor(responder?: HttpResponder) {
    this.responder =
      responder ??
      (() => ({ status: 200, json: { choices: [{ message: { content: 'ok' } }] } }));
  }

  async post(url: string, body: unknown, options: HttpPostOptions = {}): Promise<HttpResponse> {
    this.calls.push({ url, body, options });
    return this.responder(url, body);
  }
}
