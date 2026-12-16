import { escapeHtml } from './platform';

export interface Detail {
  label: string;
  value: string;
}

interface Messages {
  notice?: string;
  error?: string;
}

interface AgreementPage extends Messages {
  action: string;
  csrf: string;
  profile: Detail[];
  searchPeriod: string;
  terms: string;
  priceTerms: string;
  provider: Detail[];
  contactEmail: string;
  privacy: string;
  withdrawal: string;
  acceptedAt?: string;
  earlyStart?: boolean;
  changeRequested?: boolean;
  accepting?: boolean;
  termsVersion?: string;
}

export type ConversationStatus = 'scheduled' | 'held' | 'rescheduled' | 'cancelled';

interface ConversationPage extends Messages {
  action: string;
  csrf: string;
  team: string;
  place: string;
  date: string;
  status: ConversationStatus;
  chargePerCompany: boolean;
  companyPriceCents: number;
  chargePerInterview: boolean;
  selected?: Exclude<ConversationStatus, 'scheduled'>;
}

export interface AdminConversation {
  id: string;
  scheduledAt: string;
  status: ConversationStatus;
  followupAt?: string;
  followupStatus?: 'failed' | 'pending';
}

export interface AdminPlace {
  id: string;
  company?: string;
  team: string;
  title: string;
  source: 'internscout' | 'self' | 'disclosed';
  placed: boolean;
  conversations: AdminConversation[];
}

export interface AdminApplication {
  id: string;
  name: string;
  email: string;
  cvUrl?: string;
  cvInMailbox: boolean;
  details: Detail[];
  createdAt?: string;
  introductionRequestedAt?: string;
  agreement: {
    status: 'none' | 'sent' | 'accepted' | 'expired' | 'change-requested' | 'pending-email' | 'mail-failed';
    sentAt?: string;
    acceptedAt?: string;
    changeNote?: string;
    startDate?: string;
    endDate?: string;
    profile?: string;
    earlyStart?: boolean;
    outreachAllowedAt?: string;
    receiptMailStatus?: 'sent' | 'failed' | 'pending';
  };
  places: AdminPlace[];
  dueCents: number;
  invoicedCents: number;
  paidCents: number;
  outstandingCents?: number;
  toInvoiceCents?: number;
  creditCents?: number;
  invoiceCreditCents?: number;
  billingRevision: number;
}

interface AdminPage extends Messages {
  applications: AdminApplication[];
  applicationId?: string;
  csrf: string;
  paidEnabled: boolean;
}

const conversationLabels: Record<ConversationStatus, string> = {
  scheduled: 'Gepland',
  held: 'Gevoerd',
  rescheduled: 'Verplaatst',
  cancelled: 'Afgezegd',
};

const agreementLabels: Record<AdminApplication['agreement']['status'], string> = {
  none: 'Geen opdrachtbevestiging',
  sent: 'Wacht op akkoord',
  accepted: 'Akkoord',
  expired: 'Link verlopen',
  'change-requested': 'Wijziging gevraagd',
  'pending-email': 'Verzending in behandeling',
  'mail-failed': 'Verzending niet bevestigd',
};

const sourceLabels: Record<AdminPlace['source'], string> = {
  internscout: 'Aangedragen door InternScout',
  self: 'Zelfstandig gevonden',
  disclosed: 'Vooraf gemelde sollicitatie',
};

const currency = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR' });

function paragraphs(value: string): string {
  return value.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map((text) => (
    `<p>${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`
  )).join('');
}

function details(values: Detail[]): string {
  return `<dl class="workflow-details">${values.filter(({ value }) => value).map(({ label, value }) => (
    `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
  )).join('')}</dl>`;
}

function messages({ notice, error }: Messages): string {
  return `${error ? `<p class="notice notice--error" role="alert">${escapeHtml(error)}</p>` : ''}
    ${notice ? `<p class="notice" role="status">${escapeHtml(notice)}</p>` : ''}`;
}

function field(name: string, value: string | number): string {
  return `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
}

