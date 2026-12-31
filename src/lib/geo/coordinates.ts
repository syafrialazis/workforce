import { z } from 'zod';

export type Coordinates = { latitude: number; longitude: number };

function coordinate(limit: number) {
  return z
    .union([z.string(), z.number(), z.null()])
    .transform((value, ctx) => {
      if (value === null || (typeof value === 'string' && !value.trim())) return null;
      const decimal = String(value).trim().replace(',', '.');
      const number = Number(decimal);
      if (
        (typeof value === 'string' && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal)) ||
        Math.abs(number) > limit
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Enter a decimal between -' + limit + ' and ' + limit + '.',
        });
        return z.NEVER;
      }
      return Number(number.toFixed(6)) || 0;
    })
    .optional();
}

export const latitude = coordinate(90);
export const longitude = coordinate(180);
