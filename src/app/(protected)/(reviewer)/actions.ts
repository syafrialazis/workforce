'use server';

import { revalidatePath } from 'next/cache';
import { claimReview } from '@/lib/work-orders/mutations';
import { finalizeReview, myReviewDraft, saveReviewDraft } from '@/lib/work-orders/review-drafts';

import {
  availableReviewDetails,
  listAvailableReviews,
  listMyReviews,
  myReviewDetails,
  myReviewSubmission,
  reviewWorkload,
} from '@/lib/work-orders/queries';

export async function fetchAvailable(input: unknown) {
  const [list, workload] = await Promise.all([listAvailableReviews(input), reviewWorkload()]);
  return { ...list, workload };
}

export async function fetchMine(input: unknown) {
  const [list, workload] = await Promise.all([listMyReviews(input), reviewWorkload()]);
  return { ...list, workload };
}

export async function inspectAvailable(id: string) {
  return availableReviewDetails(id);
}

export async function inspectMine(id: string) {
  return myReviewDetails(id);
}

export async function loadSubmission(input: unknown) {
  const submission = await myReviewSubmission(input);
  if (!submission) return null;
  return { ...submission, draft: await myReviewDraft(input) };
}

export async function saveDraft(input: unknown) {
  const result = await saveReviewDraft(input);
  if (result.ok) {
    revalidatePath('/my-reviews');
    revalidatePath('/work-orders');
  }
  return result;
}

export async function submitReview(input: unknown) {
  const result = await finalizeReview(input);
  if (result.ok) {
    revalidatePath('/assignment-requests');
    revalidatePath('/my-reviews');
    revalidatePath('/available-reviews');
    revalidatePath('/my-work');
    revalidatePath('/available-work');
    revalidatePath('/work-orders');
    revalidatePath('/users');
  }
  return result;
}

export async function claim(input: unknown) {
  const result = await claimReview(input);
  if (result.ok) {
    revalidatePath('/available-work');
    revalidatePath('/users');
    revalidatePath('/available-reviews');
    revalidatePath('/my-reviews');
    revalidatePath('/my-work');
    revalidatePath('/work-orders');
  }
  return result;
}
