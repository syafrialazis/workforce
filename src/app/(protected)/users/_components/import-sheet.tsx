'use client';
import { useState } from 'react';
import { Download, FileSpreadsheet, LoaderCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label, RequiredMark } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetTrigger,
  SheetContent,
  SheetHeader,
  SheetFooter,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import type { ImportRow } from '@/lib/users/import/workbook';
import type { ReportRow } from '@/lib/users/import/report';
import { ImportReport, ImportTable } from './import-report';
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';

type Props = { zone: string; domain: string; emailReady: boolean; refresh: () => void };
export function ImportSheet(props: Props) {
  return (
    <Sheet>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          className="h-10 rounded-lg border border-blue-200 px-4 text-sm text-primary"
        >
          <FileSpreadsheet className="size-4" aria-hidden />
          Import users
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full gap-0 sm:max-w-4xl">
        <ImportWorkflow {...props} />
      </SheetContent>
    </Sheet>
  );
}

function ImportWorkflow(props: Props) {
  const [results, setResults] = useState<ReportRow[]>();
  if (results)
    return <ImportReport zone={props.zone} rows={results} restart={() => setResults(undefined)} />;
  return (
    <>
      <SheetHeader className="border-b p-6">
        <SheetTitle className="text-xl">Import users</SheetTitle>
        <SheetDescription>Import users from a workbook.</SheetDescription>
      </SheetHeader>
      <WorkbookPreview {...props} complete={setResults} />
    </>
  );
}

