import { publicPhoto, publishedExperiences } from "./experiences";
import { page } from "./layout";
import { escapeHtml, type Env } from "./platform";

const arrow = '<span class="arrow" aria-hidden="true">→</span>';

export function home(env: Env) {
  const latest = publishedExperiences[0];
  return page({
    title: "InternScout",
    description: "InternScout zoekt een stage of afstudeeropdracht voor je. Stuur je cv, wij benaderen bedrijven en regelen je sollicitatiegesprek.",
    env,
    body: `
      <section class="container hero" aria-labelledby="hoofdkop">
        <div class="hero-copy">
          <h1 id="hoofdkop">Wij zoeken je stage of afstudeeropdracht.</h1>
          <p class="hero-lead">Stuur je cv en vertel wat je zoekt. Wij benaderen bedrijven voor je, ook bedrijven zonder vacature, en regelen je sollicitatiegesprek.</p>
          <ul class="hero-points">
            <li>Gratis aanmelden</li>
            <li>We bellen je eerst om kennis te maken</li>
            <li>Je betaalt pas als er een gesprek voor je is</li>
          </ul>
          <div class="hero-actions">
            <a class="button button--primary" href="/aanmelden">Meld je gratis aan</a>
          </div>
        </div>
        <aside class="hero-prices" aria-labelledby="tarieven">
          <h2 id="tarieven">Wat kost het?</h2>
          <dl>
            <div class="hero-price"><dt>€0</dt><dd>Aanmelden en zoeken</dd></div>
            <div class="hero-price"><dt>€5</dt><dd>Per sollicitatiegesprek bij een nieuw bedrijf</dd></div>
            <div class="hero-price"><dt>€50</dt><dd>Totaal als je via ons een stage vindt, gesprekken inbegrepen</dd></div>
          </dl>
          <p class="hero-price-note">Zegt een bedrijf af, dan krijg je je €5 terug.</p>
        </aside>
      </section>

      <section class="how-section" aria-labelledby="werkwijze">
        <div class="container">
          <h2 id="werkwijze">Zo werkt het</h2>
          <ol class="steps-list" role="list">
            <li><span class="step-index">1</span><h3>Meld je aan</h3><p>Stuur je cv en vertel wat je zoekt.</p></li>
            <li><span class="step-index">2</span><h3>Kennismaken</h3><p>We bellen je om je wensen door te nemen.</p></li>
            <li><span class="step-index">3</span><h3>Wij zoeken</h3><p>We verbeteren je cv en benaderen bedrijven.</p></li>
            <li><span class="step-index">4</span><h3>Jouw gesprek</h3><p>Je ziet eerst wat het is. Daarna beslis je.</p></li>
          </ol>
        </div>
      </section>

      ${latest ? `<section class="experience-band" aria-labelledby="ervaringen-kop">
        <div class="container experience-band-inner">
          <div>
            <h2 id="ervaringen-kop">Ervaringen van studenten</h2>
            <p><strong>${escapeHtml(latest.title)}</strong> · ${escapeHtml(latest.result)}</p>
          </div>
          <a class="text-link" href="/ervaringen">Bekijk ervaringen ${arrow}</a>
        </div>
      </section>` : ""}`,
  });
}

function experienceCard(experience: (typeof publishedExperiences)[number]) {
  const student = experience.studentName?.permissionRecorded ? experience.studentName.value : "";
  const company = experience.companyName?.permissionRecorded ? experience.companyName.value : "";
  const quote = experience.quote?.permissionRecorded ? experience.quote.value : "";
  const photo = publicPhoto(experience);
  return `<article class="experience-case">
    ${photo ? `<img class="case-photo" src="${escapeHtml(photo.src)}" alt="${escapeHtml(photo.alt)}" loading="lazy">` : ""}
    <div>
      <p class="eyebrow">${[experience.level, experience.education, experience.placeType, experience.region].map(escapeHtml).join(" · ")}</p>
      <h2>${escapeHtml(experience.title)}</h2>
      ${student || company ? `<p>${[student, company].filter(Boolean).map(escapeHtml).join(" · ")}</p>` : ""}
      <dl class="case-summary">
        <dt>De zoekvraag</dt><dd>${escapeHtml(experience.goal)}</dd>
        <dt>Wat wij deden</dt><dd>${escapeHtml(experience.contribution)}</dd>
        <dt>Het resultaat</dt><dd>${escapeHtml(experience.result)}</dd>
      </dl>
      ${quote ? `<blockquote><p>“${escapeHtml(quote)}”</p></blockquote>` : ""}
    </div>
  </article>`;
}

function reviewUrl(value: string | undefined, hosts: string[]): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      hosts.includes(url.hostname) && url.pathname !== "/" ? url.href : null;
  } catch {
    return null;
  }
}

export function experiences(env: Env) {
  const trustpilot = reviewUrl(env.TRUSTPILOT_REVIEW_URL, ["trustpilot.com", "www.trustpilot.com", "nl.trustpilot.com"]);
  const google = reviewUrl(env.GOOGLE_REVIEW_URL, ["g.page", "search.google.com", "maps.app.goo.gl", "maps.google.com", "www.google.com", "www.google.nl"]);
  return page({
    title: "Studenten geholpen door InternScout",
    env,
    active: "experience",
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Studenten geholpen door InternScout</h1></header>
      ${publishedExperiences.length
        ? `<div class="case-list">${publishedExperiences.map(experienceCard).join("")}</div>`
        : `<p class="experience-empty">Binnenkort lees je hier hoe studenten via InternScout hun stage of afstudeeropdracht vonden.</p>`}
      ${trustpilot || google ? `<nav class="review-links" aria-label="Schrijf een review">
        ${trustpilot ? `<a class="text-link" href="${escapeHtml(trustpilot)}">Schrijf een review op Trustpilot</a>` : ""}
        ${google ? `<a class="text-link" href="${escapeHtml(google)}">Schrijf een review op Google</a>` : ""}
      </nav>` : ""}
    </section>`,
  });
}

export function privacy(env: Env) {
  const policy = env.PRIVACY_TEXT?.trim().split(/\r?\n\s*\r?\n/)
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\r?\n/g, "<br>")}</p>`).join("");
  return page({
    title: "Privacy",
    env,
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Privacy</h1></header>
      <div class="prose">${policy || `<p>Wij gebruiken je aanvraaggegevens en je cv om je aanvraag te beoordelen en contact met je op te nemen. We ontvangen je cv als bijlage in onze zakelijke inbox.</p>
        <p>Voorafgaand aan een eventuele zoekopdracht lees je welke gegevens wij namens jou met passende organisaties mogen delen.</p>`}</div>
    </section>`,
  });
}

export function missingPage(env: Env, status = 404, privatePage = false) {
  const title = status === 404 ? "Deze pagina is niet gevonden" : "Er ging iets mis";
  return page({
    title, env, status, privatePage,
    body: `<section class="container content-page">
      <header class="page-intro"><h1>${title}</h1></header>
      <p>${status === 404 ? "Controleer het adres of ga terug naar de voorpagina." : "Probeer het over een paar minuten opnieuw."}</p>
      <a class="text-link" href="/">Naar de voorpagina ${arrow}</a>
    </section>`,
  });
}
