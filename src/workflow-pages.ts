import { escapeHtml } from './platform';
import { euro } from './pricing';

export interface Detail {
  label: string;
  value: string;
}

export type CallOutcome = 'serious' | 'not-suitable' | 'no-answer';
export type OutreachStatus = 'sent' | 'reminded' | 'no-response' | 'declined' | 'interview';
export type OfferState = 'open' | 'expired' | 'declined' | 'withdrawn' | 'awaiting-payment' | 'confirmed' | 'refund-due' | 'refunded';
export type InterviewStatus = 'scheduled' | 'held' | 'rescheduled' | 'cancelled';

export interface SurveyAnswers {
  outcome: 'held' | 'rescheduled' | 'cancelled-company' | 'cancelled-student';
  rating?: number;
  interest?: 'yes' | 'maybe' | 'no';
  questions?: string;
  notes?: string;
  submittedAt?: string;
}

export interface AdminInterview {
  id: string;
  scheduledAt: string;
  status: InterviewStatus;
  location?: string;
  meetingUrl?: string;
  surveySentAt?: string;
  answers?: SurveyAnswers;
}

export interface AdminOffer {
  id: string;
  placeId: string;
  company: string;
  title: string;
  teaser: string;
  location: string;
  scheduledAt: string;
  respondBefore: string;
  priceCents: number;
  state: OfferState;
  reference: string;
  paidAt?: string;
  placed: boolean;
  interviews: AdminInterview[];
}

export interface AdminOutreach {
  id: string;
  company: string;
  contact?: string;
  sentOn: string;
  status: OutreachStatus;
}

type AgreementStatus = 'none' | 'sent' | 'accepted' | 'expired' | 'change-requested' | 'pending-email' | 'mail-failed';

export interface AdminStudent {
  id: string;
  name: string;
  email: string;
  phone?: string;
  education: string;
  details: Detail[];
  cvInMailbox: boolean;
  createdAt: string;
  call: { outcome?: CallOutcome; note?: string; at?: string };
  profileDraft: string;
  agreement: {
    status: AgreementStatus;
    sentAt?: string;
    acceptedAt?: string;
    changeNote?: string;
    startDate?: string;
    endDate?: string;
    profile?: string;
    earlyStart?: boolean;
    outreachAllowedAt?: string;
  };
  outreach: AdminOutreach[];
  offers: AdminOffer[];
  placement?: { placeId: string; company: string; amountCents: number; paidAt?: string };
  receivedCents: number;
  outstandingCents: number;
  refundCents: number;
}

export interface PilotStats {
  applications: number;
  called: number;
  serious: number;
  accepted: number;
  companies: number;
  replies: number;
  offers: number;
  confirmed: number;
  held: number;
  placements: number;
  receivedCents: number;
  outstandingCents: number;
  refundCents: number;
}

interface Messages {
  notice?: string;
  error?: string;
}

const callLabels: Record<CallOutcome, string> = {
  serious: 'Serieus, we gaan door',
  'not-suitable': 'Niet geschikt',
  'no-answer': 'Niet bereikt',
};

const agreementLabels: Record<AgreementStatus, string> = {
  none: 'Nog geen voorstel',
  sent: 'Wacht op akkoord',
  accepted: 'Akkoord',
  expired: 'Voorstel verlopen',
  'change-requested': 'Wijziging gevraagd',
  'pending-email': 'Voorstel wordt verstuurd',
  'mail-failed': 'Voorstel niet verstuurd',
};

const outreachLabels: Record<OutreachStatus, string> = {
  sent: 'Gemaild',
  reminded: 'Herinnering gestuurd',
  'no-response': 'Geen reactie',
  declined: 'Afgewezen',
  interview: 'Wil gesprek',
};

const offerLabels: Record<OfferState, string> = {
  open: 'Wacht op antwoord student',
  expired: 'Verlopen zonder antwoord',
  declined: 'Afgeslagen door student',
  withdrawn: 'Ingetrokken',
  'awaiting-payment': 'Wacht op betaling',
  confirmed: 'Bevestigd',
  'refund-due': 'Afgezegd, terugbetalen',
  refunded: 'Afgezegd, terugbetaald',
};

const interviewLabels: Record<InterviewStatus, string> = {
  scheduled: 'Gepland',
  held: 'Gevoerd',
  rescheduled: 'Verplaatst',
  cancelled: 'Afgezegd',
};

const surveyLabels: Record<SurveyAnswers['outcome'], string> = {
  held: 'Ja, het gesprek is gevoerd',
  rescheduled: 'Nee, het is verplaatst',
  'cancelled-company': 'Nee, het bedrijf heeft afgezegd',
  'cancelled-student': 'Nee, ik heb afgezegd',
};

