import { execFileSync } from 'node:child_process';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { download, municipalityWebsite, sourceText } from './harvest.mjs';
import { readSnapshot } from './lees-peiling.mjs';
import { extract } from './controleer-bronnen.mjs';
import { channelRules, evidenceExcerpt, policyEvidence, policyTexts, reportingUseText } from './bronregels.mjs';

const unknownTexts = new Map([
  ['meldroute:vuurwerkoverlast', 'Een concrete meldroute voor vuurwerkoverlast bleef open.'],
  ['gebruik_meldingen:vuurwerkoverlast', 'Het gebruik van meldingen bleef open.'],
  ['maatregel:ontheffingen', 'Het beleid voor F2-ontheffingen bleef open.'],
]);
const policyKey = 'maatregel:ontheffingen';
const officialPrefix = 'https://zoek.officielebekendmakingen.nl/gmb-';
const normalize = text => text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const hostname = url => url.hostname.toLowerCase().replace(/^www\./, '');
const keyOf = row => row.categorie + ':' + row.onderwerp;
const policyAnchor = /(?:tenzij|maximaal|ten hoogste|geen gebruik|geen ontheffing)/i;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const api = (...args) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));

function meta(html, name) {
  const tag = [...html.matchAll(/<meta\b[^>]*>/gi)].map(match => match[0])
    .find(text => text.includes('name="' + name + '"'));
  return tag?.match(/\scontent="([^"]+)"/i)?.[1];
}

function readPolicy(record, source, body, season) {
  const year = season.slice(0, 4);
  const endYear = season.slice(-4);
  const seasonMention = new RegExp('\\b' + year + '\\s*[-–/]\\s*' + endYear + '\\b');
  const publisher = meta(body, 'DC.creator');
  if (!publisher || normalize(sourceText(publisher).join(' ')) !== normalize(record.gemeente.naam)) {
    throw new Error('uitgever wijkt af van de gemeente');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(source.publicatiedatum) || meta(body, 'DCTERMS.available') !== source.publicatiedatum ||
      source.publicatiedatum < year + '-08-01' || source.publicatiedatum > record.peildatum) {
    throw new Error('publicatiedatum sluit niet aan op de peiling');
  }
  const lines = sourceText(body);
  const title = lines.find(line => /^(?:rectificatie:\s*)?beleidsregel.*(?:vuurwerk|veilige jaarwisseling)/i.test(line));
  if (!title || normalize(title) !== normalize(source.titel)) throw new Error('titel geen bevestigde lokale beleidsregel');
  const policy = policyEvidence(lines);
  if (!policy) throw new Error('besluit bevat geen eenduidige ontheffingsregel');
  const hasSeason = lines.some(line => seasonMention.test(line));
  const otherSeason = lines.some(line => /\b20\d{2}\s*[-–/]\s*20\d{2}\b/.test(line));
  const ongoing = !otherSeason && lines.some(line =>
    /\bin werking\b.{0,50}\b(?:bekendmaking|publicatie)\b|\b(?:bekendmaking|publicatie)\b.{0,55}\bin werking\b/i.test(line));
  if (!hasSeason && !ongoing) throw new Error('geldigheid voor de jaarwisseling is onduidelijk');
  return policy;
}

export function checkPolicy(record, source, body, season, outcome = 'geen_ontheffingen') {
  try {
    const policy = readPolicy(record, source, body, season);
    if (policy.uitkomst !== outcome) return 'de bron noemt uitzonderingen of een maximumaantal';
    if (!source.passages.some(passage => normalize(policy.passage).includes(normalize(passage)))) {
      return 'geen overeenkomende besluitpassage';
    }
    return null;
  } catch (error) {
    return error.message;
  }
}

