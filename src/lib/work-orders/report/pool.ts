import 'server-only';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { ReportError, type Report, type Result } from './model';

const waiting: Array<() => void> = [];
const idle: Worker[] = [];
let active = 0;
function release() {
  const next = waiting.shift();
  if (next) next();
  else active--;
}
function acquire(signal: AbortSignal) {
  if (active + waiting.length >= 25)
    throw new ReportError('Report generation is busy. Try again shortly.', 429);
  if (active < 2) {
    active++;
    return;
  }
  return new Promise<void>((resolve, reject) => {
    function admit() {
      signal.removeEventListener('abort', abort);
      resolve();
    }
    function abort() {
      waiting.splice(waiting.indexOf(admit), 1);
      reject(signal.reason);
    }
    waiting.push(admit);
    signal.addEventListener('abort', abort, { once: true });
  });
}
function createWorker() {
  // Turbopack builds the TSX worker graph. Vitest runs Node workers without that transform.
  const worker =
    process.env.NODE_ENV === 'test'
      ? new Worker(path.join(process.cwd(), 'node_modules/.cache/workforce-report/worker.js'), {
          execArgv: [],
        })
      : new Worker(path.join(process.cwd(), 'src/lib/work-orders/report/worker.ts'), {
          execArgv: [],
        });
  worker.on('exit', () => {
    const i = idle.indexOf(worker);
    if (i >= 0) idle.splice(i, 1);
  });
  // Idle worker failures are recovered by creating a fresh worker on next use.
  worker.on('error', () => {
    void worker.terminate();
  });
  return worker;
}
function processReport(report: Report, flag: Int32Array) {
  return new Promise<Result>((resolve, reject) => {
    const worker = idle.pop() ?? createWorker();
    worker.ref();
    function exited() {
      reject(new Error('PDF worker exited'));
    }
    worker.once('exit', exited);
    worker.once('message', (result: Result | { error: string | null }) => {
      worker.off('exit', exited);
      idle.push(worker);
      worker.unref();
      if ('error' in result)
        reject(result.error ? new ReportError(result.error) : new Error('PDF failed'));
      else resolve(result);
    });
    try {
      worker.postMessage(
        { report, flag },
        report.files.map((f) => f.bytes.buffer as ArrayBuffer),
      );
    } catch (e) {
      void worker.terminate();
      reject(e);
    }
  });
}
export async function generateReport(
  signal: AbortSignal,
  load: (check: () => void) => Promise<Report>,
) {
  const check = () => {
    if (signal.aborted) throw signal.reason;
  };
  check();
  await acquire(signal);
  const flag = new Int32Array(new SharedArrayBuffer(4));
  const abort = () => Atomics.store(flag, 0, 1);
  signal.addEventListener('abort', abort, { once: true });
  try {
    check();
    const report = await load(check);
    check();
    const result = await processReport(report, flag);
    check();
    return { ...result, reference: report.reference };
  } finally {
    signal.removeEventListener('abort', abort);
    release();
  }
}
