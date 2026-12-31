import { z } from 'zod';

const asset = z.string().refine((path) => {
  if (/[\\?#\s\p{Cc}]/u.test(path) || !/^(?:\/(?!\/)|https:\/\/[^/])/.test(path)) return false;
  const url = URL.parse(path, 'https://local.invalid');
  if (!url || url.username || url.password) return false;
  // Check the original segments before URL normalization removes dot segments.
  try {
    return path.split('/').every((segment) => {
      const decoded = decodeURIComponent(segment);
      return decoded !== '.' && decoded !== '..' && !/[/\\\p{Cc}]/u.test(decoded);
    });
  } catch {
    return false;
  }
});
const decimal = z
  .string()
  .trim()
  .regex(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/)
  .transform(Number);
const degree = (limit: number) => decimal.pipe(z.number().min(-limit).max(limit));
const settings = z.object({
  MAP_ARCHIVE_URL: asset.default('/maps/archives/jakarta-20261217.pmtiles'),
  MAP_STYLE_URL: asset.default('/maps/styles/jakarta.json'),
  MAP_GLYPHS_BASE_URL: asset
    .transform((path) => (path.endsWith('/') ? path : path + '/'))
    .optional(),
  MAP_SPRITE_URL: asset
    .refine((path) => {
      const url = URL.parse(path, 'https://local.invalid');
      return !!url && !url.pathname.endsWith('/') && !/\.(json|png)$/i.test(url.pathname);
    })
    .optional(),
  MAP_CENTER_LATITUDE: degree(90).default(-6.2),
  MAP_CENTER_LONGITUDE: degree(180).default(106.816666),
  MAP_DEFAULT_ZOOM: decimal.pipe(z.number().min(0).max(19)).default(10),
  MAP_BOUNDS_WEST: degree(180).default(106.383126),
  MAP_BOUNDS_EAST: degree(180).default(106.972824),
  MAP_BOUNDS_SOUTH: degree(85.051129).default(-6.37083),
  MAP_BOUNDS_NORTH: degree(85.051129).default(-5.184322),
  MAP_ATTRIBUTION: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[^<>&]*$/)
    .default('Protomaps'),
});

export type MapConfig = z.infer<typeof settings>;

// Pass only the validated public settings across the server/client boundary.
export function parseMapConfig(env: Record<string, string | undefined>): MapConfig | null {
  if (env.MAP_ENABLED === 'false') return null;
  if (env.MAP_ENABLED !== undefined && env.MAP_ENABLED !== 'true') {
    console.error('Invalid MAP_ENABLED. Maps disabled.');
    return null;
  }
  const result = settings.safeParse(env);
  if (!result.success) {
    const keys = new Set(result.error.issues.map((issue) => issue.path[0]));
    console.error('Invalid map settings: ' + [...keys].join(', ') + '. Maps disabled.');
    return null;
  }
  const c = result.data;
  if (
    c.MAP_BOUNDS_WEST < c.MAP_CENTER_LONGITUDE &&
    c.MAP_CENTER_LONGITUDE < c.MAP_BOUNDS_EAST &&
    c.MAP_BOUNDS_SOUTH < c.MAP_CENTER_LATITUDE &&
    c.MAP_CENTER_LATITUDE < c.MAP_BOUNDS_NORTH
  )
    return c;
  console.error('Map center must be inside the configured bounds. Maps disabled.');
  return null;
}
