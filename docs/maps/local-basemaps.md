# Local basemaps

The source distribution excludes the Jakarta archive. [The example configuration](../../.env.example) sets `MAP_ENABLED=false`. Manual coordinates and distance calculations work without a map.

To enable Jakarta maps, [prepare the archive](#prepare-a-release) before building and starting the server. Change the existing setting to `MAP_ENABLED=true`, restart the service and open a work order to verify the map. Existing installations that omit the setting still enable maps with the Jakarta defaults.

Next.js serves `public/maps/archives/jakarta-20261217.pmtiles` at `/maps/archives/jakarta-20261217.pmtiles`. This is public reference data. Keep customer and workforce data out of this directory.

## Local renderer

The work order editor and details sheet use [CoordinateMap](../../src/components/maps/coordinate-map.tsx). Opening the map loads MapLibre and PMTiles on demand. The server passes only the validated result of `parseMapConfig(process.env)`. A null config omits the map.

Bounds apply only to visualization. Work site coordinates remain usable outside coverage and when the archive is unavailable. Keep MapLibre's longitude-first arrays inside the renderer. Straight-line distance uses geographic coordinates directly without loading map assets.

| Setting                                                              | Default and behavior                                                        |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| MAP_ENABLED                                                          | `false` in the example. `true` if omitted at runtime.                       |
| MAP_ARCHIVE_URL                                                      | /maps/archives/jakarta-20261217.pmtiles                                     |
| MAP_STYLE_URL                                                        | /maps/styles/jakarta.json                                                   |
| MAP_CENTER_LATITUDE, MAP_CENTER_LONGITUDE                            | −6.2, 106.816666                                                            |
| MAP_DEFAULT_ZOOM                                                     | 10, adjusted to fit the installed bounds                                    |
| MAP_BOUNDS_WEST, MAP_BOUNDS_SOUTH, MAP_BOUNDS_EAST, MAP_BOUNDS_NORTH | Release bounds below, in decimal degrees                                    |
| MAP_ATTRIBUTION                                                      | Protomaps. Plain text credit alongside mandatory OpenStreetMap attribution. |

## Deploying another region

Set the archive and style URLs, center, coverage bounds and appropriate plain-text credit together. The center must be strictly inside the bounds. Longitude ranges from −180 to 180, latitude bounds from −85.051129 to 85.051129. Bounds crossing the antimeridian are unsupported. Use ordinary decimal numbers for coordinates and zoom (0 to 19 inclusive). Zoom can be fractional. Omitted settings retain their Jakarta defaults individually.

Two independent overrides support nonstandard asset layouts. Omit `MAP_GLYPHS_BASE_URL` to resolve `../glyphs/` relative to the style URL. The renderer appends `{fontstack}/{range}.pbf` to the directory. Omit `MAP_SPRITE_URL` to resolve `../sprites/light` relative to that same style. Supply a sprite prefix without a trailing slash, extension or resolution suffix. MapLibre requests JSON and PNG files at the appropriate resolution.

For example, keep the Jakarta coverage and serve compatible assets through a reverse proxy and an internal HTTPS server. Replace the example hostname with one reachable by client devices.

```dotenv
MAP_ARCHIVE_URL="/internal-maps/region.pmtiles"
MAP_STYLE_URL="https://maps.example.org/styles/region.json"
MAP_GLYPHS_BASE_URL="/shared/fonts/"
MAP_SPRITE_URL="/shared/icons/day"
```

Explicit paths starting with a single slash always resolve against the application origin, even when the style is hosted elsewhere. Use browser URLs, never Windows or Linux filesystem paths. Reserve a public route for these assets. Never serve evidence through it. Credentials, queries, fragments, traversal segments and backslashes are rejected. Browsers can see all resource URLs. A map host can observe requests for specific regions. Use trusted internal hosting for sensitive sites.

Restart the application and reopen Work Orders. No client rebuild is needed to change URLs. For local files under `public/`, provision them before building the release. Verify trusted certificates, cross-origin permissions and HTTP byte-range support for the archive. The browser fetches style JSON without credentials or redirects. Only its layers are imported. They must reference the basemap vector source. The worker is bundled from the installed MapLibre package. Preserve required credits and licenses.

Missing files and incorrect styles can fail at render time even with valid configuration. Check the browser network panel for archive range responses, fonts and sprites. Verify zoom, pan, attribution and recovery in a WebGL 2 browser with public network access blocked. A failed map or 30-second initialization timeout offers a manual retry. Invalid enabled configuration disables maps and logs setting names or the bounds issue. Set `MAP_ENABLED=false` to skip resource validation and visualization altogether.

The [pinned Protomaps assets](https://github.com/protomaps/basemaps-assets/tree/028c18f713baecad011301ff7a69acc39bcc2ae7) supply all 256 Noto Sans Regular PBF ranges under glyphs and the v4 light PNG and JSON sprites at both resolutions. Preserve the [local notices](../../public/maps/licenses) including SIL OFL 1.1 for fonts, MIT for icons and BSD notices for the runtime libraries. No runtime font or tile service is required.

## Release record

- [Protomaps build](https://build.protomaps.com/20261217.pmtiles) of 17 December 2026, basemap 4.15.2, PMTiles v3, MVT, zoom 0–15, 1,063 addressed tiles, 47,038,583 bytes.
- SHA-256 of the extracted archive is `9BF6D544C16023FB1B0F3C610F3829194237867E18248FAC845AB1483087BB84`.
- Bounds in west, south, east, north order are 106.383126, −6.370830, 106.972824, −5.184322. Coverage follows the six selected districts. Whole intersecting tiles include neighboring features, especially at low zoom. The archive center lies offshore. Use mainland Jakarta for the initial viewport.
- Display Protomaps and [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) visibly when rendering. Retain [source data notices](https://github.com/protomaps/basemaps/blob/main/LICENSE_DATA.md). The [basemap](https://docs.protomaps.com/basemaps/downloads) is an ODbL Produced Work.
- Extraction mask from [geoBoundaries Indonesia ADM2](https://www.geoboundaries.org/api/current/gbOpen/IDN/ADM2/), 2020, BPS – Statistics Indonesia, World Food Programme and OCHA ROAP, [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/). Filtered to five Jakarta cities and Kepulauan Seribu. The older ADM1 file omitted the islands.

## Prepare a release

Use Node 26 and PowerShell from the project root. Download the [Windows x64 CLI v1.31.2](https://github.com/protomaps/go-pmtiles/releases/tag/v1.31.2) and verify the ZIP SHA-256 against `A658BAA4D7E55020AEF6CA17BD9FF9FAA1582671266B36F58C52DB0AC8E785A1` before extracting to `.map-prep/bin`. Keep the BSD-3-Clause notice. Use a fresh staging directory for each update.

```powershell
$snapshot = '1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc'
curl.exe -fsSL "https://www.geoboundaries.org/data/snapshots/$snapshot/gbOpen/IDN/ADM2/geoBoundaries-IDN-ADM2.geojson" -o .map-prep/idn2.geojson
if ($LASTEXITCODE) { throw 'Boundary download failed' }
@'
const fs = require('node:fs');
const names = ['Kepulauan Seribu', 'Kota Jakarta Barat', 'Kota Jakarta Pusat',
  'Kota Jakarta Selatan', 'Kota Jakarta Timur', 'Kota Jakarta Utara'];
const rows = JSON.parse(fs.readFileSync('.map-prep/idn2.geojson')).features;
const features = rows.filter(f => names.includes(f.properties.shapeName));
if (new Set(features.map(f => f.properties.shapeName)).size !== 6 || features.length !== 6)
  throw Error('Check Jakarta coverage');
fs.writeFileSync('.map-prep/dki.geojson', JSON.stringify({type:'FeatureCollection', features}));
'@ | node --input-type=commonjs
if ($LASTEXITCODE) { throw 'Boundary selection failed' }
$cli = '.\.map-prep\bin\pmtiles.exe'
$date = '20261217'
$source = "https://build.protomaps.com/$date.pmtiles"
$file = ".map-prep/jakarta-$date.pmtiles"
& $cli extract $source $file --region=.map-prep/dki.geojson --maxzoom=15 --dry-run
```

Check the estimate and available disk space. Keep a verified copy because [dated builds expire](https://maps.protomaps.com/builds). For updates choose an available date, review the schema and record the new checksum.

```powershell
if (Test-Path $file) { throw 'Use a fresh output path' }
& $cli extract $source $file --region=.map-prep/dki.geojson --maxzoom=15
if ($LASTEXITCODE) { throw 'Extraction failed' }
& $cli verify $file
if ($LASTEXITCODE) { throw 'Verification failed' }
& $cli show $file
Get-FileHash $file -Algorithm SHA256
```

Confirm coverage, metadata and checksum. Create `public/maps/archives` if missing and copy the verified file there under its dated name. Compare the installed hash. Never replace an active file in place. Keep the previous release for rollback. Only the final archive belongs under public. The ignored preparation folder holds the CLI, input files and staged copy.

## Check hosting

Run against both `npm.cmd run dev` and `npm.cmd run start` after `npm.cmd run build`. Use the actual server port.

```powershell
$url = 'http://127.0.0.1:3000/maps/archives/jakarta-20261217.pmtiles'
curl.exe -sS --max-filesize 16384 -D - -o NUL -H 'Range: bytes=0-16383' $url
```

Expect 206, Accept-Ranges bytes, length 16384 and Content-Range bytes 0-16383/47038583 for this release. Repeat with middle and suffix ranges and compare bytes to the archive. Next.js 16.5.1 returned exact bytes for four concurrent ranges in both modes with public, max-age=0 and no HTTP compression. Missing files returned 404. A request starting at byte 47038583 returned 416 in development and 500 in production with a 21-byte error body and the correct unsatisfied Content-Range. Treat either as a failed read. Never fall back to downloading the full archive.

Retest after a server or proxy change. Preserve byte ranges, disable archive transformations and check caching. For a separate origin allow the application origin, Range requests and relevant conditional headers, and expose Content-Range, Accept-Ranges and ETag. Keep the previous URL available during rollout and revert to it if verification fails.
