import { useState } from 'react';
import { ArrowDown, ArrowUp, Trash2, Plus, ListPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label, RequiredMark } from '@/components/ui/label';
import { Input } from '@/components/ui/input';

import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from '@/components/ui/table';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetTitle,
  SheetFooter,
  SheetHeader,
  SheetDescription,
} from '@/components/ui/sheet';
import { changeFieldType, moveItem, newField, newOption, removeItem } from '@/lib/templates/fields';
import { allowsPhotos, fileTypes, type Field } from '@/lib/templates/validation';
import type { Confirmation } from './confirm';

const labels = {
  input: 'Input',
  radio: 'Radio',
  checkbox: 'Checkbox',
  textarea: 'Textarea',
  select: 'Select',
  file: 'File Upload',
} satisfies Record<Field['type'], string>;

function Ordering({
  name,
  index,
  length,
  move,
  remove,
}: {
  name: string;
  index: number;
  length: number;
  move: (direction: -1 | 1) => void;
  remove: () => void;
}) {
  return (
    <div className="flex items-center">
      <Button
        variant="ghost"
        size="icon"
        aria-label={'Move ' + name + ' up'}
        disabled={!index}
        onClick={() => move(-1)}
      >
        <ArrowUp size={16} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={'Move ' + name + ' down'}
        disabled={index === length - 1}
        onClick={() => move(1)}
      >
        <ArrowDown size={16} />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={'Delete ' + name}
        className="text-red-700 hover:bg-red-50 hover:text-red-800"
        onClick={remove}
      >
        <Trash2 size={16} />
      </Button>
    </div>
  );
}

