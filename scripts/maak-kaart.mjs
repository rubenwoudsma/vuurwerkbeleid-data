import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { latestSnapshot, readSnapshot } from './lees-peiling.mjs';

const root = new URL('../', import.meta.url);
const datasetPath = process.argv[2] ?? await latestSnapshot();
const dataset = await readSnapshot(datasetPath);
const year = dataset.jaarwisseling.slice(0, 4);
const endpoint = new URL(`https://service.pdok.nl/cbs/wijken-en-buurten-${year}/wfs/v1_0`);
endpoint.search = new URLSearchParams({
  service: 'WFS',
  version: '2.0.0',
  request: 'GetFeature',
  typeNames: `wijken-en-buurten-${year}:gemeenten`,
  propertyName: 'geom,gmCode,gmNaam,water',
  srsName: 'EPSG:4326',
  outputFormat: 'application/json',
  count: '500',
});

function compactRing(ring) {
  const points = [];
  for (const [longitude, latitude] of ring) {
    const point = [Math.round(longitude * 10_000), Math.round(latitude * 10_000)];
    const previous = points.at(-1);
    if (!previous || previous[0] !== point[0] || previous[1] !== point[1]) points.push(point);
  }
  if (points.length <= 5) return points;
  // Behoud knikpunten die meer dan circa 15 meter afwijken van de verbindingslijn.
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const spans = [[0, points.length - 1]];
  while (spans.length) {
    const [first, last] = spans.pop();
    const [x0, y0] = points[first];
    const dx = (points[last][0] - x0) * .62;
    const dy = points[last][1] - y0;
    const length = dx * dx + dy * dy;
    let furthest = -1;
    let maxDistance = 1.8;
    for (let i = first + 1; i < last; i++) {
      const x = (points[i][0] - x0) * .62;
      const y = points[i][1] - y0;
      const t = length ? Math.max(0, Math.min(1, (x * dx + y * dy) / length)) : 0;
      const distance = (x - dx * t) ** 2 + (y - dy * t) ** 2;
      if (distance > maxDistance) {
        maxDistance = distance;
        furthest = i;
      }
    }
    if (furthest < 0) continue;
    keep[furthest] = 1;
    spans.push([first, furthest], [furthest, last]);
  }
  const reduced = points.filter((_, i) => keep[i]);
  return reduced.length >= 4 ? reduced : points;
}

async function loadBoundaries() {
  try {
    const stored = JSON.parse(await readFile(new URL(`kaart/gemeentegrenzen-${year}.json`, root), 'utf8'));
    if (stored.jaar !== Number(year) || !Array.isArray(stored.grenzen)) throw new Error('Ongeldige opgeslagen gemeentelaag');
    return stored.grenzen;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const response = await fetch(endpoint, { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error(`Gemeentegrenzen ophalen mislukt (HTTP ${response.status})`);
  const { features } = await response.json();
  if (!features?.length || features.length >= 500) throw new Error('Onvolledige gemeentelaag ontvangen');
  return features.filter(({ properties }) => properties.water === 'NEE').map(({ properties, geometry }) => {
    const { gmCode, gmNaam } = properties;
    if (!/^GM\d{4}$/.test(gmCode) || !gmNaam || !['Polygon', 'MultiPolygon'].includes(geometry?.type)) {
      throw new Error('Onverwacht formaat in de gemeentelaag');
    }
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return [gmCode, gmNaam, polygons.map(polygon => polygon.map(compactRing))];
  });
}

const boundaries = await loadBoundaries();
const codes = new Set(boundaries.map(([code]) => code));
if (codes.size !== boundaries.length || dataset.gemeenten.some(({ gemeentecode }) => !codes.has(gemeentecode))) {
  throw new Error('Gemeentegrenzen sluiten niet aan op de gemeentecodes van deze peiling');
}
if (year === '2026' && codes.size !== 342) throw new Error(`Verwacht 342 gemeenten voor 2026, ontvangen: ${codes.size}`);

const template = await readFile(new URL('kaart/index.html', root), 'utf8');
const payload = JSON.stringify({ dataset, boundaries }).replaceAll('<', '\\u003c');
const outputDirectory = fileURLToPath(new URL('harvest/', root));
await mkdir(outputDirectory, { recursive: true });
const filename = resolve(outputDirectory, `kaart-${basename(datasetPath, '.json')}.html`);
await writeFile(filename, template.replace('<!-- KAARTGEGEVENS -->', () => payload), 'utf8');
console.log(`${codes.size} gemeentegrenzen, ${dataset.gemeenten.length} onderzochte gemeenten. Kaart opgeslagen in ${filename}`);
