import 'server-only';
import { calendarDate } from '../date.ts';
import { monthSchema } from '../work-orders/validation.ts';

// Node 26 exposes Temporal. TypeScript 5.9 lacks its global declarations.
interface Day {
  add(value: { months?: number; days?: number }): Day;
  toString(): string;
  toZonedDateTime(zone: string): { epochMilliseconds: number };
}
declare const Temporal: { PlainDate: { from(iso: string): Day } };

export function monthRange(input: unknown, now: Date, zone: string) {
  const current = calendarDate(now, zone).slice(0, 7);
  const requested = monthSchema.safeParse(input).data;
  const month = requested && requested <= current ? requested : current;
  const day = Temporal.PlainDate.from(month + '-01');
  const next = day.add({ months: 1 });
  const start = new Date(day.toZonedDateTime(zone).epochMilliseconds);
  const end = new Date(Math.min(next.toZonedDateTime(zone).epochMilliseconds, now.getTime() + 1));
  return {
    month,
    current,
    start,
    end,
    previous: month === '0001-01' ? null : day.add({ months: -1 }).toString().slice(0, 7),
    next: month === current ? null : next.toString().slice(0, 7),
  };
}

export function deadlineEnd(iso: string, zone: string) {
  return Temporal.PlainDate.from(iso).add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds - 1;
}
