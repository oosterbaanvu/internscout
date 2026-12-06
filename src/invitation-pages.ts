import { page } from './layout';
import { escapeHtml as esc, type Env } from './platform';
import { DIRECT_DELIVERY, PRICE_AGREEMENT } from './pricing';
import { commerceSettings, meetingDate, outcomeLabels, releaseAt, tsDate, type Invitation, type Order, type Placement } from './invitation-data';

export function buyerPage(env: Env, title: string, body: string, status = 200, stripeCheckout = false): Response {
  return page({ env, title, body: `<div class="container journey">${body}</div>`, status, privatePage: true, stripeCheckout, styles: ['/workflow.css'] });
}

export function hidden(name: string, value: string): string {
  return `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
}

function actionForm(path: string, csrf: string, intent: string, contents: string) {
  return `<form class="journey-form" action="${esc(path)}" method="post">
    ${hidden('csrf', csrf)}${hidden('intent', intent)}${contents}
  </form>`;
}

function paragraphs(value: string) {
  return value.split(/\r?\n\s*\r?\n/).map(line => `<p>${esc(line).replace(/\r?\n/g, '<br>')}</p>`).join('');
}

function details(invitation: Invitation): string {
  const values = [
    ['Soort stage', invitation.placement_type],
    ['Regio', invitation.region],
    ['Gespreksdatum', invitation.interview_date && meetingDate(invitation.interview_date)],
    ['Tijd (Nederland)', invitation.interview_time],
  ];
  return `<dl class="journey-details">${values.filter(([, value]) => value).map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function purchase(path: string, csrf: string, access: Order | undefined, terms: ReturnType<typeof commerceSettings>) {
  if (!terms) return '<p>Online betalen is op dit moment niet beschikbaar. Probeer het later opnieuw.</p>';
  if (access) return actionForm(path, csrf, 'unlock', `
    <p><strong>€5</strong> voor toegang tot je uitnodigingen. Eenmaal <strong>€45 extra</strong> als via een uitnodiging een stageovereenkomst tot stand komt.</p>
    <details><summary>Je vastgelegde afspraak</summary>${paragraphs(access.agreement_copy)}</details>
    <button class="button" type="submit">Betaal €5 en bekijk mijn uitnodiging</button>`);
  return actionForm(path, csrf, 'unlock', `
    <details>
      <summary>Voorwaarden en bedenktijd</summary>
      ${paragraphs(terms.supplier)}
      <p>Vragen of herroepen? Mail naar <a href="mailto:${esc(terms.contact)}">${esc(terms.contact)}</a>.</p>
      ${paragraphs(terms.terms)}${paragraphs(terms.withdrawal)}
      <p><a href="/privacy">Privacy</a></p>
    </details>
    <p>Je hebt bedenktijd. Lees hierboven hoe je kunt herroepen.</p>
    <label class="journey-check"><input type="checkbox" name="directDelivery" value="yes"><span>${DIRECT_DELIVERY} Laat je dit vakje leeg, dan tonen we de uitnodiging na de bedenktijd.</span></label>
    <label class="journey-check"><input type="checkbox" name="agreement" value="yes" required><span>${PRICE_AGREEMENT}</span></label>
    <p><strong>Nu €5</strong> voor toegang. <strong>Eenmalig €45 extra</strong> bij een stageovereenkomst via een uitnodiging. Samen maximaal €50, inclusief eventuele btw.</p>
    <button class="button" type="submit">Betaal €5 en bekijk mijn uitnodiging</button>`);
}

function outcomeForms(invitation: Invitation, path: string, csrf: string) {
  return `<section class="journey-section" aria-labelledby="outcome-title">
    <h2 id="outcome-title">Geef de uitkomst door</h2>
    ${invitation.outcome ? `<p class="helper">Je laatste antwoord was ‘${outcomeLabels[invitation.outcome]}’.</p>` : ''}
    ${actionForm(path, csrf, 'outcome', `
      <label class="field"><span class="field-label">Wat is de stand van zaken?</span>
        <select name="outcome" required><option value="">Kies een optie</option>
          ${Object.entries(outcomeLabels).filter(([outcome]) => outcome !== 'placed').map(([outcome, label]) => `<option value="${outcome}"${outcome === invitation.outcome ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </label>
      <button class="button button--secondary" type="submit">Sla mijn antwoord op</button>`)}
    <details class="journey-section">
      <summary>Ik wil mijn stageovereenkomst bevestigen</summary>
      ${actionForm(path, csrf, 'confirm-placement', `
        <label class="journey-check"><input type="checkbox" name="written" value="yes" required><span>Via deze uitnodiging heb ik een stage gekregen. Het bedrijf en ik hebben de stage allebei schriftelijk bevestigd.</span></label>
        <label class="field"><span class="field-label">Goedkeuring van je opleiding</span>
          <select name="schoolApproval" required>
            <option value="">Kies een optie</option>
            <option value="approved">Mijn opleiding heeft de stage goedgekeurd</option>
            <option value="not_required">Mijn opleiding vereist geen goedkeuring</option>
            <option value="pending">Ik wacht nog op goedkeuring</option>
          </select>
        </label>
        <p>De €45 is pas verschuldigd als ook de eventueel vereiste goedkeuring rond is.</p>
        <button class="button button--secondary" type="submit">Sla de uitkomst op</button>`)}
    </details>
  </section>`;
}

export function invitationPage(env: Env, options: {
  invitation: Invitation;
  path: string;
  csrf: string;
  order?: Order;
  placementOrder?: Order;
  placement?: Placement;
  notice?: string;
  error?: string;
  status?: number;
}): Response {
  const { invitation, order, placementOrder, placement, path, csrf } = options;
  const terms = commerceSettings(env);
  const release = releaseAt(order);
  const ready = release !== null && release <= Date.now();
  const placementHere = placement?.invitation_id === invitation.id;
  const notice = options.notice ? `<p class="notice" role="status">${esc(options.notice)}</p>` : '';
  const error = options.error ? `<p class="notice notice--error" role="alert">${esc(options.error)}</p>` : '';
  return buyerPage(env, 'Je uitnodiging', `
    <header class="page-intro"><h1>${ready ? 'Je uitnodiging' : 'Preview van je uitnodiging'}</h1>
      <p>Een bedrijf heeft jou persoonlijk uitgenodigd voor een stagegesprek.</p>
    </header>
    ${terms && env.STRIPE_MODE === 'test' ? '<p class="notice">Stripe-testmodus. Gebruik hier alleen testgegevens.</p>' : ''}
    ${notice}${error}
    ${details(invitation)}
    ${ready ? `<section class="journey-section">
      <h2>Uitnodiging van ${esc(invitation.company)}</h2>
      <p>Van ${esc(invitation.sender_name)} &lt;${esc(invitation.sender_email)}&gt;</p>
      <div class="original-invitation">${esc(invitation.original_invitation)}</div>
      <p class="helper">De eenmalige €5 is betaald. Volgende uitnodigingen kun je ook bekijken.</p>
    </section>
    ${placementHere ? `<section class="journey-section">
      <h2>Je stageovereenkomst</h2>
      <p>Je hebt je plaatsing bevestigd op ${tsDate(placement.confirmed_at)}.</p>
      ${placementOrder?.refunded_at ? '<p>De betaling van €45 is teruggestort.</p>' : placementOrder?.paid_at
        ? '<p>De €45 is betaald. In totaal heb je €50 betaald.</p>'
        : terms ? actionForm(path, csrf, 'pay-placement', '<p>Er staat nog €45 open voor deze stageovereenkomst.</p><button class="button" type="submit">Betaal €45</button>')
          : '<p>Er staat nog €45 open. Online betalen is op dit moment niet beschikbaar.</p>'}
    </section>` : placement ? '<p class="helper">Je hebt in dit traject al een stageovereenkomst bij een andere uitnodiging doorgegeven.</p>' : outcomeForms(invitation, path, csrf)}
    ` : order?.refunded_at ? '<p>De betaling van €5 is teruggestort.</p>' : release !== null
      ? `<p>Je betaling van €5 is bevestigd. Je kunt je uitnodiging vanaf ${tsDate(release, true)} bekijken.</p>`
      : `<section class="journey-section"><h2>Bekijk je uitnodiging</h2>${purchase(path, csrf, order, terms)}</section>`}
  `, options.status, Boolean(terms));
}