function safeAction(action: string): string {
  return /^\/(?!\/)[^\\]*$/.test(action) ? escapeHtml(action) : '';
}

function mailLink(email: string): string {
  const address = escapeHtml(encodeURIComponent(email).replace(/%40/g, '@'));
  return `<a class="text-link" href="mailto:${address}">${escapeHtml(email)}</a>`;
}

function dateLabel(value?: string, includeTime = false): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return value;
  return new Intl.DateTimeFormat('nl-NL', {
    dateStyle: 'long',
    ...(includeTime ? { timeStyle: 'short' } : {}),
    timeZone: 'Europe/Amsterdam',
  }).format(date);
}

export function agreementPage(props: AgreementPage): string {
  const action = safeAction(props.action);
  const csrf = field('csrf', props.csrf);
  const accepting = !props.acceptedAt && !props.changeRequested && props.accepting !== false;
  const acceptedBanner = props.acceptedAt ? `<p class="notice" role="status">Je gaf akkoord op ${escapeHtml(dateLabel(props.acceptedAt))}.${props.earlyStart ? ' Je vroeg ons om tijdens je bedenktijd te beginnen.' : ''}</p>` : '';
  const changeBanner = props.changeRequested ? '<p class="notice" role="status">We hebben je verzoek om wijziging ontvangen. We nemen hierover contact met je op.</p>' : '';
  return `<div class="container workflow workflow--student">
    <header class="page-intro workflow-intro">
      <h1>Jouw zoekopdracht</h1>
      <p>Hier lees je waar we voor jou naar zoeken en welke afspraken daarbij horen.</p>
    </header>
    ${messages(props)}${acceptedBanner}${changeBanner}
    <section class="workflow-section" aria-labelledby="zoekprofiel">
      <h2 id="zoekprofiel">Je zoekprofiel</h2>
      ${details([{ label: 'Zoekperiode', value: props.searchPeriod }, ...props.profile])}
      ${accepting ? `<details class="workflow-disclosure">
        <summary>Vraag een wijziging</summary>
        <form class="workflow-form" method="post" action="${action}">
          ${csrf}${field('intent', 'change')}
          <label class="field">Wat wil je aanpassen?
            <textarea name="changeNote" required maxlength="2000" rows="4"></textarea>
          </label>
          <button type="submit" class="button button--secondary">Verstuur je wijzigingsverzoek</button>
        </form>
      </details>` : ''}
    </section>
    <section class="workflow-section" aria-labelledby="afspraken">
      <h2 id="afspraken">Afspraken over je zoekopdracht</h2>
      ${props.termsVersion ? `<p class="helper">Versie ${escapeHtml(props.termsVersion)}</p>` : ''}
      ${paragraphs(props.terms)}
      <h3>Bedenktijd</h3>
      ${paragraphs(props.withdrawal)}
      <h3>Privacy</h3>
      ${paragraphs(props.privacy)}
      <h3>Gegevens van de dienstverlener</h3>
      ${details(props.provider)}
      <p>Voor vragen bereik je ons via ${mailLink(props.contactEmail)}.</p>
    </section>
    ${!accepting ? `<section class="workflow-section" aria-labelledby="prijs">
      <h2 id="prijs">De prijs van je zoekopdracht</h2>
      ${paragraphs(props.priceTerms)}
    </section>` : `<form class="workflow-form workflow-section" method="post" action="${action}" aria-labelledby="prijs">
      ${csrf}${field('intent', 'accept')}
      <label class="workflow-check"><input type="checkbox" name="earlyStart" value="on"> <span>Ik vraag InternScout uitdrukkelijk om tijdens mijn bedenktijd te beginnen met de zoekopdracht.</span></label>
      <div class="workflow-pricing"><h2 id="prijs">De prijs van je zoekopdracht</h2>${paragraphs(props.priceTerms)}</div>
      <button type="submit" class="button">Opdracht geven met betalingsverplichting</button>
    </form>`}
  </div>`;
}

