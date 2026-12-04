import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPolicy } from './beoordeel-bronvoorstellen.mjs';

const record = { gemeente: { naam: 'Voorbeeld' }, peildatum: '2026-12-04' };
const title = 'Beleidsregel veilige jaarwisseling gemeente Voorbeeld';
const passage = 'De burgemeester van Voorbeeld verleent voor de jaarwisseling 2026/2027 geen ontheffing voor het afsteken van vuurwerk.';
const source = { titel: title, publicatiedatum: '2026-10-01', passages: [passage] };
const publication = (extra = '', publisher = 'Voorbeeld') =>
  '<meta name="DC.creator" content="' + publisher + '"><meta name="DCTERMS.available" content="2026-10-01">' +
  '<article><div class="officiele-publicatie"><h1>' + title + '</h1><p>' + passage + '</p>' + extra + '</div></article>';

test('aanvaardt een expliciete en teruggevonden passage met actuele peildatum en juiste overheid', () => {
  assert.equal(checkPolicy(record, source, publication(), '2026/2027'), null);
});

test('onderscheidt een voorwaardelijke uitzondering van nulbeleid', () => {
  const conditional = 'Geen F2-ontheffing wordt verleend, tenzij aan de volgende voorwaarden is voldaan.';
  const body = publication('<p>' + conditional + '</p>');
  assert.match(checkPolicy(record, source, body, '2026/2027'), /uitzonderingen/);
  assert.equal(checkPolicy(record, { ...source, passages: [conditional] }, body, '2026/2027', 'onder_voorwaarden'), null);
});

test('houdt een voorstel open bij een andere uitgever, periode of onvindbare passage', () => {
  assert.match(checkPolicy(record, source, publication('', 'Andere gemeente'), '2026/2027'), /uitgever/);
  assert.match(checkPolicy(record, source, publication(), '2025/2026'), /jaarwisseling/);
  assert.match(checkPolicy(record, { ...source, passages: ['Deze passage is verzonnen.'] }, publication(), '2026/2027'), /passage/);
});
