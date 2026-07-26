import { describe, it, expect } from 'vitest';
import { redactText, redactDeep } from '../../src/core/context/context-redactor.js';

describe('redactText', () => {
  it('redacts a bearer/JWT-style token', () => {
    const input = 'Authorization: Bearer eyJhbGciOiJIUzI1Niabc.eyJzdWIiOiIxMjM0NTY3.SflKxwRJSMeKKF2QT4';
    const output = redactText(input);
    expect(output).not.toContain('eyJhbGciOiJIUzI1Niabc');
    expect(output).toContain('«redacted:token»');
  });

  it('leaves ordinary prose untouched', () => {
    const input = 'The quick brown fox reviews the pull request.';
    expect(redactText(input)).toBe(input);
  });

  it('redacts an sk- style API key', () => {
    const out = redactText('key = sk-abcDEF012345abcDEF012345abcDEF01');
    expect(out).not.toContain('sk-abcDEF012345abcDEF012345abcDEF01');
    expect(out).toContain('«redacted:api_key»');
  });

  it('redacts a secret-bearing assignment by name', () => {
    const out = redactText('DATABASE_PASSWORD=hunter2Correct');
    expect(out).not.toContain('hunter2Correct');
    expect(out).toContain('«redacted:secret»');
  });

  it('redacts a PEM private key block', () => {
    const pem =
      '-----BEGIN RSA PRIVATE KEY-----\nMIIEpQIBAAKCAQEA123\n-----END RSA PRIVATE KEY-----';
    const out = redactText(pem);
    expect(out).not.toContain('MIIEpQIBAAKCAQEA123');
    expect(out).toContain('«redacted:private_key»');
  });

  it('redacts credentials embedded in a connection URL', () => {
    const out = redactText('postgres://admin:s3cr3tPass@db.internal:5432/app');
    expect(out).not.toContain('s3cr3tPass');
    expect(out).toContain('«redacted:credential»');
  });
});

describe('redactDeep', () => {
  it('redacts secret patterns inside nested string values', () => {
    const out = redactDeep({ note: 'ok', nested: { jwt: 'eyJa.eyJb.sigC' } }) as {
      note: string;
      nested: { jwt: string };
    };
    expect(out.note).toBe('ok');
    expect(out.nested.jwt).toBe('«redacted:token»');
  });

  it('redacts values of secret-named keys regardless of content', () => {
    const out = redactDeep({ password: 'plainpw', apiKey: 'plainkey', name: 'sam' }) as Record<
      string,
      unknown
    >;
    expect(out.password).toBe('«redacted:secret»');
    expect(out.apiKey).toBe('«redacted:secret»');
    expect(out.name).toBe('sam');
  });

  it('handles arrays and leaves non-strings intact', () => {
    const out = redactDeep({ items: ['plain', 'eyJa.eyJb.sigC'], count: 2 }) as {
      items: string[];
      count: number;
    };
    expect(out.items[0]).toBe('plain');
    expect(out.items[1]).toBe('«redacted:token»');
    expect(out.count).toBe(2);
  });

  describe('boolean-under-secret-key invariant', () => {
    it('preserves boolean true under a secret-named key', () => {
      // Booleans cannot carry secrets; they must survive the redactor intact.
      expect(redactDeep({ authorization: true })).toEqual({ authorization: true });
    });

    it('preserves boolean false under a secret-named key', () => {
      expect(redactDeep({ authorization: false })).toEqual({ authorization: false });
    });

    it('preserves booleans nested inside objects even when the key matches SECRET_KEY_RE', () => {
      // Real-world case: requiresWriteAuthorization is a flag, not a secret.
      const input = { resumeAssessment: { requiresWriteAuthorization: false } };
      expect(redactDeep(input)).toEqual({ resumeAssessment: { requiresWriteAuthorization: false } });
    });

    it('still redacts a string under the same secret-named key', () => {
      // The other half of the invariant: string values must still be redacted.
      const out = redactDeep({ authorization: 'Bearer abc.def.ghi' }) as Record<string, unknown>;
      expect(out.authorization).toBe('«redacted:secret»');
    });

    it('redacts a non-boolean primitive (number) under a secret-named key', () => {
      // Numbers are not exempt — only booleans are. Documents the primitive contract.
      const out = redactDeep({ token: 42 }) as Record<string, unknown>;
      expect(out.token).toBe('«redacted:secret»');
    });
  });
});
