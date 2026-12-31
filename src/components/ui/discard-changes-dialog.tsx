'use client';

import { useRef } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';

export function DiscardChangesDialog({
  open,
  description,
  onCancel,
  onDiscard,
}: {
  open: boolean;
  description: string;
  onCancel: () => void;
  onDiscard: () => void;
}) {
  // Close requests can come from Escape or outside the sheet, without a dialog trigger.
  const returnFocus = useRef<HTMLElement | null>(null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <AlertDialogContent
        className="max-h-[90dvh] overflow-y-auto"
        onOpenAutoFocus={() => {
          returnFocus.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus({ preventScroll: true });
        }}
      >
        <AlertDialogHeader className="place-items-start text-left">
          <AlertDialogTitle>Discard changes?</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-row flex-wrap justify-end">
          <AlertDialogCancel asChild>
            <Button type="button" variant="ghost">
              Keep editing
            </Button>
          </AlertDialogCancel>
          <Button type="button" className="bg-red-700 hover:bg-red-800" onClick={onDiscard}>
            Discard changes
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
