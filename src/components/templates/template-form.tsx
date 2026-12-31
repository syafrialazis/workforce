'use client';
import { useId, type ReactNode } from 'react';
import { Label, RequiredMark } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Field, TemplateDraft } from '@/lib/templates/validation';

import { FileField, type EvidenceControls } from '@/components/templates/file-field';
type Responses = {
  values: Record<string, string | boolean | undefined>;
  errors: Record<string, string>;
} & (
  | { disabled: true; change?: never }
  | {
      disabled: boolean;
      change: (id: string, value: string | boolean | undefined) => void;
    }
);
function Control({
  field,
  index,
  evidence,
  responses,
}: {
  field: Field;
  index: number;
  evidence?: EvidenceControls;
  responses?: Responses;
}) {
  const id = useId();
  const label = field.label || 'Untitled field ' + (index + 1);
  const title = (
    <>
      {label}
      {field.required && !evidence?.readOnly && <RequiredMark />}
    </>
  );
  const value = responses?.values[field.id];
  const text = typeof value === 'string' ? value : '';
  const change = (next: string | boolean | undefined) => responses?.change?.(field.id, next);
  if (evidence?.readOnly && responses && field.type !== 'file') {
    const answer =
      field.type === 'radio' || field.type === 'select'
        ? field.options.find((option) => option.id === value)?.label
        : typeof value === 'boolean'
          ? value
            ? 'Yes'
            : 'No'
          : text;
    return (
      <div>
        <p className="text-sm font-semibold">{label}</p>
        <p className="mt-1 whitespace-pre-wrap text-slate-700">
          {answer || 'No response provided.'}
        </p>
      </div>
    );
  }
  const props = { id, required: field.required, disabled: responses?.disabled };
  const input = responses
    ? {
        value: text,
        onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
          change(e.target.value),
      }
    : {};
  const clear =
    responses && !responses.disabled && !field.required && text ? (
      <button
        type="button"
        className="mt-2 text-sm text-primary underline"
        onClick={() => change(undefined)}
      >
        Clear selection
      </button>
    ) : null;
  switch (field.type) {
    case 'checkbox':
      return (
        <label className="flex cursor-pointer items-start gap-3 text-sm font-semibold">
          <Checkbox
            {...props}
            checked={responses ? value === true : undefined}
            onCheckedChange={(v) => change(v === true)}
          />
          <span>{title}</span>
        </label>
      );
    case 'radio':
      return (
        <div className="text-sm">
          <p className="mb-2 font-semibold" id={id}>
            {title}
          </p>
          <RadioGroup
            disabled={responses?.disabled}
            value={responses ? text : undefined}
            onValueChange={change}
            aria-labelledby={id}
            required={field.required}
            className="gap-2"
          >
            {field.options.map((o, i) => (
              <label key={o.id} className="flex cursor-pointer items-start gap-3">
                <RadioGroupItem value={o.id} className="mt-0.5 shrink-0" />
                {o.label || 'Option ' + (i + 1)}
              </label>
            ))}
            {!field.options.length && <p className="text-slate-500">No options configured</p>}
          </RadioGroup>
          {clear}
        </div>
      );
    case 'select':
      return (
        <div>
          <Label htmlFor={id}>{title}</Label>
          <Select
            required={field.required}
            disabled={responses?.disabled || !field.options.length}
            value={responses ? text : undefined}
            onValueChange={change}
          >
            <SelectTrigger
              id={id}
              className="w-full rounded-xl border-slate-300 px-4 text-base focus-visible:border-primary focus-visible:ring-blue-100 data-[size=default]:h-13"
            >
              <SelectValue
                placeholder={field.options.length ? 'Choose an option' : 'No options configured'}
              />
            </SelectTrigger>
            <SelectContent>
              {field.options.map((o, i) => (
                <SelectItem className="whitespace-normal wrap-anywhere" key={o.id} value={o.id}>
                  {o.label || 'Option ' + (i + 1)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {clear}
        </div>
      );
    case 'file':
      return <FileField field={field} id={id} title={title} evidence={evidence} />;
    case 'input':
    case 'textarea':
      return (
        <div>
          <Label htmlFor={id}>{title}</Label>
          {field.type === 'input' ? (
            <Input {...props} {...input} type="text" />
          ) : (
            <Textarea {...props} {...input} />
          )}
        </div>
      );
  }
}

export function ReviewerComment({ comment }: { comment: string | undefined }) {
  return comment ? (
    <div className="rounded-lg bg-blue-50 p-3 text-sm">
      <p className="font-semibold text-primary">Reviewer comment</p>
      <p className="mt-1 whitespace-pre-wrap">{comment}</p>
    </div>
  ) : null;
}

export function TemplateForm({
  definition,
  evidence,
  responses,
  afterField,
}: {
  definition: TemplateDraft['definition'];
  afterField?: (field: Field) => ReactNode;
  evidence?: EvidenceControls;
  responses?: Responses;
}) {
  return (
    <div
      className={
        afterField
          ? '@container space-y-5 text-base wrap-anywhere'
          : 'space-y-5 text-base wrap-anywhere'
      }
    >
      {definition.fields.map((field, index) => {
        const control = (
          <>
            <Control field={field} index={index} evidence={evidence} responses={responses} />
            {responses?.errors[field.id] && (
              <p role="alert" className="mt-1 text-sm text-red-700">
                {responses.errors[field.id]}
              </p>
            )}
          </>
        );
        return (
          <div
            key={field.id}
            data-field={field.id}
            className={
              afterField
                ? 'grid grid-cols-1 items-start gap-x-6 gap-y-3 @min-[768px]:grid-cols-2'
                : undefined
            }
          >
            {afterField ? <div className="min-w-0">{control}</div> : control}
            {afterField?.(field)}
          </div>
        );
      })}
    </div>
  );
}
