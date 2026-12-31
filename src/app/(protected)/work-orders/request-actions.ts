'use server';

import { revalidatePath } from 'next/cache';
import {
  myAssignmentContext,
  myAssignmentRequests,
  nominationOptions,
} from '@/lib/work-orders/assignment-request-queries';
import {
  createAssignmentRequest,
  withdrawAssignmentRequest,
} from '@/lib/work-orders/assignment-requests';

export async function inspectAssignment(id: string) {
  const context = await myAssignmentContext(id);
  return context && { ...context, creationRequestId: crypto.randomUUID() };
}

export async function fetchRequests(input: unknown) {
  return myAssignmentRequests(input);
}

export async function findNominees(input: unknown) {
  return nominationOptions(input);
}

function refreshRequests() {
  revalidatePath('/assignment-requests');
  revalidatePath('/my-work');
  revalidatePath('/my-reviews');
  revalidatePath('/work-orders');
}

export async function requestChange(input: unknown) {
  const result = await createAssignmentRequest(input);
  if (result.ok) refreshRequests();
  return result;
}

export async function withdrawRequest(input: unknown) {
  const result = await withdrawAssignmentRequest(input);
  if (result.ok) refreshRequests();
  return result;
}
