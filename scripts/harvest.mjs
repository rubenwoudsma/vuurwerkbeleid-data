import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readSnapshot } from './lees-peiling.mjs';

const register = 'https://organisaties.overheid.nl/Gemeenten/';
const officialSearch = 'https://repository.overheid.nl/sru';
const outputDirectory = fileURLToPath(new URL('../harvest/', import.meta.url));
const paths = [
  '/vuurwerk', '/landelijk-vuurwerkverbod', '/jaarwisseling', '/oud-en-nieuw',
  '/vuurwerkoverlast', '/vuurwerkoverlast-melden', '/melding-openbare-ruimte', '/melding-doen', '/meldingen',
];
const extraPaths = [
  '/vuurwerkverbod', '/vuurwerk-afsteken', '/vuurwerk-melden', '/overlast-vuurwerk',
  '/veilige-jaarwisseling', '/jaarwisseling-en-vuurwerk', '/oudennieuw', '/vuurwerk-en-carbid',
  '/veiligheid/jaarwisseling', '/veiligheid/vuurwerk', '/nieuws/vuurwerkverbod',
  '/nieuws/jaarwisseling', '/overlast-melden', '/melding-overlast',
];
const fireworks = /vuurwerk|carbid/i;
const yearEnd = /jaarwisseling|oud[ -]+en[ -]+nieuw/i;
const reporting = /meld(?:en|ing|punt)|buitenbeter|zo[ -]+gemeld/i;
const publicSpace = /openbare[ -]+ruimte|melding[ -]+over[ -]+overlast|overlast[ -]+melden/i;
const generalReporting = /\bmelding(?:en)?[ -]+(?:over[ -]+de[ -]+|in[ -]+de[ -]+)?openbare[ -]+ruimte\b|\bmelding[ -]+over[ -]+overlast\b/i;
const measures = /cameratoezicht|extra[ -]+toezicht|handhaving|ontheffing|inleveractie|lichtmast/i;
const noPage = /pagina (?:is )?niet gevonden|pagina bestaat niet|page not found|toegang geweigerd|just a moment|^404\b/i;
const publicationHosts = new Set(['zoek.officielebekendmakingen.nl', 'lokaleregelgeving.overheid.nl']);

