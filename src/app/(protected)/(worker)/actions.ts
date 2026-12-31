'use server';
import { revalidatePath } from 'next/cache';
import {
  listAvailableWork,
  listMyWork,
  availableWorkDetails,
  myWorkDetails,
  myWorkExecution,
  workerWorkload,
} from '@/lib/work-orders/queries';
import { claimWorkOrder, executeWorkOrder } from '@/lib/work-orders/mutations';

export async function execute(input: unknown) {
  const result = await executeWorkOrder(input);
  if (result.ok) {
    revalidatePath('/my-work');
    revalidatePath('/work-orders');
    if (result.executionStatus === 'AWAITING_REVIEW' || result.executionStatus === 'UNDER_REVIEW') {
      if (result.executionStatus === 'UNDER_REVIEW') revalidatePath('/my-reviews');
      revalidatePath('/available-reviews');
      revalidatePath('/users');
      revalidatePath('/available-work');
    }
  }
  return result;
}

export async function fetchAvailable(input: unknown) {
  const [list, workload] = await Promise.all([listAvailableWork(input), workerWorkload()]);
  return { ...list, workload };
}
export async function fetchMine(input: unknown) {
  const [list, workload] = await Promise.all([listMyWork(input), workerWorkload()]);
  return { ...list, workload };
}
export async function inspectAvailable(id: string) {
  return availableWorkDetails(id);
}
export async function loadExecution(id: string) {
  return myWorkExecution(id);
}
export async function inspectMine(id: string) {
  return myWorkDetails(id);
}
export async function claim(input: unknown) {
  const result = await claimWorkOrder(input);
  if (result.ok) {
    revalidatePath('/available-reviews');
    revalidatePath('/my-reviews');
    revalidatePath('/available-work');
    revalidatePath('/my-work');
    revalidatePath('/work-orders');
    revalidatePath('/users');
  }
  return result;
}
