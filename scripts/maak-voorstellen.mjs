import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readSnapshot } from './lees-peiling.mjs';

const root = process.argv[2] ?? 'harvest/broncontrole';
const report = JSON.parse(await readFile(resolve(root, 'rapport.json'), 'utf8'));
const snapshot = await readSnapshot();
if (report.jaarwisseling !== snapshot.jaarwisseling) throw new Error('De basispeiling is intussen gewijzigd');
const season = report.jaarwisseling.replace('/', '-');
const destination = 'data/broncontrole/' + season;
const reviewed = new Set(snapshot.gemeenten.map(row => row.gemeentecode));
const runUrl = process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY + '/actions/runs/' + process.env.GITHUB_RUN_ID;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const gh = (...args) => execFileSync('gh', args, { encoding: 'utf8' }).trim();
const markdown = value => String(value).replace(/[<>\[\]#\r\n|]/g, ' ').trim();
const branches = JSON.parse(gh('pr', 'list', '--state', 'open', '--base', 'main', '--limit', '100', '--json', 'headRefName'))
  .map(pr => pr.headRefName);
const base = git('rev-parse', 'origin/main');
if (base !== git('rev-parse', 'HEAD')) throw new Error('De voorstellen vereisen de actuele hoofdbranch');
const results = [];
let creationDisabled = false;

for (const { slot, gemeenten } of report.batches) {
  if (!/^\d{2}$/.test(slot)) throw new Error('Ongeldig batchnummer');
  const pending = gemeenten.filter(gemeente => !reviewed.has(gemeente.gemeentecode));
  const prefix = 'broncontrole/' + season + '/batch-' + slot + '-';
  if (!pending.length || branches.some(branch => branch.startsWith(prefix))) continue;
  const codes = pending.map(gemeente => gemeente.gemeentecode);
  if (!codes.every(code => /^GM\d{4}$/.test(code))) throw new Error('Ongeldige gemeentecode');
  const branch = prefix + createHash('sha256').update(codes.join(',')).digest('hex').slice(0, 10);
  const prior = JSON.parse(gh('pr', 'list', '--head', branch, '--state', 'all', '--json', 'number'));
  if (prior.length) continue;

  const ref = 'refs/heads/' + branch;
  const paths = codes.map(code => destination + '/' + code + '.json');
  const commitTitle = 'Bronvoorstel jaarwisseling ' + report.jaarwisseling + ' · batch ' + slot;
  const exists = Boolean(git('ls-remote', '--heads', 'origin', ref));
  let records;
  if (exists) {
    git('fetch', 'origin', ref);
    const changed = git('diff-tree', '--root', '--no-commit-id', '--name-only', '-r', 'FETCH_HEAD').split(/\r?\n/).sort();
    if (git('log', '-1', '--format=%s', 'FETCH_HEAD') !== commitTitle ||
        changed.join('\n') !== paths.toSorted().join('\n')) {
      throw new Error('Een bestaande voorstelbranch heeft andere bestanden: ' + branch);
    }
    records = paths.map(path => JSON.parse(git('show', 'FETCH_HEAD:' + path)));
  } else {
    git('switch', '--detach', base);
    await mkdir(destination, { recursive: true });
    records = [];
    for (const [index, code] of codes.entries()) {
      const sourcePath = resolve(root, 'batches', slot, code + '.json');
      const record = JSON.parse(await readFile(sourcePath, 'utf8'));
      if (record.gemeente.gemeentecode !== code || record.peildatum !== report.peildatum) {
        throw new Error('Gegevens sluiten niet aan op het controlerapport');
      }
      records.push(record);
      await copyFile(sourcePath, paths[index]);
    }
    await readSnapshot();
    git('add', '--', ...paths);
    git('commit', '-m', commitTitle);
    git('push', 'origin', 'HEAD:' + ref);
  }

  const lines = [
    'Automatisch bronvoorstel ter beoordeling voor ' + report.jaarwisseling + '.',
    'Peildatum ' + records[0].peildatum + '. De kaart wordt bijgewerkt zodra dit voorstel wordt samengevoegd.',
    '', 'Controleer per bevinding de bronpassage, context en lokale geldigheid. Open punten staan in het dossier.',
    '', '[Landelijk controlerapport en kandidaatbronnen](' + runUrl + ')', '',
  ];
  for (const record of records) {
    lines.push('### ' + markdown(record.gemeente.naam), '');
    for (const finding of record.bevindingen) {
      const links = finding.bron_ids.map(id => '<' + new URL(record.bronnen[id].url).href + '>').join(' · ');
      lines.push('- ' + markdown(finding.toelichting) + (links ? ' ' + links : ''));
    }
    lines.push('');
  }
  const bodyFile = resolve(root, 'voorstel-' + slot + '.md');
  await writeFile(bodyFile, lines.join('\n'), 'utf8');
  const title = 'Broncontrole ' + report.jaarwisseling + ' · ' + pending[0].naam + ' t/m ' + pending.at(-1).naam;
  if (!creationDisabled) {
    try {
      const link = gh('pr', 'create', '--base', 'main', '--head', branch, '--title', title, '--body-file', bodyFile);
      results.push('- [' + markdown(title) + '](' + link + ')');
      continue;
    } catch (error) {
      if (!/GitHub Actions is not permitted to create or approve pull requests/i.test(String(error.stderr))) throw error;
      creationDisabled = true;
      console.warn('::warning::GitHub staat Actions nog niet toe pull requests te openen. De voorstelbranches worden bewaard.');
    }
  }
  const compare = process.env.GITHUB_SERVER_URL + '/' + process.env.GITHUB_REPOSITORY +
    '/compare/main...' + encodeURIComponent(branch) + '?expand=1';
  results.push('- [' + markdown(title) + ' · voorstelbranch](' + compare + ')');
}
const heading = creationDisabled ? 'Voorstelbranches ter beoordeling' : 'Pull requests ter beoordeling';
const summary = ['## ' + heading, '', ...results, ''].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, summary);
