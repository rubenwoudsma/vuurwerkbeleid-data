import assert from 'node:assert/strict';
import test from 'node:test';
import { extract } from './controleer-bronnen.mjs';

const season = '2026/2027';
const checkedOn = '2026-12-04';
const page = (url, body) => ({ url: new URL(url), body: '<main>' + body + '</main>' });

test('gebruikt de expliciete vuurwerkroute uit de tekst en negeert de navigatie', () => {
  const found = extract({ titel: 'Vuurwerkoverlast' }, page('https://gemeente.example/vuurwerk',
    '<nav><p>Meld vuurwerkoverlast via WhatsApp.</p></nav>' +
    '<p>Vuurwerkoverlast meldt u via BuitenBeter.</p>' +
    '<p>Met uw meldingen zijn wij preventief op de juiste plek aanwezig.</p>'), season, checkedOn);
  assert.deepEqual(found.map(row => row.categorie), ['meldroute', 'gebruik_meldingen']);
  assert.deepEqual(found[0].kanalen, ['buitenbeter']);
  assert.equal(found[0].source.url, 'https://gemeente.example/vuurwerk');
});

test('hergebruikt geen expliciet oud jaar of oude publicatiedatum', () => {
  const outdated = page('https://gemeente.example/vuurwerk', '<p>Meld vuurwerkoverlast via Fixi.</p>');
  assert.deepEqual(extract({ titel: 'Jaarwisseling 2025/2026' }, outdated, season, checkedOn), []);
  assert.deepEqual(extract({ titel: 'Vuurwerkoverlast', publicatiedatum: '2025-12-31' }, outdated, season, checkedOn), []);
});

test('leidt beleid af uit een inhoudelijke passage in het Gemeenteblad', () => {
  const candidate = { titel: 'Beleidsregel veilige jaarwisseling', publicatiedatum: '2026-09-10' };
  const url = 'https://zoek.officielebekendmakingen.nl/gmb-2026-1000.html';
  const result = extract(candidate, page(url, '<p>De burgemeester van Voorbeeld verleent geen ontheffing voor het afsteken van F2-vuurwerk.</p>'), season, checkedOn);
  assert.equal(result[0].uitkomst, 'geen_ontheffingen');
  assert.deepEqual(extract(candidate, page(url, '<p>De burgemeester kan overwegen om geen ontheffingen te verlenen.</p>'), season, checkedOn), []);
});

test('leest de publicatietekst achter het artikel met metadata', () => {
  const url = new URL('https://zoek.officielebekendmakingen.nl/gmb-2026-1000.html');
  const candidate = { titel: 'Beleidsregel nulbeleid vuurwerkontheffingen 2026/2027', publicatiedatum: '2026-10-29' };
  const body = '<article><p>Gemeenteblad van Voorbeeld</p></article><article><div class="officiele-publicatie">' +
    '<p>De burgemeester maakt voor de jaarwisseling 2026/2027 geen gebruik van de bevoegdheid om ontheffingen te verlenen.</p></div></article>';
  assert.equal(extract(candidate, { url, body }, season, checkedOn)[0].uitkomst, 'geen_ontheffingen');
});

test('verwart het melden van verdachte opslag niet met vuurwerkoverlast', () => {
  const body = '<p>Bij verdachte opslag kan men de politie bellen via 0900-8844. Meld Misdaad Anoniem is niet bedoeld voor het melden van vuurwerkoverlast.</p>';
  assert.deepEqual(extract({ titel: 'Illegaal vuurwerk' }, page('https://gemeente.example/vuurwerk', body), season, checkedOn), []);
});

test('herkent een expliciet besluit zonder het woord beleidsregel', () => {
  const url = 'https://zoek.officielebekendmakingen.nl/gmb-2026-1000.html';
  const candidate = {
    titel: 'Besluit tot het niet verlenen van een ontheffing voor het vervoeren en afsteken van vuurwerk tijdens de jaarwisseling 2026-2027',
    publicatiedatum: '2026-10-15',
  };
  const document = '<p>Voor de jaarwisseling 2026-2027 geen ontheffingen op het vuurwerkverbod te verlenen.</p>';
  assert.equal(extract(candidate, page(url, document), season, checkedOn)[0].uitkomst, 'geen_ontheffingen');
});
