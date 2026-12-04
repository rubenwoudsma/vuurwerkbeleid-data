import { execFileSync } from 'node:child_process';
import { appendFile, readFile } from 'node:fs/promises';

const [file] = process.argv.slice(2);
const { base, decisions } = JSON.parse(await readFile(file, 'utf8'));
const repo = 'repos/' + process.env.GITHUB_REPOSITORY;
const api = (...args) => JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8' }));
const validSha = value => /^[a-f0-9]{40}$/.test(value);
if (!validSha(base)) throw new Error('Controle mist het commitnummer van de hoofdbranch');
let expected = base;
for (const { number, sha, open } of decisions) {
  if (open.length) continue;
  if (!Number.isSafeInteger(number) || number < 1 || !validSha(sha)) throw new Error('Ongeldig gecontroleerd voorstel');
  if (api(repo + '/git/ref/heads/main').object.sha !== expected) {
    throw new Error('De hoofdbranch is intussen gewijzigd. De overige voorstellen worden opnieuw gecontroleerd in de volgende run.');
  }
  const result = api('-X', 'PUT', repo + '/pulls/' + number + '/merge', '-f', 'sha=' + sha, '-f', 'merge_method=squash');
  if (!result.merged || !validSha(result.sha)) throw new Error('GitHub heeft het samenvoegen van #' + number + ' geweigerd');
  expected = result.sha;
  await appendFile(process.env.GITHUB_OUTPUT, 'gewijzigd=true\n');
  await appendFile(process.env.GITHUB_STEP_SUMMARY, '\n- #' + number + ' samengevoegd na broncontrole.\n');
}
