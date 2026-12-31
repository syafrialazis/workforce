import 'server-only';
import { crc32, deflateRawSync } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';

const expandedLimit = 10 * 1024 * 1024;
export const workbookByteLimit = 1024 * 1024;

export class WorkbookError extends Error {}

export async function unpack(file: Buffer) {
  if (file.length > workbookByteLimit) throw new WorkbookError('Use a workbook of at most 1 MiB.');
  const zip = await fromBufferPromise(file, { strictFileNames: true });
  const parts = new Map<string, Buffer>();
  const names = new Set<string>();
  let remaining = expandedLimit;
  try {
    if (zip.entryCount > 128) throw new WorkbookError('Too many workbook parts.');
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const key = name.toLowerCase();
      // Excel may add printer settings on save. Verify the entry, then discard it.
      const printerSettings = /^xl\/printerSettings\/printerSettings[1-9]\d*\.bin$/.test(name);
      if (
        entry.isEncrypted() ||
        names.has(key) ||
        !/^[\w.[\] /-]+$/.test(name) ||
        name.split('/').some((part) => part === '.' || part === '..') ||
        /\/\/|externalLinks|embeddings|activeX|vbaProject|connections\.xml/i.test(name) ||
        (!printerSettings && !/(\.xml|\.rels|\/)$/.test(name))
      ) {
        throw new WorkbookError('Unsupported workbook content. Use the Workforce template.');
      }
      names.add(key);
      if (entry.uncompressedSize > remaining)
        throw new WorkbookError('Expanded workbook exceeds 10 MiB.');
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        remaining -= chunk.length;
        if (remaining < 0) throw new WorkbookError('Expanded workbook exceeds 10 MiB.');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (crc32(bytes) !== entry.crc32) throw new WorkbookError('Damaged workbook.');
      if (!printerSettings && !name.endsWith('/')) parts.set(name, bytes);
    }
    return parts;
  } finally {
    zip.close();
  }
}

// The spreadsheet reader uses a streaming unzipper. Give it only verified parts,
// so conflicting local ZIP headers cannot bypass the expansion and XML checks.
export function storedArchive(parts: Map<string, Buffer>) {
  return archive(parts, false);
}

export function compressedArchive(parts: Map<string, Buffer>) {
  return archive(parts, true);
}

function archive(parts: Map<string, Buffer>, compress: boolean) {
  const records: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [name, data] of parts) {
    const path = Buffer.from(name);
    const body = compress ? deflateRawSync(data) : data;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(compress ? 8 : 0, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    records.push(local, path, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4);
    central.writeUInt32LE(offset, 42);
    directory.push(central, path);
    offset += local.length + path.length + body.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(parts.size, 8);
  end.writeUInt16LE(parts.size, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, index, end]);
}
