'use client';
import { useEffect, useRef, useState } from 'react';
import { FileSpreadsheet, Download, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label, RequiredMark } from '@/components/ui/label';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import type { PreviewRow } from '@/lib/work-orders/import/preview';
import type { Receipt } from '@/lib/work-orders/import/commit';
import { Confirm } from '../../templates/_components/confirm';
import { fetchDraftOptions } from '../actions';
import { ImportReport } from './import-report';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';

const key = 'work-order-import-pending';
const api = '/api/work-orders/import/';
export function ImportSheet({ refresh, zone }: { zone: string; refresh: () => void }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState('');
  const busy = !!loading;
  const heading = useRef<HTMLHeadingElement>(null);
  const lock = useRef(false);
  const [file, setFile] = useState<File>();
  const [rows, setRows] = useState<PreviewRow[]>([]);
  const [results, setResults] = useState<Receipt[]>([]);
  const [token, setToken] = useState('');
  const [publishToken, setPublishToken] = useState('');
  const [publish, setPublish] = useState(false);
  const selectedToken = publish ? publishToken : token;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [templates, setTemplates] = useState<string[]>([]);
  function change(next: boolean) {
    if (lock.current) return;
    setOpen(next);
    setPublish(false);
    setPublishToken('');
    setFile(undefined);
    setRows([]);
    setResults([]);
    setError('');
    setTemplates([]);
    let saved = '';
    try {
      saved = sessionStorage.getItem(key) ?? '';
    } catch {
      if (pending) saved = selectedToken;
    }
    setPending(!!saved);
    setToken(saved);
  }
  function remember(value: string) {
    setPending(!!value);
    try {
      if (value) sessionStorage.setItem(key, value);
      else sessionStorage.removeItem(key);
    } catch {
      /* The open sheet retains the operation when browser storage is unavailable. */
    }
  }
  async function run(action: 'preview' | 'commit' | 'status' | 'templates') {
    if (lock.current) return;
    lock.current = true;
    setLoading(action);
    setError('');
    try {
      if (action === 'templates') {
        const options = await fetchDraftOptions(null);
        setTemplates(options?.templates.map((t) => t.name + ' · v' + t.version) ?? []);
        if (!options?.templates.length) setError('No eligible templates.');
        return;
      }
      if (action === 'preview') {
        setRows([]);
        setPublish(false);
        setPublishToken('');
        setToken('');
      }
      if (action === 'commit') remember(selectedToken);
      const response = await fetch(api + action, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'X-Import-Token': action === 'preview' ? '' : selectedToken,
          'X-Import-Action': publish ? 'publish' : 'draft',
        },
        body: action === 'status' ? undefined : file,
      });
      const data = await response.json();
      if (!response.ok) {
        if (action === 'commit' && response.status === 409) {
          remember('');
          setToken('');
          setPublishToken('');
        }
        setError(data.error || 'Could not process the workbook.');
        return;
      }
      if (action === 'preview') {
        setRows(data.rows);
        setToken(data.token ?? '');
        setPublishToken(data.publishToken ?? '');
        return;
      }
      if (!data.results.length) {
        setError(
          'No completed import found. The request may still be running. Check again before starting a new import.',
        );
        return;
      }
      remember('');
      setResults(data.results);
      refresh();
    } catch {
      setError(
        action === 'commit' || action === 'status'
          ? publish
            ? 'Publication status could not be confirmed. Please refresh the directory before retrying.'
            : 'Outcome unknown. Check the result before starting another import.'
          : 'Could not load the import. Try again.',
      );
    } finally {
      lock.current = false;
      setLoading('');
    }
  }
  const done = !!results.length;
  useEffect(() => {
    if (open) {
      heading.current?.focus();
      heading.current?.scrollIntoView({ block: 'start' });
    }
  }, [done, open]);
  return (
    <Sheet open={open} onOpenChange={change}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          className="h-10 rounded-lg border border-blue-200 px-4 text-sm text-primary"
        >
          <FileSpreadsheet aria-hidden className="size-4" />
          Import work orders
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-4xl">
        <SheetHeader className="border-b p-6">
          <SheetTitle ref={heading} tabIndex={-1} className="scroll-mt-6 text-xl outline-none">
            {done ? 'Import Results' : 'Import work orders'}
          </SheetTitle>
          <SheetDescription>
            {done
              ? 'This report will be cleared when you close this window or start another import.'
              : 'Import work orders from a workbook.'}
          </SheetDescription>
        </SheetHeader>
        <div className="min-w-0 flex-1 space-y-5 overflow-y-auto px-6 py-5" aria-busy={busy}>
          {!done && !pending && (
            <>
              <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                  <a
                    className="inline-flex items-center gap-2 text-sm font-semibold text-primary hover:underline"
                    href={api + 'template'}
                    download
                  >
                    <Download aria-hidden className="size-4" />
                    Download template
                  </a>
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-2 font-semibold text-primary hover:underline disabled:cursor-not-allowed"
                    disabled={busy}
                    onClick={() => run('templates')}
                  >
                    {loading === 'templates' && (
                      <LoaderCircle aria-hidden className="size-4 animate-spin" />
                    )}
                    View eligible templates
                  </button>
                </div>
                <p id="workbook-help" className="mt-1 text-slate-700">
                  Up to 100 work orders per import · Max. file size: 1 MB.
                </p>
                {!!templates.length && (
                  <ul className="mt-3 max-h-40 overflow-auto rounded-lg bg-white p-3 text-sm wrap-anywhere">
                    {templates.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <Label htmlFor="order-workbook">
                  Workbook
                  <RequiredMark />
                </Label>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <Input
                    className="h-10 min-w-0 rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600 file:mr-3 file:cursor-pointer file:font-semibold file:text-primary"
                    id="order-workbook"
                    type="file"
                    accept=".xlsx"
                    required
                    disabled={busy}
                    aria-describedby="workbook-help workbook-error"
                    onChange={(e) => {
                      const selected = e.target.files?.[0];
                      setPublish(false);
                      setPublishToken('');
                      setRows([]);
                      setToken('');
                      setError('');
                      setFile(undefined);
                      if (!selected) return;
                      if (!/\.xlsx$/i.test(selected.name) || selected.size > 1048576) {
                        setError('Choose an .xlsx file of at most 1 MiB.');
                        return;
                      }
                      setFile(selected);
                    }}
                  />
                  <Button
                    className="h-10 shrink-0 rounded-lg text-sm"
                    disabled={!file || busy}
                    onClick={() => run('preview')}
                  >
                    {loading === 'preview' ? (
                      <>
                        <LoaderCircle aria-hidden className="size-4 animate-spin" /> Checking
                        workbook…
                      </>
                    ) : (
                      'Preview work orders'
                    )}
                  </Button>
                </div>
              </div>
            </>
          )}
          {pending && (
            <p role="status">
              Confirmation pending. Check the result or retry the same confirmation. Starting a new
              import could create duplicates.
            </p>
          )}
          <p id="workbook-error" role="alert" className="text-sm text-red-700 empty:hidden">
            {error}
          </p>
          {!!rows.length && !done && !pending && (
            <fieldset className="space-y-2">
              <legend id="import-action" className="text-sm font-semibold">
                Import action
                <RequiredMark />
              </legend>
              <RadioGroup
                required
                aria-labelledby="import-action"
                disabled={busy}
                value={publish ? 'publish' : 'draft'}
                onValueChange={(value) => setPublish(value === 'publish')}
                className="sm:grid-cols-2"
              >
                {(
                  [
                    ['draft', 'Import as drafts', 'Review and publish later.'],
                    [
                      'publish',
                      'Import and publish',
                      'Eligible workers can claim these orders immediately.',
                    ],
                  ] as const
                ).map(([value, label, help]) => (
                  <label
                    key={value}
                    className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3 text-sm has-[[data-state=checked]]:border-blue-300 has-[[data-state=checked]]:bg-blue-50"
                  >
                    <RadioGroupItem value={value} className="mt-0.5" />
                    <span>
                      <strong className="block font-semibold">{label}</strong>
                      <span className="text-slate-600">{help}</span>
                    </span>
                  </label>
                ))}
              </RadioGroup>
            </fieldset>
          )}
          {(rows.length > 0 || done) && (
            <ImportReport
              zone={zone}
              key={done ? 'results' : 'preview'}
              rows={rows}
              results={results}
            />
          )}
          {rows.some((r) => r.errors.length > 0) && (
            <p className="text-sm text-slate-600">
              Correct the invalid rows in Excel and select the updated workbook.
            </p>
          )}
        </div>
        {(done || pending || rows.length > 0) && (
          <SheetFooter className="flex-row flex-wrap items-center justify-end border-t p-5">
            {done && (
              <Button variant="ghost" onClick={() => change(true)}>
                Import another file
              </Button>
            )}
            {(done || pending) && (
              <Button
                variant={done ? undefined : 'ghost'}
                disabled={busy}
                onClick={() => change(false)}
              >
                {done ? 'Done' : 'Close'}
              </Button>
            )}
            {pending && (
              <>
                <Button disabled={busy} variant="ghost" onClick={() => setClearing(true)}>
                  Clear recovery
                </Button>
                <Button disabled={busy} onClick={() => run('status')}>
                  {loading === 'status' && (
                    <LoaderCircle aria-hidden className="size-4 animate-spin" />
                  )}
                  Check result
                </Button>
              </>
            )}
            {!done && rows.length > 0 && (
              <Button
                className="h-10 rounded-lg text-sm"
                disabled={!selectedToken || busy}
                onClick={() => setAsking(true)}
              >
                {loading === 'commit' ? (
                  <>
                    <LoaderCircle aria-hidden className="size-4 animate-spin" />
                    Importing…
                  </>
                ) : pending ? (
                  'Retry confirmation'
                ) : publish ? (
                  'Import and publish'
                ) : (
                  'Import drafts'
                )}
              </Button>
            )}
          </SheetFooter>
        )}
        <Confirm
          close={() => setClearing(false)}
          value={
            clearing
              ? {
                  label: 'Clear recovery',
                  message:
                    'This removes the saved confirmation from this tab. It cannot cancel an import in progress. Check the work order directory before uploading again.',
                  run: () => {
                    remember('');
                    setToken('');
                    setPublish(false);
                    setPublishToken('');
                    setFile(undefined);
                    setRows([]);
                    setError('');
                  },
                }
              : null
          }
        />
        <Confirm
          close={() => setAsking(false)}
          value={
            asking
              ? {
                  label:
                    (publish ? 'Import and publish ' : 'Import ') +
                    rows.length +
                    (rows.length === 1 ? ' work order' : ' work orders') +
                    (publish ? '' : ' as drafts'),
                  message:
                    (publish
                      ? 'All rows, including filtered rows, will be published immediately.'
                      : 'All rows will be created as drafts, including rows hidden by filters. Workers cannot claim them until published.') +
                    (rows.some((r) => r.warnings.length)
                      ? ' Rows with warnings: ' + rows.filter((r) => r.warnings.length).length + '.'
                      : ''),
                  run: () => run('commit'),
                }
              : null
          }
        />
      </SheetContent>
    </Sheet>
  );
}
