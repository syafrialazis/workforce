export type Profile = 'verification' | 'demonstration' | 'performance';
export const profiles = {
  verification: {
    admins: 1,
    workers: 5,
    reviewers: 3,
    templates: 3,
    upgrades: 2,
    files: 6,
    months: 6,
  },
  demonstration: {
    admins: 2,
    workers: 20,
    reviewers: 5,
    templates: 6,
    upgrades: 4,
    files: 40,
    months: 6,
  },
  performance: {
    admins: 2,
    workers: 100,
    reviewers: 25,
    templates: 12,
    upgrades: 8,
    files: 100,
    months: 12,
  },
};
const minute = 60000,
  day = 1440 * minute;
export const localDay = (time: number) => new Date(time + 7 * 3600000).toISOString().slice(0, 10);
export function plan(profile: Profile, date: string, seed: number) {
  const fixed = profile === 'verification';
  const scale = profile === 'performance' ? 10 : 1;
  const end = Date.parse(date + 'T00:00:00+07:00');
  const start = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - profiles[profile].months, 1, -7);
  const orders: {
    at: number;
    due?: string;
    worker: number;
    reviewer: number;
    steps: [string, number][];
    file: boolean;
  }[] = [];
  function add(
    at: number,
    due: string | undefined,
    worker: number,
    reviewer: number,
    events: string,
    file = false,
  ) {
    const steps: [string, number][] = events
      ? events.split(' ').map((item) => {
          const [action, offset] = item.split('@');
          return [action!, at + Number(offset) * minute];
        })
      : [];
    orders.push({ at, due, worker, reviewer, steps, file });
  }
  const normal = 'claim@30 start@60 submit@180 review@210 approve@240';
  if (fixed) {
    const fixture = (when: string, due: string | undefined, events: string, file = false) =>
      add(Date.parse('2026-' + when + ':00+07:00'), due && '2026-' + due, 0, 0, events, file);
    fixture('07-01T08:00', '07-02', 'claim@5 release@10 next@15 release@20 ' + normal);
    fixture(
      '08-01T08:00',
      undefined,
      'claim@5 start@10 submit@30 review@40 revise@50 replace@60 resubmit@70 approve@90',
    );
    fixture('09-01T08:00', undefined, 'claim@5 request@10 cancel@20');
    fixture('10-01T08:00', '10-02', 'claim@5 start@10 submit@30 replace@35 review@40 approve@90');
    fixture('10-31T20:00', '10-31', 'claim@30 start@60 submit@120 review@210 approve@240');
    fixture(
      '11-29T08:00',
      '11-30',
      'unpublish@120 publish@2760 claim@2790 start@2820 submit@2880 review@2885 revise@2895 resubmit@2925 revise@2940 resubmit@2970 approve@3000',
      true,
    );
    fixture('12-02T08:00', '12-02', normal, true);
    fixture(
      '12-03T08:00',
      '12-03',
      'claim@30 start@60 request@100 grant@120 next@270 start@300 submit@390 review@420 approve@480',
      true,
    );
    fixture(
      '12-04T08:00',
      undefined,
      'claim@30 start@60 submit@120 review@135 draftReview@165 releaseReview@180 otherReview@300 approve@330',
      true,
    );
    fixture(
      '12-05T08:00',
      '12-05',
      'claim@30 start@60 submit@120 review@135 revise@180 resubmit@240 revise@300 resubmit@360 revise@420 resubmit@585 approve@600',
      true,
    );
    fixture(
      '12-06T22:00',
      '12-06',
      'claim@15 start@30 submit@60 review@70 revise@90 resubmit@195 approve@240',
      true,
    );
    fixture('12-07T08:00', undefined, 'cancel@20');
  } else {
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const counts =
      scale === 1
        ? [82, 97, 116, 104, 143, 108]
        : [423, 490, 538, 545, 569, 645, 410, 490, 620, 530, 660, 580];
    let index = 0;
    for (const [month, count] of counts.entries()) {
      const from = new Date(start + 7 * 3600000);
      const first = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + month, 1, -7);
      const until = Math.min(
        end,
        Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + month + 1, 1, -7),
      );
      for (let n = 0; n < count; n++) {
        const i = index++;
        const duration = [25, 55, 80, 150, 290, 540][Math.floor(random() * 6)]! + month * 2;
        const submit = duration + 35;
        const cycles = i % 19 === 0 ? 3 : i % 9 === 0 ? 2 : i % (3 + (month % 4)) === 0 ? 1 : 0;
        let events =
          'claim@10 ' +
          (i % 7 === 0 ? 'route@15 ' : '') +
          'start@25 save@30 submit@' +
          submit +
          ' review@' +
          (submit + 5);
        let t = submit + 10;
        for (let j = 0; j < cycles; j++) {
          events += ' revise@' + t + ' resubmit@' + (t + 35);
          t += 45;
        }
        t += Math.floor(random() * 95);
        events += ' approve@' + t;
        if (i % 47 === 0) {
          events = 'unpublish@1 publish@4 ' + events;
        }
        if (i % 61 === 1) events = events.replace('claim@10', 'claim@5 release@7 next@10');
        if (i % 53 === 2)
          events = events.replace(
            ' review@' + (submit + 5),
            ' review@' +
              (submit + 1) +
              ' releaseReview@' +
              (submit + 2) +
              ' otherReview@' +
              (submit + 5),
          );
        const earliest = month === 0 ? first + day : first;
        const finish = earliest + Math.floor(random() * Math.max(0, until - earliest - minute));
        if (i % 89 === 3)
          events = events.replace(
            ' review@' + (submit + 5),
            ' replace@' + (submit + 2) + ' review@' + (submit + 5),
          );
        if (i % 97 === 4)
          events = events.replace(
            ' review@' + (submit + 5),
            ' review@' +
              (submit + 2) +
              ' draftReview@' +
              (submit + 3) +
              ' replaceReview@' +
              (submit + 5),
          );
        const at = finish - t * minute;
        add(
          at,
          i % 8 === 0 ? undefined : localDay(finish + (i % (3 + (month % 3)) === 1 ? -day : day)),
          i % (profiles[profile].workers - 3),
          i % (profiles[profile].reviewers - 1),
          events,
          i < profiles[profile].files,
        );
      }
    }
    for (let i = 0; i < 25 * scale; i++)
      add(
        start + (i + 1) * Math.floor((end - start - day) / (25 * scale)),
        undefined,
        0,
        0,
        'claim@5 request@10 cancel@20',
      );
  }
  const groups = fixed
    ? [3, 1, 1, 3, 2, 1, 5, 2]
    : [80, 20, 10, 65, 35, 45, 30, 40].map((n) => n * scale);
  const paths = [
    '',
    'claim@10',
    'claim@10 route@20',
    'claim@10 start@20 save@30',
    'claim@10 start@20 submit@30 review@40 revise@50',
    'claim@10 start@20 submit@30',
    'claim@10 start@20 submit@30 review@40',
    'draft@0',
  ];
  let active = 0,
    work = 0;
  for (const [g, count] of groups.entries())
    for (let n = 0; n < count; n++) {
      const i = active++;
      const due = fixed
        ? i < 5
          ? -1
          : i < 7
            ? 0
            : i < 13
              ? i - 6
              : null
        : ((i % 285) * 37) % 285 < 65
          ? -1 - (i % 5)
          : i % 5 === 0
            ? null
            : i % 12;
      let events = paths[g]!;
      if (g === 0)
        events = n % 3 === 1 ? 'claim@5 release@10' : n % 3 === 2 ? 'unpublish@5 publish@10' : '';
      if (!fixed && g === 3 && n === 2)
        events = 'claim@5 request@6 grant@7 claim@10 start@20 save@30';
      if (!fixed && g === 4 && n === 0) events += ' replace@60';
      if (!fixed && g === 3 && n % 4 === 3) events = 'claim@10 start@20';
      if (!fixed && g === 6 && n === 11) events += ' draftReview@50 replaceReview@60';
      if (g === 3 && n === 0) events += ' request@60 reject@70';
      if (g === 3 && n === 1) events += ' request@60 withdraw@70';
      if (g === 6 && n % 2 === 0) events += ' draftReview@50';
      if ((g === 1 && n < (fixed ? 1 : 10 * scale)) || (g === 6 && n < (fixed ? 2 : 10 * scale)))
        events += n % 2 ? ' nominate@90' : ' request@90';
      const w = fixed
        ? ([0, 0, 0, 1, 1, 2, 3][work] ?? 0)
        : work === 0
          ? 0
          : work <= 5
            ? 1
            : 2 + (work % (profiles[profile].workers - 5));
      if (g >= 1 && g <= 4) work++;
      add(
        end - (fixed ? 15 - Math.floor(i / 2) : 6 + (i % 22)) * day + (i % 24) * 30 * minute,
        g === 7 || due === null ? undefined : localDay(end + due * day),
        w,
        fixed ? (n < 3 ? 0 : 1) : n < 5 ? 0 : 1 + (n % (profiles[profile].reviewers - 3)),
        events,
      );
    }
  return { orders, start: Math.min(start, ...orders.map((o) => o.at)) - day, end };
}
