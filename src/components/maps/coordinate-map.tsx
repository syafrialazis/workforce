'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { latitude, longitude, type Coordinates } from '@/lib/geo/coordinates';
import type { Map as MapLibreMap } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapConfig } from '@/lib/maps/config';
import { Button } from '@/components/ui/button';

type Selection = (point: Coordinates) => void;

export function CoordinateMap(props: {
  config: MapConfig;
  latitude?: number | string | null;
  longitude?: number | string | null;
  onSelect?: Selection;
}) {
  const [open, toggle] = useState(false);
  const { config, onSelect } = props;
  const lat = latitude.safeParse(props.latitude).data;
  const lng = longitude.safeParse(props.longitude).data;
  const outside =
    lat != null &&
    lng != null &&
    (lat < config.MAP_BOUNDS_SOUTH ||
      lat > config.MAP_BOUNDS_NORTH ||
      lng < config.MAP_BOUNDS_WEST ||
      lng > config.MAP_BOUNDS_EAST);
  if (outside)
    return (
      <p role="status" className="text-sm text-slate-600">
        Outside the installed map area. {onSelect && 'You can still save these coordinates.'}
      </p>
    );
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        aria-expanded={open}
        className="rounded-sm p-0 text-sm font-medium text-primary hover:bg-transparent hover:underline"
        onClick={() => toggle(!open)}
      >
        {open ? 'Hide map' : onSelect ? 'Select on map' : 'View map'}
      </Button>
      {open && (
        <div className="mt-2">
          <MapCanvas config={config} lat={lat ?? null} lng={lng ?? null} onSelect={onSelect} />
        </div>
      )}
    </>
  );
}

function MapCanvas({
  config,
  lat,
  lng,
  onSelect,
}: {
  config: MapConfig;
  lat: number | null;
  lng: number | null;
  onSelect?: Selection;
}) {
  const container = useRef<HTMLDivElement>(null);
  const sync = useRef<((lat: number | null, lng: number | null) => void) | null>(null);
  const editable = !!onSelect;
  const select = useEffectEvent((point: { lat: number; lng: number }) => {
    const latitudeValue = latitude.safeParse(point.lat).data;
    const longitudeValue = longitude.safeParse(point.lng).data;
    if (latitudeValue != null && longitudeValue != null) {
      onSelect?.({ latitude: latitudeValue, longitude: longitudeValue });
    }
  });

  const [attempt, retry] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  useEffect(() => {
    if (status === 'ready') sync.current?.(lat, lng);
  }, [lat, lng, status]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    const controller = new AbortController();
    const { signal } = controller;
    let map: MapLibreMap | undefined;
    let observer: ResizeObserver | undefined;
    const timeout = window.setTimeout(fail, 30000);
    function dispose() {
      clearTimeout(timeout);
      controller.abort();
      observer?.disconnect();
      sync.current = null;
      map?.remove();
      map = undefined;
    }
    function fail() {
      if (signal.aborted) return;
      setStatus('failed');
      dispose();
    }
    async function init(c: MapConfig, el: HTMLDivElement) {
      const { loadStyle, createMap, Marker } = await import('@/lib/maps/pmtiles');
      const style = await loadStyle(c, signal);
      if (signal.aborted) return;
      map = createMap(el, c, style);
      const instance = map;
      const marker = new Marker({ color: '#1164df', draggable: editable });
      if (editable) {
        instance.on('click', (event) => select(event.lngLat));
        marker.on('dragend', () => select(marker.getLngLat()));
      }
      signal.addEventListener('abort', () => marker.remove());
      let first = true;
      sync.current = (y, x) => {
        if (y === null || x === null) {
          marker.remove();
          return;
        }
        marker.setLngLat([x, y]).addTo(instance);
        if (first || !instance.getBounds().contains([x, y])) instance.setCenter([x, y]);
        first = false;
      };
      map.on('error', () => queueMicrotask(fail));
      map.on('webglcontextlost', () => queueMicrotask(fail));
      map.once('load', () => {
        clearTimeout(timeout);
        if (!signal.aborted) setStatus('ready');
      });
      observer = new ResizeObserver(() => map?.resize());
      observer.observe(el);
    }
    init(config, element).catch(fail);
    return dispose;
  }, [config, attempt, editable]);
  return (
    <>
      <div className="relative h-64 overflow-hidden rounded-xl border border-slate-300 bg-white">
        <div ref={container} className="h-full w-full" />
        {status !== 'ready' && (
          <div
            role="status"
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-white p-4 text-center text-sm text-slate-600"
          >
            {status === 'loading' ? (
              'Loading map…'
            ) : (
              <>
                Map unavailable. {editable && 'You can still enter coordinates manually.'}
                <Button
                  type="button"
                  variant="ghost"
                  className="rounded-sm p-0 text-sm font-medium text-primary hover:bg-transparent hover:underline"
                  onClick={() => {
                    setStatus('loading');
                    retry(attempt + 1);
                  }}
                >
                  Retry map
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {editable && status === 'ready' && (
        <p className="mt-2 text-sm text-slate-600">
          Tap the map or drag the pin to adjust the location.
        </p>
      )}
    </>
  );
}
