import type { Range } from '../text';

export type ProblemSeverity = 'error' | 'warning' | 'info';

export type ProblemCode =
  | 'invalid-file'
  | 'unknown-variable'
  | 'missing-localextensions'
  | 'missing-extension'
  | 'missing-required-extension'
  | 'duplicate-extension'
  | 'duplicate-requirement'
  | 'dependency-cycle';

/** Something wrong in the project's configuration, with where it is when known. */
export interface Problem {
  severity: ProblemSeverity;
  code: ProblemCode;
  message: string;
  file?: string;
  range?: Range;
}