export function conversationPage(props: ConversationPage): string {
  const statusLabels = {
    held: 'Gevoerd',
    rescheduled: 'Verplaatst',
    cancelled: 'Afgezegd',
  } as const;
  return `<div class="container workflow workflow--student">
    <header class="page-intro workflow-intro">
      <h1>Is je gesprek doorgegaan?</h1>
      <p>We horen graag of je gesprek met ${escapeHtml(props.team)} over ${escapeHtml(props.place)} is doorgegaan.</p>
    </header>
    ${messages(props)}
    ${details([{ label: 'Geplande gespreksdatum', value: dateLabel(props.date, true) }])}
    ${props.status === 'scheduled' ? `<form class="workflow-form workflow-section" method="post" action="${safeAction(props.action)}">
      ${field('csrf', props.csrf)}
      <fieldset><legend>Kies wat er is gebeurd</legend>
        ${Object.entries(statusLabels).map(([value, label]) => `<label class="workflow-check">
          <input type="radio" name="status" value="${value}"${props.selected === value ? ' checked' : ''} required> <span>${label}</span>
        </label>`).join('')}
      </fieldset>
      <p class="helper">${props.chargePerCompany
        ? `Je betaalt één keer €${props.companyPriceCents / 100} per bedrijf, na je eerste gevoerde gesprek daar. Een vervolggesprek bij hetzelfde bedrijf kost niets extra.`
        : props.chargePerInterview
        ? 'Voor een gevoerd sollicitatiegesprek dat wij voor je regelen betaal je €5, tot het maximum van €50 voor je traject.'
        : 'Voor een eerste gevoerd sollicitatiegesprek over een door ons aangedragen plek betaal je €5, tot het maximum van €50 voor je zoekopdracht.'} Een verplaatst of afgezegd gesprek kost niets.</p>
      <button type="submit" class="button">Bevestig mijn antwoord</button>
    </form>` : `<p class="notice" role="status">Je antwoord is vastgelegd. Gesprek ${conversationLabels[props.status].toLowerCase()}.</p>`}
  </div>`;
}

function adminFields(csrf: string, applicationId: string, intent: string): string {
  return field('csrf', csrf) + field('applicationId', applicationId) + field('intent', intent) + field('mutationId', crypto.randomUUID());
}

