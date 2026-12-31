import {
  defaultFileSize,
  defaultFileTypes,
  type Field,
  type TemplateDraft,
} from '@/lib/templates/validation';

export function newOption(label = '') {
  return { id: crypto.randomUUID() as string, label };
}

export function newField(type: Field['type'] = 'input'): Field {
  const base = { id: crypto.randomUUID(), label: '', required: false };
  switch (type) {
    case 'radio':
    case 'select':
      return { ...base, type, options: [] };
    case 'file':
      return { ...base, type, allowedTypes: [...defaultFileTypes], maxSizeBytes: defaultFileSize };
    default:
      return { ...base, type };
  }
}

// A type change replaces the field, keeping only its presentation settings.
export function changeFieldType(field: Field, type: Field['type']): Field {
  if (field.type === type) return field;
  return { ...newField(type), label: field.label, required: field.required };
}

// Fields and options both use array order.
export function moveItem<T extends { id: string }>(
  items: readonly T[],
  id: string,
  direction: -1 | 1,
) {
  const index = items.findIndex((item) => item.id === id);
  const target = index + direction;
  const item = items[index];
  const neighbor = items[target];
  if (!item || !neighbor) return items;
  const result = [...items];
  result[index] = neighbor;
  result[target] = item;
  return result;
}

export function removeItem<T extends { id: string }>(items: readonly T[], id: string) {
  return items.filter((item) => item.id !== id);
}

// Discarding an unpublished template leaves no editor content.
export function discardDraft(latestPublished: TemplateDraft | null) {
  return latestPublished && structuredClone(latestPublished);
}
