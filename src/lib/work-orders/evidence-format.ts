import 'server-only';
import { crc32 } from 'node:zlib';
import { fileAccept, type FileSettings } from '@/lib/templates/file-validation';

// Bounded structural checks for private, download-only files. No embedded content is executed.
function png(b: Buffer) {
  if (b.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return false;
  let image = false;
  for (let p = 8; p + 12 <= b.length;) {
    const size = b.readUInt32BE(p),
      end = p + 8 + size;
    if (end + 4 > b.length || crc32(b.subarray(p + 4, end)) !== b.readUInt32BE(end)) return false;
    const type = b.toString('latin1', p + 4, p + 8);
    if (p === 8 && (type !== 'IHDR' || size !== 13 || !b.readUInt32BE(16) || !b.readUInt32BE(20)))
      return false;
    if (type === 'IDAT' && size > 0) image = true;
    if (type === 'IEND') return image && size === 0 && end + 4 === b.length;
    p = end + 4;
  }
  return false;
}

function jpeg(b: Buffer) {
  if (b[0] !== 255 || b[1] !== 216) return false;
  let frame = false,
    scan = false;
  for (let p = 2; p < b.length;) {
    if (b[p++] !== 255) {
      if (!scan) return false;
      continue;
    }
    while (b[p] === 255) p++;
    const marker = b[p++]!;
    if (marker === 217) return frame && scan && p === b.length;
    if (scan && (marker === 0 || (marker >= 208 && marker <= 215))) continue;
    if (p + 2 > b.length) return false;
    const length = b.readUInt16BE(p);
    if (length < 2 || p + length > b.length) return false;
    if (marker >= 192 && marker <= 195) {
      if (length < 11 || !b.readUInt16BE(p + 3) || !b.readUInt16BE(p + 5)) return false;
      frame = true;
    }
    if (marker === 218) {
      if (!frame || length < 8 || p + length + 2 >= b.length) return false;
      scan = true;
    }
    p += length;
  }
  return false;
}

function heicMetadata(b: Buffer) {
  let primary = false,
    locations = false,
    items = false,
    properties = false;
  for (let p = 4; p < b.length;) {
    if (p + 8 > b.length) return false;
    const size = b.readUInt32BE(p);
    if (size < 8 || p + size > b.length) return false;
    const type = b.toString('latin1', p + 4, p + 8);
    if (type === 'pitm') primary = size >= 14;
    if (type === 'iloc') locations = size >= 16;
    if (type === 'iinf') items = size >= 14;
    if (type === 'iprp') {
      const content = b.subarray(p + 8, p + size);
      properties = content.includes('ipco') && content.includes('hvcC') && content.includes('ispe');
    }
    p += size;
  }
  return primary && locations && items && properties;
}

function heic(b: Buffer) {
  let meta = false,
    data = false;
  for (let p = 0; p < b.length;) {
    if (p + 8 > b.length) return false;
    const size = b.readUInt32BE(p) || b.length - p;
    const type = b.toString('latin1', p + 4, p + 8);
    if (size < 8 || p + size > b.length) return false;
    if (!p) {
      if (type !== 'ftyp' || size < 16 || size % 4) return false;
      let supported = false;
      for (let i = 8; i < size; i += 4) {
        if (i === 12) continue;
        const brand = b.toString('latin1', i, i + 4);
        if (brand === 'heic' || brand === 'heix') supported = true;
      }
      if (!supported) return false;
    }
    if (type === 'meta' && size > 20) {
      meta = heicMetadata(b.subarray(p + 8, p + size));
    }
    if (type === 'mdat' && size > 8) data = true;
    p += size;
  }
  return meta && data;
}

function pdf(b: Buffer) {
  if (!/^%PDF-(1\.[0-7]|2\.0)[\r\n]/.test(b.toString('latin1', 0, 10))) return false;
  const trailer = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(b.subarray(-1024).toString('latin1'));
  if (!trailer) return false;
  const offset = Number(trailer[1]);
  if (offset < 9 || offset >= b.length) return false;
  const xref = b.toString('latin1', offset, offset + 512);
  return (
    b.includes('/Root') &&
    b.includes('endobj') &&
    ((/^xref\s+\d+\s+\d+/.test(xref) && b.includes('trailer')) ||
      (/^\d+\s+\d+\s+obj\b/.test(xref) && /\/Type\s*\/XRef\b/.test(xref)))
  );
}

export function evidenceType(field: FileSettings, name: string, mime: string, bytes: Buffer) {
  if (!bytes.length || bytes.length > field.maxSizeBytes) return null;
  const checks = { jpeg, png, pdf, heic };
  for (const type of field.allowedTypes) {
    const [media, ...extensions] = fileAccept[type].split(',');
    if (
      (!mime || media === mime.toLowerCase()) &&
      extensions.some((ext) => name.toLowerCase().endsWith(ext)) &&
      checks[type](bytes)
    )
      return media;
  }
  return null;
}
