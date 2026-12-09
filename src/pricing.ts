export const INTERVIEW_PRICE_CENTS = 500;
export const MAX_TOTAL_CENTS = 5000;

export const PRICE_TERMS = `Aanmelden en zoeken zijn gratis.

Hebben we een sollicitatiegesprek voor je, dan krijg je eerst een omschrijving van de opdracht, de plaats en het tijdstip. Wil je het gesprek, dan betaal je €5. Daarna krijg je de naam van het bedrijf en de gegevens van het gesprek. Vervolggesprekken bij hetzelfde bedrijf zijn gratis. Zegt het bedrijf het gesprek af, dan krijg je je €5 terug.

Neem je een stage aan die wij voor je vonden, dan betaal je in totaal €50 zodra je opleiding de stage heeft goedgekeurd, als dat nodig is. Wat je al voor gesprekken betaalde, trekken we daarvan af. Dit geldt ook als jij en het bedrijf de stage rechtstreeks afronden nadat wij jullie in contact brachten.

Voor een stage die je zelf vindt, of bij een bedrijf waar je al had gesolliciteerd voordat wij begonnen, betaal je niets. Je betaalt nooit meer dan €50 voor je hele traject, inclusief eventuele btw.`;

export const APPLICATION_EXPLANATION = `We bellen je binnen een paar werkdagen om kennis te maken en door te nemen wat je zoekt. Daarna sturen we je een voorstel. Na jouw akkoord gaan we voor je zoeken.

${PRICE_TERMS}`;

export function euro(cents: number): string {
  const amount = cents / 100;
  return `€${Number.isInteger(amount) ? amount : amount.toFixed(2).replace('.', ',')}`;
}
