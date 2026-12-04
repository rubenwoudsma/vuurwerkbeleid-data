# Vuurwerkbeleid per gemeente

Deze onderzoeksrepo legt vast hoe gemeenten vuurwerkoverlast laten melden, wat zij met die meldingen doen en welke lokale maatregelen zij rond de jaarwisseling publiceren.

[Bekijk de kaart](https://rubenwoudsma.github.io/vuurwerkbeleid-data/) · [Lees de onderzoeksmethode](METHODE.md)

De [onderzoeksstand](https://rubenwoudsma.github.io/vuurwerkbeleid-data/stand.html) toont welke gemeenten nog geen gepubliceerde bevinding hebben en welke onderwerpen per gemeente openstaan. Bij elke publicatie werkt GitHub dit overzicht bij.

## Eerste inventarisatie

De [actuele dataset](https://rubenwoudsma.github.io/vuurwerkbeleid-data/dataset.json) bevat de jaarwisseling 2026/2027, met de goedgekeurde aanvullingen op de [eerste peiling van 4 december 2026](data/2026-12-04.json). De eerste controle omvatte de zeven gemeenten van Gooi en Vechtstreek en Amersfoort. Daarna zijn gecontroleerde batches uit de landelijke controlelijst toegevoegd. Wijdemeren telt op deze peildatum als zelfstandige gemeente en gaat op 1 januari 2027 op in Hilversum. [Regio Gooi en Vechtstreek](https://www.regiogv.nl/over-ons/organisatie/) · [Gemeente Hilversum](https://hilversum.nl/verkiezingen/gemeenteraadsverkiezing-2026)

Hier staat wat in de geraadpleegde openbare informatie kon worden vastgesteld. De bronnen geven per gemeente een verschillend beeld van wat openbaar is. Bij algemene meldroutes en algemene afhandeling staat expliciet aangegeven waarop de bevinding betrekking heeft. Vuurwerkschade en vuurwerkoverlast hebben elk een eigen onderwerp. De politie beschrijft de landelijke route voor actuele overlast en spoed. [Politie](https://www.politie.nl/informatie/hoe-kan-ik-vuurwerk-melden.html)

## Leeswijzer

- `gemeenten` bevat de gemeentecode, naam en rol in deze peiling. De codes zijn afkomstig uit [TOOI, Register gemeenten compleet, versie 5](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) en staan als `GM` plus vier cijfers in de dataset.
- `bevindingen` bevat per gemeente een regel per observatie, met categorie (`meldroute`, `gebruik_meldingen` of `maatregel`), onderwerp, status, toelichting en verwijzingen naar bronnen.
- Waar van toepassing gebruiken bevindingen `kanalen` voor bevestigde meldroutes en `uitkomst` voor het ontheffingenbesluit. Die velden sturen de kaartlagen.
- De kaart rekent gemeentelijke webformulieren, meldapps, e-mail en WhatsApp tot digitale gemeentelijke meldroutes. In de toelichting per gemeente staat het specifieke kanaal.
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

De [landelijke broncontrole](https://github.com/rubenwoudsma/vuurwerkbeleid-data/actions/workflows/bronnen-verzamelen.yml) loopt dagelijks om 05.23 uur UTC en kan ook direct starten via **Run workflow**. De Action doorzoekt het volledige register, leest voor openstaande gemeenten de gevonden bronpagina's en toetst tekstpassages aan regels voor meldroutes, gebruik van meldingen en F2-ontheffingen. Het bestand **broncontrole** onder **Artifacts** bevat het rapport voor alle gemeenten, met links, onzekerheden en ophaalfouten. Een kandidaat kan buiten de automatische herkenning vallen. Raadpleeg de bron en zoek zo nodig verder volgens de [onderzoeksmethode](METHODE.md).

De Action zet onderbouwde voorstellen in groepen van maximaal twintig naast elkaar klaar als pull requests. Per gemeente bevat het bestand onder **data/broncontrole/** de peildatum, bevindingen, bronlinks en korte passages. Gemeenten zonder voorstel blijven in het rapport openstaan. Voor het aanmaken van pull requests is in de Actions-instellingen van de repo de optie **Allow GitHub Actions to create and approve pull requests** nodig. Zolang die optie uitstaat, staan de links naar de voorstelbranches in het overzicht van de run.

De [beoordelingsworkflow](https://github.com/rubenwoudsma/vuurwerkbeleid-data/actions/workflows/bronvoorstellen-beoordelen.yml) toetst meldkanalen, het gebruik van meldingen en F2-ontheffingen. De workflow haalt de bron opnieuw op en controleert de uitgever of gemeentelijke website, peildatum en bronpassage. Een ontheffing onder voorwaarden vraagt een expliciete lokale uitzondering of een maximumaantal. Een gewone run houdt onduidelijke voorstellen open. Met de optie **herstel** kan de workflow automatisch gemaakte voorstellen corrigeren en alleen de ondersteunde bevindingen samenvoegen. Het overzicht van de run vermeldt wijzigingen en open punten. De workflow ruimt de eigen voorstelbranch na een geslaagde merge op als de branch intussen niet is gewijzigd.

De landelijke zoekronde kan alle gemeenten doorlopen. De kaart telt gemeenten met bevindingen die op de hoofdbranch zijn opgenomen.

Na een automatische samenvoeging start de beoordelingsworkflow zelf de kaartpublicatie. GitHub start bij het gebruik van zijn workflowtoken geen aparte publicatie op basis van de wijziging op de hoofdbranch.

## Uitbreiden naar een landelijke kaart

Neem voor iedere peildatum de dan geldige gemeenten uit TOOI. Zoek per gemeente naar de vuurwerk- of jaarwisselingspagina, het meldformulier en besluiten in het Gemeenteblad. Controleer de gevonden bronnen en leg per bevinding vast wat ze ondersteunen. Sla een nieuwe peiling op als `data/JJJJ-MM-DD.json`, zodat eerdere waarnemingen terug te vinden blijven. [TOOI](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) · [Gemeenteblad](https://www.officielebekendmakingen.nl/gemeenteblad)

Maak met Node.js 24 of hoger de zelfstandige HTML-kaart vanuit de repo.

```powershell
node --use-system-ca scripts/maak-kaart.mjs
```

Open `harvest/kaart-2026-12-04.html` in een browser. Het bestand bevat de dataset en de gemeentegrenzen en kan na het aanmaken offline worden geopend. De kaart opent op het Gooi en Amersfoort. De landelijke weergave bevat alle gemeentegrenzen van 2026. De kaarten voor ontheffingen, meldroutes en lokale veiligheidsinzet tonen voor welke gemeenten een bevinding is onderbouwd. Bij het selecteren van een gemeente zijn de toelichtingen en bronnen zichtbaar.

Het script koppelt op gemeentecode aan de CBS-gemeentelaag via PDOK. De vereenvoudigde landgrenzen van 2026 staan in de repo, zodat de kaart opnieuw kan worden gebouwd als PDOK tijdelijk onbereikbaar is. Wijdemeren blijft als zelfstandige gemeente zichtbaar op deze peildatum. Geef optioneel een ander databestand mee om een volgende peiling te gebruiken. [CBS Wijk- en buurtkaart 2026](https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/wijk-en-buurtkaart-2026) · [PDOK-webservice](https://www.pdok.nl/ogc-webservices/-/article/cbs-wijken-en-buurten)

De [publicatieworkflow](https://github.com/rubenwoudsma/vuurwerkbeleid-data/actions/workflows/kaart-publiceren.yml) bouwt en publiceert de kaart na wijzigingen in de dataset op de hoofdbranch. Een open voorstel heeft geen invloed op de gepubliceerde kaart.
