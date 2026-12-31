import 'server-only';
import { createHash } from 'node:crypto';
import type { Prisma } from '@/generated/prisma/client';
import { templateNameKey } from '@/lib/templates/validation';
import { applicationTimeZone } from '@/lib/operational-settings';
import { eligibleVersion } from '../queries';
import { workOrderContent } from '../validation';
import type { Rows } from './workbook';

export async function validateOrders(tx: Prisma.TransactionClient, rows: Rows) {
  const keys = [
    ...new Set(
      rows
        .filter((r) => r.template && r.template.length <= 120)
        .map((r) => templateNameKey(r.template)),
    ),
  ];
  const templates = await tx.workOrderTemplate.findMany({
    where: { publishedNameKey: { in: keys }, isActive: true },
    select: { publishedNameKey: true, id: true },
  });
  const versions = new Map<string, Awaited<ReturnType<typeof eligibleVersion>>>();
  for (const t of templates) versions.set(t.publishedNameKey!, await eligibleVersion(tx, t.id));
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: applicationTimeZone() }).format(
    new Date(),
  );
  const seen = new Map<string, number>();
  const binding = createHash('sha256');
  const records = rows.map(({ row, template, fields, errors: initial }) => {
    const version = template.length <= 120 ? versions.get(templateNameKey(template)) : null;
    const errors = [...initial],
      warnings: string[] = [];
    if (!version) errors.push('Template: enter an active published template name.');
    const parsed = workOrderContent.safeParse({
      ...fields,
      templateId: version?.templateId,
      templateVersionId: version?.id,
    });
    if (!parsed.success)
      for (const issue of parsed.error.issues) {
        const field = String(issue.path[0]);
        if (!field.startsWith('template')) errors.push(field + ': ' + issue.message);
      }
    const content = parsed.data;
    if (content) {
      binding.update(JSON.stringify([row, content]));
      const key = JSON.stringify(content);
      const first = seen.get(key);
      if (first) warnings.push('Matches row ' + first + '. Both will be created.');
      else seen.set(key, row);
      if (content.dueDate && content.dueDate < today) warnings.push('Due date has passed.');
    }
    return {
      content,
      view: {
        row,
        template: version?.name ?? template,
        version: version?.version,
        fields: content
          ? {
              ...fields,
              latitude: String(content.latitude ?? ''),
              longitude: String(content.longitude ?? ''),
            }
          : fields,
        errors,
        warnings,
      },
    };
  });
  return { records, binding: binding.digest('hex') };
}
export type PreviewRow = Awaited<ReturnType<typeof validateOrders>>['records'][number]['view'];
