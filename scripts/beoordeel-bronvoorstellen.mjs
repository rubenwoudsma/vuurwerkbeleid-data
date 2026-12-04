import { execFileSync } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { download, sourceText } from './harvest.mjs';
import { readSnapshot } from './lees-peiling.mjs';

const unknownTexts = new Map([
  ['meldroute:vuurwerkoverlast', 'Een concrete meldroute voor vuurwerkoverlast bleef open.'],
  ['gebruik_meldingen:vuurwerkoverlast', 'Het gebruik van meldingen bleef open.'],
]);
const policyText = 'De beleidsregel vermeldt dat de burgemeester geen vuurwerkontheffingen verleent.';
const policyKey = 'maatregel:ontheffingen';
const officialPrefix = 'https://zoek.officielebekendmakingen.nl/gmb-';
const normalize = text => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const api = (...args) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));

function meta(html, name) {
  const tag = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => match[0])
    .find(text => text.includes('name="' + name + '"'));
  return tag?.match(/\scontent="([^"]+)"/i)?.[1];
}

export function checkPolicy(record, source, body, season) {
  const year = season.slice(0, 4);
  const endYear = season.slice(-4);
  const seasonMention = new RegExp('\\b' + year + '\\s*[-–/]\\s*' + endYear + '\\b');
  const publisher = meta(body, 'DC.creator');
  if (!publisher || normalize(sourceText(publisher).join(' ')) !== normalize(record.gemeente.naam)) {
    return 'uitgever wijkt af van de gemeente';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source.publicatiedatum) || meta(body, 'DCTERMS.available') !== source.publicatiedatum ||
      source.publicatiedatum < year + '-08-01' || source.publicatiedatum > record.peildatum) {
    return 'publicatiedatum sluit niet aan op de peiling';
  }
  const lines = sourceText(body);
  const title = lines.find(line => /^beleidsregel.*(?:vuurwerk|veilige jaarwisseling)/i.test(line));
  if (!title || normalize(title) !== normalize(source.titel)) return 'titel geen bevestigde lokale beleidsregel';
  if (lines.some(line => /\b(?:tenzij|in beginsel|bijzondere omstandigheden|afwijk\w*)\b/i.test(line) &&
      /\b(?:ontheffing\w*|nulbeleid)\b/i.test(line)) ||
      lines.some(line => /\b(?:maximaal|ten hoogste)\b.{0,65}\b(?:ontheffing\w*|vuurwerkactiviteiten)\b/i.test(line))) {
    return 'de bron noemt uitzonderingen of een maximumaantal';
  }
  const decisions = lines.filter(line =>
    /\bde burgemeester\b.{0,100}\b(?:verleent|zal)\b.{0,85}\bgeen ontheffing(?:en)?\b/i.test(line) ||
    /\bde burgemeester\b.{0,100}\bmaakt\b.{0,65}\bgeen gebruik\b.{0,70}\b(?:ontheff\w*|bevoegdheid)\b/i.test(line));
  if (!decisions.some(line => (seasonMention.test(line) || seasonMention.test(title)) &&
      source.passages.some(passage => normalize(line).includes(normalize(passage))))) {
    return 'geen overeenkomende besluitpassage met expliciete jaarwisseling';
  }
  return null;
}