function agreementAdmin(item: AdminApplication, csrf: string, paidEnabled: boolean): string {
  const { agreement } = item;
  const agreementDetails = [
    { label: 'Status', value: agreementLabels[agreement.status] },
    { label: 'Verstuurd', value: dateLabel(agreement.sentAt, true) },
    { label: 'Akkoord gegeven', value: dateLabel(agreement.acceptedAt, true) },
    { label: 'Start tijdens bedenktijd gevraagd', value: agreement.acceptedAt ? (agreement.earlyStart ? 'Ja' : 'Nee') : '' },
    { label: 'Zoeken toegestaan vanaf', value: dateLabel(agreement.outreachAllowedAt, true) },
    { label: 'Kopie voor de student', value: agreement.receiptMailStatus === 'sent' ? 'Verstuurd'
      : agreement.receiptMailStatus === 'failed' ? 'Verzending niet bevestigd' : agreement.receiptMailStatus === 'pending' ? 'Verzending in behandeling' : '' },
    { label: 'Verzoek om wijziging', value: agreement.changeNote ?? '' },
  ];
  return `<section class="workflow-section" aria-labelledby="opdracht-${escapeHtml(item.id)}">
    <h2 id="opdracht-${escapeHtml(item.id)}">Opdrachtbevestiging</h2>
    ${details(agreementDetails)}
    ${agreement.status === 'mail-failed' ? '<p class="notice">De maildienst bevestigde de verzending niet. Verstuur een nieuw voorstel nadat de mailinstellingen zijn gecontroleerd.</p>' : ''}
    ${agreement.status === 'accepted' ? `<p><a class="text-link" href="/beheer/akkoord/${escapeHtml(item.id)}">Download de geaccepteerde afspraken</a></p>` : ''}
    ${agreement.receiptMailStatus === 'failed' ? '<p class="notice">Controleer de maildienst en verstuur de kopie zo nodig handmatig.</p>' : ''}
    ${agreement.status === 'accepted' ? details([
      { label: 'Zoekperiode', value: [dateLabel(agreement.startDate), dateLabel(agreement.endDate)].filter(Boolean).join(' – ') },
      { label: 'Persoonlijke samenvatting', value: agreement.profile ?? '' },
    ]) : paidEnabled ? `<form class="workflow-form" method="post" action="/beheer">
      ${adminFields(csrf, item.id, 'agreement')}
      <div class="workflow-columns">
        <label class="field">Begin zoekperiode <input name="startDate" type="date" value="${escapeHtml(agreement.startDate)}" required></label>
        <label class="field">Einde zoekperiode <input name="endDate" type="date" value="${escapeHtml(agreement.endDate)}" required></label>
      </div>
      <label class="field">Persoonlijke samenvatting van zoekcriteria
        <textarea name="profile" rows="4" maxlength="3000" required>${escapeHtml(agreement.profile)}</textarea>
      </label>
      <p class="helper">Na versturen staat de tekst van dit voorstel vast. Zolang de student geen akkoord heeft gegeven, kun je een vervangend voorstel versturen.</p>
      <button type="submit" class="button">Mail de opdrachtbevestiging</button>
    </form>` : '<p class="helper">De betaalde opdrachtflow is uitgeschakeld.</p>'}
  </section>`;
}

function conversationAdmin(item: AdminApplication, conversation: AdminConversation, csrf: string): string {
  return `<div class="workflow-conversation">
    <p><strong>${escapeHtml(dateLabel(conversation.scheduledAt, true))}</strong> · ${conversationLabels[conversation.status]}</p>
    ${conversation.followupAt ? `<p class="helper">Opvolgmail verstuurd op ${escapeHtml(dateLabel(conversation.followupAt, true))}</p>` : ''}
    ${conversation.followupStatus === 'failed' ? '<p class="notice">De verzending van de opvolgmail is niet bevestigd. Controleer de maildienst en neem zo nodig handmatig contact op.</p>'
      : conversation.followupStatus === 'pending' ? '<p class="helper">Opvolgmail in behandeling.</p>' : ''}
    <details class="workflow-disclosure">
      <summary>Corrigeer dit gesprek</summary>
      <form class="workflow-form" method="post" action="/beheer">
        ${adminFields(csrf, item.id, 'correct-conversation')}${field('conversationId', conversation.id)}
        <div class="workflow-columns">
          <label class="field">Gespreksstatus <select name="status" required>
            ${Object.entries(conversationLabels).map(([value, label]) => `<option value="${value}"${value === conversation.status ? ' selected' : ''}>${label}</option>`).join('')}
          </select></label>
          <label class="field">Nieuwe datum en tijd (optioneel) <input name="scheduledAt" type="datetime-local"></label>
        </div>
        <p class="helper">Vul alleen een nieuwe datum en tijd in als je ‘Gepland’ kiest. Gebruik Nederlandse tijd.</p>
        <button type="submit" class="button button--secondary">Sla de correctie op</button>
      </form>
    </details>
  </div>`;
}

