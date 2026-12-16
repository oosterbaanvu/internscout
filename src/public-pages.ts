import { publicPhoto, publishedExperiences } from "./experiences";
import { page } from "./layout";
import { escapeHtml, type Env } from "./platform";
import { COMPANY_PRICE_CENTS } from "./pricing";
import { reviewUrl, trustpilotUrl } from "./seo";

const arrow = '<span class="arrow" aria-hidden="true">→</span>';
const fee = `€${COMPANY_PRICE_CENTS / 100}`;
const priceExample = `Stel, je gaat bij twee bedrijven op gesprek. Dan betaal je ${fee} per bedrijf, dus €20. Neem je een van die stages aan? Dan betaal je nog €30. Een tweede gesprek bij hetzelfde bedrijf kost niets extra.`;

export function home(env: Env) {
  const latest = publishedExperiences[0];
  return page({
    path: "/",
    env,
    body: `
      <section class="container hero" aria-labelledby="hoofdkop">
        <div class="hero-copy">
          <h1 id="hoofdkop">Wij zoeken<br>jouw <span class="marked">stage.</span></h1>
          <p class="hero-lead">Stuur je cv en vertel wat je zoekt. Wij benaderen bedrijven en regelen je sollicitatiegesprekken. Ook als je gaat afstuderen.</p>
          <div class="hero-actions">
            <a class="button button--primary" href="/aanmelden">Gratis aanmelden ${arrow}</a>
            <a class="text-link" href="#werkwijze">Zo werkt het <span class="arrow" aria-hidden="true">↓</span></a>
          </div>
        </div>
        <img class="hero-art" src="/op-de-fiets.webp" width="1536" height="1024" fetchpriority="high" alt="">
      </section>

      <section class="prices" aria-labelledby="tarieven">
        <div class="container price-inner">
          <h2 id="tarieven">Wat kost het?</h2>
          <dl>
            <div class="price"><dt>€0</dt><dd>Aanmelden en zoeken</dd></div>
            <div class="price"><dt>${fee}</dt><dd>Na je eerste gesprek bij een bedrijf</dd></div>
            <div class="price"><dt>€50</dt><dd>Totaal bij een stage via ons, inclusief gesprekken
              <details class="price-example" data-price-example>
                <summary aria-label="Rekenvoorbeeld gesprekskosten">i</summary>
                <p>${priceExample}</p>
              </details>
            </dd></div>
          </dl>
        </div>
      </section>

      <section class="container how-section" aria-labelledby="werkwijze-kop" id="werkwijze">
        <h2 id="werkwijze-kop">Zo werkt het</h2>
        <ol class="steps-list" role="list">
          <li><h3>Je meldt je aan</h3><p>Stuur je cv mee en vertel waar en wanneer je stage wilt lopen.</p></li>
          <li><h3>We mailen je</h3><p>Je krijgt een bevestiging van je aanmelding. Daarna neemt een van onze medewerkers contact met je op om je wensen en de volgende stappen door te nemen.</p></li>
          <li><h3>Wij gaan voor je zoeken</h3><p>Na jouw akkoord benaderen we bedrijven die bij je passen en solliciteren we namens jou.</p></li>
          <li><h3>Je gaat op gesprek</h3><p>Wil een bedrijf je spreken? Jij beslist of je op de uitnodiging ingaat.</p><a class="text-link" href="/je-sollicitatiegesprek">Bereid je gesprek voor ${arrow}</a></li>
        </ol>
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

export function about(env: Env) {
  return page({
    env, path: "/wie-zijn-wij",
    body: `<article class="container story">
      <h1>Wie zijn <span class="marked">wij?</span></h1>
      <div class="story-copy">
        <p>InternScout is begonnen bij onze studievereniging. Daar regelden we stages en afstudeeropdrachten voor medestudenten.</p>
        <p>Had iemand een leuke stage gehad? Dan wisten we bij wie we het volgende semester weer konden aankloppen. Zo bouwden we een netwerk op van bedrijven die graag met studenten werken.</p>
        <p>Inmiddels helpt InternScout studenten in heel Nederland aan een meewerkstage, onderzoeksstage of afstudeeropdracht. We benaderen bedrijven, solliciteren namens jou en regelen de gesprekken.</p>
        <a class="text-link" href="/contact">Neem contact met ons op ${arrow}</a>
      </div>
    </article>`,
  });
}

export function graduation(env: Env) {
  return page({
    env, path: "/afstudeeropdracht",
    body: `<article class="container story">
      <h1>Waar ga jij <span class="marked">afstuderen?</span></h1>
      <div class="story-copy">
        <h2>Wat is een afstudeeropdracht?</h2>
        <p>Je werkt aan een vraag van een bedrijf en laat daarmee zien wat je tijdens je opleiding hebt geleerd. Je onderzoekt bijvoorbeeld waarom klanten afhaken bij het afrekenen en test of een andere betaalpagina beter werkt.</p>
        <h2>Waarom kost het zoveel tijd?</h2>
        <p>Een bedrijf weet vaak al wat het wil uitzoeken. Je opleiding wil ook weten hoe je dat gaat doen en wat je straks oplevert. Het kost vaak veel tijd om de opdracht zo te formuleren dat je bedrijf én je opleiding ermee akkoord gaan.</p>
        <p>Vraag daarom alvast de eisen van je opleiding op en neem ze mee naar je eerste gesprek. Bespreek ook of je bij de gegevens kunt die je nodig hebt.</p>
        <h2>Waar helpen wij bij?</h2>
        <p>We zoeken een bedrijf waar je kunt afstuderen en regelen het gesprek. De opdracht formuleer je nu nog zelf met het bedrijf en je opleiding. In de toekomst willen we je daar ook bij helpen.</p>
        <a class="button button--primary" href="/aanmelden">Afstudeerplek zoeken ${arrow}</a>
      </div>
    </article>`,
  });
}

export function faq(env: Env) {
  const trustpilot = trustpilotUrl(env);
  const questions = [
    ["Hoe vind ik een stage in Nederland?",
      "Vraag je opleiding naar de stage-eisen en kijk waar ouderejaars stage liepen. Zie je een bedrijf dat je aanspreekt? Mail het team waar je wilt werken, ook als er geen vacature staat. Vertel wanneer je kunt beginnen en wat je wilt leren."],
    ["Zijn er bureaus die een stage voor me zoeken?",
      "Ja, dat heet stagebemiddeling. Vraag vooraf wat het bureau voor je doet en wie er betaalt. Bij InternScout zoeken we bedrijven, sturen we je sollicitatie en regelen we gesprekken."],
    ["Kan ik hulp krijgen bij het vinden van een afstudeeropdracht?",
      'Ja. Vertel ons in welke richting je wilt afstuderen en wat je opleiding van je vraagt. Dan zoeken we een bedrijf dat daarbij past. Lees meer over het <a href="/afstudeeropdracht">vinden van een afstudeeropdracht</a>.'],
    ["Kunnen jullie namens mij solliciteren?",
      'Ja, na jouw akkoord. Geef bij je <a href="/aanmelden">aanmelding</a> even door waar je zelf al hebt gesolliciteerd. Zo voorkomen we dat een bedrijf je cv twee keer krijgt.'],
    ["Wat kost stagebemiddeling bij InternScout?",
      `Aanmelden en zoeken zijn gratis. Je betaalt ${fee} na je eerste sollicitatiegesprek per bedrijf. Neem je via ons een stage aan? Dan kom je uit op €50, inclusief de gesprekken. Als je opleiding de stage moet goedkeuren, wachten we daarop. Je betaalt nooit meer dan €50.`],
    ["Wat betaal ik als ik meerdere gesprekken heb?",
      priceExample],
    ["Betaal ik ook als ik een gesprek afzeg?",
      "Nee. Je betaalt alleen voor een eerste gesprek dat je echt hebt gevoerd. Dat kan online of op locatie."],
    ["Wat als ik zelf een stage vind?",
      "Voor een stage die je zelf hebt gevonden betaal je geen plaatsingskosten. Dat geldt ook als je ons vóór de start hebt verteld dat je daar al had gesolliciteerd. Je betaalt wel voor de gesprekken die wij voor je hebben geregeld en die je hebt gevoerd."],
    ["Weten jullie zeker dat ik een stage krijg?",
      "Nee. Het bedrijf beslist of het je een plek aanbiedt. Jij bepaalt of je daar stage wilt lopen en je opleiding moet de plek soms nog goedkeuren."],
    ["Hoe weet ik of InternScout betrouwbaar is?",
      `Lees <a href="/wie-zijn-wij">hoe we zijn begonnen</a>${trustpilot ? ` en bekijk ons <a href="${escapeHtml(trustpilot)}">profiel op Trustpilot</a>` : ""}. Wil je eerst iets weten over de kosten of wat we met je cv doen? <a href="/contact">Vraag het ons</a> voor je je aanmeldt.`],
  ];
  return page({
    env, path: "/veelgestelde-vragen",
    body: `<section class="container story">
      <div>
        <h1>Veelgestelde <span class="marked">vragen</span></h1>
        <p class="ask">Staat je vraag er niet bij? <a class="text-link" href="/contact">Stel ’m hier ${arrow}</a></p>
      </div>
      <div class="questions">${questions.map(([question, answer]) => `
        <details><summary>${question}</summary><p>${answer}</p></details>`).join("")}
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
  const trustpilot = trustpilotUrl(env);
  const google = reviewUrl(env.GOOGLE_REVIEW_URL, ["g.page", "search.google.com", "maps.app.goo.gl", "maps.google.com", "www.google.com", "www.google.nl"]);
  return page({
    path: "/ervaringen",
    env,
    body: `<section class="container story">
      <h1><span class="marked">Ervaringen</span></h1>
      <div>
        ${publishedExperiences.length
          ? `<div class="case-list">${publishedExperiences.map(experienceCard).join("")}</div>`
          : `<p class="experience-empty">Hebben we voor jou een stage of afstudeeropdracht gezocht? Vertel wat er goed ging en wat we beter kunnen doen. Zo weten andere studenten wat ze van ons kunnen verwachten.</p>`}
        ${trustpilot || google ? `<nav class="review-links" aria-label="Schrijf een review">
          ${trustpilot ? `<a class="text-link" href="${escapeHtml(trustpilot)}">Schrijf een review op Trustpilot</a>` : ""}
          ${google ? `<a class="text-link" href="${escapeHtml(google)}">Schrijf een review op Google</a>` : ""}
        </nav>` : ""}
      </div>
    </section>`,
  });
}

export function privacy(env: Env) {
  const policy = env.PRIVACY_TEXT?.trim().split(/\r?\n\s*\r?\n/)
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\r?\n/g, "<br>")}</p>`).join("");
  return page({
    path: "/privacy",
    env,
    body: `<section class="container content-page">
      <header class="page-intro"><h1>Privacy</h1></header>
      <div class="prose">${policy || `<p>Wij gebruiken je aanvraaggegevens en je cv om je aanvraag te beoordelen en contact met je op te nemen. We ontvangen je cv als bijlage in onze zakelijke inbox.</p>
        <p>Voorafgaand aan een eventuele zoekopdracht lees je welke gegevens wij namens jou met passende organisaties mogen delen.</p>`}
        <p>Kom je via een AI-dienst zoals ChatGPT bij ons terecht? We tellen per dag hoe vaak een dienst naar een pagina verwijst. We bewaren hiervoor geen persoonsgegevens en plaatsen geen cookies.</p></div>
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
