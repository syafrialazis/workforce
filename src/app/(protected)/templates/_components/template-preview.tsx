'use client';
import { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetClose,
} from '@/components/ui/sheet';
import { TemplateForm } from '@/components/templates/template-form';
import { draftSchema, type TemplateDraft } from '@/lib/templates/validation';
import { fetchVersion } from '../actions';

type Source = { draft: TemplateDraft } | { id: string; version: number };
function Published({ id }: { id: string }) {
  const [content, setContent] = useState<TemplateDraft | null>();
  useEffect(() => {
    let active = true;
    fetchVersion(id).then(
      (row) => {
        if (active) setContent(row);
      },
      () => {
        if (active) setContent(null);
      },
    );
    return () => {
      active = false;
    };
  }, [id]);
  if (content === undefined) return <p role="status">Loading version…</p>;
  if (!content)
    return (
      <p role="alert" className="text-sm text-red-700">
        Unable to load this published version.
      </p>
    );
  return <Body content={content} />;
}

function Body({ content }: { content: TemplateDraft }) {
  return (
    <div className="space-y-5 wrap-anywhere">
      <div>
        <h3 className="text-base font-semibold">{content.name}</h3>
        {content.description && (
          <p className="mt-2 whitespace-pre-wrap text-sm text-slate-600">{content.description}</p>
        )}
      </div>
      {content.definition.fields.length ? (
        <TemplateForm definition={content.definition} />
      ) : (
        <p>Add a field to see it here.</p>
      )}
    </div>
  );
}

export function TemplatePreview({
  source,
  close,
  restoreFocus,
}: {
  source: Source;
  close: () => void;
  restoreFocus?: () => void;
}) {
  const draft =
    'draft' in source
      ? draftSchema.safeParse({
          ...source.draft,
          name: source.draft.name.trim() || 'Untitled template',
        })
      : null;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent
        className="w-full gap-0 sm:max-w-xl"
        onCloseAutoFocus={
          restoreFocus
            ? (event) => {
                event.preventDefault();
                restoreFocus();
              }
            : undefined
        }
      >
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">
            Form preview{'version' in source ? ' · v' + source.version : ''}
          </SheetTitle>
          <SheetDescription>
            Closing the preview clears your answers and file selections.
          </SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {'id' in source ? (
            <Published id={source.id} />
          ) : draft?.success ? (
            <Body content={draft.data} />
          ) : (
            <p role="alert" className="text-sm text-red-700">
              Fix invalid field settings before previewing. {draft?.error.issues[0]?.message}
            </p>
          )}
        </div>
        <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
          <SheetClose asChild>
            <Button>Close preview</Button>
          </SheetClose>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function PreviewButton({
  source,
  inline = false,
  restoreFocus = false,
}: {
  source: Source;
  inline?: boolean;
  restoreFocus?: boolean;
}) {
  const label = 'draft' in source ? 'Preview form' : 'Preview v' + source.version;
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        ref={trigger}
        type="button"
        variant="ghost"
        aria-label={inline ? label : undefined}
        className={
          inline
            ? 'rounded-sm p-0 text-sm font-medium text-primary hover:bg-transparent hover:underline'
            : 'text-sm text-primary'
        }
        onClick={() => setOpen(true)}
      >
        {!inline && <Eye size={16} />}
        {inline ? 'Preview' : label}
      </Button>
      {open && (
        <TemplatePreview
          source={source}
          close={() => setOpen(false)}
          restoreFocus={restoreFocus ? () => trigger.current?.focus() : undefined}
        />
      )}
    </>
  );
}
