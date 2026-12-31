'use server';
import { revalidatePath } from 'next/cache';
import { manageTemplate } from '@/lib/templates/mutations';
import { listTemplates, publishedVersion } from '@/lib/templates/queries';

export async function fetchVersion(id: string) {
  const row = await publishedVersion(id);
  if (!row) return null;
  return { name: row.name, description: row.description ?? undefined, definition: row.definition };
}

export async function fetchTemplates(input: unknown) {
  return listTemplates(input);
}
export async function updateTemplate(input: unknown) {
  const result = await manageTemplate(input);
  if (result.ok) {
    if ('deleted' in result) revalidatePath('/templates');
    else revalidatePath('/templates', 'layout');
  }
  return result;
}
