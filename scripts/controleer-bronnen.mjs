import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { download, sourceText } from './harvest.mjs';
import { readSnapshot } from './lees-peiling.mjs';

const categories = [
  ['meldroute', 'vuurwerkoverlast', 'Een concrete meldroute voor vuurwerkoverlast bleef open.'],
  ['gebruik_meldingen', 'vuurwerkoverlast', 'Het gebruik van meldingen bleef open.'],
  ['maatregel', 'ontheffingen', 'Het beleid voor F2-ontheffingen bleef open.'],
];
const channels = [
  ['buitenbeter', /buiten\s*beter/i],
  ['fixi', /\bfixi\b/i],
  ['zo_gemeld', /\bzo gemeld\b/i],
  ['gemeente_whatsapp', /whatsapp/i],
  ['gemeente_formulier', /(?:online|gemeentelijk) (?:meldings?)?formulier|(?:meld|geef).{0,35}\b(?:web|meldings?)formulier/i],
];
const fireworks = /vuurwerk(?:\s*overlast|.{0,30}\boverlast)|overlast.{0,35}vuurwerk/i;
const instruction = /\b(?:meld(?:en|t)?|doe (?:een|uw|je) melding|geef.{0,36}door)\b/i;
const official = 'zoek.officielebekendmakingen.nl';
const municipalHost = host => host.toLowerCase().replace(/^www\./, '');
const cap = text => text.split(/\s+/).slice(0, 23).join(' ');

