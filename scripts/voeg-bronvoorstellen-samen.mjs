import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

const [file] = process.argv.slice(2);
const { base, decisions } = JSON.parse(await readFile(file, 'utf8'));
const repository = process.env.GITHUB_REPOSITORY;
const repo = 'repos/' + repository;
const api = (...args) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));
const send = (method, endpoint, data) => JSON.parse(execFileSync('gh', ['api', '-X', method, endpoint, '--input', '-'],
  { encoding: 'utf8', input: JSON.stringify(data) }));
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const validSha = value => /^[a-f0-9]{40}$/.test(value);

async function mergeChecked(number, branch, head, previous) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const refSha = api(repo + '/git/ref/heads/' + branch).object.sha;
    if (refSha !== head) throw new Error('Voorstelbranch is gewijzigd');
    const proposalSha = api(repo + '/pulls/' + number).head.sha;
    if (proposalSha === head) {
      try {
        return api('-X', 'PUT', repo + '/pulls/' + number + '/merge', '-f', 'sha=' + head, '-f', 'merge_method=squash');
      } catch (error) {
        if (!/Head branch was modified.*HTTP 409/.test(String(error.stderr))) throw error;
      }
    } else if (proposalSha !== previous) {
      throw new Error('Pull request is gewijzigd sinds de broncontrole');
    }
    await delay(2000);
  }
  throw new Error('GitHub heeft de bijgewerkte pull request nog niet verwerkt: #' + number);
}
if (!validSha(base)) throw new Error('Controle mist het commitnummer van de hoofdbranch');
let expected = base;
for (const { number, sha, branch, open, repairs } of decisions) {
  if (open.length) continue;
  if (!Number.isSafeInteger(number) || number < 1 || !validSha(sha) ||
      !/^broncontrole\/\d{4}-\d{4}\/batch-\d{2}-[a-f0-9]{10}$/.test(branch)) throw new Error('Ongeldig gecontroleerd voorstel');
  if (api(repo + '/git/ref/heads/main').object.sha !== expected) {
    throw new Error('De hoofdbranch is intussen gewijzigd. De overige voorstellen worden opnieuw gecontroleerd in de volgende run.');
  }
  const proposal = api(repo + '/pulls/' + number);
  if (proposal.head.sha !== sha || proposal.head.ref !== branch || proposal.head.repo?.full_name !== repository ||
      proposal.base.ref !== 'main' || proposal.state !== 'open' || proposal.draft) {
    throw new Error('Voorstel #' + number + ' is intussen gewijzigd');
  }
  let head = sha;
  if (repairs.length) {
    const proposalFiles = api(repo + '/pulls/' + number + '/files?per_page=30');
    const season = branch.split('/')[1];
    const paths = new Set(proposalFiles.filter(file => file.status === 'added').map(file => file.filename));
    const pattern = new RegExp('^data/broncontrole/' + season + '/(GM\\d{4})\\.json$');
    const tree = repairs.map(({ path, record }) => {
      const code = path.match(pattern)?.[1];
      if (!code || !paths.delete(path) || (record && record.gemeente.gemeentecode !== code)) {
        throw new Error('Ongeldig herstelbestand in #' + number);
      }
      return { path, mode: '100644', type: 'blob',
        ...(record ? { content: JSON.stringify(record, null, 2) + '\n' } : { sha: null }) };
    });
    const parent = api(repo + '/git/commits/' + sha);
    const amended = send('POST', repo + '/git/trees', { base_tree: parent.tree.sha, tree });
    const commit = send('POST', repo + '/git/commits', {
      message: 'Verwerk de uitgebreide broncontrole', tree: amended.sha, parents: [sha],
    });
    if (!validSha(commit.sha)) throw new Error('GitHub gaf geen geldige herstelcommit terug');
    if (api(repo + '/git/ref/heads/' + branch).object.sha !== sha) throw new Error('Voorstelbranch is gewijzigd');
    send('PATCH', repo + '/git/refs/heads/' + branch, { sha: commit.sha, force: false });
    head = commit.sha;
  }
  const result = await mergeChecked(number, branch, head, sha);
  if (!result.merged || !validSha(result.sha)) throw new Error('GitHub heeft het samenvoegen van #' + number + ' geweigerd');
  expected = result.sha;
  await appendFile(process.env.GITHUB_OUTPUT, 'gewijzigd=true\n');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, '\n- #' + number + ' samengevoegd na broncontrole.\n');
  const ref = 'refs/heads/' + branch;
  try {
    if (git('ls-remote', '--heads', 'origin', ref).split(/\s+/)[0] === head) {
      git('push', '--force-with-lease=' + ref + ':' + head, 'origin', ':' + ref);
      await appendFile(process.env.GITHUB_STEP_SUMMARY, '  Voorstelbranch verwijderd.\n');
    }
  } catch {
    console.warn('::warning::Voorstelbranch van #' + number + ' kon na de merge niet worden verwijderd.');
  }
}
