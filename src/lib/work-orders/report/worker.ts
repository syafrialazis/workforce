import { parentPort } from 'node:worker_threads';
import sharp from 'sharp';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { render, type Prepared } from './document';
import { ReportError, type Report, type Result } from './model';

async function prepare(f: Prepared) {
  if (f.mime === 'application/pdf') return;
  if (f.mime === 'image/heic') {
    f.warning = 'HEIC preview unavailable';
    return;
  }
  try {
    const image = sharp(f.bytes, { limitInputPixels: 40000000, failOn: 'warning' });
    const meta = await image.metadata();
    if (
      'image/' + meta.format !== f.mime ||
      Math.max(meta.width, meta.height) > 12000 ||
      (meta.pages ?? 1) > 1
    )
      throw Error();
    f.dimensions = meta.width + ' × ' + meta.height + ' px';
    const scaled = image
      .autoOrient()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true });
    f.preview = await (
      meta.format === 'jpeg' ? scaled.jpeg({ quality: 90 }) : scaled.png()
    ).toBuffer();
  } catch {
    f.warning = 'Preview unavailable';
  }
}
async function generate(report: Report, flag: Int32Array): Promise<Result> {
  const check = () => {
    if (Atomics.load(flag, 0)) throw Error();
  };
  const files: Prepared[] = report.files;
  let size = 0;
  for (const file of files) {
    check();
    await prepare(file);
    size += file.preview?.length ?? 0;
    if (size > 30 * 1048576)
      throw new ReportError('The image previews exceed the 30 MiB report limit.');
  }
  check();
  const body = await render(report, files);
  check();
  let bytes: Uint8Array<ArrayBuffer>;
  if (!files.length) bytes = new Uint8Array(body);
  else {
    const pdf = await PDFDocument.load(body, { updateMetadata: false });
    for (const f of files) {
      const name = f.name.replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_');
      await pdf.attach(f.bytes, f.ref + '-' + name, {
        mimeType: f.mime,
        description: f.ref + ' / ' + f.label,
      });
    }
    await pdf.flush();
    check();
    const attached = pdf.catalog.lookup(PDFName.of('AF'), PDFArray);
    if (attached.size() !== files.length) throw Error('Incomplete attachments');
    for (let i = 0; i < attached.size(); i++) {
      const spec = attached.lookup(i, PDFDict);
      // pdf-lib writes F as an unescaped literal. Reuse its Unicode hex string
      // so parentheses and non-ASCII bytes can never alter PDF syntax.
      spec.set(PDFName.of('F'), spec.lookup(PDFName.of('UF'), PDFHexString));
    }
    bytes = new Uint8Array(await pdf.save());
  }
  if (bytes.length > 100 * 1048576) throw new ReportError('The generated PDF exceeds 100 MiB.');
  return { bytes, warnings: files.filter((f) => f.warning).length };
}
parentPort!.on('message', async ({ report, flag }: { report: Report; flag: Int32Array }) => {
  try {
    const result = await generate(report, flag);
    parentPort!.postMessage(result, [result.bytes.buffer]);
  } catch (e) {
    parentPort!.postMessage({ error: e instanceof ReportError ? e.message : null });
  }
});
