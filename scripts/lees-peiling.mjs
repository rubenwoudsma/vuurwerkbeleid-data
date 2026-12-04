import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDirectory = fileURLToPath(new URL('../data/', import.meta.url));

export async function latestSnapshot() {
  const names = await readdir(dataDirectory);
  const filename = names.filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort().at(-1);
  if (!filename) throw new Error('Geen peiling gevonden');
  return resolve(dataDirectory, filename);
}

export async function readSnapshot(path) {
  const snapshot = JSON.parse(await readFile(path ?? await latestSnapshot(), 'utf8'));
  const season = snapshot.jaarwisseling.replace('/', '-');
  if (!/^\d{4}-\d{4}$/.test(season)) throw new Error('Ongeldige jaarwisseling');
  const directory = resolve(dataDirectory, 'broncontrole', season);
  const files = await readdir(directory).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  if (files.length) {
    snapshot.gemeenten = snapshot.gemeenten.map(gemeente => ({ peildatum: snapshot.peildatum, ...gemeente }));
  }
  const known = new Set(snapshot.gemeenten.map(row => row.gemeentecode));
  for (const file of files.sort()) {
    if (!/^GM\d{4}\.json$/.test(file)) throw new Error(`Onverwacht bestand in broncontrole: ${file}`);
    const { gemeente, peildatum, bevindingen, bronnen } = JSON.parse(await readFile(resolve(directory, file), 'utf8'));
    if (file !== `${gemeente.gemeentecode}.json` || !/^\d{4}-\d{2}-\d{2}$/.test(peildatum) ||
        !bevindingen.length || bevindingen.every(row => row.status === 'onbekend') ||
        bevindingen.some(row => row.gemeentecode !== gemeente.gemeentecode ||
          (!row.bron_ids.length && row.status !== 'onbekend') ||
          row.bron_ids.some(id => !Object.hasOwn(bronnen, id)))) {
      throw new Error(`Ongeldige gemeentelijke broncontrole in ${file}`);
    }
    if (known.has(gemeente.gemeentecode)) continue;
    if (Object.entries(bronnen).some(([id, source]) =>
      Object.hasOwn(snapshot.bronnen, id) || new URL(source.url).protocol !== 'https:')) {
      throw new Error(`Dubbele of ongeldige bron in ${file}`);
    }
    known.add(gemeente.gemeentecode);
    snapshot.gemeenten.push({ ...gemeente, peildatum });
    snapshot.bevindingen.push(...bevindingen);
    Object.assign(snapshot.bronnen, bronnen);
    if (peildatum > snapshot.peildatum) snapshot.peildatum = peildatum;
  }
  return snapshot;
}
