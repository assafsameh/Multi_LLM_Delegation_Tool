import { describe, it, expect } from 'vitest';
import { redactText, redactDeep } from '../../src/core/context/context-redactor.js';

/**
 * T073 — Secret-redaction regression corpus (SC-003 outbound context, SC-012 logs).
 *
 * A frozen table of secret shapes that MUST be redacted before anything crosses the
 * outbound boundary, plus negatives that must NOT be over-redacted (so ordinary prose,
 * identifiers, and short `sk-` lookalikes survive). This corpus is the regression net:
 * any new redaction rule must keep every positive redacted and every negative intact.
 */

interface Positive {
  name: string;
  input: string;
  /** Raw secret substring(s) that must NOT survive redaction. */
  leaks: string[];
  /** Typed placeholder(s) that must appear. */
  placeholders: string[];
}

const POSITIVES: Positive[] = [
  {
    name: 'sk- style API key',
    input: 'export OPENAI=sk-abcDEF012345abcDEF012345abcDEF01',
    leaks: ['sk-abcDEF012345abcDEF012345abcDEF01'],
    placeholders: ['«redacted:api_key»'],
  },
  {
    name: 'JWT-style bearer token',
    input: 'Authorization: Bearer eyJhbGciOiJIUzI1Niabc.eyJzdWIiOiIxMjM0NTY3.SflKxwRJSMeKKF2QT4',
    leaks: ['eyJhbGciOiJIUzI1Niabc'],
    placeholders: ['«redacted:token»'],
  },
  {
    name: 'PEM private-key block',
    input:
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEpQIBAAKCAQEAsecretkeymaterial123\n-----END RSA PRIVATE KEY-----',
    leaks: ['MIIEpQIBAAKCAQEAsecretkeymaterial123'],
    placeholders: ['«redacted:private_key»'],
  },
  {
    name: 'EC PEM private-key block',
    input:
      '-----BEGIN EC PRIVATE KEY-----\nMHcCAQEEIsecretECmaterial\n-----END EC PRIVATE KEY-----',
    leaks: ['MHcCAQEEIsecretECmaterial'],
    placeholders: ['«redacted:private_key»'],
  },
  {
    name: 'credentials in a connection URL',
    input: 'redis://admin:s3cr3tPass@cache.internal:6379/0',
    leaks: ['s3cr3tPass'],
    placeholders: ['«redacted:credential»'],
  },
  {
    name: 'password assignment (=)',
    input: 'DATABASE_PASSWORD=hunter2Correct',
    leaks: ['hunter2Correct'],
    placeholders: ['«redacted:secret»'],
  },
  {
    name: 'GitHub token assignment (=)',
    input: 'GITHUB_TOKEN=ghp_0123456789abcdefABCDEF',
    leaks: ['ghp_0123456789abcdefABCDEF'],
    placeholders: ['«redacted:secret»'],
  },
  {
    name: 'api_key assignment (colon separator)',
    input: 'api_key: abcd1234efgh5678',
    leaks: ['abcd1234efgh5678'],
    placeholders: ['«redacted:secret»'],
  },
  {
    name: 'APIKEY assignment (no underscore)',
    input: 'APIKEY=zzzTopSecretValue',
    leaks: ['zzzTopSecretValue'],
    placeholders: ['«redacted:secret»'],
  },
  {
    name: 'client secret assignment',
    input: 'CLIENT_SECRET=shhDontTell',
    leaks: ['shhDontTell'],
    placeholders: ['«redacted:secret»'],
  },
  {
    name: 'singular credential assignment',
    input: 'db_credential = prod-connection-string',
    leaks: ['prod-connection-string'],
    placeholders: ['«redacted:secret»'],
  },
];

/** Strings that must pass through unchanged — guards against over-redaction. */
const NEGATIVES: { name: string; input: string }[] = [
  { name: 'ordinary prose', input: 'The quick brown fox reviews the pull request.' },
  { name: 'the word tokenizer is not a token assignment', input: 'The tokenizer=fast setting is fine.' },
  { name: 'security discussion without an assignment', input: 'Please review the code for security issues.' },
  { name: 'short sk- lookalike (below length threshold)', input: 'ticket sk-123 was closed' },
  { name: 'a git short SHA', input: 'commit a1b2c3d4 landed on main' },
  { name: 'plain URL without credentials', input: 'See https://example.com/docs/path for details' },
  { name: 'status field is not a secret', input: 'status: ok' },
];

