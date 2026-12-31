import type { MapConfig } from '@/lib/maps/config';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import { latitude, longitude } from '@/lib/geo/coordinates';
import { amendmentChanges, workOrderContent } from '@/lib/work-orders/validation';
import { Label, RequiredMark } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { AmendmentChanges } from './work-order-display';
import { DiscardChangesDialog } from '@/components/ui/discard-changes-dialog';
import { useBeforeUnload } from '@/hooks/use-before-unload';
import { Confirm, type Confirmation } from '../../templates/_components/confirm';
import { amendOrder, fetchDraftOptions, publishWorkOrder, saveDraft } from '../actions';
import { WorkOrderForm, type Options, type Content, type Errors } from './work-order-form';

const blank: Content = {
  title: '',
  instructions: null,
  templateId: '',
  templateVersionId: '',
  targetAsset: null,
  location: null,
  latitude: null,
  longitude: null,
  priority: 'NORMAL',
  dueDate: null,
};

export function WorkOrderSheet({
  id,
  review,
  amend = false,
  mapConfig,
  zone,
  close,
  refresh,
  restoreFocus,
}: {
  id: string | null;
  review?: boolean;
  amend?: boolean;
  mapConfig?: MapConfig | null;
  zone: string;
  close: () => void;
  refresh: () => void;
  restoreFocus: () => void;
}) {
  const [options, setOptions] = useState<Options | null>();
  const [value, setValue] = useState(blank);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState<'save' | 'publish' | null>(null);
  const [discard, setDiscard] = useState(false);
  const [question, ask] = useState<Confirmation | null>(null);
  const inFlight = useRef(false);
  const initial = options?.draft?.content ?? blank;
  const needsSelection = options?.previous?.id === value.templateVersionId;
  const selected = options?.templates.find((template) => template.id === value.templateVersionId);
  const dirty =
    !!reason ||
    (Object.keys(initial) as (keyof Content)[]).some((key) => {
      if (key === 'latitude' || key === 'longitude') {
        const parsed = (key === 'latitude' ? latitude : longitude).safeParse(value[key]);
        return !parsed.success || parsed.data !== initial[key];
      }
      return value[key] !== initial[key];
    });
  useEffect(() => {
    let current = true;
    fetchDraftOptions(id, amend).then(
      (data) => {
        if (!current) return;
        setOptions(data);
        setValue(data?.draft?.content ?? blank);
      },
      () => {
        if (current) setOptions(null);
      },
    );
    return () => {
      current = false;
    };
  }, [id, amend]);
  useBeforeUnload(dirty);
  function requestClose() {
    if (inFlight.current) return;
    if (dirty) setDiscard(true);
    else close();
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const publish =
      (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'publish';
    if (!options || inFlight.current || needsSelection || (!publish && !dirty && id)) return;
    setError('');
    const date = event.currentTarget.querySelector<HTMLInputElement>('input[type="date"]');
    if (date?.validity.badInput) {
      setErrors({ dueDate: 'Enter a valid due date.' });
      date.focus();
      return;
    }
    const parsed = workOrderContent.safeParse(value);
    if (!parsed.success) {
      const fields: Errors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof Content;
        fields[key] ??= issue.message;
      }
      setErrors(fields);
      document.getElementById('work-order-' + Object.keys(fields)[0])?.focus();
      return;
    }
    setErrors({});
    if (amend && options.draft) {
      if (!reason.trim()) {
        setError('Enter a reason.');
        document.getElementById('amend-reason')?.focus();
        return;
      }
      const changes = amendmentChanges(options.draft.content, parsed.data);
      if (!changes.length) return setError('No changes to save.');
      ask({
        label: 'Save amendment',
        message: (
          <>
            {options.draft.referenceNumber}
            <AmendmentChanges changes={changes} />
            <span className="mt-3 block whitespace-pre-wrap">Reason: {reason.trim()}</span>
          </>
        ),
        run: () =>
          void persist(
            options,
            parsed.data,
            false,
            Object.fromEntries(changes.map(({ field, after }) => [field, after])),
          ),
      });
      return;
    }
    if (!publish) return void persist(options, parsed.data, false);
    if (!selected) return;
    const name = options.draft?.referenceNumber ?? `“${parsed.data.title}”`;
    ask({
      label: 'Publish work order',
      message: `Publish ${name} using “${selected.name}”, version ${selected.version}?`,
      run: () => void persist(options, parsed.data, true),
    });
  }
  async function persist(
    options: Options,
    content: Content,
    publish: boolean,
    changes?: Record<string, unknown>,
  ) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(publish ? 'publish' : 'save');
    try {
      const { draft } = options;
      const submitOrder = publish ? publishWorkOrder : saveDraft;
      const result =
        changes && draft
          ? await amendOrder({ id: draft.id, revision: draft.revision, reason, changes })
          : await submitOrder(
              draft ? { id: draft.id, revision: draft.revision } : options.creationRequestId,
              content,
            );
      if (result.ok) {
        toast.success(
          amend
            ? 'Work order amended.'
            : publish
              ? 'Work order published.'
              : draft
                ? 'Work order updated.'
                : 'Work order draft saved.',
        );
        close();
        refresh();
      } else {
        if ('templates' in result && Array.isArray(result.templates)) {
          // Keep the reviewed version visible until the administrator chooses its replacement.
          const previous =
            draft?.templateVersion.id === content.templateVersionId ? undefined : selected;
          setOptions({ ...options, templates: result.templates, previous });
        }
        setError(result.message);
      }
    } catch {
      setError(
        'Unable to confirm the outcome. Check the work order directory before trying again.',
      );
    } finally {
      inFlight.current = false;
      setPending(null);
    }
  }
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) requestClose();
      }}
    >
      <SheetContent
        className="w-full gap-0 sm:max-w-4xl"
        showCloseButton={!pending}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <SheetHeader className="border-b p-6">
          <SheetTitle className="text-xl">
            {amend
              ? 'Amend work order'
              : review
                ? 'Review work order'
                : id
                  ? 'Edit work order'
                  : 'Create work order'}
          </SheetTitle>
          <SheetDescription>
            {id
              ? (options?.draft?.referenceNumber ??
                (amend
                  ? 'Review the published work order and amend its details.'
                  : 'Update the draft work order details.'))
              : 'Enter the work order details and select a published template.'}
          </SheetDescription>
        </SheetHeader>
        {!options ? (
          <p role="status" className="px-6 py-5">
            {options === undefined
              ? 'Loading work order form…'
              : 'The form is unavailable. Please refresh the page before retrying.'}
          </p>
        ) : !options.draft && !options.templates.length && !dirty ? (
          <div className="space-y-3 overflow-y-auto px-6 py-5 text-sm">
            <p role="status">No published templates are available.</p>
            <Link className="font-medium text-primary hover:underline" href="/templates">
              View work order templates
            </Link>
          </div>
        ) : (
          <form
            noValidate
            className="flex min-h-0 flex-1 flex-col"
            aria-busy={!!pending}
            onSubmit={submit}
          >
            <div inert={!!pending} className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <WorkOrderForm
                value={value}
                options={options}
                zone={zone}
                mapConfig={mapConfig}
                errors={errors}
                change={(next) => {
                  setValue(next);
                  setErrors({});
                  setError('');
                }}
              />
              {amend && (
                <div className="border-t border-slate-200 pt-5">
                  <Label htmlFor="amend-reason">
                    Reason
                    <RequiredMark />
                  </Label>
                  <Textarea
                    id="amend-reason"
                    required
                    maxLength={2000}
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setError('');
                    }}
                  />
                </div>
              )}
            </div>
            {error && (
              <p role="alert" className="px-6 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
              <Button type="button" variant="ghost" disabled={!!pending} onClick={requestClose}>
                Cancel
              </Button>
              {amend ? (
                <Button type="submit" disabled={!!pending || !dirty}>
                  {pending ? 'Saving…' : 'Review changes'}
                </Button>
              ) : (
                <>
                  <Button
                    type="submit"
                    variant="ghost"
                    className="border border-slate-300"
                    disabled={!!pending || needsSelection || (!!id && !dirty)}
                  >
                    {pending === 'save' ? 'Saving…' : id ? 'Save changes' : 'Save draft'}
                  </Button>
                  <Button type="submit" value="publish" disabled={!!pending || !selected}>
                    {pending === 'publish' ? 'Publishing…' : 'Publish'}
                  </Button>
                </>
              )}
            </SheetFooter>
          </form>
        )}
        <DiscardChangesDialog
          open={discard}
          onCancel={() => setDiscard(false)}
          onDiscard={close}
          description="Your unsaved work order changes will be lost."
        />
        <Confirm value={question} close={() => ask(null)} />
      </SheetContent>
    </Sheet>
  );
}
