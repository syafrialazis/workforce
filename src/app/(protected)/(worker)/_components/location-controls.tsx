import { useEffect, useRef, useState } from 'react';
import { LocateFixed } from 'lucide-react';
import type { z } from 'zod';
import type { availableWorkSchema } from '@/lib/work-orders/validation';
import { Button } from '@/components/ui/button';
import { Choice } from '@/components/ui/table-controls';

export type Proximity = NonNullable<z.infer<typeof availableWorkSchema>['proximity']>;

export function LocationControls({
  value,
  change,
}: {
  value?: Proximity;
  change: (next?: Proximity) => void;
}) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [accuracy, setAccuracy] = useState<number>();
  // Permission prompts can outlast filter changes or navigation.
  const latest = useRef<{ change: typeof change; value?: Proximity } | null>(null);
  useEffect(() => {
    latest.current = { change, value };
    return () => {
      latest.current = null;
    };
  }, [change, value]);

  function locate() {
    function fail(reason: string) {
      if (!latest.current) return;
      setPending(false);
      setMessage(reason);
      setAccuracy(undefined);
      if (latest.current.value) latest.current.change(undefined);
    }
    if (!window.isSecureContext) return fail('Location requires a secure connection.');
    if (!navigator.geolocation) return fail('Location is unavailable in this browser.');
    setPending(true);
    setMessage('');
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (!latest.current) return;
          const { latitude, longitude, accuracy } = coords;
          if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude) ||
            Math.abs(latitude) > 90 ||
            Math.abs(longitude) > 180 ||
            !Number.isFinite(accuracy) ||
            accuracy < 0
          )
            return fail('Unable to determine your location. Try again.');
          setPending(false);
          setAccuracy(Math.ceil(accuracy));
          const current = latest.current.value;
          latest.current.change({
            latitude,
            longitude,
            radius: current?.radius ?? 0,
            nearest: current?.nearest ?? true,
          });
        },
        (error) =>
          fail(
            error.code === 1
              ? 'Location access denied. Enable access in your browser to use distance filters.'
              : error.code === 3
                ? 'Location request timed out. Try again.'
                : 'Location unavailable. Try again.',
          ),
        { timeout: 10000, maximumAge: 0 },
      );
    } catch {
      fail('Location unavailable. Check your browser settings.');
    }
  }
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 pb-4">
      <Button
        variant="ghost"
        className="h-10 rounded-lg bg-blue-50 px-3 text-sm text-primary"
        disabled={pending}
        onClick={locate}
      >
        <LocateFixed aria-hidden className="size-4" />
        {pending ? 'Finding location…' : value ? 'Update location' : 'Use my location'}
      </Button>
      {value && (
        <>
          <Choice
            label="Filter by distance"
            value={String(value.radius)}
            options={{
              0: 'Any distance',
              1: 'Within 1 km',
              5: 'Within 5 km',
              10: 'Within 10 km',
              25: 'Within 25 km',
              50: 'Within 50 km',
              unknown: 'Distance unavailable',
            }}
            change={(radius) =>
              change({
                ...value,
                radius: radius === 'unknown' ? 'unknown' : (Number(radius) as Proximity['radius']),
              })
            }
          />
          <button
            className="cursor-pointer px-2 py-2 font-medium text-primary hover:underline"
            onClick={() => {
              setMessage('');
              setAccuracy(undefined);
              change(undefined);
            }}
            disabled={pending}
          >
            Clear location
          </button>
        </>
      )}
      <p role="status" className="text-xs text-slate-600">
        {message ||
          (value && accuracy !== undefined ? (
            <>
              Approximate straight-line distance · Location accuracy ±{accuracy} m
              {typeof value.radius === 'number' &&
                value.radius > 0 &&
                accuracy > value.radius * 1000 && (
                  <span className="block font-medium text-amber-800">
                    Location uncertainty exceeds the selected radius.
                  </span>
                )}
            </>
          ) : (
            'Optional. Your location is sent to this application to calculate distances and is not saved.'
          ))}
      </p>
    </div>
  );
}
