import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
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

  const lines = [
    'Automatisch bronvoorstel ter beoordeling voor ' + report.jaarwisseling + '.',
    'Peildatum ' + report.peildatum + '. De kaart wordt bijgewerkt zodra dit voorstel wordt samengevoegd.',
    '', 'Controleer per bevinding de bronpassage, context en lokale geldigheid. Open punten staan in het dossier.',
    '', '[Landelijk controlerapport en kandidaatbronnen](' + runUrl + ')', '',
  ];
  git('switch', '--detach', base);
  await mkdir(destination, { recursive: true });
  for (const { naam, gemeentecode } of pending) {
    const file = gemeentecode + '.json';
    const sourcePath = resolve(root, 'batches', slot, file);
    const record = JSON.parse(await readFile(sourcePath, 'utf8'));
    if (record.gemeente.gemeentecode !== gemeentecode || record.peildatum !== report.peildatum) {
      throw new Error('Gegevens sluiten niet aan op het controlerapport');
    }
    await copyFile(sourcePath, resolve(destination, file));
    lines.push('### ' + markdown(naam), '');
    for (const finding of record.bevindingen) {
      const links = finding.bron_ids.map(id => '<' + new URL(record.bronnen[id].url).href + '>').join(' · ');
      lines.push('- ' + markdown(finding.toelichting) + (links ? ' ' + links : ''));
    }
    lines.push('');
  }
  await readSnapshot();
  git('add', '--', ...codes.map(code => destination + '/' + code + '.json'));
  git('commit', '-m', 'Bronvoorstel jaarwisseling ' + report.jaarwisseling + ' · batch ' + slot);
  const ref = 'refs/heads/' + branch;
  if (!git('ls-remote', '--heads', 'origin', ref)) git('push', 'origin', 'HEAD:' + ref);
  else {
    git('fetch', 'origin', ref);
    if (git('diff', '--name-only', 'FETCH_HEAD', 'HEAD', '--', destination)) {
      throw new Error('Een bestaande voorstelbranch heeft andere gegevens: ' + branch);
    }
  }
  const bodyFile = resolve(root, 'voorstel-' + slot + '.md');
  await writeFile(bodyFile, lines.join('\n'), 'utf8');
  console.log(gh('pr', 'create', '--base', 'main', '--head', branch, '--title',
    'Broncontrole ' + report.jaarwisseling + ' · ' + pending[0].naam + ' t/m ' + pending.at(-1).naam,
    '--body-file', bodyFile));
}
