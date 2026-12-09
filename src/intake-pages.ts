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
    { name: 'phone', label: 'Telefoonnummer', type: 'tel', autocomplete: 'tel', maxLength: 20, helper: 'We bellen je om kennis te maken.' },
    { name: 'study_program', label: 'Opleiding', maxLength: 160 },
    { name: 'institution', label: 'School of universiteit', maxLength: 160 },
    { name: 'level', label: 'Niveau', type: 'select', options: [['Mbo', 'Mbo'], ['Hbo', 'Hbo'], ['Wo', 'Wo']] },
    { name: 'linkedin_url', label: 'LinkedIn-profiel', type: 'url', optional: true, maxLength: 300 },
    { name: 'cv', label: 'Cv als pdf', type: 'file', wide: true, helper: 'Maximaal 5 MB.' },
  ],
  [
    { name: 'placement_type', label: 'Wat zoek je?', type: 'select', options: [
      ['meewerkstage', 'Meewerkstage'], ['onderzoeksstage', 'Onderzoeksstage'],
      ['afstudeeropdracht', 'Afstudeeropdracht'], ['masterthesis', 'Masterthesis'],
    ] },
    { name: 'subject', label: 'Richting of onderwerp', maxLength: 200 },
    { name: 'start_period', label: 'Vanaf wanneer?', maxLength: 100 },
    { name: 'duration', label: 'Hoe lang?', maxLength: 100 },
    { name: 'region', label: 'Woonplaats', autocomplete: 'address-level2', maxLength: 160 },
    { name: 'transport', label: 'Vervoer', type: 'select', options: [
      ['fiets', 'Fiets'], ['ov', 'Openbaar vervoer'], ['auto', 'Auto'], ['combinatie', 'Combinatie'], ['anders', 'Anders'],
    ] },
    { name: 'max_travel_minutes', label: 'Maximale reistijd enkele reis (minuten)', type: 'number', wide: true },
    { name: 'motivation', label: 'Waar wil je graag aan werken?', type: 'textarea', maxLength: 3000, wide: true },
    { name: 'education_requirements', label: 'Eisen vanuit je opleiding', type: 'textarea', maxLength: 2000, optional: true, wide: true },
    { name: 'current_applications', label: 'Waar heb je al gesolliciteerd?', type: 'textarea', maxLength: 2000, optional: true, wide: true },
    { name: 'questions', label: 'Opmerkingen', type: 'textarea', maxLength: 2000, optional: true, wide: true },
  ],
];

export type FieldValues = Record<string, string>;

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
    title: 'Aanmelden', description: 'Meld je gratis aan bij InternScout. Stuur je cv en vertel welke stage of afstudeeropdracht je zoekt.',
    env, active: 'intake', status, privatePage: Boolean(state.values), styles: ['/intake.css'], scripts: ['/intake.js'],
    body: `<div class="container intake-layout">
      <header class="page-intro intake-intro">
        <h1>Aanmelden</h1>
        <p>Gratis en vrijblijvend. Het kost ongeveer drie minuten.</p>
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
            <div class="form-grid">${fields[1].map(field => renderField(field, values, errors)).join('')}</div>
            <p class="intake-submit-note">Lees hoe we met je gegevens omgaan in onze <a href="/privacy">privacyverklaring</a>.</p>
            <div class="intake-actions">
              <button type="submit" class="button" data-intake-submit>Aanmelding versturen</button>
              <button class="intake-back enhanced-only" type="button" data-intake-back><span aria-hidden="true">←</span> Terug naar je gegevens</button>
            </div>
          </section>
        </form>
        <section class="intake-success panel" data-intake-success aria-labelledby="aanvraag-succes" hidden>
          <h2 id="aanvraag-succes" tabindex="-1">Bedankt voor je aanmelding.</h2>
          <p data-confirmation-message></p>
          <a class="text-link" href="/">Terug naar de startpagina</a>
        </section>
      </div>
    </div>`,
  });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export function confirmationMessage(sent: boolean): string {
  return sent
    ? 'We bellen je binnen een paar werkdagen. Je hebt ook een bevestiging per mail gekregen.'
    : 'We bellen je binnen een paar werkdagen.';
}

export function completionPage(env: Env, message: string): Response {
  return page({
    title: 'Aanmelding ontvangen', env, privatePage: true, styles: ['/intake.css'],
    body: `<div class="container intake-message"><section class="intake-success panel">
      <h1>Bedankt voor je aanmelding.</h1>
      <p>${escapeHtml(message)}</p>
      <a class="text-link" href="/">Terug naar de startpagina</a>
    </section></div>`,
  });
}
