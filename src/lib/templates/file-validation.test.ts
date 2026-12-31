import { expect, it } from 'vitest';
import {
  fileSelectionError,
  isPreviewImage,
  type FileSettings,
} from '@/lib/templates/file-validation';

const field: FileSettings = {
  id: 'photo',
  label: 'Photo',
  required: true,
  type: 'file',
  allowedTypes: ['jpeg', 'png', 'heic', 'pdf'],
  allowCameraCapture: true,
  maxSizeBytes: 4,
};

it.each([
  ['photo.JPG', 'image/jpeg'],
  ['photo.jpeg', ''],
  ['photo', 'image/png'],
  ['photo.HEIC', 'image/heic'],
])('accepts %s at the size limit from either picker', (name, type) => {
  const file = new File(['1234'], name, { type });
  for (const camera of [false, true]) expect(fileSelectionError(field, file, camera)).toBe('');
});

it.each([
  ['a.png', 'image/jpeg', '1'],
  ['a.heif', 'image/heif', '1'],
  ['a.exe', 'image/jpeg', '1'],
  ['photo', '', '1'],
  ['a.png', 'image/png', ''],
  ['a.png', 'image/png', '12345'],
])('rejects invalid metadata or size for %s', (name, type, data) => {
  for (const camera of [false, true])
    expect(fileSelectionError(field, new File([data], name, { type }), camera)).toBeTruthy();
});

it('restricts capture to enabled image formats and allows configured documents through upload', () => {
  const pdf = new File(['1'], 'a.pdf', { type: 'application/pdf' });
  expect(fileSelectionError(field, pdf, false)).toBe('');
  expect(fileSelectionError(field, pdf, true)).toBeTruthy();
  const photo = new File(['1'], 'a.heic');
  expect(fileSelectionError({ ...field, allowCameraCapture: false }, photo, true)).toBeTruthy();
  for (const camera of [false, true])
    expect(fileSelectionError({ ...field, allowedTypes: ['jpeg'] }, photo, camera)).toBeTruthy();
});

it.each([
  ['photo.JPG', '', true],
  ['photo', 'image/png', true],
  ['photo.HEIC', '', true],
  ['photo.heic', 'image/heic', true],
  ['report.PDF', '', false],
  ['report', 'application/pdf', false],
])('determines thumbnail eligibility for %s (%s)', (name, type, expected) => {
  const file = new File(['1'], name, { type });
  expect(fileSelectionError(field, file, false)).toBe('');
  expect(isPreviewImage(file)).toBe(expected);
});
