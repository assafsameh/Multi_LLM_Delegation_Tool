/**
 * Ordered secret-detection rules. Each replaces its match with a typed
 * «redacted:*» placeholder. Order matters: structural blocks (PEM) and
 * high-specificity patterns run before generic name/value assignments.
 */

/** PEM private-key blocks. */
const PEM_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
/** JWT-style token: three base64url segments starting with the standard `eyJ` header. */
const JWT_RE = /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
/** `sk-` style API keys. */
const API_KEY_RE = /sk-[A-Za-z0-9]{16,}/g;
/** Credentials embedded in a connection URL: scheme://user:pass@host. */
const URL_CRED_RE = /([a-z][a-z0-9+.-]*:\/\/)[^\s:@/]+:[^\s:@/]+@/gi;
/** Secret-bearing `NAME=value` / `NAME: value` assignments. */
const NAMED_SECRET_RE =
  /\b([A-Za-z0-9_]*(?:PASSWORD|SECRET|TOKEN|CREDENTIALS?|API_?KEY))\s*[=:]\s*\S+/gi;

export function redactText(input: string): string {
  return input
    .replace(PEM_RE, '«redacted:private_key»')
    .replace(JWT_RE, '«redacted:token»')
    .replace(API_KEY_RE, '«redacted:api_key»')
    .replace(URL_CRED_RE, '$1«redacted:credential»@')
    .replace(NAMED_SECRET_RE, (_m, name: string) => `${name}=«redacted:secret»`);
}

/** Object keys whose values are always secrets regardless of content. */
const SECRET_KEY_RE = /(password|secret|token|credential|api_?key|authorization)/i;

/**
 * Recursively redacts a structured value: string leaves pass through `redactText`,
 * and values under secret-named keys are fully replaced. Used for outbound context
 * and log payloads so secrets never leave the boundary (FR-026, FR-038).
 *
 * Boolean values are never replaced, even under secret-named keys — booleans cannot
 * carry secrets and must survive the redactor intact (e.g. `requiresWriteAuthorization`
 * is a flag, not a secret, but its key matches the heuristic).
 */
export function redactDeep(value: unknown): unknown {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactDeep);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      // Booleans cannot be secrets; pass them through regardless of the key name.
      out[key] = SECRET_KEY_RE.test(key) && typeof val !== 'boolean' ? '«redacted:secret»' : redactDeep(val);
    }
    return out;
  }
  return value;
}
