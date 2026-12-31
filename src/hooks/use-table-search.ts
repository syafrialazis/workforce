import { useEffect, useRef } from 'react';

// Cancel queued work and ignore late results when the filters change.
export function useTableSearch() {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const request = useRef(0);
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      request.current++;
    },
    [],
  );
  return (typing: boolean, run: (current: () => boolean) => void) => {
    clearTimeout(timer.current);
    const sequence = ++request.current;
    timer.current = setTimeout(() => run(() => sequence === request.current), typing ? 350 : 0);
  };
}
