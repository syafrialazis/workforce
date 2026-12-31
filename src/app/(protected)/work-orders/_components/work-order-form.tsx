import type { MapConfig } from '@/lib/maps/config';
import { CoordinateMap } from '@/components/maps/coordinate-map';
import { useState } from 'react';
import type { z } from 'zod';
import type { workOrderContent } from '@/lib/work-orders/validation';
import { formatDate } from '@/lib/date';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label, RequiredMark } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import { PreviewButton } from '../../templates/_components/template-preview';
import { Confirm, type Confirmation } from '../../templates/_components/confirm';
import type { fetchDraftOptions } from '../actions';
import { priorities } from './work-order-display';

type DraftOptions = NonNullable<Awaited<ReturnType<typeof fetchDraftOptions>>>;
export type Options = DraftOptions & {
  scopeEditable?: boolean;
  previous?: DraftOptions['templates'][number];
};
export type Content = Omit<z.infer<typeof workOrderContent>, 'latitude' | 'longitude'> & {
  latitude?: string | number | null;
  longitude?: string | number | null;
};
export type Errors = Partial<Record<keyof Content, string>>;
const fieldStyle = 'aria-invalid:border-red-700 aria-invalid:focus:ring-red-100';
const selectStyle =
  'w-full min-w-0 rounded-xl border-slate-300 px-4 text-base focus-visible:border-primary focus-visible:ring-blue-100 data-[size=default]:h-13 *:data-[slot=select-value]:truncate';

