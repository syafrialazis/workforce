import Image from 'next/image';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Camera, Upload, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/lib/date';
import {
  AlertDialog,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogContent,
} from '@/components/ui/alert-dialog';
import {
  fileAccept,
  fileSelectionError,
  isPreviewImage,
  type FileSettings,
} from '@/lib/templates/file-validation';

const subscribe = () => () => {};
const supportsCapture = () => 'capture' in HTMLInputElement.prototype;

type SavedFile = {
  id: string;
  fieldId: string;
  originalName: string;
  sizeBytes: number;
  mediaType: string;
  uploadedAt: Date;
};
type WorkerEvidence = {
  zone: string;
  checkEvidence: () => Promise<boolean>;
  orderId: string;
  revision: number;
  files: readonly SavedFile[];
  readOnly: boolean;
  busy: boolean;
  selectionChanged?: (fieldId: string, selected: boolean) => void;
  setBusy: (busy: boolean) => void;
  saved: (fieldId: string, file: SavedFile | null, revision: number) => void;
};

export type EvidenceControls =
  | WorkerEvidence
  | {
      readOnly: true;
      submissionNumber: number;
      zone: string;
      orderId: string;
      files: readonly SavedFile[];
      busy?: never;
      selectionChanged?: never;
    };

function fileSize(bytes: number) {
  return bytes < 1024
    ? bytes + ' B'
    : bytes < 1048576
      ? (bytes / 1024).toFixed(1) + ' KB'
      : (bytes / 1048576).toFixed(2) + ' MB';
}

