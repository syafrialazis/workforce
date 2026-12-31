'use client';
import { useEffect } from 'react';

export function SessionControls({
  remainingMs,
  restricted = false,
}: {
  remainingMs: number;
  restricted?: boolean;
}) {
  useEffect(() => {
    const target = restricted ? '/login?restrictedExpired=1' : '/login?expired=1';
    const deadline = Date.now() + remainingMs;
    const expire = () => {
      if (Date.now() >= deadline) window.location.replace(target);
    };
    const timer = setTimeout(() => window.location.replace(target), remainingMs);
    window.addEventListener('pageshow', expire);
    document.addEventListener('visibilitychange', expire);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', expire);
      document.removeEventListener('visibilitychange', expire);
    };
  }, [remainingMs, restricted]);
  return null;
}
