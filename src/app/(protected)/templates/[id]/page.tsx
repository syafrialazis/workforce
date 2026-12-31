import { notFound } from 'next/navigation';
import { z } from 'zod';
import { templateDetails, templateHistory } from '@/lib/templates/queries';
import { applicationTimeZone } from '@/lib/operational-settings';
import { formatDate } from '@/lib/date';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { TemplateEditor } from '../_components/template-editor';
import { PreviewButton } from '../_components/template-preview';
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const row = await templateDetails(id);
  if (!row) notFound();
  const history = await templateHistory(id);
  const zone = applicationTimeZone();
  return (
    <TemplateEditor key={row.id + ':' + row.revision} initial={row}>
      {history.length > 0 && (
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost">Version history</Button>
          </SheetTrigger>
          <SheetContent className="w-full gap-0 sm:max-w-[480px]">
            <SheetHeader className="border-b p-6">
              <SheetTitle className="text-xl">Version history</SheetTitle>
              <SheetDescription>Published versions are permanent.</SheetDescription>
            </SheetHeader>
            <ol className="min-w-0 flex-1 divide-y overflow-y-auto px-6 py-5">
              {history.map((v) => (
                <li
                  className="flex flex-wrap items-center justify-between gap-2 py-4 text-sm first:pt-0"
                  key={v.id}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold wrap-anywhere mb-1">
                        v{v.version} · {v.name}
                      </p>
                      {v.id === row.published?.id && <Badge variant="outline">Current</Badge>}
                    </div>

                    <p className="text-slate-600">
                      {v.publisher.name} · {formatDate(v.publishedAt, zone)}
                    </p>
                  </div>
                  <PreviewButton source={{ id: v.id, version: v.version }} />
                </li>
              ))}
            </ol>
          </SheetContent>
        </Sheet>
      )}
    </TemplateEditor>
  );
}
