import type { ComponentProps } from 'react';
export function Label(props: ComponentProps<'label'>) {
  return <label data-slot="label" className="mb-2 block text-sm font-semibold" {...props} />;
}

export function RequiredMark() {
  return (
    <span aria-hidden className="text-red-700">
      {' '}
      *
    </span>
  );
}
