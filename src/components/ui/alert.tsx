import type { ReactNode } from 'react';
export function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" data-slot="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
      {children}
    </p>
  );
}
