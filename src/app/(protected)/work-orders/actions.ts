'use server';
import { cancelWorkOrder } from '@/lib/work-orders/cancellation';
import { amendWorkOrder } from '@/lib/work-orders/amendments';
import { revalidatePath } from 'next/cache';
import {
  historicalSubmission,
  listEligibleTemplates,
  listWorkOrders,
  workOrderDetails,
} from '@/lib/work-orders/queries';
import { manageWorkOrder, publishDrafts } from '@/lib/work-orders/mutations';

export async function publishSelectedWorkOrders(input: unknown) {
  const result = await publishDrafts(input);
  if (result.ok) revalidatePath('/work-orders');
  return result;
}

export async function fetchWorkOrders(input: unknown) {
  return listWorkOrders(input);
}

export async function fetchWorkOrder(id: string) {
  return workOrderDetails(id);
}

export async function fetchHistoricalSubmission(input: unknown) {
  return historicalSubmission(input);
}

export async function fetchDraftOptions(id: string | null, amend = false) {
  if (typeof amend !== 'boolean' || (amend && !id)) return null;
  const [templates, order] = await Promise.all([
    amend ? [] : listEligibleTemplates(),
    id === null ? null : workOrderDetails(id, amend),
  ]);
  if (id !== null && order?.status !== (amend ? 'PUBLISHED' : 'DRAFT')) return null;
  if (order?.cancelledAt || order?.completedAt) return null;
  if (!order) return { templates, draft: null, creationRequestId: crypto.randomUUID() };
  const {
    revision,
    referenceNumber,
    title,
    instructions,
    location,
    latitude,
    longitude,
    targetAsset,
    priority,
    dueDate,
    templateVersion,
    templateActive,
  } = order;
  return {
    templates,
    ...(amend && { scopeEditable: !!order.scopeEditable }),
    draft: {
      id: order.id,
      revision,
      referenceNumber,
      templateVersion,
      templateActive,
      content: {
        title,
        instructions,
        location,
        latitude,
        longitude,
        targetAsset,
        priority,
        dueDate,
        templateId: templateVersion.templateId,
        templateVersionId: templateVersion.id,
      },
    },
  };
}

type Existing = { id: string; revision: number };

async function persist(target: string | Existing, content: unknown, publish: boolean) {
  const result = await manageWorkOrder(
    typeof target === 'string'
      ? { action: publish ? 'createAndPublish' : 'create', creationRequestId: target, content }
      : {
          action: publish ? 'publish' : 'save',
          id: target?.id,
          revision: target?.revision,
          content,
        },
  );
  if (result.ok) revalidatePath('/work-orders');
  else if (result.refreshTemplates) return { ...result, templates: await listEligibleTemplates() };
  return result;
}

export async function saveDraft(target: string | Existing, content: unknown) {
  return persist(target, content, false);
}

export async function publishWorkOrder(target: string | Existing, content: unknown) {
  return persist(target, content, true);
}

export async function unpublishWorkOrder(target: Existing) {
  const result = await manageWorkOrder({
    action: 'unpublish',
    id: target?.id,
    revision: target?.revision,
  });
  if (result.ok) revalidatePath('/work-orders');
  return result;
}

export async function deleteDraft(target: Existing) {
  const result = await manageWorkOrder({
    action: 'delete',
    id: target?.id,
    revision: target?.revision,
  });
  if (result.ok) revalidatePath('/work-orders');
  return result;
}

export async function cancelOrder(input: unknown) {
  const result = await cancelWorkOrder(input);
  if (result.ok) revalidatePath('/work-orders');
  return result;
}

export async function amendOrder(input: unknown) {
  const result = await amendWorkOrder(input);
  if (result.ok) revalidatePath('/work-orders');
  return result;
}