function decode(text) {
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euml: 'ë', eacute: 'é', iuml: 'ï', rsquo: '’', ndash: '–' };
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (!entity.startsWith('#')) return entities[entity.toLowerCase()] ?? whole;
    const hex = entity[1].toLowerCase() === 'x';
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function visible(html) {
  return decode(html.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function webUrl(value, base) {
  try {
    const url = new URL(decode(value.trim()), base);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    return url;
  } catch {
    return null;
  }
}

function links(html, base) {
  return Array.from(html.matchAll(/<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi),
    ([, double, single, unquoted, label]) => ({ url: webUrl(double ?? single ?? unquoted, base), label: visible(label) }))
    .filter(({ url }) => url);
}

function sameSite(a, b) {
  return a.hostname.replace(/^www\./, '') === b.hostname.replace(/^www\./, '');
}

function linkScore(url, label = '') {
  const text = `${url.pathname} ${label}`;
  if (fireworks.test(text) || yearEnd.test(text)) return 3;
  if (publicSpace.test(text) || (reporting.test(text) && /overlast/i.test(text))) return 2;
  return /melding[ -]+doen|^\/meldingen\/?$|bekendmakingen/i.test(text) ? 1 : 0;
}

function candidate({ url, body }, reason) {
  const heading = visible(body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '');
  const title = visible(body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? '');
  if (!(heading || title) || noPage.test(heading) || noPage.test(title)) return null;

  const main = body.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? body;
  const content = visible(main.replace(/<(nav|header|footer)\b[^>]*>[\s\S]*?<\/\1>/gi, ' '));
  const subject = `${url.pathname} ${heading || title}`;
  const subjects = [];
  if (reporting.test(content) && (generalReporting.test(subject) || (fireworks.test(content) && (yearEnd.test(subject) || fireworks.test(subject))))) {
    subjects.push('meldroute');
  }
  if ((yearEnd.test(subject) || fireworks.test(subject) || reason === 'officiële_publicatie') &&
    (measures.test(content) || yearEnd.test(content) || reason === 'officiële_publicatie')) {
    subjects.push('jaarwisselingsmaatregelen');
  }
  if (subjects.length === 0) return null;

  return { url: url.href, titel: heading || title, onderwerpen: subjects, gevonden_via: reason };
}

export async function download(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(8_000),
    headers: { 'User-Agent': 'Vuurwerkbeleid-data/0.1 (onderzoek naar openbare gemeentelijke informatie)' },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status}`);
  }
  // Begrens ook sitemaps zonder Content-Length.
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 3_000_000) {
      await reader.cancel();
      throw new Error('Publicatie groter dan 3 MB');
    }
    body += decoder.decode(value, { stream: true });
  }
  return { url: new URL(response.url), body: body + decoder.decode() };
}

export function sourceText(html) {
  const content = html.match(/<div\b[^>]*\bclass=["'][^"']*\bofficiele-publicatie\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/i)?.[1]
    ?? html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1]
    ?? html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1] ?? html;
  return content.replace(/<(nav|header|footer|aside|script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .split(/<\/(?:p|li|h[1-6]|tr|div|section|dt|dd)>|<br\s*\/?>/gi)
    .map(visible).filter(Boolean);
}

function municipalityLinks(html) {
  return [...new Map(links(html, register)
    .filter(({ url, label }) => url.origin === new URL(register).origin &&
      /^\/\d+\/[^/]+\/?$/.test(url.pathname) && /^Gemeente\s/i.test(label))
    .map(({ url, label }) => [url.pathname.split('/')[1], {
      registerpagina: url.href,
      naam: label.replace(/^Gemeente\s+/i, '').replace(/ \((?:[^()]|\([^()]*\))*\)$/, ''),
    }])).values()];
}

function municipalityDetails({ body, url }) {
  const text = visible(body);
  const code = text.match(/Organisatiecode\s+(gm\d{4})\b/i)?.[1]
    ?? body.match(/identifier\.overheid\.nl\/tooi\/id\/gemeente\/(gm\d{4})\b/i)?.[1];
  const internet = Array.from(body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi), match => match[1])
    .find(row => /^Internet\s/i.test(visible(row)));
  const website = links(internet ?? '', url).find(link => !sameSite(link.url, new URL(register)))?.url;
  return { gemeentecode: code?.toUpperCase() ?? null, website: website ?? null };
}

let municipalityIndex;
export async function municipalityWebsite(name, code) {
  municipalityIndex ??= download(register).then(page => municipalityLinks(page.body));
  const entries = await municipalityIndex;
  for (const entry of entries.filter(row => row.naam.toLowerCase() === name.toLowerCase())) {
    const detail = municipalityDetails(await download(entry.registerpagina));
    if (detail.gemeentecode === code) return detail.website;
  }
  return null;
}

function dateToUse(today = new Date()) {
  const [year, month] = today.toISOString().split('-').map(Number);
  return `${month < 8 ? year - 1 : year}-08-01`;
}

function xmlField(xml, name) {
  return decode(xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)<\/${name}>`))?.[1] ?? '').trim();
}

