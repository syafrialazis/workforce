import { useState, useEffect } from 'react';
import { Check, CheckCircle2, Copy, Eye, EyeOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter,
} from '@/components/ui/sheet';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogFooter,
} from '@/components/ui/alert-dialog';
import { UserAvatar } from '@/components/user-avatar';
import { formatDate } from '@/lib/date';
import { roleLabels } from '@/lib/users/validation';
import type { Delivery } from '@/lib/users/mutations';

export type SetupDelivery = Delivery | (Omit<Delivery, 'password'> & { link: string });
export function CredentialDisplay({
  delivery,
  zone,
  title,
  finish,
}: {
  delivery: SetupDelivery;
  zone: string;
  title: string;
  finish: (expired: boolean) => void;
}) {
  const label = 'link' in delivery ? 'activation link' : 'temporary password';
  const value = 'link' in delivery ? delivery.link : delivery.password;
  const [visible, setVisible] = useState(false);
  const [copy, setCopy] = useState<'ready' | 'copied' | 'failed'>('ready');
  const [confirm, setConfirm] = useState(false);
  const [deadline] = useState(() => Date.now() + 300000);

  useEffect(() => {
    const clear = () => finish(true);
    const check = () => {
      if (Date.now() >= deadline) clear();
    };
    const timer = setTimeout(clear, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', check);
    window.addEventListener('pagehide', clear);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('pagehide', clear);
    };
  }, [deadline, finish]);
  function close() {
    if (copy === 'copied') finish(false);
    else setConfirm(true);
  }
  async function copyCredential() {
    if (Date.now() >= deadline) {
      finish(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  }
  const Visibility = visible ? EyeOff : Eye;
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="flex items-center gap-2 text-xl">
            <CheckCircle2 className="text-emerald-600" aria-hidden />
            {title}
          </SheetTitle>
          <SheetDescription>
            Securely share the {label} with the intended recipient.
          </SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          <div className="flex items-center gap-3">
            <UserAvatar name={delivery.name} />
            <div className="min-w-0 break-words">
              <p className="font-semibold">{delivery.name}</p>
              <p className="text-sm text-slate-600">{delivery.email}</p>
              <p className="text-sm text-primary">{roleLabels[delivery.role]}</p>
            </div>
          </div>
          <div>
            <label htmlFor="temporary" className="text-sm font-semibold">
              {'link' in delivery ? 'Activation link' : 'Temporary password'}
            </label>
            <div className="my-3 flex items-center rounded-lg border bg-slate-50 px-2 py-1">
              <input
                id="temporary"
                readOnly
                autoComplete="off"
                type={visible ? 'text' : 'password'}
                value={value}
                onFocus={(e) => e.target.select()}
                className="min-w-0 flex-1 px-1 font-mono text-sm"
              />
              <Button
                variant="ghost"
                size="icon"
                className="shrink-0"
                aria-label={(visible ? 'Hide ' : 'Reveal ') + label}
                onClick={() => {
                  if (Date.now() >= deadline) finish(true);
                  else setVisible(!visible);
                }}
              >
                <Visibility className="size-5" />
              </Button>
            </div>
            <Button className="w-full" onClick={copyCredential}>
              {copy === 'copied' ? <Check className="size-4" /> : <Copy className="size-4" />}
              <span aria-live="polite">{copy === 'copied' ? 'Copied' : 'Copy ' + label}</span>
            </Button>
            {copy === 'failed' && (
              <p role="alert" className="mt-2 text-sm text-amber-900">
                Automatic copying is unavailable. Reveal and select the {label} to copy it manually.
              </p>
            )}
          </div>
          <p className="text-sm text-slate-600">
            <strong>Expires</strong>
            <br />
            {formatDate(delivery.expires, zone)} · {zone}
          </p>
          <p className="rounded-lg bg-amber-50 p-4 text-sm text-amber-950">
            This {label} is displayed for five minutes only and cannot be retrieved once this window
            is closed. Clear your clipboard history after sharing it securely.
          </p>
        </div>
        <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
          <Button onClick={close}>Done</Button>
        </SheetFooter>
        <AlertDialog open={confirm} onOpenChange={setConfirm}>
          <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
            <AlertDialogHeader>
              <AlertDialogTitle>Close without copying?</AlertDialogTitle>
              <AlertDialogDescription>
                The {label} cannot be retrieved after closing. If you have not recorded it securely,
                you will need to issue a replacement.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel asChild>
                <Button variant="ghost">Return to credentials</Button>
              </AlertDialogCancel>
              <Button className="bg-red-700 hover:bg-red-800" onClick={() => finish(false)}>
                Close anyway
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </SheetContent>
    </Sheet>
  );
}