function SavedImage({ href, name }: { href: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    async function load() {
      try {
        const response = await fetch(href, { signal: controller.signal });
        if (!response.ok) throw Error();
        const blob = await response.blob();
        if (!['image/jpeg', 'image/png', 'image/heic'].includes(blob.type)) throw Error();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, href]);
  return (
    <>
      <button
        type="button"
        className="cursor-pointer font-medium text-primary underline"
        aria-expanded={open}
        onClick={() => {
          setSrc('');
          setFailed(false);
          setOpen(!open);
        }}
      >
        {open ? 'Hide preview' : 'Preview'}
      </button>
      {open && (
        <div role="status" className="order-last basis-full">
          {failed ? (
            'Preview unavailable. Download the file to view it.'
          ) : src ? (
            <Image
              unoptimized
              src={src}
              alt={name}
              width={480}
              height={360}
              className="max-h-80 w-auto rounded-lg object-contain"
              onError={() => setFailed(true)}
            />
          ) : (
            'Loading preview…'
          )}
        </div>
      )}
    </>
  );
}

export function FileField({
  field,
  id,
  title,
  evidence,
}: {
  field: FileSettings;
  id: string;
  title: ReactNode;
  evidence?: EvidenceControls;
}) {
  const upload = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [selection, setSelection] = useState<{
    file: File;
    captured: boolean;
    previewUrl?: string;
  } | null>(null);
  const file = selection?.file;
  const previewUrl = selection?.previewUrl;
  useEffect(() => {
    if (previewUrl) return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(false);
  const [pending, setPending] = useState<'upload' | 'remove' | 'check' | null>(null);
  const [failed, setFailed] = useState(false);
  const inFlight = useRef(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLButtonElement>(null);
  const saved = evidence?.files.find((item) => item.fieldId === field.id);
  const submission =
    evidence && 'submissionNumber' in evidence ? '/submissions/' + evidence.submissionNumber : '';
  const url = '/api/work-orders/' + evidence?.orderId + submission + '/evidence/' + field.id;
  const href = url + '?file=' + saved?.id;
  const supported = useSyncExternalStore(subscribe, supportsCapture, () => false);
  const showCamera = field.allowCameraCapture && supported;
  const description = id + '-hint' + (error ? ' ' + id + '-error' : '');

  function discard() {
    evidence?.selectionChanged?.(field.id, false);
    setSelection(null);
    setFailed(false);
    setError('');
  }

  async function persist(next: File | null) {
    if (!evidence || evidence.readOnly || evidence.busy || inFlight.current) return;
    inFlight.current = true;
    setPending(next ? 'upload' : 'remove');
    evidence.setBusy(true);
    setError('');
    setFailed(false);
    try {
      const headers = new Headers({ 'X-Work-Order-Revision': String(evidence.revision) });
      if (saved) headers.set('X-Evidence-Id', saved.id);
      if (next) {
        headers.set('X-File-Name', encodeURIComponent(next.name));
        headers.set('Content-Type', next.type);
      }
      const response = await fetch(url, {
        method: next ? 'PUT' : 'DELETE',
        headers,
        body: next,
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 || response.status >= 500) throw Error();
        setFailed(!!next);
        const reason = result.message ?? 'Unable to update evidence.';
        setError(next ? (saved ? 'Replacement failed. ' : 'Upload failed. ') + reason : reason);
        return;
      }
      if (
        !result.ok ||
        result.revision !== evidence.revision + 1 ||
        (next ? result.evidence?.fieldId !== field.id : result.evidence !== null)
      )
        throw Error();
      evidence.saved(
        field.id,
        result.evidence
          ? { ...result.evidence, uploadedAt: new Date(result.evidence.uploadedAt) }
          : null,
        result.revision,
      );
      setSelection(null);
      if (!next) toast.success('Evidence removed.');
    } catch {
      setPending('check');
      setFailed(!!next);
      const unchanged = await evidence.checkEvidence();
      setError(
        unchanged
          ? !next
            ? 'Removal failed. Please try again.'
            : saved
              ? 'Replacement failed. The original file is still saved.'
              : 'Upload failed. Retry or select another file.'
          : 'The change could not be confirmed.',
      );
    } finally {
      inFlight.current = false;
      evidence.setBusy(false);
      setPending(null);
      setRemoving(false);
    }
  }

  function select(input: HTMLInputElement) {
    const files = input.files;
    const next = files?.[0];
    if (!files || !next || evidence?.busy || inFlight.current) return;
    const captured = input === camera.current;
    const message =
      files.length > 1 ? 'Select one file only.' : fileSelectionError(field, next, captured);
    input.value = '';
    if (message) {
      setError(file ? message + ' The previous selection is unchanged.' : message);
      return;
    }
    setError('');
    setFailed(false);
    evidence?.selectionChanged?.(field.id, true);
    setSelection({
      file: next,
      captured,
      previewUrl: isPreviewImage(next) ? URL.createObjectURL(next) : undefined,
    });
    if (evidence && !captured) void persist(next);
  }

  return (
    <fieldset className="min-w-0 text-left text-sm" aria-describedby={description}>
      <legend className="mb-2 font-semibold">
        {title}
        {field.required && !evidence?.readOnly && <span className="sr-only"> (required)</span>}
      </legend>
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3 wrap-anywhere">
        {saved && evidence && (
          <div className="space-y-1">
            <p role="status" className="font-semibold text-primary">
              Uploaded · {formatDate(saved.uploadedAt, evidence.zone)}
            </p>
            <p>
              {saved.originalName}{' '}
              <span className="text-slate-600">
                · {fileSize(saved.sizeBytes)} · {saved.mediaType.split('/')[1]?.toUpperCase()}
              </span>
            </p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {saved.mediaType.startsWith('image/') && (
                <SavedImage key={saved.id} href={href} name={saved.originalName} />
              )}
              <a
                className="font-medium text-primary underline"
                href={href}
                download
                aria-label={'Download ' + saved.originalName}
              >
                Download
              </a>
              {!evidence.readOnly && !file && (
                <button
                  ref={removeButton}
                  type="button"
                  disabled={evidence.busy}
                  className="cursor-pointer font-medium text-slate-700 underline disabled:opacity-50"
                  onClick={() => setRemoving(true)}
                >
                  Remove saved file
                </button>
              )}
            </div>
          </div>
        )}
        {!saved && !file && (
          <p className="text-slate-600">
            {evidence?.readOnly ? 'No file provided.' : 'No file selected.'}
          </p>
        )}
        {file && (
          <div className="space-y-2">
            {saved && <p className="font-semibold">Selected replacement</p>}
            {previewUrl && (
              <Image
                key={previewUrl}
                unoptimized
                src={previewUrl}
                width={160}
                height={160}
                alt="Selected photo"
                className="size-40 max-w-full rounded-xl border border-slate-200 bg-slate-50 object-contain"
                onError={() =>
                  setSelection((current) =>
                    current?.previewUrl === previewUrl
                      ? { ...current, previewUrl: undefined }
                      : current,
                  )
                }
              />
            )}
            {!previewUrl && isPreviewImage(file) && (
              <p>Preview unavailable. The file remains selected.</p>
            )}
            <p>
              {file.name} <span className="text-slate-600">· {fileSize(file.size)}</span>
            </p>
            {selection?.captured && evidence && !pending && !failed && (
              <p>Review the photo before uploading.</p>
            )}
          </div>
        )}
        {pending && (
          <p role="status" className="flex items-center gap-2 font-medium text-primary">
            <LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin" />
            {pending === 'check'
              ? 'Checking saved evidence…'
              : pending === 'remove'
                ? 'Removing file…'
                : saved
                  ? 'Replacing file…'
                  : 'Uploading file…'}
          </p>
        )}
        {!evidence?.readOnly && (
          <fieldset
            className="flex min-w-0 flex-wrap gap-2"
            disabled={!!pending || evidence?.busy}
            aria-busy={!!pending}
          >
            <input
              hidden
              ref={upload}
              type="file"
              accept={field.allowedTypes.map((type) => fileAccept[type]).join(',')}
              onChange={(e) => select(e.currentTarget)}
            />
            {file && evidence && !pending && (failed || selection?.captured) && (
              <Button type="button" onClick={() => persist(file)}>
                {failed ? (saved ? 'Retry replacement' : 'Retry upload') : 'Use photo'}
              </Button>
            )}
            {showCamera && (
              <>
                <input
                  hidden
                  type="file"
                  ref={camera}
                  accept="image/*"
                  capture="environment"
                  onChange={(e) => select(e.currentTarget)}
                />
                <Button
                  type="button"
                  variant={file ? 'ghost' : undefined}
                  className={file ? 'border border-slate-300' : undefined}
                  aria-describedby={description}
                  onClick={() => camera.current?.click()}
                >
                  <Camera className="size-4" />
                  {selection?.captured ? 'Retake photo' : 'Take photo'}
                </Button>
              </>
            )}
            <Button
              ref={picker}
              type="button"
              variant="ghost"
              className="border border-slate-300"
              aria-describedby={description}
              aria-invalid={!!error}
              onClick={() => upload.current?.click()}
            >
              <Upload className="size-4" />
              {failed ? 'Select another file' : file || saved ? 'Replace file' : 'Select file'}
            </Button>
            {file && !pending && (
              <Button type="button" variant="ghost" onClick={discard}>
                {!evidence ? 'Remove file' : saved ? 'Discard replacement' : 'Discard'}
              </Button>
            )}
          </fieldset>
        )}
        <p id={id + '-hint'} className="text-slate-600">
          {field.allowedTypes.join(', ').toUpperCase()} · Maximum {field.maxSizeBytes / 1048576} MB
        </p>
        {error && (
          <p id={id + '-error'} role="alert" className="text-red-700">
            {error}
          </p>
        )}
      </div>
      {removing && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!inFlight.current) setRemoving(open);
          }}
        >
          <AlertDialogContent
            className="max-h-[90dvh] overflow-y-auto"
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              (removeButton.current ?? picker.current)?.focus();
            }}
          >
            <AlertDialogHeader>
              <AlertDialogTitle>Remove saved evidence?</AlertDialogTitle>
              <AlertDialogDescription>
                This file will be removed from the work order.{' '}
                {field.required && 'Provide another file before submitting.'}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button type="button" variant="ghost" disabled={!!pending}>
                  Cancel
                </Button>
              </AlertDialogCancel>
              <Button
                type="button"
                className="bg-red-700 hover:bg-red-800"
                disabled={!!pending}
                onClick={() => persist(null)}
              >
                {pending === 'check' ? 'Checking evidence…' : pending ? 'Removing…' : 'Remove file'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </fieldset>
  );
}
