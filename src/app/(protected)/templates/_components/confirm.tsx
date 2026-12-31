import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
export type Confirmation = {
  label: string;
  message: React.ReactNode;
  run: () => void;
  destructive?: boolean;
};
export function Confirm({ value, close }: { value: Confirmation | null; close: () => void }) {
  if (!value) return null;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <AlertDialogContent className="max-h-[90dvh] overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{value.label}?</AlertDialogTitle>
          <AlertDialogDescription className="wrap-anywhere">{value.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel asChild>
            <Button variant="ghost">Cancel</Button>
          </AlertDialogCancel>
          <Button
            className={value.destructive ? 'bg-red-700 hover:bg-red-800' : ''}
            onClick={() => {
              close();
              value.run();
            }}
          >
            {value.label}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
