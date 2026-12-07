import { escapeHtml, type Env } from "./platform";

interface PageOptions {
  title: string;
  body: string;
  env: Env;
  privatePage?: boolean;
  styles?: string[];
  scripts?: string[];
  status?: number;
  active?: "experience" | "intake";
  description?: string;
}

export const intakeLabel = "Aanmelden";

export function contactHref(env: Env): string {
  const inbox = [env.CV_INBOX, env.CONTACT_EMAIL].map(value => value?.trim())
    .find(value => value && /^[^@\s,<>;]+@[^@\s,<>;]+\.[^@\s,<>;]+$/.test(value));
  return inbox ? `mailto:${encodeURIComponent(inbox).replace("%40", "@")}` : "";
}

function wordmark() {
  return `<a class="wordmark" href="/" aria-label="InternScout, voorpagina">
    <span class="brand-mark" aria-hidden="true"><i></i><i></i></span>
    <span>InternScout</span>
  </a>`;
}

function publicHeader(active: PageOptions["active"]) {
  return `<header class="site-header">
    <div class="container header-inner">
      ${wordmark()}
      <nav class="site-nav" aria-label="Hoofdnavigatie">
        <a class="nav-link" href="/ervaringen"${active === "experience" ? ' aria-current="page"' : ""}>Ervaringen</a>
        <a class="button button--nav" href="/aanmelden"${active === "intake" ? ' aria-current="page"' : ""}>${intakeLabel}</a>
      </nav>
    </div>
  </header>`;
}

function publicFooter(env: Env) {
  const contact = contactHref(env);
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
        <a href="/ervaringen">Ervaringen</a>
        <a href="/privacy">Privacy</a>
        ${contact ? `<a href="${escapeHtml(contact)}">Contact</a>` : ""}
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
  title, body, env, privatePage = false, styles = [], scripts = [], status = 200, active, description,
}: PageOptions): Response {
  const fullTitle = title === "InternScout" ? title : `${title} | InternScout`;
  return new Response(`<!doctype html>
<html lang="nl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeHtml(fullTitle)}</title>
  ${description ? `<meta name="description" content="${escapeHtml(description)}">` : ""}
  <link rel="stylesheet" href="/site.css">
  ${styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("")}
  ${scripts.map((src) => `<script src="${escapeHtml(src)}" defer></script>`).join("")}
</head>
<body${privatePage ? ' class="private-page"' : ""}>
  <a class="skip-link" href="#inhoud">Direct naar inhoud</a>
  ${privatePage ? `<header class="site-header"><div class="container header-inner">${wordmark()}</div></header>` : publicHeader(active)}
  <main id="inhoud" tabindex="-1">${body}</main>
  ${privatePage ? "" : publicFooter(env)}
</body>
</html>`, { status, headers: securityHeaders(privatePage) });
}
