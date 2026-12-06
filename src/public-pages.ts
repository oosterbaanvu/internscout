import { publicPhoto, publishedExperiences } from "./experiences";
import { intakeLabel, page } from "./layout";
import { escapeHtml, type Env } from "./platform";

const arrow = '<span class="arrow" aria-hidden="true">→</span>';

export function home(env: Env) {
  const latest = publishedExperiences[0];
  return page({
    title: "InternScout",
    description: "InternScout zoekt voor hbo- en wo-studenten naar stages, afstudeeropdrachten en onderzoeksplekken in IT, data en AI.",
    env,
    body: `
      <section class="container hero" aria-labelledby="hoofdkop">
        <div class="hero-copy">
          <p class="eyebrow"><span class="eyebrow-rule" aria-hidden="true"></span> Persoonlijke stagezoekdienst</p>
          <h1 id="hoofdkop">Wij zoeken jouw stage of <span>afstudeeropdracht.</span></h1>
          <p class="hero-lead">Vertel ons waar je aan wilt werken. Wij zoeken passende teams, verzorgen je sollicitatie en benaderen bedrijven voor je. Ook als er geen vacature online staat.</p>
          <p class="hero-audience">Voor hbo- en wo-studenten in IT, data en AI. Ook als je bij een organisatie een onderzoeksstage of masterthesisplek zoekt.</p>
          <div class="hero-actions">
            <a class="button button--primary" href="/aanmelden">${intakeLabel}${arrow}</a>
            <p>Aanmelden en zoeken is gratis.</p>
          </div>
        </div>
        <aside class="hero-prices" aria-labelledby="tarieven">
          <h2 id="tarieven">Wat kost het?</h2>
          <dl>
            <div class="hero-price">
              <dt>€0</dt><dd>Aanmelden en zoeken</dd>
            </div>
            <div class="hero-price">
              <dt>€5</dt><dd>Na het eerste gevoerde gesprek per stageplek</dd>
            </div>
            <div class="hero-price">
              <dt>€50</dt><dd>Maximum voor je hele zoekopdracht</dd>
            </div>
          </dl>
          <a href="#kosten">Bekijk het rekenvoorbeeld <span aria-hidden="true">↓</span></a>
        </aside>
      </section>

      <section class="how-section" aria-labelledby="werkwijze">
        <div class="container">
          <h2 id="werkwijze">Zo werkt InternScout</h2>
          <ol class="steps-list">
            <li>
              <span class="step-number" aria-hidden="true">01</span>
              <h3>Vertel wat je zoekt</h3>
              <p>Deel je cv, je wensen en waar je graag aan wilt werken. Je ziet eerst de persoonlijke zoekafspraken.</p>
            </li>
            <li>
              <span class="step-number" aria-hidden="true">02</span>
              <h3>Wij zoeken en leggen contact</h3>
              <p>Wij vinden passende teams, scherpen je cv en brieven aan, benaderen bedrijven namens jou en volgen reacties op.</p>
            </li>
            <li>
              <span class="step-number" aria-hidden="true">03</span>
              <h3>Jij kiest met wie je spreekt</h3>
              <p>Wij stemmen gesprekken af. Jij bepaalt op welke uitnodiging je ingaat en welke plek je aanneemt.</p>
            </li>
          </ol>
        </div>
      </section>

      <section class="container pricing-section" aria-labelledby="kosten">
        <div>
          <p class="eyebrow"><span class="eyebrow-rule" aria-hidden="true"></span> Kosten</p>
          <h2 id="kosten">Maximaal €50 voor je hele zoekopdracht</h2>
          <p>Je betaalt €5 na je eerste gevoerde sollicitatiegesprek met een werkgever over een concrete plek die wij aandragen. Vervolggesprekken voor diezelfde plek zijn inbegrepen.</p>
          <p>Accepteer je een plek via ons en keurt je opleiding die goed, dan vullen we het totaal aan tot €50. Eerder in rekening gebrachte gesprekskosten tellen mee.</p>
        </div>
        <aside class="price-example" aria-labelledby="prijsvoorbeeld">
          <h3 id="prijsvoorbeeld">Een rekenvoorbeeld</h3>
          <p>Spreek je twee verschillende teams over twee verschillende plekken? Dan betaal je €10. Accepteer je via ons een van die plekken en keurt je opleiding die goed, dan betaal je nog €40.</p>
          <p class="helper">Bedragen zijn inclusief eventueel toepasselijke btw.</p>
        </aside>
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
