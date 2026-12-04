# Vuurwerkbeleid per gemeente

Deze onderzoeksrepo legt vast hoe gemeenten vuurwerkoverlast laten melden, wat zij met die meldingen doen en welke lokale maatregelen zij rond de jaarwisseling publiceren.

## Eerste inventarisatie

[Open de dataset](data/2026-12-04.json) voor de jaarwisseling 2026/2027, met peildatum **4 december 2026**. De inventarisatie omvat Blaricum, Eemnes, Gooise Meren, Hilversum, Huizen, Laren en Wijdemeren, plus Amersfoort als vergelijking. Wijdemeren telt op deze peildatum als zelfstandige gemeente en gaat op 1 januari 2027 op in Hilversum. [Regio Gooi en Vechtstreek](https://www.regiogv.nl/over-ons/organisatie/) · [Gemeente Hilversum](https://hilversum.nl/verkiezingen/gemeenteraadsverkiezing-2026)

Hier staat wat in de geraadpleegde openbare informatie kon worden vastgesteld. De bronnen geven per gemeente een verschillend beeld van wat openbaar is. Bij algemene meldroutes en algemene afhandeling staat expliciet aangegeven waarop de bevinding betrekking heeft. Vuurwerkschade en vuurwerkoverlast hebben elk een eigen onderwerp. De politie beschrijft de landelijke route voor actuele overlast en spoed. [Politie](https://www.politie.nl/informatie/hoe-kan-ik-vuurwerk-melden.html)

## Leeswijzer

- `gemeenten` bevat de gemeentecode, naam en rol in deze peiling. De codes zijn afkomstig uit [TOOI, Register gemeenten compleet, versie 5](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) en staan als `GM` plus vier cijfers in de dataset.
- `bevindingen` bevat per gemeente een regel per observatie, met categorie (`meldroute`, `gebruik_meldingen` of `maatregel`), onderwerp, status, toelichting en verwijzingen naar bronnen.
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

## Uitbreiden naar een landelijke kaart

Neem voor iedere peildatum de dan geldige gemeenten uit TOOI. Zoek per gemeente naar de vuurwerk- of jaarwisselingspagina, het meldformulier en besluiten in het Gemeenteblad. Controleer de gevonden bronnen en leg per bevinding vast wat ze ondersteunen. Sla een nieuwe peiling op als `data/JJJJ-MM-DD.json`, zodat eerdere waarnemingen terug te vinden blijven. [TOOI](https://identifier.overheid.nl/tooi/set/rwc_gemeenten_compleet/5) · [Gemeenteblad](https://www.officielebekendmakingen.nl/gemeenteblad)

Koppel voor een kaart de gemeentecode aan een gemeentelaag die bij de peildatum past. Voor deze peiling kan dat met de gemeentelaag van de Wijk- en Buurtkaart 2026. Kies per kaartlaag één onderwerp en geef onbekende waarden herkenbaar weer. Zo blijft de kaart leesbaar en zijn de bron en status per gemeente opvraagbaar. [CBS Wijk- en buurtkaart 2026](https://www.cbs.nl/nl-nl/dossier/nederland-regionaal/geografische-data/wijk-en-buurtkaart-2026)
