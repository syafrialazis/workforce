import { expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HistoricalPerformance } from '@/app/(protected)/dashboard/operations/historical-performance';
import { historicalPerformance } from './history';
const findMany = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/auth/authorization', () => ({ requireAdministrator: vi.fn() }));
vi.mock('@/lib/db', () => ({
  db: {
    workOrder: { findMany },
    $queryRaw: vi
      .fn()
      .mockResolvedValue([{ month: '2020-02', published: 5n, completed: 0n, cancelled: 1n }]),
  },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

it('continues across full batches and keeps tied timestamps in ID order', async () => {
  const rows = Array.from({ length: 201 }, (_, i) => ({
    id: String(i).padStart(3, '0'),
    title: 'Order',
    referenceNumber: 'Ref',
    completedAt: new Date('2020-02-08T00:00Z'),
    dueDate: '2020-02-01',
    assignments: [],
    submissions: [],
  }));
  findMany.mockResolvedValueOnce(rows.slice(0, 200)).mockResolvedValueOnce(rows.slice(200));
  const data = await historicalPerformance('2020-02');
  expect(data).toMatchObject({
    completed: 201,
    reviewed: 0,
    measured: 0,
    dated: 201,
    deadlines: [0, 201],
    latest: { id: '000' },
  });
  expect(findMany.mock.calls[1]![0]).toMatchObject({
    cursor: { id: '199' },
    skip: 1,
    take: 200,
    orderBy: [{ completedAt: 'asc' }, { id: 'asc' }],
  });
  findMany.mockResolvedValueOnce(rows.slice(0, 1));
  const html = renderToStaticMarkup(await HistoricalPerformance({ month: '2020-02' }));
  expect(html).toContain('status=COMPLETED&amp;completedMonth=2020-02');
  expect(html).toContain('/work-orders?order=000');
  expect(html).toContain('0 of 1 eligible');
});
it('separates an empty month from failure without exposing the error', async () => {
  findMany.mockResolvedValueOnce([]);
  const html = renderToStaticMarkup(await HistoricalPerformance({ month: '2020-02' }));
  expect(html).toContain('Work order throughput');
  expect(html).toContain('Published');
  expect(html).not.toContain('Review turnaround');
  expect(html).toContain('No work orders completed');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    findMany.mockRejectedValueOnce(new Error('internal details'));
    const html = renderToStaticMarkup(await HistoricalPerformance({ month: '2020-02' }));
    expect(html).toContain('Could not load historical performance');
    expect(html).not.toContain('internal details');
  } finally {
    log.mockRestore();
  }
});
