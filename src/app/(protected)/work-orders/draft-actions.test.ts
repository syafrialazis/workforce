import { expect, it, vi } from 'vitest';
import {
  fetchDraftOptions,
  saveDraft,
  publishWorkOrder,
  unpublishWorkOrder,
  deleteDraft,
} from './actions';
import { manageWorkOrder } from '@/lib/work-orders/mutations';
import { workOrderDetails } from '@/lib/work-orders/queries';
import { revalidatePath } from 'next/cache';

vi.mock('@/lib/work-orders/cancellation', () => ({ cancelWorkOrder: vi.fn() }));
vi.mock('@/lib/work-orders/amendments', () => ({ amendWorkOrder: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/work-orders/queries', () => ({
  workOrderDetails: vi.fn(),
  listEligibleTemplates: async () => [],
}));
vi.mock('@/lib/work-orders/mutations', () => ({ manageWorkOrder: vi.fn() }));

it('issues a fresh creation request for each new form and rejects unavailable edit targets', async () => {
  const a = await fetchDraftOptions(null);
  const b = await fetchDraftOptions(null);
  expect(a?.creationRequestId).toMatch(/^[a-f0-9-]{36}$/);
  expect(a?.creationRequestId).not.toBe(b?.creationRequestId);
  vi.mocked(workOrderDetails).mockResolvedValueOnce(null);
  expect(await fetchDraftOptions(crypto.randomUUID())).toBeNull();
});

it('returns refreshed template choices on a version conflict without saving', async () => {
  vi.mocked(manageWorkOrder).mockResolvedValueOnce({
    ok: false,
    refreshTemplates: true,
    message: 'Review the latest version.',
  });
  expect(await saveDraft(crypto.randomUUID(), {})).toMatchObject({ ok: false, templates: [] });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it('limits the action to create and save regardless of request properties', async () => {
  const id = crypto.randomUUID();
  const content = { title: 'Review' };
  const target = { id, revision: 1, action: 'publish' };
  vi.mocked(manageWorkOrder).mockResolvedValueOnce({ ok: false, message: 'Conflict' });
  await saveDraft(target, content);
  expect(manageWorkOrder).toHaveBeenCalledWith({ action: 'save', id, revision: 1, content });
  expect(revalidatePath).not.toHaveBeenCalled();
  vi.mocked(manageWorkOrder).mockResolvedValueOnce({
    ok: true,
    id,
    revision: 0,
    referenceNumber: 'WO-202612-000001',
    status: 'DRAFT',
  });
  await saveDraft(id, content);
  expect(manageWorkOrder).toHaveBeenCalledWith({
    action: 'create',
    creationRequestId: id,
    content,
  });
  expect(revalidatePath).toHaveBeenCalledWith('/work-orders');
});

it('publishes new and existing orders with the expected request or revision', async () => {
  const id = crypto.randomUUID();
  const content = { title: 'Pump' };
  const result = {
    ok: true,
    id,
    revision: 1,
    status: 'PUBLISHED',
    referenceNumber: 'WO-202612-000001',
  } as const;
  vi.mocked(manageWorkOrder).mockResolvedValueOnce(result).mockResolvedValueOnce(result);
  await publishWorkOrder(id, content);
  expect(manageWorkOrder).toHaveBeenLastCalledWith({
    action: 'createAndPublish',
    creationRequestId: id,
    content,
  });
  await publishWorkOrder({ id, revision: 0 }, content);
  expect(manageWorkOrder).toHaveBeenLastCalledWith({ action: 'publish', id, revision: 0, content });
});

it('returns refreshed options when a draft becomes stale during publication', async () => {
  vi.mocked(manageWorkOrder).mockResolvedValueOnce({
    ok: false,
    message: 'Review the latest version.',
    refreshTemplates: true,
  });
  expect(await publishWorkOrder({ id: crypto.randomUUID(), revision: 1 }, {})).toMatchObject({
    ok: false,
    templates: [],
  });
});

it.each([
  ['unpublish', unpublishWorkOrder],
  ['delete', deleteDraft],
] as const)('constructs only the %s command from the selected record', async (action, execute) => {
  const id = crypto.randomUUID();
  const input = {
    id,
    revision: 3,
    action: 'publish',
    status: 'PUBLISHED',
    createdBy: crypto.randomUUID(),
  };
  vi.mocked(manageWorkOrder).mockResolvedValueOnce({ ok: false, message: 'Conflict' });
  const calls = vi.mocked(revalidatePath).mock.calls.length;
  expect(await execute(input)).toEqual({ ok: false, message: 'Conflict' });
  expect(manageWorkOrder).toHaveBeenLastCalledWith({ action, id, revision: 3 });
  expect(revalidatePath).toHaveBeenCalledTimes(calls);
});
