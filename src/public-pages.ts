import { publicPhoto, publishedExperiences } from "./experiences";
import { intakeLabel, page } from "./layout";
import { escapeHtml, type Env } from "./platform";
import { PRICE_SUMMARY } from "./pricing";

const arrow = '<span class="arrow" aria-hidden="true">→</span>';

export function home(env: Env) {
  const latest = publishedExperiences[0];
  return page({
    title: "InternScout",
    description: "InternScout zoekt voor hbo- en wo-studenten naar stages, afstudeeropdrachten en onderzoeksplekken in IT, data en AI.",
    env,
    scripts: ["/home.js"],
    body: `
      <section class="container hero" aria-labelledby="hoofdkop">
        <div class="hero-copy">
          <h1 id="hoofdkop" aria-label="Wij zoeken jouw stage of afstudeeropdracht">Wij zoeken jouw <span class="hero-word" data-hero-word>afstudeeropdracht.</span></h1>
          <p class="hero-lead">Vertel ons wat je zoekt. Wij vinden passende teams en benaderen bedrijven namens jou. Ook als er geen vacature online staat.</p>
          <p class="hero-audience">Voor hbo- en wo-studenten in IT, data en AI die een stage, onderzoeksplek of masterthesis bij een organisatie zoeken.</p>
          <div class="hero-actions">
            <a class="button button--primary" href="/aanmelden">${intakeLabel}</a>
            <button type="button" class="hero-rotate" data-hero-pause hidden>Pauzeer de kop</button>
          </div>
        </div>
        <aside class="hero-prices" aria-labelledby="tarieven">
          <h2 id="tarieven">Wat kost het?</h2>
          <p>${PRICE_SUMMARY}</p>
        </aside>
      </section>

      <section class="how-section" aria-labelledby="werkwijze">
        <div class="container">
          <h2 id="werkwijze">Hoe werkt het?</h2>
          <ol class="steps-list" role="list">
            <li><h3>Deel je cv en wensen</h3><p>Vertel welk werk je wilt doen, waar je zoekt en wanneer je kunt beginnen.</p></li>
            <li><h3>Wij zoeken en leggen contact</h3><p>We benaderen passende bedrijven voor je. Als een bedrijf jou uitnodigt, sturen we je een preview.</p></li>
            <li><h3>Jij kiest of je verdergaat</h3><p>Na één betaling van €5 kun je je uitnodigingen bekijken. Jij beslist met wie je spreekt en welk aanbod je aanneemt.</p></li>
          </ol>
        </div>
      </section>

      <section class="container faq-section" aria-labelledby="kosten">
        <h2 id="kosten">Veelgestelde vragen</h2>
        <div class="faq-list">
          <details><summary>Wat telt als uitnodiging?</summary><p>Een bedrijf moet jou persoonlijk hebben uitgenodigd voor een stagegesprek. In de preview zie je het soort stage, de regio en, als die bekend zijn, datum en tijd. Een vacature of een verzoek om eerst te solliciteren telt niet mee.</p></details>
          <details><summary>Betaal ik voor elk gesprek of elke uitnodiging?</summary><p>Je betaalt €5 om je eerste bevestigde uitnodiging te openen. Daarna kun je volgende uitnodigingen in hetzelfde traject zonder extra betaling bekijken. Een gesprek of een aanbod kost op zichzelf niets extra.</p></details>
          <details><summary>Wanneer betaal ik de €45?</summary><p>Als jij en het bedrijf de stage via onze uitnodiging schriftelijk bevestigen en je opleiding de stage heeft goedgekeurd, als dat nodig is. Dat geldt ook als je na de uitnodiging direct met het bedrijf verdergaat. Je geeft de uitkomst zelf aan ons door.</p></details>
          <details><summary>Wat als ik zelf een andere stage vind?</summary><p>Voor die stage betaal je geen €45 aan InternScout. Heb je eerder een uitnodiging geopend, dan blijft het bij die €5.</p></details>
        </div>
      </section>

      <section class="experience-band" aria-labelledby="ervaringen-kop">
        <div class="container experience-band-inner">
          <div>
            <h2 id="ervaringen-kop">Ervaringen van studenten</h2>
            ${latest ? `<p><strong>${escapeHtml(latest.title)}</strong> · ${escapeHtml(latest.result)}</p>` : ""}
          </div>
          <a class="text-link" href="/ervaringen">Bekijk ervaringen ${arrow}</a>
        </div>
      </section>`,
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

export function experiences(env: Env) {
  return page({
    title: "Studenten geholpen door InternScout",
    env,
    active: "experience",
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Studenten geholpen door InternScout</h1></header>
      ${publishedExperiences.length
        ? `<div class="case-list">${publishedExperiences.map(experienceCard).join("")}</div>`
        : `<p class="experience-empty">Binnenkort lees je hier hoe studenten via InternScout hun stage of afstudeeropdracht vonden.</p>`}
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
      <div class="prose">${policy || `<p>Wij gebruiken je aanvraaggegevens en je cv om je aanvraag te beoordelen en contact met je op te nemen. Je cv is afgeschermd voor onbevoegde bezoekers.</p>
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
