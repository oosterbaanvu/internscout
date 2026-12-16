import { escapeHtml, publicSiteUrl, type Env } from "./platform";

// Alleen openbare pagina's. Dezelfde paden worden gebruikt voor de sitemap en canonieke URL's.
export const pages = {
  "/": {
    title: "Stage zoeken in Nederland",
    description: "InternScout zoekt een stage, onderzoeksstage of afstudeeropdracht voor je. Wij benaderen bedrijven en regelen je sollicitatiegesprekken. Aanmelden is gratis.",
  },
  "/afstudeeropdracht": {
    title: "Een afstudeeropdracht vinden",
    description: "Wat is een afstudeeropdracht en wat moet je met je opleiding en het bedrijf afspreken? Lees hoe InternScout je helpt een afstudeerplek te vinden.",
  },
  "/wie-zijn-wij": {
    title: "Wie zijn wij?",
    description: "InternScout begon bij een studievereniging. Lees hoe we via de bedrijven die we daar leerden kennen nu ook andere studenten aan een stage helpen.",
  },
  "/veelgestelde-vragen": {
    title: "Veelgestelde vragen over stagebemiddeling",
    description: "Wie solliciteert er voor je, wat betaal je per gesprek en wat als je zelf een stage vindt? Antwoorden op vragen van studenten over InternScout.",
  },
  "/ervaringen": {
    title: "Ervaringen van studenten",
    description: "Heb je via InternScout een stage of afstudeeropdracht gezocht? Deel je ervaring en help andere studenten bij hun keuze.",
  },
  "/je-sollicitatiegesprek": {
    title: "Je sollicitatiegesprek voor een stage voorbereiden",
    description: "Wat vertel je over jezelf en wat vraag je aan het bedrijf? Praktische tips voor je stagegesprek, online of op locatie.",
  },
  "/aanmelden": {
    title: "Aanmelden voor hulp bij je stage",
    description: "Deel je cv en vertel welke stage of afstudeeropdracht je zoekt. Je aanmelding bij InternScout is gratis en vrijblijvend.",
  },
  "/contact": {
    title: "Contact opnemen",
    description: "Een vraag over je aanmelding, een stage of onze werkwijze? Stuur een bericht aan InternScout.",
  },
  "/privacy": {
    title: "Privacy",
    description: "Lees hoe InternScout omgaat met je cv en de gegevens die je bij je aanmelding doorgeeft.",
  },
};

export type PublicPath = keyof typeof pages;

function siteOrigin(env: Env) {
  return publicSiteUrl(env)?.origin ?? "https://intern-scout.nl";
}

export function reviewUrl(value: string | undefined, hosts: string[]): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      hosts.includes(url.hostname) && url.pathname !== "/" ? url.href : null;
  } catch {
    return null;
  }
}

export function trustpilotUrl(env: Env) {
  return reviewUrl(env.TRUSTPILOT_REVIEW_URL, ["trustpilot.com", "www.trustpilot.com", "nl.trustpilot.com"]);
}

function organization(env: Env, origin: string) {
  const trustpilot = trustpilotUrl(env);
  const id = origin + "/#internscout";
  const data = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization", "@id": id, name: "InternScout",
        url: origin + "/", logo: origin + "/internscout.svg",
        sameAs: trustpilot && new URL(trustpilot).pathname.startsWith("/review/") ? [trustpilot] : undefined,
      },
      {
        "@type": "Service", "@id": origin + "/#stagebemiddeling",
        name: "Stagebemiddeling voor studenten", serviceType: "Stagebemiddeling",
        provider: { "@id": id }, areaServed: { "@type": "Country", name: "Nederland" },
        description: pages["/"].description, url: origin + "/",
      },
    ],
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>`;
}

export function searchMetadata(env: Env, path: PublicPath) {
  const origin = siteOrigin(env);
  const href = escapeHtml(origin + path);
  return `<meta name="description" content="${escapeHtml(pages[path].description)}">
  <link rel="canonical" href="${href}">
  <link rel="alternate" hreflang="nl-NL" href="${href}">
  ${path === "/" || path === "/wie-zijn-wij" ? organization(env, origin) : ""}`;
}

export function sitemap(env: Env) {
  const origin = siteOrigin(env);
  const urls = Object.keys(pages).map(path => `  <url><loc>${escapeHtml(origin + path)}</loc></url>`);
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join("\n")}
</urlset>\n`, { headers: { "Content-Type": "application/xml; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}

export function robots(env: Env) {
  return new Response(`User-agent: *
Allow: /
Disallow: /beheer
Disallow: /uitnodiging/
Disallow: /opdracht/
Disallow: /gesprek/
Disallow: /aanmelden/kennismaken/

Sitemap: ${siteOrigin(env)}/sitemap.xml
`, { headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" } });
}
