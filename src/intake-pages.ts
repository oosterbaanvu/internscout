import { page } from './layout';
import { escapeHtml, type Env } from './platform';

export const MAX_CV_BYTES = 5 * 1024 * 1024;

interface Field {
  name: string;
  label: string;
  type?: 'email' | 'url' | 'select' | 'file' | 'number' | 'textarea';
  maxLength?: number;
  optional?: boolean;
  autocomplete?: string;
  wide?: boolean;
  helper?: string;
  options?: ReadonlyArray<readonly [string, string]>;
}

export const fields: ReadonlyArray<ReadonlyArray<Field>> = [
  [
    { name: 'name', label: 'Naam', autocomplete: 'name', maxLength: 120 },
    { name: 'email', label: 'E-mailadres', type: 'email', autocomplete: 'email', maxLength: 254 },
    { name: 'study_program', label: 'Opleiding', maxLength: 160 },
    { name: 'institution', label: 'Onderwijsinstelling', maxLength: 160 },
    { name: 'level', label: 'Niveau', type: 'select', options: [['hbo', 'Hbo'], ['wo', 'Wo']] },
    { name: 'linkedin_url', label: 'LinkedIn-profiel', type: 'url', optional: true, maxLength: 300 },
    { name: 'cv', label: 'Cv als pdf', type: 'file', wide: true, helper: 'Maximaal 5 MB. Je cv wordt privé opgeslagen.' },
  ],
  [
    { name: 'placement_type', label: 'Wat voor plek zoek je?', type: 'select', options: [
      ['meewerkstage', 'Meewerkstage'], ['onderzoeksstage', 'Onderzoeksstage'],
      ['afstudeeropdracht', 'Afstudeeropdracht'], ['masterthesis', 'Masterthesis'],
    ] },
    { name: 'subject', label: 'Richting of onderwerp', maxLength: 200 },
    { name: 'start_period', label: 'Startperiode', maxLength: 100 },
    { name: 'duration', label: 'Duur', maxLength: 100 },
    { name: 'region', label: 'Woonplaats of zoekregio', maxLength: 160 },
    { name: 'transport', label: 'Vervoermiddel', type: 'select', options: [
      ['fiets', 'Fiets'], ['ov', 'Openbaar vervoer'], ['auto', 'Auto'], ['combinatie', 'Combinatie'], ['anders', 'Anders'],
    ] },
    { name: 'max_travel_minutes', label: 'Maximale enkele reistijd (minuten)', type: 'number' },
    { name: 'motivation', label: 'Waar zou je tijdens je stage of afstudeeropdracht graag aan werken?', type: 'textarea', maxLength: 3000, wide: true },
    { name: 'education_requirements', label: 'Eisen vanuit je opleiding', type: 'textarea', maxLength: 2000, optional: true },
    { name: 'current_applications', label: 'Lopende sollicitaties', type: 'textarea', maxLength: 2000, optional: true },
  ],
];

export type FieldValues = Record<string, string>;

export interface IntroductionOffer {
  href: string;
  label: string;
}