async function officialPublications(since, get, deep) {
  const url = new URL(officialSearch);
  const terms = deep
    ? 'jaarwisseling oudjaarsnacht vuurwerk vuurwerkoverlast vuurwerkverbod consumentenvuurwerk eindejaarsviering oudjaar nieuwjaarsnacht carbidschieten'
    : 'jaarwisseling oudjaarsnacht vuurwerk vuurwerkoverlast';
  const query = 'c.product-area = "officielepublicaties" and dt.title any "' + terms + '"'
    + ` and dt.available >= "${since}"`;
  url.search = new URLSearchParams({ operation: 'searchRetrieve', version: '2.0', query, maximumRecords: '50' });
  const publications = new Map();
  let start = 1;
  try {
    while (start) {
      url.searchParams.set('startRecord', String(start));
      const { body } = await get(url);
      if (!body.includes('<sru:numberOfRecords>') || body.includes('<sru:diagnostics')) {
        throw new Error(xmlField(body, 'diag:message') || 'Onverwacht antwoord van de zoekdienst');
      }
      for (const [, record] of body.matchAll(/<sru:record>([\s\S]*?)<\/sru:record>/g)) {
        const id = xmlField(record, 'dcterms:identifier');
        const title = xmlField(record, 'dcterms:title');
        const name = xmlField(record, 'dcterms:creator');
        if (!/^gmb-\d{4}-\d+$/.test(id) || !title || !name) continue;
        const published = xmlField(record, 'dcterms:available');
        publications.set(id, {
          uitgever: name,
          url: `https://zoek.officielebekendmakingen.nl/${id}.html`,
          titel: title,
          onderwerpen: ['jaarwisselingsmaatregelen'],
          gevonden_via: 'gemeenteblad_zoekdienst',
          ...(published ? { publicatiedatum: published } : {}),
        });
      }
      const next = Number(xmlField(body, 'sru:nextRecordPosition'));
      if (next && (next <= start || next > 5_000)) throw new Error('Publicatiezoekactie afgebroken bij ongeldige of te grote paginering');
      start = next;
    }
    return { publications: [...publications.values()], problem: null };
  } catch (error) {
    return { publications: [...publications.values()], problem: error.cause?.message ?? error.message };
  }
}

