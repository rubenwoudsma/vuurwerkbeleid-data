export const fireworks = /vuurwerk\)?(?:\s*overlast|.{0,30}\boverlast)|overlast.{0,35}vuurwerk/i;
export const channelRules = new Map([
  ['buitenbeter', ['BuitenBeter', /buiten\s*beter/i]],
  ['fixi', ['Fixi', /\bfixi\b/i]],
  ['zo_gemeld', ['Zo Gemeld', /\bzo gemeld\b/i]],
  ['gemeente_whatsapp', ['WhatsApp', /whatsapp/i]],
  ['gemeente_formulier', ['online formulier', /(?:online|gemeentelijk) (?:meldings?)?formulier|(?:meld|geef).{0,35}\b(?:web|meldings?)formulier/i]],
  ['politie_telefoon', ['politietelefoon', /0900[\s\-–]*8844/]],
]);

export const reportingUseText = 'De gemeente beschrijft dat meldingen helpen om toezicht of handhaving te richten.';
export const policyTexts = {
  none: 'De beleidsregel vermeldt dat de burgemeester geen vuurwerkontheffingen verleent.',
  maximum: 'De beleidsregel stelt een maximum voor het verlenen van georganiseerde vuurwerkontheffingen.',
  conditional: 'De beleidsregel laat F2-ontheffingen toe als aan de lokale voorwaarden is voldaan.',
};

const instruction = /\b(?:meld(?:en|t)?|doe (?:een|uw|je) melding|geef.{0,36}door|doorgeven|neem.{0,25}contact op|contact opnemen|bel)\b/i;
const denied = /\b(?:niet bedoeld|geen melding|niet melden|niet bij .{0,28}meld)\b/i;
const trade = /(?:opslag|handel|verkoop|inleveren) van (?:illegaal |verboden )?vuurwerk|vuurwerk.{0,24}\b(?:opslaan|verhandelen|inleveren)\b/i;

export function routeEvidence(lines, channel) {
  const [, pattern] = channelRules.get(channel);
  return lines.find(line => {
    if (!fireworks.test(line)) return false;
    const clauses = line.split(/(?<=[.!?;])\s+/);
    return clauses.some((part, index) => {
      if (!pattern.test(part) || (channel === 'politie_telefoon' && !/\bpolitie\b/i.test(part)) ||
          (channel !== 'politie_telefoon' && channel === 'gemeente_formulier' && /\b(?:formul\w* (?:van|bij) de politie|politieformulier)\b/i.test(part))) return false;
      const context = clauses.slice(Math.max(0, index - 2), index).join(' ');
      return !trade.test(part) && !denied.test(part) &&
        ((fireworks.test(part) && instruction.test(part)) ||
          (fireworks.test(context) && !trade.test(context) &&
            !/\b(?:schade|vernieling\w*) (?:ook )?melden\b/i.test(part) &&
            (instruction.test(part) || (instruction.test(context) && /\bgebruik\b/i.test(part))) &&
            /\b(?:dit|dan|deze|uw melding|de overlast|de gemeente|via|bij de politie)\b/i.test(part)));
    });
  });
}

export function reportingUseEvidence(lines, title) {
  return lines.find((line, index) => {
    const context = [title, ...lines.slice(Math.max(0, index - 3), index + 1)].join(' ');
    if (!fireworks.test(context) || trade.test(line) || /\b(?:zouden|kunnen gebruiken|onderzoeken of)\b/i.test(line)) return false;
    return /\b(?:wij|we|gemeente|handhaving|boa.s)\b.{0,70}\b(?:gebruiken|benutten)\b.{0,35}\b(?:deze|uw|jouw|meldingen|informatie)\b.{0,120}\b(?:toezicht|handhaving|surveillance)\b/i.test(line)
      || /\bmeldingen\b.{0,85}\b(?:preventief|gericht(?:er)?)\b.{0,45}\b(?:aanwezig|toezicht|handhaving|surveilleren)\b/i.test(line);
  });
}

export function policyEvidence(lines) {
  const exception = lines.find(line => /\btenzij\b.{0,60}\bvoorwaarden\b/i.test(line) &&
    /\b(?:geen (?:F2[- ]?)?ontheffing(?:en)?|ontheffing(?:en)? worden verleend)\b/i.test(line) &&
    /\b(?:F2|vuurwerk|ontbranding)\b/i.test(line));
  if (exception) return { uitkomst: 'onder_voorwaarden', toelichting: policyTexts.conditional, passage: exception };
  const ceiling = lines.find(line =>
    /\b(?:maximaal|ten hoogste)\s+(?:één|een|twee|drie|vier|[1-9])\s+(?:vuurwerkactiviteit(?:en)?|(?:vuurwerk)?ontheffing(?:en)?)\b/i.test(line) ||
    /\bde burgemeester verleent\b.{0,45}\bmaximaal (?:één|een) vuurwerkshow per (?:dorps)?kern een ontheffing\b/i.test(line));
  const none = lines.find(line =>
    !/\bgeen ontheffing(?:en)?\s+(?:indien|als (?!bedoeld\b))/i.test(line) &&
    (/\bde burgemeester\b.{0,110}\b(?:verleent|zal)\b.{0,100}\bgeen\b.{0,35}\bontheffing(?:en)?\b/i.test(line) ||
      /\bde burgemeester\b.{0,100}\bmaakt\b.{0,100}\bgeen gebruik\b.{0,120}\b(?:ontheff\w*|bevoegdheid)\b/i.test(line) ||
      /^(?:\d+\.\s*)?ik verleen geen ontheffingen als bedoeld\b.{0,210}\bF2\b/i.test(line) ||
      /^(?:\d+\.\s*)?voor de jaarwisseling 20\d{2}\s*[-–/]\s*20\d{2} geen ontheffingen op het vuurwerkverbod te verlenen[.;]?$/i.test(line)));
  const qualified = lines.some(line => /\b(?:tenzij|in beginsel|afwijking)\b/i.test(line) &&
    /\b(?:geen (?:F2[- ]?)?ontheff\w*|geen gebruik van de ontheffingsbevoegdheid)\b/i.test(line) &&
    !/Algemene wet bestuursrecht|artikel 4:84|tenzij deze beleidsregels ingetrokken of gewijzigd|\bgemeenten in de regio\b/i.test(line));
  if (qualified || (none && ceiling)) return null;
  if (ceiling) return { uitkomst: 'onder_voorwaarden', toelichting: policyTexts.maximum, passage: ceiling };
  if (none) return { uitkomst: 'geen_ontheffingen', toelichting: policyTexts.none, passage: none };
  return null;
}

export function evidenceExcerpt(line, anchor) {
  const words = line.split(/\s+/);
  const match = anchor?.exec(line);
  const start = match ? Math.max(0, line.slice(0, match.index).trim().split(/\s+/).length - 12) : 0;
  return words.slice(start, start + 23).join(' ');
}

export const isPolicyTitle = title => /^(?:(?:rectificatie:\s*)?beleidsregel.*(?:vuurwerk|veilige jaarwisseling)|besluit tot het niet verlenen van (?:een |vuurwerk)?ontheffing.*vuurwerk.*jaarwisseling)/i.test(title);