async function checkRecord(path, record, snapshot, municipalities, today) {
  const { gemeente, peildatum, bevindingen, bronnen } = record;
  const year = snapshot.jaarwisseling.slice(0, 4);
  const code = path.split('/').at(-1).slice(0, -5);
  if (gemeente.gemeentecode !== code || gemeente.groep !== 'landelijk' ||
      !municipalities.has(code) || normalize(gemeente.naam) !== normalize(municipalities.get(code)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(peildatum) || !Number.isFinite(Date.parse(peildatum)) ||
      new Date(peildatum).toISOString().slice(0, 10) !== peildatum || peildatum < snapshot.peildatum || peildatum > today) {
    return 'gemeentecode of peildatum sluit niet aan op de peiling';
  }
  const keys = new Set(bevindingen.map(row => row.categorie + ':' + row.onderwerp));
  if (bevindingen.length !== 3 || keys.size !== 3 || ![...unknownTexts.keys(), policyKey].every(key => keys.has(key)) ||
      bevindingen.some(row => row.gemeentecode !== code)) return 'inhoud vraagt inhoudelijke beoordeling';
  for (const row of bevindingen) {
    const key = row.categorie + ':' + row.onderwerp;
    if (key !== policyKey && (row.status !== 'onbekend' || row.bron_ids.length || row.kanalen || row.uitkomst ||
        unknownTexts.get(key) !== row.toelichting)) return 'meldroute of meldgebruik vraagt inhoudelijke beoordeling';
  }
  const policy = bevindingen.find(row => row.categorie === 'maatregel');
  if (policy.status !== 'besloten' || policy.uitkomst !== 'geen_ontheffingen' ||
      policy.toelichting !== policyText || policy.bron_ids.length !== 1 || Object.keys(bronnen).length !== 1) {
    return 'de maatregel valt buiten de automatische beslisregels';
  }
  const id = policy.bron_ids[0];
  const source = bronnen[id];
  if (!source || Object.hasOwn(snapshot.bronnen, id) || !/^broncontrole_gm\d{4}_[a-f0-9]{12}$/.test(id) ||
      !source.url?.startsWith(officialPrefix + year + '-') ||
      !/^\d+\.html$/.test(source.url.slice((officialPrefix + year + '-').length)) ||
      !Array.isArray(source.passages) || source.passages.length !== 1 || source.passages[0].length < 40) {
    return 'ongeldige of dubbele bronverwijzing';
  }
  const page = await download(source.url);
  if (page.url.href !== source.url) return 'de publicatie is doorgestuurd';
  return checkPolicy(record, source, page.body, snapshot.jaarwisseling);
}

async function main() {
  const [output, only = ''] = process.argv.slice(2);
  const repository = process.env.GITHUB_REPOSITORY;
  if (!output || (only && !/^[1-9]\d*$/.test(only))) throw new Error('Gebruik uitvoerbestand en eventueel een pull-requestnummer');
  const snapshot = await readSnapshot();
  const { grenzen } = JSON.parse(await readFile('kaart/gemeentegrenzen-' + snapshot.jaarwisseling.slice(0, 4) + '.json', 'utf8'));
  const municipalities = new Map(grenzen.map(([code, naam]) => [code, naam]));
  const period = snapshot.jaarwisseling.replace('/', '-');
  const prefix = 'data/broncontrole/' + period + '/';
  const branch = new RegExp('^broncontrole/' + period + '/batch-\\d{2}-[a-f0-9]{10}$');
  const pathPattern = new RegExp('^' + prefix + 'GM\\d{4}\\.json$');
  const known = new Set(snapshot.gemeenten.map(row => row.gemeentecode));
  const base = git('rev-parse', 'HEAD');
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  const list = only ? [api('repos/' + repository + '/pulls/' + only)]
    : api('repos/' + repository + '/pulls?state=open&base=main&per_page=100');
  const eligible = list.filter(pr => pr.state === 'open' && !pr.draft && pr.base.ref === 'main' &&
    pr.head.repo?.full_name === repository && branch.test(pr.head.ref));
  if (only && !eligible.length) throw new Error('Dit pull request valt buiten de automatische broncontrole');
  const decisions = [];
  for (const pr of eligible.sort((a, b) => a.number - b.number)) {
    const decision = { number: pr.number, sha: pr.head.sha, open: [] };
    try {
      const files = api('repos/' + repository + '/pulls/' + pr.number + '/files?per_page=30');
      if (!files.length || files.length > 20 || files.some(file => file.status !== 'added' || !pathPattern.test(file.filename))) {
        throw new Error('voorstel verandert andere bestanden dan nieuwe gemeentelijke gegevens');
      }
      git('fetch', '--no-tags', 'origin', 'refs/pull/' + pr.number + '/head');
      if (git('rev-parse', 'FETCH_HEAD') !== pr.head.sha) throw new Error('voorstel is intussen gewijzigd');
      const records = [];
      for (const file of files) {
        const code = file.filename.split('/').at(-1).slice(0, -5);
        const entry = git('ls-tree', pr.head.sha, '--', file.filename);
        if (!entry.startsWith('100644 blob ' + file.sha + '\t')) throw new Error('bestand heeft een onverwacht formaat of versie');
        if (known.has(code)) throw new Error('gemeente is al gepubliceerd of zit in een eerder voorstel');
        const record = JSON.parse(git('show', pr.head.sha + ':' + file.filename));
        records.push(record);
        try {
          const reason = await checkRecord(file.filename, record, snapshot, municipalities, today);
          if (reason) decision.open.push(code + ' – ' + reason);
        } catch {
          decision.open.push(code + ' – bron of dossier kon niet worden gecontroleerd');
        }
      }
      if (!decision.open.length) {
        for (const { gemeente } of records) known.add(gemeente.gemeentecode);
      }
    } catch (error) {
      decision.open.push(error.message.split('\n')[0]);
    }
    decisions.push(decision);
  }
  await writeFile(output, JSON.stringify({ base, decisions }, null, 2) + '\n');
  const lines = ['## Controle van bronvoorstellen', ''];
  for (const item of decisions) {
    lines.push('- #' + item.number + (item.open.length ? ' blijft open · ' + item.open.join(' · ') : ' voldoet aan de controles'));
  }
  if (!decisions.length) lines.push('Geen open bronvoorstellen.');
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
