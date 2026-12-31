'use client';
import { useEffect, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label, RequiredMark } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import type { templateDetails } from '@/lib/templates/queries';
import { draftSchema, publishSchema, type TemplateDraft } from '@/lib/templates/validation';
import { updateTemplate } from '../actions';
import { FieldTable } from './field-table';
import { PreviewButton } from './template-preview';
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { Confirm, type Confirmation } from './confirm';

type Details = Awaited<ReturnType<typeof templateDetails>>;
export function TemplateEditor({ initial, children }: { initial: Details; children?: ReactNode }) {
  const router = useRouter();
  const saved = initial?.draft ?? initial?.published;
  const [content, setContent] = useState<TemplateDraft>(() => ({
    name: saved?.name ?? '',
    description: saved?.description ?? '',
    definition: saved?.definition ?? { schemaVersion: 1, fields: [] },
  }));
  const [baseline, setBaseline] = useState(content);
  const dirty = JSON.stringify(content) !== JSON.stringify(baseline);
  const [destination, setDestination] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [question, ask] = useState<Confirmation | null>(null);
  const [pending, start] = useTransition();
  const readOnly = initial?.isActive === false;
  const version = initial?.published?.version ?? 0;
  useBeforeUnload(dirty);
  useEffect(() => {
    if (!dirty && !pending) return;
    function leave(event: MouseEvent) {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        !(event.target instanceof Element)
      )
        return;
      const link = event.target.closest<HTMLAnchorElement>('a[href]');
      if (
        !link ||
        link.hasAttribute('download') ||
        (link.target && link.target !== '_self') ||
        link.origin !== window.location.origin ||
        link.pathname === window.location.pathname
      )
        return;
      event.preventDefault();
      if (!pending) setDestination(link.href);
    }
    document.addEventListener('click', leave, true);
    return () => document.removeEventListener('click', leave, true);
  }, [dirty, pending]);
  function edit(next: TemplateDraft) {
    setContent(next);
    setError('');
  }
  function submit(action: 'save' | 'publish' | 'discard') {
    setError('');
    const reference = initial ? { id: initial.id, revision: initial.revision } : {};
    const payload =
      action === 'discard'
        ? { action, ...reference }
        : { action: initial ? action : 'create', ...reference, content };
    if (action !== 'discard') {
      const parsed = (action === 'publish' ? publishSchema : draftSchema).safeParse(content);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        const [, , index, , option] = issue.path;
        const location =
          typeof index === 'number'
            ? 'Field ' +
              (index + 1) +
              (typeof option === 'number' ? ', option ' + (option + 1) : '')
            : issue.path[0] === 'name'
              ? 'Template name'
              : 'Template';
        setError(location + ' · ' + issue.message);
        return;
      }
    }
    start(async () => {
      try {
        const result = await updateTemplate(payload);
        if (!result.ok) {
          setError(result.message);
          return;
        }
        setBaseline(content);
        toast.success(
          action === 'publish'
            ? 'Template published as v' + (version + 1) + '.'
            : action === 'discard'
              ? 'deleted' in result
                ? 'Draft deleted.'
                : 'Draft discarded.'
              : 'Draft saved.',
        );
        if (!initial) router.replace('/templates/' + result.id);
        else if ('deleted' in result) router.replace('/templates');
      } catch {
        setError('Unable to confirm the outcome. Reload before retrying.');
      }
    });
  }
  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">
            {initial ? 'Template details' : 'Create template'}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-slate-600">
            <span>Configure forms to use in work orders.</span>
            {readOnly && <Badge variant="secondary">Inactive</Badge>}
            {version > 0 && <Badge variant="outline">Published v{version}</Badge>}
            {dirty || initial?.draft || !initial?.published ? (
              <Badge className="bg-blue-50 text-primary">Draft</Badge>
            ) : (
              <Badge variant="outline">Currently Published</Badge>
            )}
          </div>
        </div>
        {children}
      </header>
      <fieldset disabled={pending} inert={pending} className="min-w-0 space-y-6">
        <section className="space-y-5 rounded-xl border border-slate-200 bg-white px-6 py-5 shadow-xs">
          <div>
            <Label htmlFor="template-name">Template name{!readOnly && <RequiredMark />}</Label>
            <Input
              id="template-name"
              required={!readOnly}
              readOnly={readOnly}
              className="read-only:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100"
              maxLength={120}
              value={content.name}
              placeholder="Equipment inspection"
              onChange={(e) => edit({ ...content, name: e.target.value })}
            />
          </div>
          <div>
            <Label htmlFor="template-description">Description</Label>
            <Textarea
              id="template-description"
              readOnly={readOnly}

              maxLength={1000}
              className="text-base read-only:bg-slate-50 disabled:cursor-not-allowed disabled:bg-slate-100"
              value={content.description ?? ''}
              onChange={(e) => edit({ ...content, description: e.target.value })}
            />
          </div>
        </section>
        <FieldTable
          readOnly={readOnly}
          fields={content.definition.fields}
          change={(fields) => edit({ ...content, definition: { schemaVersion: 1, fields } })}
          ask={ask}
        />
        {error && (
          <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">
            {error}
          </p>
        )}
        <footer className="flex flex-wrap items-center gap-2 text-sm">
          <Button
            variant="ghost"
            onClick={() => (dirty ? setDestination('/templates') : router.push('/templates'))}
          >
            Back to templates
          </Button>
          <PreviewButton source={{ draft: content }} />
          {!readOnly && (
            <>
              {initial?.draft && (
                <Button
                  variant="ghost"
                  className="text-red-700"
                  onClick={() =>
                    ask({
                      label: version ? 'Discard draft' : 'Delete draft',
                      destructive: true,
                      message: version
                        ? 'Remove the saved draft and unsaved changes?'
                        : 'Permanently delete this unpublished template?',
                      run: () => submit('discard'),
                    })
                  }
                >
                  {version ? 'Discard draft' : 'Delete draft'}
                </Button>
              )}
              <div className="ml-auto flex flex-wrap gap-2">
                <Button
                  className="border bg-white"
                  variant="ghost"
                  disabled={!dirty}
                  onClick={() => submit('save')}
                >
                  Save draft
                </Button>
                <Button
                  disabled={!initial || (!dirty && !initial.draft)}
                  onClick={() =>
                    ask({
                      label: 'Publish v' + (version + 1),
                      message:
                        'Publish the current form, including unsaved edits? This version will be permanent.',
                      run: () => submit('publish'),
                    })
                  }
                >
                  Publish
                </Button>
              </div>
            </>
          )}
        </footer>
      </fieldset>
      <DiscardChangesDialog
        open={destination !== null}
        description="Your unsaved template changes will be lost."
        onCancel={() => setDestination(null)}
        onDiscard={() => {
          if (!destination || pending) return;
          setDestination(null);
          router.push(destination);
        }}
      />
      <Confirm value={question} close={() => ask(null)} />
    </div>
  );
}
