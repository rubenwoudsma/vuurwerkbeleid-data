import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collect } from './harvest.mjs';

const register = 'https://organisaties.overheid.nl/Gemeenten/';
const detail = 'https://organisaties.overheid.nl/123/Gemeente_Bergen_L';
const website = 'https://bergen.example/';
const link = (url, label) => `<a href="${url}">${label}</a>`;

test('vindt bronkandidaten via gemeentelijke links, sitemap en beide pagina’s van het Gemeenteblad', async () => {
  const index = link(detail, 'Gemeente Bergen (L) (Bergen (L))')
    + Array.from({ length: 299 }, (_, i) => link(`/${1000 + i}/Gemeente_Proef`, `Gemeente Proef ${i}`)).join('');
  const pages = new Map([
    [register, index],
    [detail, `<table><tr><th>Internet</th><td>${link(website, 'Website')}</td></tr></table>Organisatiecode gm0893`],
    [website, link('/melding-openbare-ruimte', 'Melding openbare ruimte') + link('/jaarwisseling', 'Jaarwisseling')],
    [website + 'sitemap.xml', '<sitemapindex><sitemap><loc>https://bergen.example/nieuws.xml</loc></sitemap></sitemapindex>'],
    [website + 'nieuws.xml', '<urlset><url><loc>https://bergen.example/nieuws/vuurwerk-inleveren</loc></url></urlset>'],
    [website + 'melding-openbare-ruimte', '<main><h1>Melding openbare ruimte</h1><p>Vuurwerkoverlast melden.</p></main>'],
    [website + 'jaarwisseling', '<title>Pagina niet gevonden</title><h1>Pagina niet gevonden</h1><p>Jaarwisseling vuurwerk</p>'],
    [website + 'nieuws/vuurwerk-inleveren', '<main><h1>Vuurwerk inleveren</h1><p>Er komt een inleveractie.</p></main>'],
  ]);
  const starts = [];
  async function get(input) {
    const url = new URL(input);
    if (url.hostname === 'repository.overheid.nl') {
      const start = url.searchParams.get('startRecord');
      starts.push(start);
      assert.match(url.searchParams.get('query'), /dt\.available >= "2026-08-01"/);
      const record = `<sru:record>
        <dcterms:identifier>gmb-2026-${start}</dcterms:identifier>
        <dcterms:title>Besluit jaarwisseling ${start}</dcterms:title>
        <dcterms:creator scheme="OVERHEID.Gemeente">Bergen (L)</dcterms:creator>
        <dcterms:available>2026-12-01</dcterms:available>
      </sru:record>`;
      const next = start === '1' ? '<sru:nextRecordPosition>2</sru:nextRecordPosition>' : '';
      return { url, body: `<sru:numberOfRecords>2</sru:numberOfRecords>${record}${next}` };
    }
    if (!pages.has(url.href)) throw new Error('HTTP 404');
    return { url, body: pages.get(url.href) };
  }

  const output = await collect({ get, names: ['Bergen (L)'], since: '2026-08-01' });
  assert.equal(output.gemeenten_in_register, 300);
  assert.equal(output.aantal_gemeenten, 1);
  assert.equal(output.gemeenten[0].gemeentecode, 'GM0893');
  assert.equal(output.gemeenteblad.probleem, null);
  assert.deepEqual(starts, ['1', '2']);
  const candidates = output.gemeenten[0].kandidaten;
  assert.equal(candidates.length, 4);
  assert.ok(candidates.some(row => row.onderwerpen.includes('meldroute')));
  assert.ok(candidates.some(row => row.gevonden_via === 'sitemap'));
  assert.equal(candidates.filter(row => row.publicatiedatum === '2026-12-01').length, 2);
  assert.ok(!candidates.some(row => row.url === website + 'jaarwisseling'));
});
