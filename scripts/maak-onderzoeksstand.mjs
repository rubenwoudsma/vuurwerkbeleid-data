import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readSnapshot } from './lees-peiling.mjs';

const output = process.argv[2];
if (!output) throw new Error('Gebruik node scripts/maak-onderzoeksstand.mjs UITVOERMAP');
const snapshot = await readSnapshot();
const { grenzen } = JSON.parse(await readFile(new URL('../kaart/gemeentegrenzen-' + snapshot.jaarwisseling.slice(0, 4) + '.json', import.meta.url), 'utf8'));
const covered = new Map(snapshot.gemeenten.map(row => [row.gemeentecode, row]));
const topics = [
  ['meldroute', 'Meldroute voor vuurwerkoverlast', row => row.categorie === 'meldroute' &&
    row.onderwerp === 'vuurwerkoverlast' && row.status === 'bevestigd'],
  ['meldgebruik', 'Gebruik van vuurwerkmeldingen', row => row.categorie === 'gebruik_meldingen' &&
    ['vuurwerkoverlast', 'preventieve_inzet'].includes(row.onderwerp) && row.status === 'bevestigd'],
  ['ontheffingen', 'F2-ontheffingen', row => row.categorie === 'maatregel' && row.onderwerp === 'ontheffingen' &&
    row.status === 'besloten' && ['geen_ontheffingen', 'onder_voorwaarden'].includes(row.uitkomst)],
];
const grouped = Map.groupBy(snapshot.bevindingen, row => row.gemeentecode);
const municipalities = grenzen.map(([gemeentecode, officialName]) => {
  const record = covered.get(gemeentecode);
  const rows = grouped.get(gemeentecode) ?? [];
  return {
    gemeentecode, naam: record?.naam ?? officialName, gepubliceerd: Boolean(record),
    ...(record ? { peildatum: record.peildatum ?? snapshot.peildatum } : {}),
    open: topics.filter(([, , match]) => !rows.some(match)).map(([id]) => id),
  };
}).sort((a, b) => a.naam.localeCompare(b.naam, 'nl'));
if (municipalities.filter(row => row.gepubliceerd).length !== covered.size) {
  throw new Error('Gemeentecodes van dataset en onderzoeksstand sluiten niet aan');
}
const now = new Date();
const count = municipalities.length;
const published = covered.size;
const stillOpen = municipalities.filter(row => row.open.length).length;
const totals = Object.fromEntries(topics.map(([id]) => [id, municipalities.filter(row => row.open.includes(id)).length]));
const data = { jaarwisseling: snapshot.jaarwisseling, peildatum: snapshot.peildatum, bijgewerkt_op: now.toISOString(),
  gemeenten: count, gepubliceerd: published, zonder_gepubliceerde_bevinding: count - published,
  gemeenten_met_open_onderwerpen: stillOpen, open_per_onderwerp: totals, stand: municipalities };
await writeFile(resolve(output, 'stand.json'), JSON.stringify(data, null, 2) + '\n');

const escape = text => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
const local = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Amsterdam' });
const peildatum = new Intl.DateTimeFormat('nl-NL', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(snapshot.peildatum));
const list = (items) => items.length
  ? `<ul class="municipalities">${items.map(row => `<li><strong>${escape(row.naam)}</strong>${
    row.gepubliceerd ? '<span>' + topics.filter(([id]) => row.open.includes(id)).map(([, title]) => escape(title)).join(' · ') + '</span>' : ''
  }</li>`).join('')}</ul>`
  : '<p>Geen gemeenten in deze lijst.</p>';

await writeFile(resolve(output, 'stand.html'), `<!doctype html>
<html lang="nl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Onderzoeksstand vuurwerkbeleid</title>
<style>
  :root { color-scheme: light; font-family: system-ui, sans-serif; color: #122835; background: #f5f2ea; }
  body { margin: 0 auto; max-width: 62rem; padding: clamp(1rem, 4vw, 3rem); }
  h1 { font-size: clamp(2rem, 6vw, 3.75rem); line-height: 1.05; letter-spacing: -.05em; margin: .55rem 0; }
  h2 { margin: 0 0 .7rem; }
  p, li { line-height: 1.55; }
  a { color: #08526d; text-underline-offset: .15em; }
  :focus-visible { outline: 3px solid #a74817; outline-offset: 3px; }
  nav, .metadata { color: #425963; }
  section { background: white; border: 1px solid #d5dad6; border-radius: .75rem; margin-top: 1rem; padding: 1rem 1.25rem; }
  dl { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: .55rem 1rem; }
  dd { margin: 0; font-variant-numeric: tabular-nums; }
  .municipalities { margin: 0; padding: 0; list-style: none; }
  .municipalities li { border-top: 1px solid #d5dad6; padding: .55rem 0; }
  .municipalities span { display: block; color: #425963; }
  @media(min-width: 52rem) { #geen .municipalities { columns: 3; column-gap: 1.5rem; } #geen li { break-inside: avoid; } }
</style>
</head>
<body>
<nav aria-label="Navigatie"><a href="./">Kaart</a> · <a href="dataset.json">Dataset</a> · <a href="stand.json">Onderzoeksstand als JSON</a></nav>
<main>
<h1>Onderzoeksstand vuurwerkbeleid</h1>
<p class="metadata">Jaarwisseling ${escape(snapshot.jaarwisseling)} · Peildatum ${escape(peildatum)} · Bijgewerkt ${escape(local.format(now))}</p>
<p><strong>${published} van de ${count} gemeenten</strong> hebben minstens één gepubliceerde bevinding. Een onderwerp staat open zolang de dataset geen bevestigde uitkomst bevat.</p>
<section aria-labelledby="topics">
<h2 id="topics">Open per onderwerp</h2>
<dl>${topics.map(([id, title]) => `<dt>${escape(title)}</dt><dd>${totals[id]}</dd>`).join('')}</dl>
</section>
<section id="geen" aria-labelledby="none">
<h2 id="none">${count - published} gemeenten zonder gepubliceerde bevinding</h2>
${list(municipalities.filter(row => !row.gepubliceerd))}
</section>
<section aria-labelledby="partial">
<h2 id="partial">${stillOpen - (count - published)} gepubliceerde dossiers met open onderwerpen</h2>
${list(municipalities.filter(row => row.gepubliceerd && row.open.length))}
</section>
</main>
</body>
</html>\n`);
console.log(`${published}/${count} gepubliceerd. ${count - published} gemeenten zonder bevinding.`);
