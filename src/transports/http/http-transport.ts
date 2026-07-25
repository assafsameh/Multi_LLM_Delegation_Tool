export interface HttpResponse {
  status: number;
  json: unknown;
}

export interface HttpPostOptions {
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** Minimal HTTP transport so HTTP-based providers stay testable and swappable. */
export interface HttpTransport {
  post(url: string, body: unknown, options?: HttpPostOptions): Promise<HttpResponse>;
}

/** Real transport backed by global `fetch`. Exercised by opt-in live tests, not core CI. */
export class FetchHttpTransport implements HttpTransport {
  async post(url: string, body: unknown, options: HttpPostOptions = {}): Promise<HttpResponse> {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(options.headers ?? {}) },
      body: JSON.stringify(body),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  }
}