function renderField(field: Field, values: FieldValues, errors: FieldValues): string {
  const value = escapeHtml(values[field.name] ?? '');
  const error = errors[field.name];
  const describedBy = [field.helper ? `${field.name}-help` : '', error ? `${field.name}-error` : ''].filter(Boolean).join(' ');
  const attributes = `id="${field.name}" name="${field.name}"${field.optional ? '' : ' required'}${field.maxLength ? ` maxlength="${field.maxLength}"` : ''}${field.autocomplete ? ` autocomplete="${field.autocomplete}"` : ''}${error ? ' aria-invalid="true"' : ''}${describedBy ? ` aria-describedby="${describedBy}"` : ''}`;
  let control: string;
  switch (field.type) {
    case 'select':
      control = `<select ${attributes}><option value="">Kies een optie</option>${field.options?.map(([optionValue, label]) =>
        `<option value="${optionValue}"${values[field.name] === optionValue ? ' selected' : ''}>${escapeHtml(label)}</option>`,
      ).join('') ?? ''}</select>`;
      break;
    case 'file':
      control = `<input type="file" accept=".pdf,application/pdf" ${attributes}>`;
      break;
    case 'textarea':
      control = `<textarea rows="${field.optional ? 3 : 4}" ${attributes}>${value}</textarea>`;
      break;
    case 'number':
      control = `<input type="number" min="0" max="240" step="1" inputmode="numeric" value="${value}" ${attributes}>`;
      break;
    default:
      control = `<input type="${field.type ?? 'text'}" value="${value}" ${attributes}>`;
  }
  return `<div class="field${field.wide ? ' field--wide' : ''}">
    <label for="${field.name}">${escapeHtml(field.label)}${field.optional ? ' <span class="optional">(optioneel)</span>' : ''}</label>
    ${control}
    ${field.helper ? `<small class="helper" id="${field.name}-help">${escapeHtml(field.helper)}</small>` : ''}
    <small class="field-error" id="${field.name}-error"${error ? '' : ' hidden'}>${escapeHtml(error ?? '')}</small>
  </div>`;
}

interface FormState {
  id?: string;
  values?: FieldValues;
  errors?: FieldValues;
  message?: string;
  status?: number;
}

