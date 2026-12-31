'use server';
import { administer, outstandingAssignments } from '@/lib/users/administration';
export async function fetchOutstandingAssignments(input: unknown) {
  return outstandingAssignments(input);
}
export async function updateUser(input: unknown, password?: string) {
  return administer(input, password);
}
import { listUsers, userDetails } from '@/lib/users/queries';
import type { Filters } from '@/lib/users/validation';
import { issueCredential } from '@/lib/users/mutations';
export async function createUser(input: unknown, password?: string) {
  return issueCredential({ kind: 'create', input }, password);
}
export async function resetPassword(input: unknown, password?: string) {
  return issueCredential({ kind: 'reset', input }, password);
}
export async function activateUser(input: unknown, password?: string) {
  return issueCredential({ kind: 'activate', input }, password);
}
export async function reissuePassword(input: unknown, password?: string) {
  return issueCredential({ kind: 'reissue', input }, password);
}
export async function fetchUsers(filters: Filters) {
  return listUsers(filters);
}
export async function fetchDetails(id: string) {
  return userDetails(id);
}
