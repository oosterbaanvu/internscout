import { contactInbox, escapeHtml, type Env } from "./platform";
import { pages, searchMetadata, trustpilotUrl, type PublicPath } from "./seo";

type PageOptions = ({ path: PublicPath; title?: never } | { title: string; path?: never }) & {
  body: string;
  env: Env;
  privatePage?: boolean;
  styles?: string[];
  scripts?: string[];
  status?: number;
};

function wordmark() {
  return `<a class="wordmark" href="/" aria-label="InternScout, voorpagina">
    <img src="/internscout.svg" alt="InternScout" width="298" height="48">
  </a>`;
}

const navigation: [PublicPath, string][] = [
  ["/afstudeeropdracht", "Afstudeeropdracht"],
  ["/je-sollicitatiegesprek", "Je sollicitatiegesprek"],
  ["/wie-zijn-wij", "Wie zijn wij"],
  ["/ervaringen", "Ervaringen"],
  ["/contact", "Contact"],
];

function publicHeader(active?: PublicPath) {
  const current = (path: PublicPath) => active === path ? ' aria-current="page"' : "";
  return `<header class="site-header">
    <div class="container header-inner">
      ${wordmark()}
      <nav class="site-nav" aria-label="Hoofdnavigatie">
        <button type="button" class="menu-toggle" aria-expanded="false" aria-controls="menu" hidden>Menu</button>
        <div class="menu-links" id="menu">
          ${navigation.map(([path, label]) => `<a class="nav-link" href="${path}"${current(path)}>${label}</a>`).join("")}
        </div>
      </nav>
      <a class="button button--nav" href="/aanmelden"${current("/aanmelden")}>Aanmelden</a>
    </div>
  </header>`;
}

function publicFooter(env: Env) {
  const trustpilot = trustpilotUrl(env);
  const identity = [
    env.COMPANY_NAME && env.COMPANY_NAME !== "InternScout" ? env.COMPANY_NAME : "",
    env.COMPANY_ADDRESS,
    env.COMPANY_KVK ? `KvK ${env.COMPANY_KVK}` : "",
    env.COMPANY_VAT ? `Btw ${env.COMPANY_VAT}` : "",
  ].filter(Boolean);
  return `<footer class="site-footer">
    <div class="container footer-inner">
      <div>
        ${wordmark()}
        ${identity.length ? `<p class="footer-company">${identity.map(escapeHtml).join(" · ")}</p>` : ""}
      </div>
      <nav class="footer-nav" aria-label="Informatie">
        <a href="/#werkwijze">Zo werkt het</a>
        <a href="/je-sollicitatiegesprek">Je sollicitatiegesprek</a>
        ${trustpilot ? `<a href="${escapeHtml(trustpilot)}">Trustpilot</a>` : ""}
        <a href="/privacy">Privacy</a>
        ${contactInbox(env) ? '<a href="/contact">Contact</a>' : ""}
      </nav>
    </div>
  </footer>`;
}

export function securityHeaders(privatePage = false): Headers {
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": privatePage ? "no-referrer" : "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (privatePage) {
    headers.set("Cache-Control", "private, no-store");
    headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return headers;
}

export function page({
  title, body, env, privatePage = false, styles = [], scripts = [], status = 200, path,
}: PageOptions): Response {
  const fullTitle = `${path ? pages[path].title : title} | InternScout`;
  return new Response(`<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(fullTitle)}</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg">
  ${path && !privatePage && status === 200 ? searchMetadata(env, path) : ""}
  <link rel="stylesheet" href="/site.css">
  ${styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("")}
  ${privatePage ? "" : '<script src="/site.js" defer></script>'}
  ${scripts.map((src) => `<script src="${escapeHtml(src)}" defer></script>`).join("")}
</head>
<body${privatePage ? ' class="private-page"' : ""}>
  <a class="skip-link" href="#inhoud">Direct naar inhoud</a>
  ${privatePage ? `<header class="site-header"><div class="container header-inner">${wordmark()}</div></header>` : publicHeader(path)}
  <main id="inhoud" tabindex="-1">${body}</main>
  ${privatePage ? "" : publicFooter(env)}
</body>
</html>`, { status, headers: securityHeaders(privatePage) });
}
