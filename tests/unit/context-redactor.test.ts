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
});
