export type Evidence = {
  ref: string;
  name: string;
  label: string;
  mime: string;
  uploaded: string;
  bytes: Uint8Array;
};
export type Report = {
  reference: string;
  title: string;
  number: number;
  completed: string;
  generated: string;
  instructions: string;
  remarks: string;
  details: [string, string][];
  execution: [string, string][];
  notes: string[];
  responses: { label: string; answer: string; comment: string; ref?: string }[];
  files: Evidence[];
};
export type Result = { bytes: Uint8Array<ArrayBuffer>; warnings: number };
export class ReportError extends Error {
  constructor(
    message: string,
    readonly status = 422,
  ) {
    super(message);
  }
}
export function checkLimits(sizes: number[]) {
  if (
    sizes.length > 25 ||
    sizes.some((n) => n < 1 || n > 10 * 1048576) ||
    sizes.reduce((s, n) => s + n, 0) > 50 * 1048576
  )
    throw new ReportError('PDF reports support up to 25 files and 50 MiB of evidence in total.');
}