describe('redaction regression corpus (redactText)', () => {
  for (const p of POSITIVES) {
    it(`redacts: ${p.name}`, () => {
      const out = redactText(p.input);
      for (const leak of p.leaks) expect(out).not.toContain(leak);
      for (const ph of p.placeholders) expect(out).toContain(ph);
    });
  }

  for (const n of NEGATIVES) {
    it(`leaves untouched: ${n.name}`, () => {
      expect(redactText(n.input)).toBe(n.input);
    });
  }

  it('redacts every secret in a mixed multi-secret blob', () => {
    const blob = [
      'here is my key sk-abcDEF012345abcDEF012345abcDEF01',
      'and a jwt eyJhbGciOiJIUzI1Niabc.eyJzdWIiOiIxMjM0NTY3.SflKxwRJSMeKKF2QT4',
      'DATABASE_PASSWORD=hunter2Correct',
    ].join('\n');
    const out = redactText(blob);
    expect(out).not.toContain('sk-abcDEF012345abcDEF012345abcDEF01');
    expect(out).not.toContain('eyJhbGciOiJIUzI1Niabc');
    expect(out).not.toContain('hunter2Correct');
    expect(out).toContain('«redacted:api_key»');
    expect(out).toContain('«redacted:token»');
    expect(out).toContain('«redacted:secret»');
  });

  it('is idempotent — redacting already-redacted output is a no-op', () => {
    for (const p of POSITIVES) {
      const once = redactText(p.input);
      expect(redactText(once)).toBe(once);
    }
  });
});

describe('redaction regression corpus (redactDeep — outbound context & logs)', () => {
  it('redacts secret-named keys AND secret-shaped string leaves in one outbound payload', () => {
    // Models an outbound context object: secrets both under obvious keys and buried in free text.
    const outbound = {
      objective: 'review the auth module',
      apiKey: 'sk-abcDEF012345abcDEF012345abcDEF01',
      password: 'plaintextpw',
      note: 'connect via redis://admin:s3cr3tPass@cache:6379',
      // A key the string-only rule would miss but the key heuristic catches.
      AWS_SECRET_ACCESS_KEY: 'AKIAsecretaccesskeyvalue',
      keepMe: 'ordinary value',
    };
    const out = redactDeep(outbound) as Record<string, string>;
    expect(out.objective).toBe('review the auth module');
    expect(out.apiKey).toBe('«redacted:secret»');
    expect(out.password).toBe('«redacted:secret»');
    expect(out.AWS_SECRET_ACCESS_KEY).toBe('«redacted:secret»');
    expect(out.note).not.toContain('s3cr3tPass');
    expect(out.note).toContain('«redacted:credential»');
    expect(out.keepMe).toBe('ordinary value');

    // The whole serialized payload must be free of every raw secret (SC-012: logs).
    const serialized = JSON.stringify(out);
    for (const leak of ['sk-abcDEF012345abcDEF012345abcDEF01', 'plaintextpw', 's3cr3tPass', 'AKIAsecretaccesskeyvalue']) {
      expect(serialized).not.toContain(leak);
    }
  });

  it('recurses through arrays and nested objects (log-field payloads)', () => {
    const logFields = {
      event: 'provider.call',
      args: ['--objective', 'GITHUB_TOKEN=ghp_0123456789abcdefABCDEF'],
      meta: { nested: { token: 'eyJa.eyJb.sigC' } },
    };
    const out = redactDeep(logFields) as {
      event: string;
      args: string[];
      meta: { nested: { token: string } };
    };
    expect(out.event).toBe('provider.call');
    expect(out.args[0]).toBe('--objective');
    expect(out.args[1]).not.toContain('ghp_0123456789abcdefABCDEF');
    expect(out.args[1]).toContain('«redacted:secret»');
    expect(out.meta.nested.token).toBe('«redacted:secret»');
  });

  it('preserves booleans under secret-named keys but redacts string siblings', () => {
    const out = redactDeep({ requiresWriteAuthorization: false, token: 'eyJa.eyJb.sigC' }) as Record<
      string,
      unknown
    >;
    expect(out.requiresWriteAuthorization).toBe(false);
    expect(out.token).toBe('«redacted:secret»');
  });
});