function Settings({
  field,
  apply,
  close,
}: {
  field: Field;
  apply: (next: Field) => void;
  close: () => void;
}) {
  const [item, set] = useState(field);
  const [size, setSize] = useState(item.type === 'file' ? String(item.maxSizeBytes / 1048576) : '');
  const bytes = Math.round(Number(size) * 1048576);
  const invalidSize = !Number.isInteger(bytes) || bytes < 1 || bytes > 10485760;
  const invalid = item.type === 'file' && (!item.allowedTypes.length || invalidSize);
  const canCapture = item.type === 'file' && allowsPhotos(item.allowedTypes);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent className="w-full gap-0 sm:max-w-[480px]">
        <SheetHeader className="border-b p-6">
          <SheetTitle className="pr-5 text-xl wrap-anywhere">
            {item.label || labels[item.type]}
          </SheetTitle>
          <SheetDescription>
            {item.type === 'file'
              ? 'Set the file requirements and camera access for this field.'
              : 'Configure the choices for this field.'}
          </SheetDescription>
        </SheetHeader>
        <div className="min-w-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {'options' in item && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-40 flex-1 space-y-1">
                  <h3 className="text-sm font-semibold">Available options</h3>
                  <p className="text-sm text-slate-500">
                    Before publishing, add at least two options and label each one.
                  </p>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  disabled={item.options.length >= 50}
                  className="h-10 shrink-0 rounded-lg px-3 text-sm text-primary"
                  onClick={() =>
                    set({
                      ...item,
                      options: [...item.options, newOption()],
                    })
                  }
                >
                  <Plus size={16} />
                  Add option
                </Button>
              </div>

              {item.options.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/20 px-4 py-8 text-center">
                  <ListPlus size={28} className="mb-1 text-muted-foreground" />

                  <p className="text-sm font-medium">No options available</p>

                  <p className="max-w-xs text-xs text-muted-foreground">
                    Add an option to define the available responses for this field.
                  </p>
                </div>
              ) : (
                <div className="space-y-2">
                  {item.options.map((option, index) => (
                    <div className="flex items-center gap-2" key={option.id}>
                      <span className="w-5 shrink-0 text-center text-xs tabular-nums text-muted-foreground">
                        {index + 1}.
                      </span>

                      <Input
                        aria-label={`Option ${index + 1}`}
                        placeholder={`Option ${index + 1}`}
                        maxLength={120}
                        className="h-10 min-w-0 flex-1 rounded-lg md:text-sm"
                        value={option.label}
                        onChange={(e) =>
                          set({
                            ...item,
                            options: item.options.map((o) =>
                              o.id === option.id ? { ...o, label: e.target.value } : o,
                            ),
                          })
                        }
                      />

                      <Ordering
                        name={`option ${index + 1}`}
                        index={index}
                        length={item.options.length}
                        move={(direction) =>
                          set({
                            ...item,
                            options: [...moveItem(item.options, option.id, direction)],
                          })
                        }
                        remove={() =>
                          set({
                            ...item,
                            options: removeItem(item.options, option.id),
                          })
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
          {item.type === 'file' && (
            <>
              <fieldset>
                <legend className="mb-2 text-sm font-semibold">
                  Allowed file types
                  <RequiredMark />
                  <span className="sr-only"> Select at least one.</span>
                </legend>

                <div className="space-y-3">
                  {fileTypes.map((type) => (
                    <label className="flex cursor-pointer items-center gap-3 text-sm" key={type}>
                      <Checkbox
                        checked={item.allowedTypes.includes(type)}
                        onCheckedChange={(checked) => {
                          const allowedTypes =
                            checked === true
                              ? [...item.allowedTypes, type]
                              : item.allowedTypes.filter((t) => t !== type);
                          set({
                            ...item,
                            allowedTypes,
                            allowCameraCapture:
                              allowsPhotos(allowedTypes) && !!item.allowCameraCapture,
                          });
                        }}
                      />
                      {type.toUpperCase()}
                    </label>
                  ))}
                </div>
                {item.allowedTypes.includes('heic') && (
                  <p className="mt-2 text-sm text-slate-500">
                    Some browsers cannot display HEIC images.
                  </p>
                )}
                {!item.allowedTypes.length && (
                  <p role="alert" className="mt-2 text-sm text-red-700">
                    Select at least one file type.
                  </p>
                )}
              </fieldset>
              <div>
                <Label htmlFor="maximum-size">
                  Maximum size (MB)
                  <RequiredMark />
                </Label>
                <Input
                  id="maximum-size"
                  required
                  aria-invalid={invalidSize}
                  aria-describedby={invalidSize ? 'file-settings-error' : undefined}
                  className="aria-invalid:border-red-700 aria-invalid:focus:ring-red-100"
                  type="number"
                  min="0"
                  max="10"
                  step="any"
                  value={size}
                  onChange={(e) => setSize(e.target.value)}
                />
                {invalidSize && (
                  <p id="file-settings-error" role="alert" className="mt-1 text-sm text-red-700">
                    Enter a file size between 1 byte and 10 MB.
                  </p>
                )}
              </div>
              <fieldset>
                <legend id="camera-label" className="mb-2 text-sm font-semibold">
                  Allow camera capture
                </legend>
                <label className="flex cursor-pointer items-start gap-3 text-sm text-slate-500 has-[:disabled]:cursor-not-allowed">
                  <Checkbox
                    className="mt-0.5 shrink-0"
                    aria-labelledby="camera-label"
                    disabled={!canCapture}
                    checked={item.allowCameraCapture === true}
                    aria-describedby="camera-help"
                    onCheckedChange={(checked) =>
                      set({ ...item, allowCameraCapture: checked === true })
                    }
                  />
                  <span id="camera-help" aria-live="polite">
                    {!canCapture
                      ? 'Select JPEG, PNG or HEIC to enable camera capture.'
                      : item.allowCameraCapture && !item.allowedTypes.includes('jpeg')
                        ? 'Many cameras produce JPEG photos. Allow JPEG for broader device compatibility.'
                        : 'Allow workers to take a photo directly on supported devices.'}
                  </span>
                </label>
              </fieldset>
            </>
          )}
        </div>
        <SheetFooter className="flex-row flex-wrap justify-end border-t p-5">
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={invalid}
            onClick={() => {
              apply(item.type === 'file' ? { ...item, maxSizeBytes: bytes } : item);
              close();
            }}
          >
            Apply
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function FieldTable({
  fields,
  change,
  ask,
  readOnly,
}: {
  fields: Field[];
  change: (next: Field[]) => void;
  ask: (value: Confirmation) => void;
  readOnly: boolean;
}) {
  const [settings, setSettings] = useState<Field | null>(null);
  function replace(old: Field, next: Field) {
    change(fields.map((field) => (field.id === old.id ? next : field)));
  }
  return (
    <section className="@container min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-sm shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="text-base font-semibold">Form fields · {fields.length}</h2>
        {!readOnly && (
          <Button
            variant="ghost"
            className="h-10 shrink-0 rounded-lg px-3 text-sm text-primary"
            disabled={fields.length >= 100}
            onClick={() => change([...fields, newField()])}
          >
            <Plus size={16} />
            Add field
          </Button>
        )}
      </div>
      {!readOnly && (
        <p className="px-4 pb-4 text-sm text-slate-600">
          Before publishing, add at least one field and give each field a label.
        </p>
      )}
      <Table
        aria-label="Form fields"
        className="w-full text-left @min-[52rem]:table-fixed @max-[52rem]:block"
      >
        <TableHeader className="bg-slate-50 @max-[52rem]:sr-only">
          <TableRow className="border-y border-slate-200">
            {[
              { name: '#', width: 'w-15', align: 'text-center' },
              { name: 'Type', width: 'w-35', align: 'text-left' },
              { name: 'Label', width: 'w-auto', align: 'text-left' },
              { name: 'Required', width: 'w-30', align: 'text-center' },
              { name: 'Settings', width: 'w-50', align: 'text-center' },
              { name: 'Actions', width: 'w-32', align: 'text-center' },
            ].map(({ name, width, align }) => (
              <TableHead
                key={name}
                className={`h-11 px-2 text-xs font-semibold text-slate-600
                  last:sticky last:right-0 last:bg-slate-50
                  ${width} ${align}`}
              >
                {name}
                {!readOnly && name === 'Type' && <RequiredMark />}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>

        <TableBody className="@max-[52rem]:block">
          {fields.map((field, i) => {
            const name = 'field ' + (i + 1);

            const summary =
              'options' in field
                ? field.options.length + ' options'
                : field.type === 'file'
                  ? field.allowedTypes.join(', ').toUpperCase() +
                    ' · ' +
                    field.maxSizeBytes / 1048576 +
                    ' MB'
                  : null;

            return (
              <TableRow
                key={field.id}
                className="group border-slate-100 hover:bg-blue-50/50
                  @min-[52rem]:[&>td]:px-2 @min-[52rem]:[&>td]:py-3
                  @max-[52rem]:grid @max-[52rem]:grid-cols-2
                  @max-[52rem]:items-center @max-[52rem]:p-2"
              >
                {/* Row number */}
                <TableCell className="text-slate-500 text-center">
                  <span className="@min-[52rem]:hidden">Field </span>
                  {i + 1}
                </TableCell>

                {/* Field type */}
                <TableCell>
                  {readOnly ? (
                    labels[field.type]
                  ) : (
                    <Select
                      required
                      value={field.type}
                      onValueChange={(value) => {
                        const type = value as Field['type'];

                        if (type === field.type) return;

                        const run = () => replace(field, changeFieldType(field, type));

                        if ('options' in field || field.type === 'file') {
                          ask({
                            label: 'Change type',
                            message: 'The field will get a new ID and lose its previous settings.',
                            run,
                          });
                        } else {
                          run();
                        }
                      }}
                    >
                      <SelectTrigger
                        className="w-full min-w-0 rounded-lg data-[size=default]:h-10"
                        aria-label={'Type of ' + name}
                      >
                        <SelectValue />
                      </SelectTrigger>

                      <SelectContent>
                        {Object.entries(labels).map(([key, label]) => (
                          <SelectItem key={key} value={key}>
                            {label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                </TableCell>

                {/* Field label */}
                <TableCell className="@max-[52rem]:col-span-2">
                  {readOnly ? (
                    <span className="whitespace-normal wrap-anywhere">
                      {field.label || 'Untitled'}
                    </span>
                  ) : (
                    <Input
                      className="h-10 w-full min-w-0 rounded-lg md:text-sm"
                      placeholder="Field label"
                      aria-label={'Label for ' + name}
                      value={field.label}
                      maxLength={120}
                      onChange={(e) =>
                        replace(field, {
                          ...field,
                          label: e.target.value,
                        })
                      }
                    />
                  )}
                </TableCell>

                {/* Required */}
                <TableCell>
                  <label className="flex items-center gap-2 @min-[52rem]:justify-center">
                    <Checkbox
                      disabled={readOnly}
                      aria-label={'Require ' + name}
                      checked={field.required}
                      onCheckedChange={(v) =>
                        replace(field, {
                          ...field,
                          required: v === true,
                        })
                      }
                    />
                    <span className="@min-[52rem]:hidden">Required</span>
                  </label>
                </TableCell>

                {/* Field settings */}
                <TableCell className="whitespace-normal wrap-anywhere text-center">
                  {summary ? (
                    readOnly ? (
                      summary
                    ) : (
                      <Button
                        className="w-30 max-w-full text-primary hover:bg-blue-100 hover:text-blue-800"
                        variant="ghost"
                        size="icon"
                        aria-label={'Configure ' + name}
                        title={field.type === 'file' ? 'File settings' : summary}
                        onClick={() => setSettings(field)}
                      >
                        {field.type === 'file' ? 'File settings' : summary}
                      </Button>
                    )
                  ) : (
                    '—'
                  )}
                </TableCell>

                {/* Row actions */}
                <TableCell className="@min-[52rem]:sticky @min-[52rem]:right-0 @min-[52rem]:bg-white @min-[52rem]:group-hover:bg-blue-50">
                  {!readOnly && (
                    <Ordering
                      name={name}
                      index={i}
                      length={fields.length}
                      move={(direction) => change([...moveItem(fields, field.id, direction)])}
                      remove={() =>
                        ask({
                          label: 'Delete field',
                          destructive: true,
                          message: 'Remove “' + (field.label || name) + '” from this draft?',
                          run: () => change(removeItem(fields, field.id)),
                        })
                      }
                    />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!fields.length && (
        <p className="p-10 text-center text-sm text-slate-600">
          No fields yet. Add a field to start building the form.
        </p>
      )}
      {settings && (
        <Settings
          field={settings}
          apply={(next) => replace(settings, next)}
          close={() => setSettings(null)}
        />
      )}
    </section>
  );
}