export function WorkOrderForm({
  value,
  options,
  mapConfig,
  zone,
  errors,
  change,
}: {
  value: Content;
  options: Options;
  mapConfig?: MapConfig | null;
  zone: string;
  errors: Errors;
  change: (next: Content) => void;
}) {
  const [question, ask] = useState<Confirmation | null>(null);
  const [editingPoint, setEditingPoint] = useState(false);
  const hasPoint = value.latitude != null && value.longitude != null;
  const { templates, draft } = options;
  const amending = options.scopeEditable !== undefined;
  const locked = options.scopeEditable === false;
  const saved = options.previous ?? draft?.templateVersion;
  const selected =
    templates.find((t) => t.id === value.templateVersionId) ??
    (saved?.id === value.templateVersionId ? saved : null);
  const latest = templates.find((t) => t.templateId === value.templateId);
  const outdated = selected && selected.id !== latest?.id;
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date());
  function choose(id: string) {
    const next = templates.find((t) => t.id === id);
    if (!next || next.id === selected?.id) return;
    const selectVersion = () =>
      change({ ...value, templateId: next.templateId, templateVersionId: next.id });
    if (saved?.id === selected?.id && selected) {
      ask({
        label: 'Change work order template',
        message: `Replace “${selected.name}” v${selected.version} with “${next.name}” v${next.version}? The change will take effect when you save or publish the work order.`,
        run: selectVersion,
      });
    } else selectVersion();
  }
  function control(key: keyof Content) {
    return {
      id: 'work-order-' + key,
      'aria-invalid': !!errors[key],
      'aria-describedby': errors[key] ? 'error-' + key : undefined,
    };
  }
  function feedback(key: keyof Content) {
    return (
      errors[key] && (
        <p id={'error-' + key} role="alert" className="mt-1 text-sm text-red-700">
          {errors[key]}
        </p>
      )
    );
  }
  return (
    <>
      <section className="space-y-5">
        {amending && (
          <p className="rounded-lg bg-blue-50 p-3 text-sm text-slate-700">
            {locked
              ? 'Only priority and due date can be amended after assignment.'
              : 'Amendments are available after the first assignment.'}
          </p>
        )}
        <div>
          <Label htmlFor="work-order-title">
            Title
            {!locked && <RequiredMark />}
          </Label>
          <Input
            {...control('title')}
            required={!locked}
            readOnly={locked}
            className={fieldStyle}
            maxLength={200}
            placeholder="Enter a work order title"
            value={value.title}
            onChange={(e) => change({ ...value, title: e.target.value })}
          />
          {feedback('title')}
        </div>
        <div>
          <Label htmlFor="work-order-priority">
            Priority
            <RequiredMark />
          </Label>
          <Select
            required
            value={value.priority}
            onValueChange={(priority) =>
              change({ ...value, priority: priority as Content['priority'] })
            }
          >
            <SelectTrigger {...control('priority')} className={selectStyle}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(priorities).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {feedback('priority')}
        </div>
        <div>
          <Label htmlFor="work-order-instructions">Instructions</Label>
          <Textarea
            {...control('instructions')}
            readOnly={locked}
            className={fieldStyle}
            maxLength={5000}
            placeholder="Describe the work to be completed"
            value={value.instructions ?? ''}
            onChange={(e) => change({ ...value, instructions: e.target.value || null })}
          />
          {feedback('instructions')}
        </div>
      </section>
      <section className="space-y-5 border-t border-slate-200 pt-5">
        <h3 className="mb-3 text-base font-semibold">General information</h3>
        <div>
          <Label htmlFor="work-order-targetAsset">Target asset</Label>
          <Input
            {...control('targetAsset')}
            readOnly={locked}
            className={fieldStyle}
            maxLength={200}
            value={value.targetAsset ?? ''}
            placeholder="Enter an asset name or identifier"
            onChange={(e) => change({ ...value, targetAsset: e.target.value || null })}
          />
          {feedback('targetAsset')}
        </div>
        <div>
          <Label htmlFor="work-order-location">Location</Label>
          <Input
            {...control('location')}
            readOnly={locked}
            className={fieldStyle}
            maxLength={300}
            value={value.location ?? ''}
            placeholder="Enter the work location"
            onChange={(e) => change({ ...value, location: e.target.value || null })}
          />
          {feedback('location')}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
            {!editingPoint && (
              <>
                {hasPoint && (
                  <p className="w-full text-sm text-slate-600 tabular-nums">
                    {Number(value.latitude).toFixed(6)}, {Number(value.longitude).toFixed(6)}
                  </p>
                )}
                {!locked && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="rounded-sm p-0 text-sm font-medium text-primary hover:bg-transparent hover:underline"
                    onClick={() => setEditingPoint(true)}
                  >
                    {hasPoint ? 'Edit coordinates' : 'Add coordinates'}
                  </Button>
                )}
              </>
            )}
            {!locked && (editingPoint || hasPoint) && (
              <Button
                type="button"
                variant="ghost"
                className="rounded-sm p-0 text-sm font-medium text-primary hover:bg-transparent hover:underline"
                onClick={() => {
                  change({ ...value, latitude: null, longitude: null });
                  setEditingPoint(false);
                }}
              >
                Remove coordinates
              </Button>
            )}
            {editingPoint && (
              <div className="grid w-full gap-3 min-[420px]:grid-cols-2">
                {(['latitude', 'longitude'] as const).map((key) => (
                  <div key={key} className="min-w-0">
                    <Label htmlFor={'work-order-' + key}>
                      {key === 'latitude' ? 'Latitude' : 'Longitude'}
                    </Label>
                    <Input
                      {...control(key)}
                      className={fieldStyle}
                      maxLength={32}
                      placeholder={key === 'latitude' ? '-6.200000' : '106.816666'}
                      value={value[key] ?? ''}
                      onChange={(e) => change({ ...value, [key]: e.target.value })}
                    />
                    {feedback(key)}
                  </div>
                ))}
                {mapConfig && (
                  <div className="col-span-full min-w-0">
                    <CoordinateMap
                      config={mapConfig}
                      latitude={value.latitude}
                      longitude={value.longitude}
                      onSelect={(point) => change({ ...value, ...point })}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        <div>
          <Label htmlFor="work-order-dueDate">Due date</Label>
          <Input
            {...control('dueDate')}
            className={fieldStyle + ' min-w-0'}
            type="date"
            value={value.dueDate ?? ''}
            onChange={(e) => change({ ...value, dueDate: e.target.value || null })}
          />
          {feedback('dueDate')}
          {value.dueDate && value.dueDate < today && (
            <p role="status" className="mt-1 text-sm text-amber-800">
              The selected due date is in the past.
            </p>
          )}
        </div>
      </section>
      <section className="space-y-5 border-t border-slate-200 pt-5">
        <h3 className="mb-3 text-base font-semibold">Work order template</h3>
        <div>
          {!amending && (
            <>
              <Label htmlFor="work-order-templateId">
                Template{templates.length > 0 && <RequiredMark />}
              </Label>
              <Select
                required
                value={value.templateVersionId}
                onValueChange={choose}
                disabled={!templates.length}
              >
                <SelectTrigger {...control('templateId')} className={selectStyle}>
                  <SelectValue placeholder="Select a published template" />
                </SelectTrigger>
                <SelectContent
                  position="popper"
                  className="max-w-[var(--radix-select-trigger-width)]"
                >
                  {outdated && (
                    <SelectItem disabled value={selected.id}>
                      {selected.name} · v{selected.version}
                    </SelectItem>
                  )}
                  {templates.map((t) => (
                    <SelectItem key={t.id} value={t.id} className="whitespace-normal wrap-anywhere">
                      {t.name} · v{t.version}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {feedback('templateId')}
            </>
          )}
          {selected && (
            <div className="mt-2 text-sm wrap-anywhere">
              <p className="font-medium">
                {selected.name} · Version {selected.version}
              </p>
              <p className="mt-1 text-slate-600">
                {outdated ? 'Published ' : 'Latest published version · '}
                {formatDate(selected.publishedAt, zone)} · {zone}
              </p>
              {selected.fieldCount !== null ? (
                <p className="mt-1 text-slate-600">
                  {selected.fieldCount} {selected.fieldCount === 1 ? 'field' : 'fields'} ·{' '}
                  {selected.requiredCount} required ·{' '}
                  <PreviewButton
                    source={{ id: selected.id, version: selected.version }}
                    inline
                    restoreFocus
                  />
                </p>
              ) : (
                <p className="mt-1 text-slate-600">Preview unavailable for this version.</p>
              )}
              {!amending && outdated && (
                <div role="status" className="mt-1">
                  {latest ? (
                    <>
                      <p className="text-amber-800">
                        Version {latest.version} is available. Review and select the latest version
                        before publishing.
                      </p>
                      <div className="flex flex-wrap items-center gap-1">
                        <PreviewButton
                          source={{ id: latest.id, version: latest.version }}
                          restoreFocus
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          className="border border-slate-300"
                          onClick={() => choose(latest.id)}
                        >
                          Use version {latest.version}
                        </Button>
                      </div>
                    </>
                  ) : (
                    <p className="text-amber-800">
                      {!options.previous && draft?.templateActive === false
                        ? 'This template is inactive.'
                        : 'This template has no eligible published version.'}{' '}
                      {options.previous
                        ? 'Select an active template before saving.'
                        : 'You can save other changes. Select an active template before publication.'}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
      <Confirm value={question} close={() => ask(null)} />
    </>
  );
}