function WorkbookPreview({
  zone,
  domain,
  emailReady,
  refresh,
  complete,
}: Props & { complete: (rows: ReportRow[]) => void }) {
  const [file, setFile] = useState<File>();
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [digest, setDigest] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const ready = rows.filter((row) => !row.issues.length);
  const admins = ready.filter((row) => row.role === 'ADMIN').length;
  async function preview() {
    if (!file || busy) return;
    setError('');
    setRows([]);
    setDigest('');
    if (!/\.xlsx$/i.test(file.name)) return setError('Choose an .xlsx file.');
    if (file.size > 1024 * 1024) return setError('Use a workbook of at most 1 MB.');
    setBusy(true);
    try {
      const response = await fetch('/api/users/import/preview', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        },
        body: file,
        redirect: 'error',
      });
      const data = await response.json();
      if (response.ok) {
        setRows(data.rows);
        setDigest(response.headers.get('X-Workbook-Digest') ?? '');
      } else setError(data.error);
    } catch {
      setError('Could not load the preview. Please try again later.');
    } finally {
      setBusy(false);
    }
  }
  async function commit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (importing || !file || !digest) return;
    const form = event.currentTarget;
    const body = new FormData();
    body.append('file', file, 'users.xlsx');
    body.append(
      'confirmation',
      JSON.stringify({
        digest,
        selected: ready.map((row) => row.rowNumber),
        password: new FormData(form).get('password'),
      }),
    );
    form.reset();
    setError('');
    setImporting(true);
    try {
      const response = await fetch('/api/users/import/commit', {
        method: 'POST',
        body,
        redirect: 'error',
      });
      const data = await response.json();
      if (response.ok) {
        complete(data.rows);
        refresh();
      } else if (response.status === 403) {
        setError(data.error);
      } else {
        setConfirming(false);
        setDigest('');
        setError(data.error);
        if (response.status >= 500) refresh();
      }
    } catch {
      setDigest('');
      setConfirming(false);
      setError('Import status unknown. Review the directory and preview again before retrying.');
      refresh();
    } finally {
      setImporting(false);
    }
  }
  return (
    <>
      <div className="min-w-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
        <div className="rounded-xl border border-blue-100 bg-blue-50 p-4 text-sm">
          <a
            href="/api/users/import/template"
            download
            className="inline-flex items-center gap-2 font-semibold text-primary hover:underline"
          >
            <Download aria-hidden className="size-4" />
            Download template
          </a>
          <p id="workbook-help" className="mt-1 text-slate-700">
            Up to 100 users per import · Max. file size: 1 MB.
            {domain && ' Emails must end in ' + domain + '.'}
          </p>
        </div>
        <div>
          <Label htmlFor="user-workbook">
            Workbook
            <RequiredMark />
          </Label>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Input
              type="file"
              required
              accept=".xlsx"
              id="user-workbook"
              aria-describedby="workbook-help"
              disabled={busy}
              className="h-10 min-w-0 rounded-lg px-3 py-2 text-sm disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600 file:mr-3 file:cursor-pointer file:font-semibold file:text-primary"
              onChange={(event) => {
                setRows([]);
                setDigest('');
                setError('');
                setFile(event.target.files?.[0]);
              }}
            />
            <Button
              disabled={!file || busy}
              onClick={preview}
              className="h-10 shrink-0 rounded-lg text-sm"
            >
              {busy ? (
                <>
                  <LoaderCircle aria-hidden className="size-4 animate-spin" />
                  Checking excel file…
                </>
              ) : (
                'Preview users'
              )}
            </Button>
          </div>
          {!confirming && error && (
            <p role="alert" className="mt-1 text-sm text-red-700">
              {error.replaceAll('MiB', 'MB')}
            </p>
          )}
        </div>
        <div role="status" className="text-sm font-medium">
          {busy
            ? 'Checking rows…'
            : rows.length > 0 && (
                <>
                  {rows.length} {rows.length === 1 ? 'record' : 'records'} ·{' '}
                  <span className="text-emerald-800">{ready.length} ready</span> ·{' '}
                  <span className="text-red-800">{rows.length - ready.length} invalid</span> ·{' '}
                  <span className="text-primary">{admins} Administrator(s)</span>
                </>
              )}
        </div>
        {rows.length > 0 && <ImportTable zone={zone} rows={rows} preview />}
      </div>
      {ready.length > 0 &&
        digest &&
        (emailReady ? (
          <AlertDialog
            open={confirming}
            onOpenChange={(open) => {
              if (!importing) {
                setConfirming(open);
                setError('');
              }
            }}
          >
            <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
              <AlertDialogTrigger asChild>
                <Button className="h-10 rounded-lg text-sm">
                  Import {ready.length} {ready.length === 1 ? 'user' : 'users'}
                </Button>
              </AlertDialogTrigger>
            </SheetFooter>
            <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
              <AlertDialogHeader>
                <AlertDialogTitle>Confirm Import</AlertDialogTitle>
                <AlertDialogDescription>
                  You are about to import {ready.length} user accounts.{' '}
                  <strong>{admins} account will have administrator access.</strong>. Rows with
                  validation errors will be skipped. <br />
                  <strong className="text-red-700">
                    Keep this window open until the import is complete.
                  </strong>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <form onSubmit={commit} className="space-y-4">
                <div>
                  <Label htmlFor="import-password">
                    Confirm your password
                    <RequiredMark />
                  </Label>
                  <Input
                    id="import-password"
                    className="disabled:cursor-not-allowed disabled:bg-slate-100"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    maxLength={256}
                    disabled={importing}
                  />
                  {error && (
                    <p role="alert" className="mt-1 text-sm text-red-700">
                      {error.replaceAll('MiB', 'MB')}
                    </p>
                  )}
                </div>
                <AlertDialogFooter>
                  <AlertDialogCancel asChild>
                    <Button type="button" variant="ghost" disabled={importing}>
                      Cancel
                    </Button>
                  </AlertDialogCancel>
                  <Button type="submit" disabled={importing}>
                    {importing ? 'Importing…' : 'Import and send invitations'}
                  </Button>
                </AlertDialogFooter>
              </form>
            </AlertDialogContent>
          </AlertDialog>
        ) : (
          <p role="alert" className="border-t p-5 text-sm text-amber-800">
            Configure activation email before importing users.
          </p>
        ))}
    </>
  );
}
