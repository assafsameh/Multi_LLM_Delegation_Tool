import { type ErrorCode, isRetriable } from './error-codes.js';

export interface OrchestratorErrorJSON {
  code: ErrorCode;
  message: string;
  retriable: boolean;
  details?: unknown;
}

/** The single error type surfaced by the orchestrator (FR-030). */
export class OrchestratorError extends Error {
  readonly code: ErrorCode;
  readonly retriable: boolean;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'OrchestratorError';
    this.code = code;
    this.retriable = isRetriable(code);
    if (details !== undefined) this.details = details;
  }

  toJSON(): OrchestratorErrorJSON {
    const json: OrchestratorErrorJSON = {
      code: this.code,
      message: this.message,
      retriable: this.retriable,
    };
    if (this.details !== undefined) json.details = this.details;
    return json;
  }
}