async function harvestMunicipality(entry, get, { deep, published }) {
  const result = { ...entry, gemeentecode: null, website: null, kandidaten: [], problemen: [] };
  const read = async (url, stage, trackError = true) => {
    try {
      return await get(url);
    } catch (error) {
      if (trackError || error.message !== 'HTTP 404') {
        result.problemen.push({ stap: stage, url: String(url), reden: error.cause?.message ?? error.message });
      }
      return null;
    }
  };
  const detail = await read(entry.registerpagina, 'register');
  if (!detail) return result;
  const { gemeentecode, website } = municipalityDetails(detail);
  result.gemeentecode = gemeentecode;
  result.website = website?.href ?? null;
  if (published.has(gemeentecode)) return { ...result, zoekstatus: 'al_in_dataset' };
  if (!gemeentecode || !website) {
    result.problemen.push({ stap: 'register', url: entry.registerpagina, reden: 'Gemeentecode of website ontbreekt op registerpagina' });
  }
  if (!website) return result;

  const home = await read(website, 'startpagina');
  const base = home?.url ?? website;
  const queue = new Map();
  const checked = new Set([base.href]);
  function enqueue(url, score, reason) {
    if (!checked.has(url.href) && score > (queue.get(url.href)?.score ?? 0)) {
      queue.set(url.href, { url, score, reason });
    }
  }

  function discover(page) {
    for (const { url, label } of links(page.body, page.url)) {
      const score = linkScore(url, label);
      if (sameSite(url, base) && score) enqueue(url, score + 3, 'gemeentelijke_link');
      if (publicationHosts.has(url.hostname) && (fireworks.test(label) || yearEnd.test(label))) {
        enqueue(url, 6, 'officiële_publicatie');
      }
    }
  }
  if (home) discover(home);

  // Een sitemap kan nieuwspagina's opleveren die niet vanaf de startpagina gelinkt zijn.
  const sitemap = await read(new URL('/sitemap.xml', base), 'sitemap', false);
  const locations = (xml) => Array.from(xml.matchAll(/<loc\b[^>]*>([\s\S]*?)<\/loc>/gi), ([, loc]) => webUrl(loc, base))
    .filter(url => url && sameSite(url, base));
  function addSitemapPages(xml) {
    for (const url of locations(xml)) {
      if (/\.xml(?:\.gz)?$/i.test(url.pathname)) continue;
      const score = linkScore(url);
      if (score) enqueue(url, score + 1, 'sitemap');
    }
  }
  if (sitemap) {
    addSitemapPages(sitemap.body);
    const children = locations(sitemap.body).filter(url => /\.xml$/i.test(url.pathname) && url.href !== sitemap.url.href);
    children.sort((a, b) => linkScore(b) - linkScore(a));
    for (const url of children.slice(0, deep ? 7 : 3)) {
      const child = await read(url, 'sitemap', false);
      if (child) addSitemapPages(child.body);
    }
  }
  for (const path of paths) enqueue(new URL(path, base), linkScore(new URL(path, base)), 'gangbaar_webadres');
  if (deep) {
    for (const path of extraPaths) enqueue(new URL(path, base), 2, 'gangbaar_webadres');
    const forms = [...(home?.body ?? '').matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)];
    for (const [, attributes, fields] of forms) {
      if (/\bmethod\s*=\s*['"]?post\b/i.test(attributes)) continue;
      const action = attributes.match(/\baction\s*=\s*["']([^"']+)["']/i)?.[1];
      const input = fields.match(/<input\b[^>]*(?:\btype\s*=\s*["']?search\b|\bname\s*=\s*["'](?:q|query|zoekterm|search|searchtext|keywords|keys|trefwoord)["'])[^>]*>/i)?.[0];
      const key = input?.match(/\bname\s*=\s*["']([\w-]+)["']/i)?.[1];
      if (!action || !key) continue;
      const url = webUrl(action, base);
      if (!url || !sameSite(url, base) || !/search|zoek/i.test(url.pathname)) continue;
      url.searchParams.set(key, 'vuurwerk');
      enqueue(url, 7, 'gemeentelijke_zoekfunctie');
    }
  }

  const found = new Map();
  for (let attempt = 0; queue.size && attempt < (deep ? 27 : 12); attempt++) {
    const ranked = [...queue.values()].sort((a, b) => b.score - a.score);
    // Reserveer vroege bezoeken voor zowel vuurwerk als een algemene meldroute.
    const next = attempt === 1 ? ranked.find(({ url }) => generalReporting.test(url.pathname)) ?? ranked[0] : ranked[0];
    queue.delete(next.url.href);
    checked.add(next.url.href);
    const page = await read(next.url, 'kandidaatpagina', next.reason !== 'gangbaar_webadres');
    if (!page || page.url.href === base.href) continue;
    if (!sameSite(page.url, base) && !publicationHosts.has(page.url.hostname)) continue;
    checked.add(page.url.href);
    queue.delete(page.url.href);
    if (deep && next.reason === 'gemeentelijke_zoekfunctie') {
      discover(page);
      continue;
    }
    const match = candidate(page, next.reason);
    if (match) {
      if (!found.has(match.url)) found.set(match.url, match);
      if (sameSite(page.url, base)) discover(page);
    }
    await delay(150);
  }
  result.kandidaten = [...found.values()];
  return result;
}

export async function collect({ get = download, names = [], since = dateToUse(), report = () => {},
  deep = false, published = new Set() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(since) || !Number.isFinite(Date.parse(since)) ||
    new Date(since).toISOString().slice(0, 10) !== since) throw new Error('Gebruik voor --vanaf een geldige datum in de vorm JJJJ-MM-DD');
  const index = await get(register);
  const entries = municipalityLinks(index.body);
  if (entries.length < 300) throw new Error(`Gemeenteregister lijkt onvolledig (${entries.length} gemeenten)`);

  const searchNames = names.map(name => name.trim().toLocaleLowerCase('nl'));
  const selected = searchNames.length ? entries.filter(entry => searchNames.includes(entry.naam.toLocaleLowerCase('nl'))) : entries;
  const unknown = searchNames.filter(name => !selected.some(entry => entry.naam.toLocaleLowerCase('nl') === name));
  if (unknown.length) throw new Error(`Onbekende gemeente in register: ${unknown.join(', ')}`);
  const results = new Array(selected.length);
  let next = 0;
  let completed = 0;
  report(`Gemeenten in register: ${entries.length}. Te onderzoeken: ${selected.length}.`);
  const search = officialPublications(since, get, deep);
  await Promise.all(Array.from({ length: Math.min(deep ? 14 : 8, selected.length) }, async () => {
    while (next < selected.length) {
      const index = next++;
      results[index] = await harvestMunicipality(selected[index], get, { deep, published });
      completed++;
      if (completed % 25 === 0 || completed === selected.length) report(`${completed} van ${selected.length} gemeenten doorzocht.`);
    }
  }));
  const { publications, problem } = await search;
  const normalize = name => name.normalize('NFKC').toLocaleLowerCase('nl').trim();
  const byName = new Map(results.map(result => [normalize(result.naam), result]));
  const unmatched = [];
  for (const publication of publications) {
    const municipality = byName.get(normalize(publication.uitgever));
    if (!municipality) {
      if (!searchNames.length) unmatched.push(publication);
      continue;
    }
    if (municipality.zoekstatus === 'al_in_dataset') continue;
    const existing = municipality.kandidaten.find(candidate => candidate.url === publication.url);
    if (existing) Object.assign(existing, publication);
    else municipality.kandidaten.push(publication);
  }
  return {
    verzameld_op: new Date().toISOString(),
    register,
    gemeenten_in_register: entries.length,
    aantal_gemeenten: results.length,
    aantal_opnieuw_doorzocht: results.filter(entry => entry.zoekstatus !== 'al_in_dataset').length,
    aantal_kandidaten: results.reduce((total, entry) => total + entry.kandidaten.length, 0),
    gemeenten_zonder_kandidaten: results.filter(entry => entry.zoekstatus !== 'al_in_dataset' && entry.kandidaten.length === 0).length,
    gemeenten_met_problemen: results.filter(entry => entry.problemen.length > 0).length,
    gemeenteblad: { zoekdienst: officialSearch, vanaf: since, probleem: problem, publicaties_zonder_koppeling: unmatched },
    gemeenten: results,
  };
}

async function main() {
  const { values } = parseArgs({
    options: { gemeente: { type: 'string', multiple: true }, vanaf: { type: 'string' },
      openstaand: { type: 'boolean' }, help: { type: 'boolean' } },
  });
  if (values.help) {
    console.log('Gebruik: node --use-system-ca scripts/harvest.mjs [--gemeente Huizen] [--vanaf JJJJ-MM-DD] [--openstaand]');
    return;
  }
  const published = values.openstaand ? new Set((await readSnapshot()).gemeenten.map(row => row.gemeentecode)) : new Set();
  const output = await collect({ names: values.gemeente, since: values.vanaf, report: console.log, deep: values.openstaand, published });
  await mkdir(outputDirectory, { recursive: true });
  const filename = resolve(outputDirectory, `${output.verzameld_op.replace(/[:.]/g, '-')}.json`);
  await writeFile(filename, JSON.stringify(output, null, 2) + '\n', { flag: 'wx' });
  console.log(`${output.aantal_kandidaten} bronkandidaten voor controle in ${filename}`);
  if (output.gemeenteblad.probleem) console.warn(`Gemeenteblad mogelijk onvolledig: ${output.gemeenteblad.probleem}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`Bronnen verzamelen mislukt: ${error.message}${error.cause?.message ? ` (${error.cause.message})` : ''}`);
    process.exitCode = 1;
  });
}
