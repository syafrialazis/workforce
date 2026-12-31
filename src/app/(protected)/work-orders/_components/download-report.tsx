'use client';
import { useEffect, useRef, useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

export function DownloadReport({ id, reference }: { id: string; reference: string }) {
  const current = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  useEffect(() => () => current.current?.abort(), []);
  async function download() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    setPending(true);
    try {
      const response = await fetch('/api/work-orders/' + id + '/report', {
        method: 'POST',
        signal: controller.signal,
      });
      if (!response.ok) {
        const result = await response.json();
        toast.error(typeof result.error === 'string' ? result.error : 'PDF download failed.');
        return;
      }
      if (response.headers.get('content-type') !== 'application/pdf') throw Error();
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      link.download = reference + '.pdf';
      link.href = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      link.click();
      if (Number(response.headers.get('X-Preview-Warnings')))
        toast.warning('Some image previews are unavailable. All original files are attached.');
    } catch {
      if (!controller.signal.aborted)
        toast.error('PDF download failed. Check your connection and try again.');
    } finally {
      current.current = null;
      setPending(false);
    }
  }
  return (
    <Button disabled={pending} onClick={download}>
      {pending ? (
        <>
          <LoaderCircle aria-hidden className="size-4 animate-spin" />
          Generating PDF…
        </>
      ) : (
        <>
          <Download aria-hidden className="size-4" />
          Download PDF
        </>
      )}
    </Button>
  );
}
