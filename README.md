# Vuurwerkbeleid per gemeente

Deze onderzoeksrepo legt vast hoe gemeenten vuurwerkoverlast laten melden, wat zij met die meldingen doen en welke lokale maatregelen zij rond de jaarwisseling publiceren.

[Bekijk de kaart](https://rubenwoudsma.github.io/vuurwerkbeleid-data/) · [Lees de onderzoeksmethode](METHODE.md)

## Eerste inventarisatie

[Open de dataset](data/2026-12-04.json) voor de jaarwisseling 2026/2027, met peildatum **4 december 2026**. De eerste controle omvatte de zeven gemeenten van Gooi en Vechtstreek en Amersfoort. Daarna zijn gecontroleerde batches uit de landelijke controlelijst toegevoegd. Wijdemeren telt op deze peildatum als zelfstandige gemeente en gaat op 1 januari 2027 op in Hilversum. [Regio Gooi en Vechtstreek](https://www.regiogv.nl/over-ons/organisatie/) · [Gemeente Hilversum](https://hilversum.nl/verkiezingen/gemeenteraadsverkiezing-2026)

Hier staat wat in de geraadpleegde openbare informatie kon worden vastgesteld. De bronnen geven per gemeente een verschillend beeld van wat openbaar is. Bij algemene meldroutes en algemene afhandeling staat expliciet aangegeven waarop de bevinding betrekking heeft. Vuurwerkschade en vuurwerkoverlast hebben elk een eigen onderwerp. De politie beschrijft de landelijke route voor actuele overlast en spoed. [Politie](https://www.politie.nl/informatie/hoe-kan-ik-vuurwerk-melden.html)

## Leeswijzer

- `gemeenten` bevat de gemeentecode, naam en rol in deze peiling. De codes zijn afkomstig uit [TOOI, Register gemeenten compleet, versie 5](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) en staan als `GM` plus vier cijfers in de dataset.
- `bevindingen` bevat per gemeente een regel per observatie, met categorie (`meldroute`, `gebruik_meldingen` of `maatregel`), onderwerp, status, toelichting en verwijzingen naar bronnen.
- Waar van toepassing gebruiken bevindingen `kanalen` voor bevestigde meldroutes en `uitkomst` voor het ontheffingenbesluit. Die velden sturen de kaartlagen.
- De kaart rekent gemeentelijke webformulieren, meldapps en WhatsApp tot digitale gemeentelijke meldroutes. In de toelichting per gemeente staat het specifieke kanaal.
- De kaart toont bij ontheffingen het beleid van de gemeente. `onder_voorwaarden` betekent dat de gemeente aanvragen beoordeelt. Een verleende ontheffing vraagt een aparte bron.
- `bronnen` bevat de bronverwijzingen met titel, URL en waar vastgesteld de publicatiedatum. Bij beperkt raadpleegbare bronnen staat welke informatie beschikbaar was. `contextbron_ids` verwijst naar de bronnen voor de afbakening, codes, herindeling en landelijke meldroute.
- `bevestigd` staat voor een expliciete vermelding in een geraadpleegde bron. De maatregelstatussen `in_onderzoek`, `aangekondigd` en `besloten` geven aan hoever een maatregel volgens de bron was gevorderd. Voeg `uitgevoerd` toe zodra uitvoering uit een bron blijkt.
- `onbekend` betekent dat een bevinding niet kon worden bevestigd. `onbevestigde_berichtgeving` betekent dat er een concrete aanwijzing in de berichtgeving is, waarvan bevestiging nog ontbreekt. Meerdere regels over hetzelfde onderwerp kunnen verschillende bronnen of besluitstatussen beschrijven.

## Bronnen verzamelen

Draai het script vanuit de repository met Node.js 24 of hoger.

```powershell
node --use-system-ca scripts/harvest.mjs
```

Met deze opdracht beperk je de proef tot Huizen en Amersfoort en kies je de begindatum van de zoekactie in het Gemeenteblad.

```powershell
node --use-system-ca scripts/harvest.mjs --gemeente Huizen --gemeente Amersfoort --vanaf 2026-08-01
```

Het script leest de actuele gemeentelijst, codes en websites uit het [Register van Overheidsorganisaties](https://organisaties.overheid.nl/Gemeenten/). Per website zoekt het in links, sitemaps en gangbare webadressen. Daarnaast doorzoekt het de titels van officiële publicaties via de zoekdienst van Overheid.nl. Resultaten uit het Gemeenteblad worden op uitgeversnaam gekoppeld aan een gemeente. Standaard begint die zoekactie op 1 augustus van de lopende jaarwisselingsperiode. De datum `--vanaf` verandert alleen de zoekperiode voor het Gemeenteblad. De gemeentelijst en websites worden op het moment van de run gelezen.

Elke run schrijft een nieuw JSON-bestand met tijdstempel onder `harvest/`. Daarin staan per gemeente de kandidaatbronnen, hun herkomst en eventuele ophaalproblemen. Controleer vóór opname in de dataset of de pagina over de bedoelde gemeente en jaarwisseling gaat, welke meldroute ze beschrijft en of een maatregel is onderzocht, aangekondigd, besloten of uitgevoerd. Een lege lijst kan ontstaan door de beperkte zoekronde, een onbereikbare website of een pagina die pas in de browser wordt opgebouwd. Officiële publicaties uit de zoekdienst zijn geselecteerd op titel en moeten nog worden gelezen. Bij een landelijke run staan niet-gekoppelde publicaties apart in de uitvoer. De bestanden in `data/` worden alleen na controle bijgewerkt.

Met `node --test --test-isolation=none scripts/harvest.test.mjs` controleer je de verwerking van voorbeeldpagina’s en zoekresultaten zonder internetverbinding.

Maak uit een landelijke zoekronde een controlelijst met de verwijzingen per gemeente. Gebruik het bestand voor de volgende batch van de broncontrole.

```powershell
node scripts/maak-controlelijst.mjs harvest/2026-12-04T11-51-44-502Z.json
```

Start een landelijke zoekronde via [GitHub Actions → Bronnen verzamelen](https://github.com/rubenwoudsma/vuurwerkbeleid-data/actions/workflows/bronnen-verzamelen.yml) met **Run workflow**. Na de run kun je de zoekresultaten en controlelijst downloaden onder **Artifacts**. De broncontrole en het verwerken van bevindingen in de dataset volgen de [onderzoeksmethode](METHODE.md).

## Uitbreiden naar een landelijke kaart

Neem voor iedere peildatum de dan geldige gemeenten uit TOOI. Zoek per gemeente naar de vuurwerk- of jaarwisselingspagina, het meldformulier en besluiten in het Gemeenteblad. Controleer de gevonden bronnen en leg per bevinding vast wat ze ondersteunen. Sla een nieuwe peiling op als `data/JJJJ-MM-DD.json`, zodat eerdere waarnemingen terug te vinden blijven. [TOOI](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) · [Gemeenteblad](https://www.officielebekendmakingen.nl/gemeenteblad)

Maak met Node.js 24 of hoger de zelfstandige HTML-kaart vanuit de repo.

```powershell
node --use-system-ca scripts/maak-kaart.mjs
```

Open `harvest/kaart-2026-12-04.html` in een browser. Het bestand bevat de dataset en de gemeentegrenzen en kan na het aanmaken offline worden geopend. De kaart opent op het Gooi en Amersfoort. De landelijke weergave bevat alle gemeentegrenzen van 2026. De kaarten voor ontheffingen, meldroutes en lokale veiligheidsinzet tonen voor welke gemeenten een bevinding is onderbouwd. Bij het selecteren van een gemeente zijn de toelichtingen en bronnen zichtbaar.

Het script koppelt op gemeentecode aan de CBS-gemeentelaag via PDOK en vereenvoudigt de landgeometrie voor weergave. Wijdemeren blijft als zelfstandige gemeente zichtbaar op deze peildatum. Geef optioneel een ander databestand mee om een volgende peiling te gebruiken. [CBS Wijk- en buurtkaart 2026](https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/wijk-en-buurtkaart-2026) · [PDOK-webservice](https://www.pdok.nl/ogc-webservices/-/article/cbs-wijken-en-buurten)

GitHub Pages gebruikt `docs/index.html` op de branch `main`. Bouw na een onderzoeksupdate de juiste peiling, controleer de kaart en kopieer het nieuwe HTML-bestand naar `docs/index.html`. Een push van die versie naar `main` publiceert de kaart op dezelfde URL.