async function checkRecord(path, record, snapshot, municipalities, today, repair) {
  const { gemeente, peildatum, bevindingen, bronnen } = record;
  const year = snapshot.jaarwisseling.slice(0, 4);
  const code = path.split('/').at(-1).slice(0, -5);
  if (gemeente.gemeentecode !== code || gemeente.groep !== 'landelijk' ||
      !municipalities.has(code) ||
      normalize(gemeente.naam) !== normalize(municipalities.get(code)).replace(/\s+\([a-z.]{1,6}\)$/, '') ||
      !/^\d{4}-\d{2}-\d{2}$/.test(peildatum) || !Number.isFinite(Date.parse(peildatum)) ||
      new Date(peildatum).toISOString().slice(0, 10) !== peildatum || peildatum < snapshot.peildatum || peildatum > today) {
    throw new Error('gemeentecode of peildatum sluit niet aan op de peiling');
  }
  const keys = new Set(bevindingen.map(keyOf));
  if (keys.size !== 3 || [...keys].some(key => !unknownTexts.has(key)) ||
      bevindingen.some(row => row.gemeentecode !== code)) throw new Error('inhoud vraagt inhoudelijke beoordeling');
  const verified = [];
  const verifiedSources = {};
  const changes = [];
  const pages = new Map();
  let website;
  for (const row of bevindingen) {
    const key = keyOf(row);
    if (row.status === 'onbekend' && !row.bron_ids.length && !row.kanalen && !row.uitkomst &&
        (unknownTexts.get(key) === row.toelichting ||
          row.toelichting === 'De gevonden bronnen geven verschillende uitkomsten. Aanvullende controle is nodig.')) {
      verified.push(row);
      continue;
    }
    const channel = row.kanalen?.length === 1 ? channelRules.get(row.kanalen[0]) : null;
    const machineClaim = key === policyKey
      ? row.status === 'besloten' && Object.values(policyTexts).includes(row.toelichting) &&
        ['geen_ontheffingen', 'onder_voorwaarden'].includes(row.uitkomst)
      : row.status === 'bevestigd' && (key.startsWith('meldroute:')
        ? channel && row.toelichting === 'De bron noemt ' + channel[0] + ' als meldroute voor vuurwerkoverlast.'
        : row.toelichting === reportingUseText);
    if (!machineClaim || row.bron_ids.length !== 1) throw new Error('bevinding wijkt af van de automatisch gemaakte voorstellen');
    const id = row.bron_ids[0];
    const source = bronnen[id];
    const url = new URL(source.url);
    if (Object.hasOwn(snapshot.bronnen, id) || !new RegExp('^broncontrole_' + code.toLowerCase() + '_[a-f0-9]{12}$').test(id) ||
        url.protocol !== 'https:' || url.username || url.password || url.port ||
        !Array.isArray(source.passages) || !source.passages.length || source.passages.some(p => typeof p !== 'string' || p.length < 20)) {
      throw new Error('ongeldige of dubbele bronverwijzing');
    }
    if (key === policyKey) {
      if (!source.url.startsWith(officialPrefix + year + '-') ||
          !/^\d+\.html$/.test(source.url.slice((officialPrefix + year + '-').length))) {
        throw new Error('ontheffingenbeleid vraagt een lokale formele publicatie');
      }
    } else {
      website ??= await municipalityWebsite(gemeente.naam, code);
      if (!website || hostname(website) !== hostname(url)) throw new Error('website wijkt af van het gemeenteregister');
    }
    if (!pages.has(id)) pages.set(id, await download(url));
    const page = pages.get(id);
    if (page.url.href !== source.url) throw new Error('de bron is doorgestuurd');
    let updated = row;
    let passage;
    if (key === policyKey) {
      try {
        const evidence = readPolicy(record, source, page.body, snapshot.jaarwisseling);
        passage = evidenceExcerpt(evidence.passage, evidence.toelichting === policyTexts.conditional ? /\btenzij\b/i : policyAnchor);
        updated = { ...row, uitkomst: evidence.uitkomst, toelichting: evidence.toelichting };
      } catch (error) {
        if (!repair) throw error;
        changes.push(key + ' · ' + error.message);
      }
    } else {
      const liveTitle = page.body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1];
      if (!liveTitle || normalize(sourceText(liveTitle).join(' ')) !== normalize(source.titel)) {
        throw new Error('titel van gemeentelijke bron is gewijzigd');
      }
      const facts = extract({ titel: source.titel }, page, snapshot.jaarwisseling, peildatum);
      const fact = facts.find(item => keyOf(item) === key && item.kanalen?.[0] === row.kanalen?.[0] &&
        item.source.publicatiedatum === source.publicatiedatum);
      passage = fact?.passage;
    }
    if (!passage) {
      if (!changes.some(change => change.startsWith(key + ' ·'))) changes.push(key + ' · bron ondersteunt de bevinding onvoldoende');
      continue;
    }
    const sourceLines = sourceText(page.body);
    const attested = source.passages.some(excerpt => sourceLines.some(line =>
      normalize(line).includes(normalize(excerpt)) && normalize(line).includes(normalize(passage))));
    if (!attested || updated.uitkomst !== row.uitkomst || updated.toelichting !== row.toelichting) {
      changes.push(key + (updated.uitkomst !== row.uitkomst ? ' · besluit gecorrigeerd naar ' + updated.uitkomst : ' · bronpassage bijgewerkt'));
    }
    const passages = verifiedSources[id]?.passages ?? [];
    verifiedSources[id] = { ...source, passages: [...new Set([...passages, ...(!repair ? source.passages : [passage])])] };
    verified.push(updated);
  }
  if (!changes.length) return { changes };
  for (const [key, toelichting] of unknownTexts) {
    if (verified.some(row => keyOf(row) === key)) continue;
    const [categorie, onderwerp] = key.split(':');
    verified.push({ gemeentecode: code, categorie, onderwerp, status: 'onbekend', toelichting, bron_ids: [] });
  }
  const replacement = verified.some(row => row.status !== 'onbekend')
    ? { gemeente, peildatum, bevindingen: verified, bronnen: verifiedSources }
    : null;
  return { changes, replacement };
}