export function extract(candidate, page, season, checkedOn) {
  const { url, body } = page;
  const [, firstYear, secondYear] = season.match(/^(\d{4})\/(\d{4})$/);
  const start = firstYear + '-08-01';
  const date = candidate.publicatiedatum?.slice(0, 10)
    ?? body.match(/(?:article:published_time|datePublished)[^>]{0,80}?(\d{4}-\d{2}-\d{2})/i)?.[1]
    ?? url.pathname.match(/\/(20\d{2})\/(\d{2})\/(\d{2})\//)?.slice(1).join('-');
  if (date && (date < start || date > checkedOn)) return [];
  const seasonMention = /(?<!\d)(20\d{2})\s*[-–/]\s*(20\d{2})(?!\d)/g;
  const lines = sourceText(body).filter(line => line.length <= 800);
  const mentions = [...(candidate.titel + ' ' + lines.join(' ')).matchAll(seasonMention)];
  if (mentions.length && !mentions.some(([, a, b]) => a === firstYear && b === secondYear)) return [];

  const source = { titel: candidate.titel, url: url.href, ...(date ? { publicatiedatum: date } : {}) };
  const matches = [];
  const add = (category, passage, explanation, extra = {}) => {
    const [categorie, onderwerp] = categories[category];
    matches.push({ categorie, onderwerp, status: category === 2 ? 'besloten' : 'bevestigd',
      toelichting: explanation, ...extra, source, passage: cap(passage) });
  };
  if (url.hostname !== official) {
    const found = new Map();
    for (const line of lines) {
      if (!fireworks.test(line) || !instruction.test(line) ||
          /(?:niet|geen)\s+(?:bij.{0,35} )?meld|vuurwerk.{0,55}(?:inlever|opslag|handel)/i.test(line)) continue;
      for (const [id, pattern] of channels) if (pattern.test(line) && !found.has(id)) found.set(id, line);
      if (/\bpolitie\b/i.test(line) && /0900[\s\-–]*8844/.test(line)) found.set('politie_telefoon', line);
    }
    if (found.size) {
      const labels = {
        buitenbeter: 'BuitenBeter', fixi: 'Fixi', zo_gemeld: 'Zo Gemeld',
        gemeente_whatsapp: 'WhatsApp', gemeente_formulier: 'online formulier', politie_telefoon: 'politietelefoon',
      };
      for (const [channel, line] of found) {
        add(0, line, 'De bron noemt ' + labels[channel] + ' als meldroute voor vuurwerkoverlast.', { kanalen: [channel] });
      }
    }
    if (fireworks.test(candidate.titel + ' ' + lines.join(' '))) {
      const use = lines.find(line =>
        /\b(?:wij|we|gemeente|handhaving|boa.s)\b.{0,70}\b(?:gebruiken|benutten)\b.{0,35}\b(?:deze|uw|jouw|meldingen|informatie)\b.{0,120}\b(?:toezicht|handhaving|surveillance)\b/i.test(line)
        || /\bmeldingen\b.{0,85}\b(?:preventief|gericht(?:er)?)\b.{0,45}\b(?:aanwezig|toezicht|handhaving|surveilleren)\b/i.test(line));
      if (use) add(1, use, 'De gemeente beschrijft dat meldingen helpen om toezicht of handhaving te richten.');
    }
  }
  // Een vergunning voor een evenement of een uitzondering in een algemene wettekst is geen lokaal besluit.
  if (url.hostname === official && date && /beleidsregel.*(?:vuurwerk|veilige jaarwisseling)/i.test(candidate.titel)) {
    const explicitException = lines.some(line => /\b(?:tenzij|in beginsel)\b/i.test(line) &&
      /\bgeen ontheffing(?:en)?\b/i.test(line) && !/Algemene wet bestuursrecht/i.test(line));
    const decision = !explicitException && lines.find(line =>
      /\bde burgemeester\b.{0,110}\b(?:verleent|zal)\b.{0,100}\bgeen\b.{0,35}\bontheffing(?:en)?\b/i.test(line) ||
      /\bde burgemeester\b.{0,100}\bmaakt\b.{0,100}\bgeen gebruik\b.{0,65}\b(?:ontheffing|bevoegdheid)\b/i.test(line) ||
      /\bde burgemeester\b.{0,100}\bmaakt\b.{0,100}\bgeen gebruik van (?:zijn|de) (?:ontheffings)?bevoegdheid\b/i.test(line));
    if (decision) add(2, decision, 'De beleidsregel vermeldt dat de burgemeester geen vuurwerkontheffingen verleent.',
      { uitkomst: 'geen_ontheffingen' });
    const allowance = lines.find(line =>
      /\b(?:maximaal|ten hoogste)\b.{0,35}\b(?:één|een|twee|drie|vier|[1-9])\b.{0,30}\b(?:vuurwerkactiviteit(?:en)?|ontheffing(?:en)?)\b/i.test(line));
    if (!decision && allowance && /beleidsregel.*ontheffing/i.test(candidate.titel)) {
      add(2, allowance, 'De beleidsregel stelt een maximum voor het verlenen van georganiseerde vuurwerkontheffingen.',
        { uitkomst: 'onder_voorwaarden' });
    }
  }
  return matches;
}

function makeRecord(row, candidates, peildatum) {
  const gemeente = { gemeentecode: row.gemeentecode, naam: row.naam, groep: 'landelijk' };
  const bronnen = {};
  const bevindingen = [];
  for (const [categorie, onderwerp, open] of categories) {
    const matches = candidates.filter(fact => fact.categorie === categorie);
    if (!matches.length || new Set(matches.map(fact => fact.uitkomst)).size > 1) {
      bevindingen.push({ gemeentecode: gemeente.gemeentecode, categorie, onderwerp, status: 'onbekend',
        toelichting: matches.length ? 'De gevonden bronnen geven verschillende uitkomsten. Aanvullende controle is nodig.' : open, bron_ids: [] });
      continue;
    }
    const distinct = new Map();
    for (const match of matches) {
      const key = match.kanalen?.[0] ?? match.uitkomst ?? match.categorie;
      if (!distinct.has(key)) distinct.set(key, match);
    }
    for (const { source, passage, ...finding } of distinct.values()) {
      const id = 'broncontrole_' + gemeente.gemeentecode.toLowerCase() + '_' +
        createHash('sha256').update(source.url).digest('hex').slice(0, 12);
      const passages = bronnen[id]?.passages ?? [];
      bronnen[id] = { ...source, passages: [...new Set([...passages, passage])] };
      bevindingen.push({ gemeentecode: gemeente.gemeentecode, ...finding, bron_ids: [id] });
    }
  }
  return { gemeente, peildatum, bevindingen, bronnen };
}

async function main() {
  const [harvestPath, dir = 'harvest/broncontrole'] = process.argv.slice(2);
  if (!harvestPath) throw new Error('Gebruik node scripts/controleer-bronnen.mjs HARVEST.json [UITVOERMAP]');
  const run = JSON.parse(await readFile(harvestPath, 'utf8'));
  const base = await readSnapshot();
  const checkedOn = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  if (run.gemeenten.length !== run.gemeenten_in_register || !run.gemeenten.length) throw new Error('Landelijke zoekronde vereist');
  const reviewed = new Set(base.gemeenten.map(row => row.gemeentecode));
  const ordered = run.gemeenten.toSorted((a, b) => a.naam.localeCompare(b.naam, 'nl'));
  const reports = new Array(ordered.length);
  const stored = new Map();
  let next = 0;
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (next < ordered.length) {
      const index = next++;
      const row = ordered[index];
      const { naam, gemeentecode } = row;
      if (reviewed.has(gemeentecode) || !/^GM\d{4}$/.test(gemeentecode)) {
        reports[index] = { naam, gemeentecode, status: reviewed.has(gemeentecode) ? 'al_in_dataset' : 'code_ontbreekt' };
        continue;
      }
      const seen = new Set();
      const matches = [];
      const results = [];
      const hostname = row.website ? municipalHost(new URL(row.website).hostname) : null;
      for (const candidate of row.kandidaten) {
        const url = new URL(candidate.url);
        if (seen.has(url.href)) continue;
        seen.add(url.href);
        if (url.protocol !== 'https:' || url.username || url.password ||
            (url.hostname !== official && municipalHost(url.hostname) !== hostname)) continue;
        try {
          const page = await download(url);
          if (page.url.protocol !== 'https:' || (page.url.hostname !== official && municipalHost(page.url.hostname) !== hostname)) {
            throw new Error('Doorverwijzing buiten de bronwebsite');
          }
          const evidence = extract(candidate, page, base.jaarwisseling, checkedOn);
          results.push({ url: page.url.href, kandidaten: evidence.map(item => ({
            categorie: item.categorie, passage: item.passage, uitkomst: item.uitkomst,
          })) });
          matches.push(...evidence);
        } catch (error) {
          results.push({ url: url.href, probleem: error.message });
        }
      }
      const record = makeRecord(row, matches, checkedOn);
      const supported = record.bevindingen.some(fact => fact.status !== 'onbekend');
      reports[index] = { naam, gemeentecode, status: supported ? 'voorstel' : 'nader_te_controleren',
        open: record.bevindingen.filter(fact => fact.status === 'onbekend').map(fact => fact.categorie),
        broncontroles: results, zoekproblemen: row.problemen };
      if (supported) stored.set(index, record);
    }
  }));
  const batches = [];
  for (let first = 0; first < ordered.length; first += 20) {
    const records = Array.from({ length: 20 }, (_, offset) => stored.get(first + offset)).filter(Boolean);
    if (!records.length) continue;
    const slot = String(first / 20 + 1).padStart(2, '0');
    const batchDir = resolve(dir, 'batches', slot);
    await mkdir(batchDir, { recursive: true });
    for (const record of records) {
      await writeFile(resolve(batchDir, record.gemeente.gemeentecode + '.json'), JSON.stringify(record, null, 2) + '\n');
    }
    batches.push({ slot, gemeenten: records.map(record => record.gemeente) });
  }
  await mkdir(dir, { recursive: true });
  const output = { peildatum: checkedOn, jaarwisseling: base.jaarwisseling, batches, gemeenten: reports,
    probleem_gemeenteblad: run.gemeenteblad.probleem };
  await writeFile(resolve(dir, 'rapport.json'), JSON.stringify(output, null, 2) + '\n');
  console.log(ordered.length + ' gemeenten in de landelijke ronde, ' + stored.size + ' voorstellen in ' + batches.length + ' batches.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