const interestLabels: Record<NonNullable<SurveyAnswers['interest']>, string> = {
  yes: 'Ja',
  maybe: 'Twijfel',
  no: 'Nee',
};

function paragraphs(value: string): string {
  return value.trim().split(/\r?\n\s*\r?\n/).filter(Boolean).map((text) => {
    const lines = text.split(/\r?\n/);
    if (lines.every(line => line.startsWith('- '))) {
      return `<ul>${lines.map(line => `<li>${escapeHtml(line.slice(2))}</li>`).join('')}</ul>`;
    }
    if (lines.length > 1 && lines.slice(1).every(line => line.startsWith('- '))) {
      return `<p>${escapeHtml(lines[0])}</p><ul>${lines.slice(1).map(line => `<li>${escapeHtml(line.slice(2))}</li>`).join('')}</ul>`;
    }
    return `<p>${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`;
  }).join('');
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
  return `<a href="mailto:${address}">${escapeHtml(email)}</a>`;
}

function externalLink(url: string, label = url): string {
  return /^https:\/\//.test(url) ? `<a href="${escapeHtml(url)}" rel="noreferrer">${escapeHtml(label)}</a>` : escapeHtml(label);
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

function moment(value: string): string {
  return new Intl.DateTimeFormat('nl-NL', {
    weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam',
  }).format(new Date(value));
}

/* Student: voorstel */

interface AgreementPage extends Messages {
  action: string;
  csrf: string;
  profile: Detail[];
  searchPeriod: string;
  work: string;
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

export function agreementPage(props: AgreementPage): string {
  const action = safeAction(props.action);
  const csrf = field('csrf', props.csrf);
  const accepting = !props.acceptedAt && !props.changeRequested && props.accepting !== false;
  return `<div class="container workflow workflow--student">
    <header class="page-intro workflow-intro">
      <h1>Je voorstel</h1>
      <p>Lees wat we voor je gaan doen en wat het kost. Geef je akkoord, dan gaan we voor je zoeken.</p>
    </header>
    ${messages(props)}
    ${props.acceptedAt ? `<p class="notice" role="status">Je gaf akkoord op ${escapeHtml(dateLabel(props.acceptedAt))}.${props.earlyStart ? ' Je vroeg ons om tijdens je bedenktijd te beginnen.' : ''}</p>` : ''}
    ${props.changeRequested ? '<p class="notice" role="status">We hebben je wijzigingsverzoek ontvangen en nemen contact met je op.</p>' : ''}
    <section class="workflow-section" aria-labelledby="zoekprofiel">
      <h2 id="zoekprofiel">Wat we voor je zoeken</h2>
      ${details([{ label: 'Zoekperiode', value: props.searchPeriod }, ...props.profile])}
      ${accepting ? `<details class="workflow-disclosure">
        <summary>Klopt er iets niet?</summary>
        <form class="workflow-form" method="post" action="${action}">
          ${csrf}${field('intent', 'change')}
          <label class="field">Wat wil je aanpassen?
            <textarea name="changeNote" required maxlength="2000" rows="4"></textarea>
          </label>
          <button type="submit" class="button button--secondary">Verstuur je wijziging</button>
        </form>
      </details>` : ''}
    </section>
    <section class="workflow-section" aria-labelledby="werk">
      <h2 id="werk">Wat we voor je doen</h2>
      ${paragraphs(props.work)}
    </section>
    <section class="workflow-section" aria-labelledby="prijs">
      <h2 id="prijs">Prijs</h2>
      ${paragraphs(props.priceTerms)}
    </section>
    <section class="workflow-section" aria-labelledby="afspraken">
      <h2 id="afspraken">Afspraken</h2>
      ${props.termsVersion ? `<p class="helper">Versie ${escapeHtml(props.termsVersion)}</p>` : ''}
      ${paragraphs(props.terms)}
      <h3>Bedenktijd</h3>
      ${paragraphs(props.withdrawal)}
      <h3>Privacy</h3>
      ${paragraphs(props.privacy)}
      <h3>Gegevens van InternScout</h3>
      ${details(props.provider)}
      <p>Vragen? Mail ons via ${mailLink(props.contactEmail)}.</p>
    </section>
    ${accepting ? `<form class="workflow-form workflow-section" method="post" action="${action}">
      ${csrf}${field('intent', 'accept')}
      <label class="workflow-check"><input type="checkbox" name="earlyStart" value="on"> <span>Ik wil dat InternScout meteen begint, ook tijdens mijn bedenktijd van 14 dagen.</span></label>
      <button type="submit" class="button">Opdracht geven met betalingsverplichting</button>
    </form>` : ''}
  </div>`;
}

/* Student: gespreksaanbod */

interface OfferPage extends Messages {
  action: string;
  csrf: string;
  state: OfferState;
  teaser: string;
  location: string;
  scheduledAt: string;
  respondBefore: string;
  priceCents: number;
  payment?: { reference: string; url?: string; instructions: string };
  revealed?: { company: string; title: string; meetingUrl?: string; details: string; interviewStatus: InterviewStatus };
}

export function offerPage(props: OfferPage): string {
  const action = safeAction(props.action);
  const csrf = field('csrf', props.csrf);
  const cancelled = props.revealed?.interviewStatus === 'cancelled';
  const headings: Record<OfferState, [string, string]> = {
    open: ['We hebben een sollicitatiegesprek voor je', 'Lees wat het is en laat weten of je het gesprek wilt.'],
    'awaiting-payment': ['Nog één stap', 'Rond de betaling af. Daarna sturen we je de naam van het bedrijf en de gegevens van het gesprek.'],
    confirmed: cancelled ? ['Dit gesprek is afgezegd', 'We zoeken verder voor je.'] : [`Je gesprek bij ${props.revealed?.company ?? ''}`, 'Je gesprek staat vast. Hieronder vind je alle gegevens.'],
    declined: ['Je hebt dit gesprek afgeslagen', 'Geen probleem. We zoeken verder voor je.'],
    withdrawn: ['Dit aanbod is niet meer beschikbaar', 'Het gesprek gaat niet door. We zoeken verder voor je.'],
    expired: ['Dit aanbod is verlopen', 'De reactietermijn is voorbij. Neem contact met ons op als je het gesprek toch wilt.'],
    'refund-due': ['Dit gesprek gaat niet door', `Het bedrijf heeft het gesprek afgezegd. Je krijgt je ${euro(props.priceCents)} terug.`],
    refunded: ['Dit gesprek gaat niet door', `Het bedrijf heeft het gesprek afgezegd. Je ${euro(props.priceCents)} is terugbetaald.`],
  };
  const [title, lead] = headings[props.state];
  const revealed = props.state === 'confirmed' && props.revealed && !cancelled;
  const facts: Detail[] = revealed && props.revealed ? [
    { label: 'Bedrijf', value: props.revealed.company },
    { label: 'Functie of opdracht', value: props.revealed.title },
    { label: 'Datum en tijd', value: moment(props.scheduledAt) },
    { label: 'Plaats', value: props.location },
    { label: 'Over het bedrijf', value: props.teaser },
  ] : [
    { label: 'Opdracht', value: props.teaser },
    { label: 'Plaats', value: props.location },
    { label: 'Datum en tijd', value: moment(props.scheduledAt) },
  ];
  let body = '';
  if (props.state === 'open') {
    body = `<div class="workflow-pricing">
        <p><strong>${props.priceCents ? `Dit gesprek kost ${euro(props.priceCents)}.` : 'Dit gesprek kost je niets.'}</strong> ${props.priceCents
          ? 'Na je betaling krijg je de naam van het bedrijf en de link of het adres. Zegt het bedrijf af, dan krijg je je geld terug.'
          : 'Je krijgt meteen de naam van het bedrijf en de gegevens.'}</p>
        <p class="helper">Laat het ons weten vóór ${escapeHtml(moment(props.respondBefore))}.</p>
      </div>
      <div class="workflow-actions">
        <form method="post" action="${action}">${csrf}${field('intent', 'accept')}<button type="submit" class="button">Ja, ik wil dit gesprek</button></form>
        <form method="post" action="${action}">${csrf}${field('intent', 'decline')}<button type="submit" class="button button--secondary">Nee, liever niet</button></form>
      </div>`;
  } else if (props.state === 'awaiting-payment' && props.payment) {
    body = `<div class="workflow-pricing">
        <h2>Betaal ${euro(props.priceCents)}</h2>
        ${props.payment.url ? `<p><a class="button" href="${escapeHtml(props.payment.url)}" rel="noreferrer">Betaal ${euro(props.priceCents)}</a></p>` : `<p>${escapeHtml(props.payment.instructions)}</p>`}
        <p class="helper">Kenmerk: ${escapeHtml(props.payment.reference)}. Na je betaling krijg je de gegevens per mail, meestal binnen een dag.</p>
      </div>`;
  } else if (revealed && props.revealed) {
    body = `${props.revealed.meetingUrl ? `<p><a class="button" href="${escapeHtml(props.revealed.meetingUrl)}" rel="noreferrer">Open de link van het gesprek</a></p>` : ''}
      ${props.revealed.details ? `<section class="workflow-section"><h2>Goed om te weten</h2>${paragraphs(props.revealed.details)}</section>` : ''}
      <section class="workflow-section">
        <h2>Voorbereiden</h2>
        <p>Lees onze <a href="/je-sollicitatiegesprek">tips voor je sollicitatiegesprek</a>. Neem tot het gesprek geen eigen contact op met het bedrijf; dat loopt via ons.</p>
      </section>`;
  }
  return `<div class="container workflow workflow--student">
    <header class="page-intro workflow-intro">
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(lead)}</p>
    </header>
    ${messages(props)}
    ${['open', 'awaiting-payment', 'confirmed'].includes(props.state) && !cancelled ? details(facts) : ''}
    ${body}
  </div>`;
}

/* Student: vragenlijst */

interface SurveyPage extends Messages {
  action: string;
  csrf: string;
  company: string;
  title: string;
  scheduledAt: string;
  answers?: SurveyAnswers;
}

export function surveyPage(props: SurveyPage): string {
  const radio = (name: string, value: string, label: string, required = false) => `<label class="workflow-check">
    <input type="radio" name="${name}" value="${value}"${required ? ' required' : ''}> <span>${escapeHtml(label)}</span></label>`;
  return `<div class="container workflow workflow--student">
    <header class="page-intro workflow-intro">
      <h1>Hoe ging je gesprek?</h1>
      <p>${escapeHtml(props.company)} · ${escapeHtml(props.title)} · ${escapeHtml(dateLabel(props.scheduledAt, true))}</p>
    </header>
    ${messages(props)}
    ${props.answers ? `${props.notice ? '' : '<p class="notice" role="status">Je hebt deze vragen al beantwoord. Bedankt.</p>'}
      ${details(surveyDetails(props.answers))}` : `<form class="workflow-form" method="post" action="${safeAction(props.action)}">
      ${field('csrf', props.csrf)}
      <fieldset><legend>Is het gesprek doorgegaan?</legend>
        ${Object.entries(surveyLabels).map(([value, label]) => radio('outcome', value, label, true)).join('')}
      </fieldset>
      <label class="field">Welke vragen stelden ze? <span class="optional">(optioneel)</span>
        <textarea name="questions" rows="5" maxlength="4000"></textarea>
      </label>
      <fieldset><legend>Hoe ging het volgens jou? <span class="optional">(optioneel)</span></legend>
        <div class="workflow-scale">${[1, 2, 3, 4, 5].map(score => radio('rating', String(score), String(score))).join('')}</div>
        <p class="helper">1 is slecht, 5 is heel goed.</p>
      </fieldset>
      <fieldset><legend>Wil je hier stage lopen? <span class="optional">(optioneel)</span></legend>
        ${Object.entries(interestLabels).map(([value, label]) => radio('interest', value, label)).join('')}
      </fieldset>
      <label class="field">Wil je nog iets kwijt? <span class="optional">(optioneel)</span>
        <textarea name="notes" rows="3" maxlength="2000"></textarea>
      </label>
      <button type="submit" class="button">Verstuur</button>
    </form>`}
  </div>`;
}

function surveyDetails(answers: SurveyAnswers): Detail[] {
  return [
    { label: 'Doorgegaan', value: surveyLabels[answers.outcome] },
    { label: 'Cijfer', value: answers.rating ? `${answers.rating} van 5` : '' },
    { label: 'Wil hier stage lopen', value: answers.interest ? interestLabels[answers.interest] : '' },
    { label: 'Vragen in het gesprek', value: answers.questions ?? '' },
    { label: 'Opmerkingen', value: answers.notes ?? '' },
  ];
}

/* Admin */

interface AdminPage extends Messages {
  students: AdminStudent[];
  stats: PilotStats;
  applicationId?: string;
  csrf: string;
  paidEnabled: boolean;
  defaults: { respondBefore: string; today: string };
}

function adminForm(csrf: string, student: AdminStudent, intent: string, content: string, button: string, secondary = true, extra = ''): string {
  return `<form class="workflow-form" method="post" action="/beheer">
    ${field('csrf', csrf)}${field('applicationId', student.id)}${field('intent', intent)}${field('mutationId', crypto.randomUUID())}${extra}
    ${content}
    <button type="submit" class="button${secondary ? ' button--secondary' : ''}">${escapeHtml(button)}</button>
  </form>`;
}

function inlineAction(csrf: string, student: AdminStudent, intent: string, button: string, extra: string, primary = false): string {
  return `<form method="post" action="/beheer">${field('csrf', csrf)}${field('applicationId', student.id)}${field('intent', intent)}${field('mutationId', crypto.randomUUID())}${extra}<button type="submit" class="button button--small${primary ? '' : ' button--secondary'}">${escapeHtml(button)}</button></form>`;
}

function disclosure(summary: string, content: string): string {
  return `<details class="workflow-disclosure"><summary>${escapeHtml(summary)}</summary>${content}</details>`;
}

function phase(student: AdminStudent): string {
  if (student.placement) return student.placement.paidAt ? 'Geplaatst en betaald' : 'Geplaatst, betaling open';
  if (student.offers.some(offer => offer.state === 'awaiting-payment')) return 'Wacht op betaling';
  if (student.offers.some(offer => offer.state === 'open')) return 'Gesprek aangeboden';
  if (student.offers.some(offer => offer.state === 'confirmed' && offer.interviews.some(interview => interview.status === 'scheduled'))) return 'Gesprek gepland';
  if (student.agreement.status === 'accepted') return `Zoeken · ${student.outreach.length} ${student.outreach.length === 1 ? 'bedrijf' : 'bedrijven'} benaderd`;
  if (student.agreement.status !== 'none') return agreementLabels[student.agreement.status];
  return student.call.outcome ? callLabels[student.call.outcome] : 'Nog bellen';
}

function statsSection(stats: PilotStats): string {
  const ratio = stats.confirmed ? (stats.companies / stats.confirmed).toFixed(1).replace('.', ',') : '–';
  const items: [string, string][] = [
    ['Aanmeldingen', String(stats.applications)],
    ['Gesproken · serieus', `${stats.called} · ${stats.serious}`],
    ['Akkoord gegeven', String(stats.accepted)],
    ['Bedrijven benaderd', String(stats.companies)],
    ['Reacties', String(stats.replies)],
    ['Gesprekken aangeboden', String(stats.offers)],
    ['Gesprekken bevestigd', String(stats.confirmed)],
    ['Gesprekken gevoerd', String(stats.held)],
    ['Bedrijven per gesprek', ratio],
    ['Plaatsingen', String(stats.placements)],
    ['Ontvangen', euro(stats.receivedCents)],
    ['Nog te ontvangen', euro(stats.outstandingCents)],
    ...stats.refundCents ? [['Terug te betalen', euro(stats.refundCents)] as [string, string]] : [],
  ];
  return `<section class="workflow-stats" aria-label="Cijfers">
    <dl>${items.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>
  </section>`;
}

function intakeSection(student: AdminStudent): string {
  return `<section class="workflow-section">
    <h2>Aanmelding</h2>
    <p class="workflow-contact">${student.phone ? `<a href="tel:${escapeHtml(student.phone.replace(/[^+0-9]/g, ''))}">${escapeHtml(student.phone)}</a> · ` : ''}${mailLink(student.email)} · aangemeld op ${escapeHtml(dateLabel(student.createdAt, true))}</p>
    ${details(student.details)}
    <p class="helper">${student.cvInMailbox ? `Het cv staat in je inbox. Zoek op ${escapeHtml(student.name)} of ${escapeHtml(student.id)}.` : 'Het cv staat in het eerdere bestandsarchief.'}</p>
  </section>`;
}

function callSection(student: AdminStudent, csrf: string): string {
  const { outcome, note, at } = student.call;
  return `<section class="workflow-section">
    <h2>Belgesprek</h2>
    ${outcome ? details([{ label: 'Uitkomst', value: `${callLabels[outcome]} (${dateLabel(at, true)})` }, { label: 'Notities', value: note ?? '' }]) : '<p>Bel de student om kennis te maken en te checken of het serieus is.</p>'}
    ${disclosure(outcome ? 'Belgesprek bijwerken' : 'Belgesprek vastleggen', adminForm(csrf, student, 'call', `
      <label class="field">Uitkomst <select name="outcome" required>
        ${Object.entries(callLabels).map(([value, label]) => `<option value="${value}"${value === outcome ? ' selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label class="field">Notities <textarea name="note" rows="4" maxlength="4000">${escapeHtml(note ?? '')}</textarea></label>`, 'Sla belgesprek op'))}
  </section>`;
}

function agreementSection(student: AdminStudent, csrf: string, paidEnabled: boolean): string {
  const { agreement } = student;
  const rows = [
    { label: 'Status', value: agreementLabels[agreement.status] },
    { label: 'Verstuurd', value: dateLabel(agreement.sentAt, true) },
    { label: 'Akkoord', value: dateLabel(agreement.acceptedAt, true) },
    { label: 'Meteen beginnen', value: agreement.acceptedAt ? (agreement.earlyStart ? 'Ja' : 'Nee, na de bedenktijd') : '' },
    { label: 'Zoeken mag vanaf', value: dateLabel(agreement.outreachAllowedAt, true) },
    { label: 'Wijzigingsverzoek', value: agreement.changeNote ?? '' },
  ];
  if (agreement.status === 'accepted') {
    return `<section class="workflow-section">
      <h2>Voorstel</h2>
      ${details([...rows, { label: 'Zoekperiode', value: [dateLabel(agreement.startDate), dateLabel(agreement.endDate)].join(' – ') }, { label: 'Wat we zoeken', value: agreement.profile ?? '' }])}
      <p><a href="/beheer/akkoord/${escapeHtml(student.id)}">Download de geaccepteerde afspraken</a></p>
    </section>`;
  }
  const start = agreement.startDate ?? '';
  return `<section class="workflow-section">
    <h2>Voorstel</h2>
    ${agreement.status === 'none' ? '' : details(rows)}
    ${paidEnabled ? disclosure(agreement.status === 'none' ? 'Voorstel sturen' : 'Nieuw voorstel sturen', adminForm(csrf, student, 'agreement', `
      <div class="workflow-columns">
        <label class="field">Begin zoekperiode <input name="startDate" type="date" value="${escapeHtml(start)}" required></label>
        <label class="field">Einde zoekperiode <input name="endDate" type="date" value="${escapeHtml(agreement.endDate ?? '')}" required></label>
      </div>
      <label class="field">Wat we zoeken
        <textarea name="profile" rows="5" maxlength="6000" required>${escapeHtml(agreement.profile ?? student.profileDraft)}</textarea>
      </label>
      <p class="helper">De student ziet deze tekst in het voorstel. Na verzenden staat het voorstel vast.</p>`, 'Mail het voorstel', false))
      : '<p class="helper">Voorstellen versturen staat uit. Vul de instellingen voor de afspraken in en zet PAID_ENABLED aan.</p>'}
  </section>`;
}

function outreachSection(student: AdminStudent, csrf: string, today: string): string {
  const counts = Object.keys(outreachLabels).map(status => [status, student.outreach.filter(row => row.status === status).length] as const).filter(([, count]) => count);
  return `<section class="workflow-section">
    <h2>Benaderde bedrijven</h2>
    ${student.outreach.length ? `<p class="helper">${student.outreach.length} in totaal · ${counts.map(([status, count]) => `${outreachLabels[status as OutreachStatus].toLowerCase()}: ${count}`).join(' · ')}</p>
    <div class="workflow-table-wrap"><table class="workflow-table">
      <thead><tr><th scope="col">Bedrijf</th><th scope="col">Gemaild</th><th scope="col">Status</th></tr></thead>
      <tbody>${student.outreach.map(row => `<tr>
        <td>${escapeHtml(row.company)}${row.contact ? `<br><small>${escapeHtml(row.contact)}</small>` : ''}</td>
        <td>${escapeHtml(dateLabel(row.sentOn))}</td>
        <td><form class="workflow-inline" method="post" action="/beheer">${field('csrf', csrf)}${field('applicationId', student.id)}${field('intent', 'outreach-status')}${field('outreachId', row.id)}
          <select name="status" aria-label="Status ${escapeHtml(row.company)}">${Object.entries(outreachLabels).map(([value, label]) => `<option value="${value}"${value === row.status ? ' selected' : ''}>${label}</option>`).join('')}</select>
          <button type="submit" class="button button--small button--secondary">Opslaan</button></form></td>
      </tr>`).join('')}</tbody>
    </table></div>` : '<p>Nog geen bedrijven benaderd.</p>'}
    ${disclosure('Bedrijven toevoegen', adminForm(csrf, student, 'outreach-add', `
      <label class="field">Bedrijven, één per regel
        <textarea name="companies" rows="6" maxlength="20000" required placeholder="Bedrijfsnaam | contact@bedrijf.nl"></textarea>
      </label>
      <p class="helper">Een contactadres is optioneel. Zet het na een verticale streep. Dubbele bedrijven worden overgeslagen.</p>
      <label class="field">Gemaild op <input type="date" name="sentOn" value="${escapeHtml(today)}" required></label>`, 'Voeg toe'))}
  </section>`;
}

function interviewBlock(student: AdminStudent, interview: AdminInterview, csrf: string): string {
  return `<div class="workflow-interview">
    <p><strong>${escapeHtml(dateLabel(interview.scheduledAt, true))}</strong> · ${interviewLabels[interview.status]}${interview.location ? ` · ${escapeHtml(interview.location)}` : ''}${interview.meetingUrl ? ` · ${externalLink(interview.meetingUrl, 'link')}` : ''}</p>
    ${interview.answers ? `<div class="workflow-survey"><p class="helper">Vragenlijst ingevuld op ${escapeHtml(dateLabel(interview.answers.submittedAt, true))}</p>${details(surveyDetails(interview.answers))}</div>`
      : interview.surveySentAt ? `<p class="helper">Vragenlijst verstuurd op ${escapeHtml(dateLabel(interview.surveySentAt, true))}.</p>` : ''}
    ${disclosure('Gesprek bijwerken of verplaatsen', adminForm(csrf, student, 'interview-update', `
      <div class="workflow-columns">
        <label class="field">Status <select name="status" required>
          ${(['scheduled', 'held', 'cancelled'] as const).map(value => `<option value="${value}"${value === interview.status ? ' selected' : ''}>${interviewLabels[value]}</option>`).join('')}
        </select></label>
        <label class="field">Nieuwe datum en tijd <input name="scheduledAt" type="datetime-local"></label>
      </div>
      <p class="helper">Vul alleen een nieuwe tijd in als het gesprek verplaatst is. De student krijgt dan een mail.</p>`, 'Sla op', true, field('interviewId', interview.id)))}
  </div>`;
}

function offerBlock(student: AdminStudent, offer: AdminOffer, csrf: string): string {
  const offerId = field('offerId', offer.id);
  const actions: string[] = [];
  if (offer.state === 'awaiting-payment') actions.push(inlineAction(csrf, student, 'offer-paid', `Betaling ontvangen, stuur gegevens`, offerId, true));
  if (['open', 'awaiting-payment', 'expired'].includes(offer.state)) actions.push(inlineAction(csrf, student, 'offer-withdraw', 'Intrekken', offerId));
  if (offer.state === 'confirmed' && offer.interviews.some(interview => interview.status !== 'cancelled')) actions.push(inlineAction(csrf, student, 'offer-cancelled', 'Bedrijf zegt af', offerId));
  if (offer.state === 'refund-due') actions.push(inlineAction(csrf, student, 'offer-refunded', `${euro(offer.priceCents)} terugbetaald`, offerId, true));
  const confirmed = offer.state === 'confirmed';
  return `<article class="workflow-place">
    <h3>${escapeHtml(offer.company)} · ${escapeHtml(offer.title)}</h3>
    <p><span class="workflow-status">${offerLabels[offer.state]}</span> · ${escapeHtml(dateLabel(offer.scheduledAt, true))} · ${escapeHtml(offer.location)} · ${offer.priceCents ? euro(offer.priceCents) : 'gratis'}${offer.state === 'awaiting-payment' ? ` · kenmerk ${escapeHtml(offer.reference)}` : ''}</p>
    <p class="helper">${escapeHtml(offer.teaser)}</p>
    ${offer.state === 'open' ? `<p class="helper">Student kan reageren tot ${escapeHtml(dateLabel(offer.respondBefore, true))}.</p>` : ''}
    ${actions.length ? `<div class="workflow-actions">${actions.join('')}</div>` : ''}
    ${confirmed ? offer.interviews.map(interview => interviewBlock(student, interview, csrf)).join('') : ''}
    ${confirmed ? disclosure('Vervolggesprek plannen (gratis)', adminForm(csrf, student, 'interview-followup', `
      <div class="workflow-columns">
        <label class="field">Datum en tijd <input name="scheduledAt" type="datetime-local" required></label>
        <label class="field">Plaats <input name="location" maxlength="160" required placeholder="Online of adres"></label>
      </div>
      <label class="field">Teams-link <span class="optional">(optioneel)</span> <input name="meetingUrl" type="url" maxlength="600"></label>
      <label class="field">Extra informatie <span class="optional">(optioneel)</span> <textarea name="details" rows="3" maxlength="6000"></textarea></label>`, 'Plan en mail de student', true, field('placeId', offer.placeId))) : ''}
    ${confirmed && !student.placement ? disclosure('Plaatsing bevestigen', adminForm(csrf, student, 'placement', `
      <label class="workflow-check"><input name="schoolApproved" value="on" type="checkbox" required>
        <span>De student heeft deze plek aangenomen. Als de opleiding moet goedkeuren, is dat rond.</span></label>
      <p class="helper">De student krijgt een mail met het bedrag dat nog betaald moet worden.</p>`, 'Bevestig plaatsing', true, field('placeId', offer.placeId))) : ''}
  </article>`;
}

function offersSection(student: AdminStudent, csrf: string, defaults: AdminPage['defaults']): string {
  const companies = [...new Set(student.outreach.filter(row => row.status !== 'declined').map(row => row.company))];
  const listId = `bedrijven-${escapeHtml(student.id)}`;
  return `<section class="workflow-section">
    <h2>Gesprekken</h2>
    ${student.offers.length ? student.offers.map(offer => offerBlock(student, offer, csrf)).join('') : '<p>Nog geen gesprekken.</p>'}
    ${disclosure('Nieuw gesprek aanbieden', adminForm(csrf, student, 'offer', `
      <div class="workflow-columns">
        <label class="field">Bedrijf <input name="company" required maxlength="160" list="${listId}"></label>
        <datalist id="${listId}">${companies.map(company => `<option value="${escapeHtml(company)}"></option>`).join('')}</datalist>
        <label class="field">Functie of opdracht <input name="title" required maxlength="200" placeholder="Stage softwareontwikkeling"></label>
      </div>
      <label class="field">Omschrijving voor de student, zonder bedrijfsnaam
        <textarea name="teaser" rows="3" maxlength="800" required placeholder="Softwarebedrijf met 40 medewerkers dat webapps bouwt voor zorginstellingen."></textarea>
      </label>
      <div class="workflow-columns">
        <label class="field">Plaats <input name="location" required maxlength="160" placeholder="Groningen of online"></label>
        <label class="field">Datum en tijd gesprek <input name="scheduledAt" type="datetime-local" required></label>
        <label class="field">Student reageert vóór <input name="respondBefore" type="datetime-local" value="${escapeHtml(defaults.respondBefore)}" required></label>
        <label class="field">Teams-link <span class="optional">(optioneel)</span> <input name="meetingUrl" type="url" maxlength="600"></label>
      </div>
      <label class="field">Gegevens na betaling <span class="optional">(optioneel)</span>
        <textarea name="revealDetails" rows="5" maxlength="6000" placeholder="Contactpersoon, adres en de sollicitatiemail die je in naam van de student stuurde."></textarea>
      </label>
      <label class="field">Betaallink <span class="optional">(optioneel)</span> <input name="paymentUrl" type="url" maxlength="600" placeholder="Tikkie of betaalverzoek van je bank"></label>
      <p class="helper">De student ziet eerst alleen de omschrijving, plaats en tijd. Bedrijfsnaam, link en gegevens volgen na betaling. Zonder betaallink tonen we je IBAN of melden we dat er een betaalverzoek komt.</p>`, 'Stuur het aanbod', false))}
  </section>`;
}

function moneySection(student: AdminStudent, csrf: string): string {
  const placement = student.placement;
  return `<section class="workflow-section">
    <h2>Betalingen</h2>
    ${details([
      { label: 'Ontvangen', value: euro(student.receivedCents) },
      { label: 'Nog te ontvangen', value: euro(student.outstandingCents) },
      { label: 'Terug te betalen', value: student.refundCents ? euro(student.refundCents) : '' },
      { label: 'Plaatsing', value: placement ? `${placement.company} · ${euro(placement.amountCents)} · ${placement.paidAt ? `betaald op ${dateLabel(placement.paidAt)}` : 'nog niet betaald'}` : '' },
    ])}
    ${placement && !placement.paidAt ? `<div class="workflow-actions">
      ${placement.amountCents ? inlineAction(csrf, student, 'placement-paid', 'Betaling plaatsing ontvangen', '', true) : ''}
      ${inlineAction(csrf, student, 'placement-revoke', 'Plaatsing intrekken', '')}
    </div>` : ''}
  </section>`;
}

export function adminPage(props: AdminPage): string {
  return `<div class="container workflow workflow--admin">
    <header class="page-intro workflow-intro">
      <h1>Beheer</h1>
    </header>
    ${messages(props)}
    ${statsSection(props.stats)}
    <h2 class="workflow-list-title">Studenten</h2>
    ${props.students.length ? props.students.map((student) => `<details class="workflow-application" id="aanvraag-${escapeHtml(student.id)}"${student.id === props.applicationId || props.students.length === 1 ? ' open' : ''}>
      <summary><span><strong>${escapeHtml(student.name)}</strong><small>${escapeHtml(student.education || student.email)}</small></span><span class="workflow-summary-status">${escapeHtml(phase(student))}</span></summary>
      <div class="workflow-application-content">
        ${intakeSection(student)}
        ${callSection(student, props.csrf)}
        ${agreementSection(student, props.csrf, props.paidEnabled)}
        ${student.agreement.status === 'accepted' ? outreachSection(student, props.csrf, props.defaults.today) + offersSection(student, props.csrf, props.defaults) + moneySection(student, props.csrf) : ''}
      </div>
    </details>`).join('') : '<p class="notice">Er zijn nog geen aanmeldingen.</p>'}
  </div>`;
}
