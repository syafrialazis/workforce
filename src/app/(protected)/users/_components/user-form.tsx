import { Input } from '@/components/ui/input';
import { Label, RequiredMark } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { roleLabels, type AccountInput } from '@/lib/users/validation';

const fieldState =
  'disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-600 aria-invalid:border-red-700 aria-invalid:focus:ring-red-100';

const descriptions = {
  WORKER: 'Access personal workforce functions.',
  REVIEWER: 'Review assigned workforce activities.',
  ADMIN: 'Manage user accounts and administrative functions.',
};
export function UserForm({
  value,
  change,
  domain,
  errors,
  children,
  editing,
  self,
}: {
  value: AccountInput;
  change: (value: AccountInput) => void;
  domain: string;
  children?: React.ReactNode;
  editing?: boolean;
  self?: boolean;
  errors: Partial<Record<keyof AccountInput, string>>;
}) {
  return (
    <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
      <div>
        <Label htmlFor="full-name">
          Full name
          <RequiredMark />
        </Label>
        <Input
          className={fieldState}
          id="full-name"
          required
          maxLength={120}
          autoComplete="off"
          placeholder="Enter full name"
          value={value.name}
          onChange={(e) => change({ ...value, name: e.target.value })}
          aria-invalid={!!errors.name}
          aria-describedby="name-error"
        />
        <p role="alert" id="name-error" className="mt-1 text-sm text-red-700">
          {errors.name}
        </p>
      </div>
      <div>
        <Label htmlFor="work-email">Email address{!self && <RequiredMark />}</Label>
        <Input
          className={fieldState}
          id="work-email"
          disabled={self}
          type="email"
          required
          maxLength={254}
          autoComplete="off"
          placeholder={'name' + (domain || '@company.com')}
          value={value.email}
          onChange={(e) => change({ ...value, email: e.target.value })}
          aria-invalid={!!errors.email}
          aria-describedby="email-hint"
        />
        <p
          id="email-hint"
          aria-live="polite"
          className={'mt-1 text-sm ' + (errors.email ? 'text-red-700' : 'text-slate-500')}
        >
          {errors.email || (domain && 'Required domain: ' + domain)}
        </p>
      </div>
      <fieldset disabled={self}>
        <legend className="mb-2 text-sm font-semibold">Role{!self && <RequiredMark />}</legend>
        <RadioGroup
          aria-label="Role"
          required={!self}
          disabled={self}
          value={value.role}
          onValueChange={(role) => change({ ...value, role: role as AccountInput['role'] })}
          className="gap-2"
        >
          {(['WORKER', 'REVIEWER', 'ADMIN'] as const).map((role) => (
            <label
              key={role}
              className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-[:disabled]:cursor-not-allowed has-[:disabled]:bg-slate-100 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-blue-50"
            >
              <RadioGroupItem value={role} className="mt-0.5 text-primary" />
              <span>
                <span className="block text-sm font-semibold">{roleLabels[role]}</span>
                <span className="text-sm text-slate-600">{descriptions[role]}</span>
              </span>
            </label>
          ))}
        </RadioGroup>
      </fieldset>
      {!editing && children}
    </div>
  );
}