async function main() {
  const [output, only = '', repairFlag = 'false'] = process.argv.slice(2);
  const repair = repairFlag === 'true';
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
    const decision = { number: pr.number, sha: pr.head.sha, branch: pr.head.ref, open: [], repairs: [], changes: [], gemeenten: 0 };
    try {
      const files = api('repos/' + repository + '/pulls/' + pr.number + '/files?per_page=30');
      if (!files.length || files.length > 20 || files.some(file => file.status !== 'added' || !pathPattern.test(file.filename))) {
        throw new Error('voorstel verandert andere bestanden dan nieuwe gemeentelijke gegevens');
      }
      git('fetch', '--no-tags', 'origin', 'refs/pull/' + pr.number + '/head');
      if (git('rev-parse', 'FETCH_HEAD') !== pr.head.sha) throw new Error('voorstel is intussen gewijzigd');
      const codes = [];
      for (const file of files) {
        const code = file.filename.split('/').at(-1).slice(0, -5);
        const entry = git('ls-tree', pr.head.sha, '--', file.filename);
        if (!entry.startsWith('100644 blob ' + file.sha + '\t')) throw new Error('bestand heeft een onverwacht formaat of versie');
        if (known.has(code)) throw new Error('gemeente is al gepubliceerd of zit in een eerder voorstel');
        const record = JSON.parse(git('show', pr.head.sha + ':' + file.filename));
        try {
          const result = await checkRecord(file.filename, record, snapshot, municipalities, today, repair);
          if (result.changes.length) {
            const messages = result.changes.map(reason => code + ' – ' + reason);
            if (repair) {
              decision.changes.push(...messages);
              decision.repairs.push({ path: file.filename, record: result.replacement });
            } else {
              decision.open.push(...messages);
            }
          }
          if (result.replacement !== null) codes.push(code);
        } catch (error) {
          decision.open.push(code + ' – ' + error.message.split('\n')[0]);
        }
      }
      decision.gemeenten = codes.length;
      if (!codes.length) decision.open.push('geen voldoende onderbouwde bevinding over');
      if (!decision.open.length) {
        for (const code of codes) known.add(code);
      }
    } catch (error) {
      decision.open.push(error.message.split('\n')[0]);
    }
    decisions.push(decision);
  }
  await writeFile(output, JSON.stringify({ base, decisions }, null, 2) + '\n');
  const lines = ['## Controle van bronvoorstellen', ''];
  for (const item of decisions) {
    lines.push('- #' + item.number + (item.open.length ? ' blijft open · ' + item.open.join(' · ') : ' voldoet aan de controles (' + item.gemeenten + ' gemeenten)'));
    for (const change of item.changes) lines.push('  - ' + change);
  }
  if (!decisions.length) lines.push('Geen open bronvoorstellen.');
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