function placeAdmin(item: AdminApplication, place: AdminPlace, csrf: string): string {
  return `<article class="workflow-place">
    <h3>${escapeHtml(place.title)}</h3>
    <p>${place.company && place.company !== place.team ? `${escapeHtml(place.company)} · ` : ""}${escapeHtml(place.team)} · ${sourceLabels[place.source]}</p>
    ${place.placed ? '<p class="notice">Plaatsing met opleidingsgoedkeuring bevestigd.</p>' : ''}
    ${place.conversations.map((conversation) => conversationAdmin(item, conversation, csrf)).join('')}
    <details class="workflow-disclosure">
      <summary>Registreer een gesprek</summary>
      <form class="workflow-form" method="post" action="/beheer">
        ${adminFields(csrf, item.id, 'conversation')}${field('placeId', place.id)}
        <label class="field">Geplande datum en tijd <input type="datetime-local" name="scheduledAt" required></label>
        <p class="helper">Gebruik Nederlandse tijd.</p>
        <button type="submit" class="button button--secondary">Registreer gesprek</button>
      </form>
    </details>
    ${place.placed || place.source === 'internscout' ? `<details class="workflow-disclosure">
      <summary>${place.placed ? 'Corrigeer de plaatsing' : 'Bevestig een plaatsing'}</summary>
      <form class="workflow-form" method="post" action="/beheer">
        ${adminFields(csrf, item.id, 'placement')}${field('placeId', place.id)}${field('operation', place.placed ? 'revoke' : 'confirm')}
        ${place.placed ? '<p>Als je de plaatsing intrekt, blijven eventuele gesprekskosten voor deze opdracht zichtbaar.</p>' : `<label class="workflow-check"><input name="schoolApproved" value="on" type="checkbox" required>
        <span>De student heeft de plek geaccepteerd. Als opleidingsgoedkeuring nodig is, is die rond.</span></label>`}
        <button type="submit" class="button button--secondary">${place.placed ? 'Trek plaatsingsbevestiging in' : 'Bevestig plaatsing'}</button>
      </form>
    </details>` : ''}
  </article>`;
}

function placesAdmin(item: AdminApplication, csrf: string): string {
  const companies = [...new Set(item.places.flatMap(place => place.company ? [place.company] : []))];
  const companyList = `bedrijven-${escapeHtml(item.id)}`;
  return `<section class="workflow-section" aria-labelledby="plekken-${escapeHtml(item.id)}">
    <h2 id="plekken-${escapeHtml(item.id)}">Plekken en gesprekken</h2>
    ${item.places.length ? item.places.map((place) => placeAdmin(item, place, csrf)).join('') : '<p>Er zijn nog geen plekken geregistreerd.</p>'}
    <details class="workflow-disclosure">
      <summary>Registreer een plek</summary>
      <form class="workflow-form" method="post" action="/beheer">
        ${adminFields(csrf, item.id, 'place')}
        <div class="workflow-columns">
          <label class="field">Bedrijf <input name="company" required maxlength="160" list="${companyList}"></label>
          <datalist id="${companyList}">${companies.map(company => `<option value="${escapeHtml(company)}"></option>`).join('')}</datalist>
          <label class="field">Team (optioneel) <input name="team" maxlength="160"></label>
          <label class="field">Naam van de plek <input name="title" required maxlength="160"></label>
        </div>
        <p class="helper">Kies bij hetzelfde bedrijf dezelfde naam, ook als het team verschilt.</p>
        <label class="field">Herkomst <select name="source" required>
          ${Object.entries(sourceLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
        </select></label>
        <button type="submit" class="button button--secondary">Registreer plek</button>
      </form>
    </details>
  </section>`;
}

