import { page } from './layout';
import { escapeHtml, type Env } from './platform';

export const MAX_CV_BYTES = 5 * 1024 * 1024;

interface Field {
  name: string;
  label: string;
  type?: 'email' | 'tel' | 'url' | 'select' | 'file' | 'number' | 'textarea';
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
    { name: 'phone', label: 'Telefoonnummer', type: 'tel', autocomplete: 'tel', maxLength: 30, helper: 'Een van onze medewerkers belt je na je aanmelding.' },
    { name: 'study_program', label: 'Opleiding', optional: true, maxLength: 160 },
    { name: 'institution', label: 'Onderwijsinstelling', optional: true, maxLength: 160 },
    { name: 'level', label: 'Opleidingsniveau', optional: true, maxLength: 80 },
    { name: 'linkedin_url', label: 'LinkedIn-profiel', type: 'url', optional: true, maxLength: 300 },
    { name: 'cv', label: 'Cv als pdf', type: 'file', wide: true, helper: 'Maximaal 5 MB. Je cv gaat naar onze zakelijke inbox.' },
  ],
  [
    { name: 'placement_type', label: 'Wat voor plek zoek je?', maxLength: 160,
      helper: 'Bijvoorbeeld een meewerkstage, onderzoeksstage, afstudeeropdracht of masterthesis.' },
    { name: 'subject', label: 'Richting of onderwerp', maxLength: 200 },
    { name: 'start_period', label: 'Startperiode', maxLength: 100 },
    { name: 'duration', label: 'Duur', maxLength: 100 },
    { name: 'region', label: 'Woonplaats of zoekregio', maxLength: 160 },
    { name: 'transport', label: 'Vervoermiddel', type: 'select', options: [
      ['fiets', 'Fiets'], ['ov', 'Openbaar vervoer'], ['auto', 'Auto'], ['combinatie', 'Combinatie'], ['anders', 'Anders'],
    ] },
    { name: 'max_travel_minutes', label: 'Maximale enkele reistijd (minuten)', type: 'number' },
    { name: 'motivation', label: 'Waar zou je tijdens je stage of afstudeeropdracht graag aan werken?', type: 'textarea', maxLength: 3000, wide: true },
    { name: 'experience', label: 'Welke ervaring heb je hier al mee?', type: 'textarea', maxLength: 2000, optional: true, wide: true,
      helper: 'Bijvoorbeeld uit je opleiding, projecten, een bijbaan of vrijwilligerswerk.' },
    { name: 'education_requirements', label: 'Eisen vanuit je opleiding', type: 'textarea', maxLength: 2000, optional: true },
    { name: 'current_applications', label: 'Waar heb je al gesolliciteerd?', type: 'textarea', maxLength: 2000, optional: true },
    { name: 'questions', label: 'Heb je nog vragen?', type: 'textarea', maxLength: 2000, optional: true, wide: true },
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
  const response = page({
    title: 'Aanmelden', description: 'Vertel InternScout welke stage, onderzoeksplek of afstudeeropdracht je zoekt.',
    env, active: 'intake', status, privatePage: Boolean(state.values), styles: ['/intake.css'], scripts: ['/intake.js'],
    body: `<div class="container intake-layout">
      <header class="page-intro intake-intro">
        <h1>Aanmelden</h1>
        <p>Deel je cv en vertel wat je zoekt.</p>
      </header>
      <div class="intake-content">
        <form class="intake-form" action="/aanmelden" method="post" enctype="multipart/form-data" data-intake-form data-error-step="${errorStep}">
          <input type="hidden" name="submission_id" value="${escapeHtml(id)}">
          <div class="intake-progress" aria-label="Voortgang aanmelding">
            <span data-step-marker="1" aria-current="step"><span class="step-number">1</span> Gegevens</span>
            <span data-step-marker="2"><span class="step-number">2</span> Je stage</span>
          </div>
          <div class="notice intake-notice" role="alert" data-intake-error${message ? '' : ' hidden'}>${escapeHtml(message ?? '')}</div>
          <section class="intake-step" data-intake-step="1" aria-labelledby="gegevens-title">
            <h2 id="gegevens-title" tabindex="-1">Jouw gegevens</h2>
            <div class="form-grid">${fields[0].map(field => renderField(field, values, errors)).join('')}</div>
            <div class="intake-actions enhanced-only"><button class="button" type="button" data-intake-next>Verder naar je stage <span aria-hidden="true">→</span></button></div>
          </section>
          <section class="intake-step" data-intake-step="2" aria-labelledby="stage-title">
            <h2 id="stage-title" tabindex="-1">Wat zoek je?</h2>
            <p class="intake-step-intro">Hoe meer informatie je geeft, hoe beter we kunnen zoeken.</p>
            <div class="form-grid">${fields[1].map(field => renderField(field, values, errors)).join('')}</div>
            <div class="intake-submit-note"><p>Aanmelden is gratis.</p><p>Lees hoe wij je gegevens gebruiken in onze <a class="text-link" href="/privacy">privacyverklaring</a>.</p></div>
            <div class="intake-actions">
              <button type="submit" class="button" data-intake-submit>Verstuur mijn aanvraag</button>
              <button class="intake-back enhanced-only" type="button" data-intake-back><span aria-hidden="true">←</span> Terug naar je gegevens</button>
            </div>
          </section>
        </form>
        <section class="intake-success panel" data-intake-success aria-labelledby="aanvraag-succes" hidden>
          <h2 id="aanvraag-succes" tabindex="-1">Je aanvraag is ontvangen.</h2>
          <p>Wij bekijken je cv en aanmelding.</p>
          <p data-confirmation-message></p>
          <p data-introduction-row hidden><a class="text-link" data-introduction-link></a></p>
          <a class="text-link" href="/">Terug naar de startpagina</a>
        </section>
      </div>
    </div>`,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function confirmationMessage(sent: boolean): string {
  return sent ? 'We hebben je een bevestigingsmail gestuurd.' : 'We konden de bevestigingsmail nog niet verzenden. Je aanvraag is wel opgeslagen.';
}

export function completionPage(env: Env, message: string, offer: IntroductionOffer | null): Response {
  return page({
    title: 'Aanvraag ontvangen', env, privatePage: true, styles: ['/intake.css'],
    body: `<div class="container intake-message"><section class="intake-success panel">
      <h1>Je aanvraag is ontvangen.</h1>
      <p>Wij bekijken je cv en aanmelding.</p>
      <p>${escapeHtml(message)}</p>
      ${offer ? `<p><a class="text-link" href="${escapeHtml(offer.href)}">${escapeHtml(offer.label)}</a></p>` : ''}
      <a class="text-link" href="/">Terug naar de startpagina</a>
    </section></div>`,
  });
}

export function introductionPage(env: Env, options: { requested?: boolean; missing?: boolean; error?: string; status?: number } = {}): Response {
  const title = options.missing ? 'Deze link is verlopen of ongeldig.' : options.requested ? 'Je verzoek is ontvangen.' : 'Vraag een kennismaking aan';
  const message = options.missing ? 'De link voor deze kennismaking is niet meer beschikbaar.' : options.requested
    ? 'Wij nemen per e-mail contact met je op om een moment te kiezen.'
    : 'In een gratis Teams-gesprek van 15 minuten bespreken we wat je zoekt en leggen we uit hoe InternScout werkt. Je kunt ook zonder kennismaking verder.';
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
