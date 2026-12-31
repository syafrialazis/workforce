'use server';

import { revalidatePath } from 'next/cache';
import {
  listAssignmentRequests,
  replacementOptions,
} from '@/lib/work-orders/assignment-request-queries';
import { changeAssignment, approveAssignmentRequest } from '@/lib/work-orders/assignments';
import { rejectAssignmentRequest } from '@/lib/work-orders/assignment-requests';
import { assignmentCommand } from '@/lib/work-orders/validation';

export async function fetchAssignmentRequests(input: unknown) {
  return listAssignmentRequests(input);
}
export async function findReplacements(input: unknown) {
  return replacementOptions(input);
}

function refreshAssignments() {
  for (const path of [
    '/assignment-requests',
    '/work-orders',
    '/my-work',
    '/my-reviews',
    '/available-work',
    '/available-reviews',
    '/users',
  ])
    revalidatePath(path);
}

export async function approve(input: unknown) {
  const result = await approveAssignmentRequest(input);
  if (result.ok) refreshAssignments();
  return result;
}
export async function reject(input: unknown) {
  const result = await rejectAssignmentRequest(input);
  if (result.ok) refreshAssignments();
  return result;
}
export async function transfer(input: unknown) {
  const command = assignmentCommand.parse(input);
  const result = await changeAssignment({
    ...command,
    expectedPendingId: command.expectedPendingId ?? null,
  });
  if (result.ok) refreshAssignments();
  return result;
}