function balancesAdmin(item: AdminApplication, csrf: string): string {
  const { dueCents, invoicedCents, paidCents } = item;
  const toInvoiceCents = item.toInvoiceCents ?? Math.max(0, dueCents - invoicedCents);
  const outstandingCents = item.outstandingCents ?? Math.max(0, dueCents - paidCents);
  const creditCents = item.creditCents ?? Math.max(0, paidCents - dueCents);
  const invoiceCreditCents = item.invoiceCreditCents ?? Math.max(0, invoicedCents - dueCents);
  const amount = (cents: number) => currency.format(cents / 100);
  return `<section class="workflow-section" aria-labelledby="bedragen-${escapeHtml(item.id)}">
    <h2 id="bedragen-${escapeHtml(item.id)}">Bedragen</h2>
    ${details([
      { label: 'Verschuldigd voor de zoekopdracht', value: amount(dueCents) },
      { label: 'Al gefactureerd', value: amount(invoicedCents) },
      { label: 'Al betaald', value: amount(paidCents) },
      { label: 'Nog te ontvangen', value: amount(outstandingCents) },
      { label: 'Nog te factureren', value: amount(toInvoiceCents) },
      { label: 'Te crediteren', value: invoiceCreditCents ? amount(invoiceCreditCents) : '' },
      { label: 'Te veel betaald', value: creditCents ? amount(creditCents) : '' },
    ])}
    <details class="workflow-disclosure">
      <summary>Werk facturen of betalingen bij</summary>
      <form class="workflow-form" method="post" action="/beheer">
        ${adminFields(csrf, item.id, 'payment')}${field('previousInvoiced', invoicedCents)}${field('previousPaid', paidCents)}${field('previousRevision', item.billingRevision)}
        <div class="workflow-columns">
          <label class="field">Totaal gefactureerd in euro <input type="number" name="invoiced" inputmode="decimal" min="0" max="50" step="0.01" required value="${(invoicedCents / 100).toFixed(2)}"></label>
          <label class="field">Totaal al betaald in euro <input type="number" name="paid" inputmode="decimal" min="0" max="50" step="0.01" required value="${(paidCents / 100).toFixed(2)}"></label>
        </div>
        <p class="helper">Vul de werkelijke totalen in. Facturen en betaalverzoeken verstuur je handmatig.</p>
        <button type="submit" class="button button--secondary">Sla bedragen op</button>
      </form>
    </details>
  </section>`;
}

export function adminPage(props: AdminPage): string {
  return `<div class="container workflow workflow--admin">
    <header class="page-intro workflow-intro">
      <h1>Aanvragen beheren</h1>
      <p>Bekijk de wensen van studenten en volg de afspraken, gesprekken en bedragen per aanvraag.</p>
    </header>
    ${messages(props)}
    ${props.applications.length ? props.applications.map((item) => `<details class="workflow-application" id="aanvraag-${escapeHtml(item.id)}"${item.id === props.applicationId || props.applications.length === 1 ? ' open' : ''}>
      <summary><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.email)}</small></span><span class="workflow-summary-status">${agreementLabels[item.agreement.status]}${item.introductionRequestedAt ? ' · Kennismaking gevraagd' : ''}</span></summary>
      <div class="workflow-application-content">
        <section class="workflow-section" aria-labelledby="aanvraagkop-${escapeHtml(item.id)}">
          <h2 id="aanvraagkop-${escapeHtml(item.id)}">Aanvraag en wensen</h2>
          ${details([
            { label: 'Aanmelding', value: dateLabel(item.createdAt, true) },
            { label: 'Kennismaking gevraagd', value: dateLabel(item.introductionRequestedAt, true) },
            ...item.details,
          ])}
          ${item.cvUrl ? `<p><a class="text-link" href="${safeAction(item.cvUrl)}">Download cv (pdf)</a></p>`
            : item.cvInMailbox ? `<p>Het cv is per mail verstuurd. Zoek op aanvraagnummer ${escapeHtml(item.id)}.</p>`
              : '<p>Het cv staat in het eerdere bestandsarchief.</p>'}
        </section>
        ${agreementAdmin(item, props.csrf, props.paidEnabled)}
        ${item.agreement.status === 'accepted' ? placesAdmin(item, props.csrf) + balancesAdmin(item, props.csrf) : ''}
      </div>
    </details>`).join('') : '<p class="notice">Er zijn nog geen aanvragen.</p>'}
  </div>`;
}
