import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label, RequiredMark } from '@/components/ui/label';

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogCancel,
  AlertDialogFooter,
} from '@/components/ui/alert-dialog';

export function AccountConfirmation({
  title,
  description,
  label,
  account,
  children,
  destructive,
  privileged,
  blocked,
  pending,
  error,
  cancel,
  submit,
}: {
  title: string;
  description: string;
  label: string;
  account: { name: string; email: string };
  children?: React.ReactNode;
  destructive?: boolean;
  privileged: boolean;
  blocked?: boolean;
  pending: boolean;
  error: string;
  cancel: () => void;
  submit: (password?: string) => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) cancel();
      }}
    >
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">
            <strong className="mb-2 block text-slate-900">
              {account.name} · {account.email}
            </strong>
            {description}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <form
          method="post"
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (blocked || pending) return;
            const form = event.currentTarget;
            const verification = form.elements.namedItem('verification');
            const password =
              verification instanceof HTMLInputElement ? verification.value : undefined;
            // Resetting the whole form also restores the initial setup method.
            if (verification instanceof HTMLInputElement) verification.value = '';
            void submit(password);
          }}
        >
          {children}{' '}
          {privileged && !blocked && (
            <div>
              <Label htmlFor="verification">
                Confirm your password
                <RequiredMark />
              </Label>
              <Input
                id="verification"
                className="disabled:cursor-not-allowed disabled:bg-slate-100"
                type="password"
                autoComplete="current-password"
                name="verification"
                maxLength={256}
                required
                disabled={pending}
              />
            </div>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel asChild>
              <Button type="button" disabled={pending} variant="ghost">
                Cancel
              </Button>
            </AlertDialogCancel>
            <Button
              className={destructive ? 'bg-red-700 hover:bg-red-800' : undefined}
              type="submit"
              disabled={pending || blocked}
            >
              {pending ? 'Processing…' : label}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
