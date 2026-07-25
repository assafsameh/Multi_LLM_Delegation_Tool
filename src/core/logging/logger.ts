import pino, { type Logger } from 'pino';
import { redactDeep } from '../context/context-redactor.js';

export interface LogSink {
  write(chunk: string): void;
}

/**
 * Creates a structured logger whose every record passes through `redactDeep`,
 * guaranteeing secrets never reach the sink (FR-038). Values under secret-named
 * keys are replaced and secret patterns inside strings are redacted.
 */
export function createLogger(sink?: LogSink): Logger {
  const options: pino.LoggerOptions = {
    base: null,
    formatters: {
      log: (obj: Record<string, unknown>) => redactDeep(obj) as Record<string, unknown>,
    },
  };
  return sink ? pino(options, sink) : pino(options);
}
