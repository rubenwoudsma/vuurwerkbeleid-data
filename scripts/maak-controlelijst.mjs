import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const [runPath, datasetPath = new URL('data/2026-12-04.json', root)] = process.argv.slice(2);
if (!runPath) throw new Error('Gebruik node scripts/maak-controlelijst.mjs HARVEST.json [DATASET.json]');
const [run, dataset] = await Promise.all([runPath, datasetPath].map(async path =>
  JSON.parse(await readFile(path, 'utf8'))));
if (run.aantal_gemeenten !== run.gemeenten_in_register || run.gemeenten.length !== run.gemeenten_in_register) {
  throw new Error('Kies voor de landelijke controlelijst de uitvoer van een volledige zoekronde.');
}

const reviewed = new Set(dataset.gemeenten.map(({ gemeentecode }) => gemeentecode));
const pending = run.gemeenten.filter(({ gemeentecode }) => !reviewed.has(gemeentecode));
const withSources = pending.filter(row => row.kandidaten.length > 0);
const withoutSources = pending.filter(row => row.kandidaten.length === 0);
const lines = [
  '# Controlelijst gemeentelijk vuurwerkbeleid', '',
  `Zoekronde ${run.verzameld_op}. Gecontroleerde peiling ${dataset.peildatum}.`, '',
  `${pending.length} gemeenten staan nog open. Voor ${withSources.length} daarvan zijn kandidaatbronnen opgehaald. Voor ${withoutSources.length} gemeenten is aanvullend zoekwerk nodig.`,
  '', 'Controleer meldroute, gebruik van meldingen en lokale maatregelen. Zie de [onderzoeksmethode](../METHODE.md).', '',
];

function oneLine(text) {
  return text.replace(/\s+/g, ' ').replace(/[\[\]<>]/g, '').trim();
}

for (const [title, rows] of [['Gemeenten met kandidaatbronnen', withSources], ['Gemeenten zonder kandidaatbronnen', withoutSources]]) {
  lines.push(`## ${title}`, '');
  for (const row of rows) {
    const qualification = row.gemeentecode ? ` (${row.gemeentecode})` : ' (gemeentecode controleren)';
    lines.push(`### ${oneLine(row.naam)}${qualification}`, '');
    if (row.website) lines.push(`- [Gemeentelijke website](<${row.website}>)`);
    else lines.push(`- [Gemeente in het register](<${row.registerpagina}>)`);
    for (const candidate of row.kandidaten) {
      const date = candidate.publicatiedatum ? ` · ${candidate.publicatiedatum}` : '';
      lines.push(`- [${oneLine(candidate.titel)}](<${candidate.url}>) · ${candidate.onderwerpen.join(', ')}${date}`);
    }
    if (row.problemen.length) lines.push(`- ${row.problemen.length} ophaalproblemen bij deze zoekronde. Zie de detailuitvoer.`);
    lines.push('');
  }
}

if (run.gemeenteblad.probleem) lines.push('De landelijke zoekactie in het Gemeenteblad was onvolledig.', '');
const dir = fileURLToPath(new URL('harvest/', root));
await mkdir(dir, { recursive: true });
const filename = resolve(dir, `controlelijst-${new Date(run.verzameld_op).toISOString().slice(0, 10)}.md`);
await writeFile(filename, lines.join('\n'), 'utf8');
console.log(`${pending.length} gemeenten in ${filename}`);