export function intakePage(env: Env, state: FormState = {}): Response {
  const { id = crypto.randomUUID(), values = {}, errors = {}, message, status = 200 } = state;
  const errorStep = Object.keys(errors).length && !Object.keys(errors).some(name => fields[0].some(field => field.name === name)) ? '2' : '1';
  const utilityNote = 'Aanmelden is gratis. Met dit formulier start je nog geen betaalde zoekopdracht.';
  const response = page({
    title: 'Vrijblijvend aanmelden', description: 'Vertel InternScout welke stage, onderzoeksplek of afstudeeropdracht je zoekt.',
    env, active: 'intake', status, privatePage: Boolean(state.values), styles: ['/intake.css'], scripts: ['/intake.js'],
    body: `<div class="container intake-layout">
      <header class="page-intro intake-intro">
        <p class="eyebrow">Vrijblijvend aanmelden</p>
        <h1>Vertel ons wat je zoekt.</h1>
        <p>Zoek je voor je hbo- of wo-opleiding een stage, onderzoeksplek of afstudeeropdracht bij een organisatie in Nederland? Deel je wensen en je cv. Dan bekijken wij hoe we je kunnen helpen.</p>
      </header>
      <div class="intake-content">
        <form class="intake-form" action="/aanmelden" method="post" enctype="multipart/form-data" data-intake-form data-error-step="${errorStep}">
          <input type="hidden" name="submission_id" value="${escapeHtml(id)}">
          <div class="intake-progress" aria-label="Voortgang aanmelding">
            <span data-step-marker="1" aria-current="step"><span class="step-number">1</span> Gegevens</span>
            <span data-step-marker="2"><span class="step-number">2</span> Zoekwensen</span>
          </div>
          <div class="notice intake-notice" role="alert" data-intake-error${message ? '' : ' hidden'}>${escapeHtml(message ?? '')}</div>
          <section class="intake-step" data-intake-step="1" aria-labelledby="gegevens-title">
            <h2 id="gegevens-title" tabindex="-1">Jouw gegevens</h2>
            <p class="helper">Vul alle velden in, behalve waar ‘optioneel’ staat.</p>
            <div class="form-grid">${fields[0].map(field => renderField(field, values, errors)).join('')}</div>
            <div class="intake-actions enhanced-only"><button class="button" type="button" data-intake-next>Verder naar je zoekwensen <span aria-hidden="true">→</span></button></div>
          </section>
          <section class="intake-step" data-intake-step="2" aria-labelledby="zoekwensen-title">
            <h2 id="zoekwensen-title" tabindex="-1">Jouw zoekwensen</h2>
            <p class="helper">Geef aan wanneer je wilt beginnen, welk werk bij je past en waar je kunt reizen.</p>
            <div class="form-grid">${fields[1].map(field => renderField(field, values, errors)).join('')}</div>
            <div class="intake-submit-note"><p>${utilityNote}</p><p>Lees hoe wij je gegevens gebruiken in onze <a class="text-link" href="/privacy">privacyverklaring</a>.</p></div>
            <div class="intake-actions">
              <button type="submit" class="button" data-intake-submit>Verstuur mijn vrijblijvende aanvraag</button>
              <button class="intake-back enhanced-only" type="button" data-intake-back><span aria-hidden="true">←</span> Terug naar je gegevens</button>
            </div>
          </section>
        </form>
        <section class="intake-success panel" data-intake-success aria-labelledby="aanvraag-succes" hidden>
          <h2 id="aanvraag-succes" tabindex="-1">Je aanvraag is ontvangen.</h2>
          <p>Wij bekijken je zoekwensen en laten per e-mail weten hoe we je kunnen helpen.</p>
          <p data-confirmation-message></p>
          <p data-introduction-row hidden><a class="text-link" data-introduction-link></a></p>
          <a class="text-link" href="/">Terug naar de startpagina</a>
        </section>
      </div>
      <aside class="intake-aside">
        <h2>Wat gebeurt er hierna?</h2>
        <ol>
          <li>Wij bekijken je gegevens en je zoekwensen.</li>
          <li>We laten je per mail weten wat we voor je kunnen doen.</li>
          <li>Pas na jouw akkoord gaan wij namens jou op zoek.</li>
        </ol>
      </aside>
    </div>`,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function confirmationMessage(sent: boolean): string {
  return sent ? 'We hebben je een bevestigingsmail gestuurd.' : 'We konden de bevestigingsmail nog niet verzenden. Je aanvraag is wel opgeslagen.';
}

export function completionPage(env: Env, mailSent: boolean, offer: IntroductionOffer | null): Response {
  return page({
    title: 'Aanvraag ontvangen', env, privatePage: true, styles: ['/intake.css'],
    body: `<div class="container intake-message"><section class="intake-success panel">
      <h1>Je aanvraag is ontvangen.</h1>
      <p>Wij bekijken je zoekwensen en laten per e-mail weten hoe we je kunnen helpen.</p>
      <p>${confirmationMessage(mailSent)}</p>
      ${offer ? `<p><a class="text-link" href="${escapeHtml(offer.href)}">${escapeHtml(offer.label)}</a></p>` : ''}
      <a class="text-link" href="/">Terug naar de startpagina</a>
    </section></div>`,
  });
}

export function introductionPage(env: Env, options: { requested?: boolean; missing?: boolean; error?: string; status?: number } = {}): Response {
  const title = options.missing ? 'Deze link is verlopen of ongeldig.' : options.requested ? 'Je verzoek is ontvangen.' : 'Vraag een kennismaking aan';
  const message = options.missing ? 'De link voor deze kennismaking is niet meer beschikbaar.' : options.requested
    ? 'Wij nemen per e-mail contact met je op om een moment te kiezen.'
    : 'In een gratis Teams-gesprek van 15 minuten bespreken we je wensen en leggen we uit hoe InternScout werkt. Je kunt ook zonder kennismaking verder.';
  return page({
    title, env, privatePage: true, styles: ['/intake.css'], status: options.status ?? (options.missing ? 410 : 200),
    body: `<div class="container intake-message"><section class="intake-success panel">
      <h1>${title}</h1><p>${message}</p>
      ${options.error ? `<p class="notice" role="alert">${escapeHtml(options.error)}</p>` : ''}
      ${!options.requested && !options.missing ? '<form method="post"><button type="submit" class="button">Vraag een kennismaking aan</button></form>' : ''}
      <p><a href="/" class="text-link">Terug naar de startpagina</a></p>
    </section></div>`,
  });
}
