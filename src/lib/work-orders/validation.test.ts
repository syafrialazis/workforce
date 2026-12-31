import { expect, it } from 'vitest';
import { workOrderCommand, listSchema } from './validation';

const content = {
  title: ' Pump ',
  priority: 'NORMAL',
  templateId: crypto.randomUUID(),
  templateVersionId: crypto.randomUUID(),
};
const create = { action: 'create', creationRequestId: crypto.randomUUID(), content };

it('trims text, preserves multiline instructions and accepts valid calendar dates including past dates', () => {
  expect(
    workOrderCommand.parse({
      ...create,
      content: {
        ...content,
        instructions: ' read\nthen sign ',
        targetAsset: ' ',
        dueDate: '2024-02-29',
      },
    }),
  ).toMatchObject({
    content: {
      title: 'Pump',
      targetAsset: null,
      location: null,
      instructions: 'read\nthen sign',
      dueDate: '2024-02-29',
    },
  });
  expect(
    workOrderCommand.parse({
      ...create,
      content: {
        ...content,
        dueDate: '',
        title: 'x'.repeat(200),
        targetAsset: 'a'.repeat(200),
        location: 'l'.repeat(300),
        instructions: 'x'.repeat(5000),
      },
    }),
  ).toMatchObject({ content: { dueDate: null } });
});

it.each([
  { title: ' ' },
  { title: 'x'.repeat(201) },
  { title: 'a\nb' },
  { targetAsset: 'x'.repeat(201) },
  { location: 'x'.repeat(301) },
  { instructions: 'x'.repeat(5001) },
  { instructions: 'a\u0000b' },
  { templateId: undefined },
  { templateVersionId: 'invalid' },
  { priority: undefined },
  { priority: 'CRITICAL' },
  { dueDate: '2025-02-29' },
  { dueDate: '2026-01-01T00:00:00Z' },
  { status: 'DRAFT' },
  { createdBy: crypto.randomUUID() },
  { referenceNumber: 'WO-202612-000001' },
  { publishedAt: '2026-12-01' },
])('rejects invalid or server-controlled content %#', (values) => {
  expect(
    workOrderCommand.safeParse({ ...create, content: { ...content, ...values } }).success,
  ).toBe(false);
});

it('rejects forged commands, invalid revision and unsupported directory parameters', () => {
  for (const values of [
    { action: 'claim' },
    { creationRequestId: undefined },
    { revision: -1 },
    { updatedBy: 'user' },
  ]) {
    expect(workOrderCommand.safeParse({ ...create, ...values }).success).toBe(false);
  }
  expect(
    workOrderCommand.safeParse({ action: 'save', id: crypto.randomUUID(), revision: -1, content })
      .success,
  ).toBe(false);
  for (const input of [
    { sort: 'id DESC' },
    { order: 'up' },
    { limit: 100 },
    { page: 0 },
    { search: 'x'.repeat(121) },
    { status: 'CLAIMED' },
    { priority: 'other' },
  ]) {
    expect(listSchema.safeParse(input).success).toBe(false);
  }
});

it.each([
  [' -6,1234567 ', '106.8', -6.123457, 106.8],
  [0, '-0', 0, 0],
  [-90, 180, -90, 180],
  [90, -180, 90, -180],
  [' ', null, null, null],
])('normalizes coordinate pair %s / %s', (latitude, longitude, lat, lon) => {
  expect(
    workOrderCommand.parse({ ...create, content: { ...content, latitude, longitude } }),
  ).toMatchObject({ content: { latitude: lat, longitude: lon } });
});
it.each([
  [null, 0],
  [0, ''],
  [0, undefined],
  [undefined, 0],
  [90.0000001, 0],
  [-91, 0],
  [0, 181],
  [0, -181],
  [NaN, 0],
  [0, Infinity],
  ['1e1', 0],
  ['1,2.3', 0],
  ['-', 0],
  ['0x1', 0],
])('rejects invalid coordinates %s / %s', (latitude, longitude) => {
  expect(
    workOrderCommand.safeParse({ ...create, content: { ...content, latitude, longitude } }).success,
  ).toBe(false);
});
