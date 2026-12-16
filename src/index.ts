import { handleContact } from "./contact";
import { publishedPhotoPaths } from "./experiences";
import { handleIntake, sendPendingIntakeConfirmations } from "./intake";
import type { Env } from "./platform";
import { interviewGuide } from "./interview-guide";
import { about, experiences, home, missingPage, privacy } from "./public-pages";
import { countReferral } from "./referrals";
import { pages, robots, sitemap } from "./seo";
import { handleWorkflow, runWorkflowCron } from "./workflow";

const staticPaths = new Set([
  "/internscout.svg", "/favicon.svg", "/roeterseiland.avif", "/roeterseiland-klein.avif", "/roeterseiland.webp",
  "/site.css", "/site.js", "/intake.css", "/intake.js", "/workflow.css",
  "/fonts/dm-sans-latin.woff2", "/fonts/OFL.txt",
]);

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const allowRead = request.method === "GET" || request.method === "HEAD";
  const privateRoute = /^\/(?:beheer|opdracht|gesprek|uitnodiging)(?:\/|$)/.test(pathname);
  const intakeRoute = pathname === "/aanmelden" || pathname.startsWith("/aanmelden/kennismaken/");

  try {
    if (env.INTAKE_EMAIL_ONLY === "true" && (privateRoute || pathname.startsWith("/aanmelden/kennismaken/"))) {
      return missingPage(env, 404, true);
    }
    if (privateRoute) return await handleWorkflow(request, env) ?? missingPage(env, 404, true);
    if (intakeRoute) return await handleIntake(request, env);
    if (pathname === "/contact") return await handleContact(request, env);
    if (!allowRead) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });

    if (pathname.endsWith("/") && Object.hasOwn(pages, pathname.slice(0, -1))) {
      const location = pathname.slice(0, -1) + search;
      return new Response(null, { status: 308, headers: { Location: location } });
    }
    switch (pathname) {
      case "/":
        return home(env);
      case "/wie-zijn-wij":
        return about(env);
      case "/afstudeeropdracht":
      case "/afstudeeropdracht/":
        return new Response(null, { status: 308, headers: { Location: "/wie-zijn-wij" + search } });
      case "/ervaringen":
        return experiences(env);
      case "/je-sollicitatiegesprek":
        return interviewGuide(env);
      case "/privacy":
        return privacy(env);
      case "/favicon.ico":
        return new Response(null, { status: 204 });
      case "/robots.txt":
        return robots(env);
      case "/sitemap.xml":
        return sitemap(env);
      default: {
        if (!staticPaths.has(pathname) && !publishedPhotoPaths.has(pathname)) {
          return missingPage(env);
        }
        const asset = await env.ASSETS.fetch(request);
        if (asset.status === 404) return missingPage(env);
        const headers = new Headers(asset.headers);
        headers.set("X-Content-Type-Options", "nosniff");
        return new Response(asset.body, { status: asset.status, headers });
      }
    }
  } catch {
    return missingPage(env, 500, privateRoute || intakeRoute);
  }
}

export default {
  async fetch(request, env, ctx) {
    const response = await route(request, env);
    if (request.method === "GET" && response.status === 200) {
      ctx.waitUntil(countReferral(request, env.DB));
    }
    return request.method === "HEAD"
      ? new Response(null, { status: response.status, headers: response.headers })
      : response;
  },

  async scheduled(_controller, env) {
    if (env.INTAKE_EMAIL_ONLY === "true") return;
    const results = await Promise.allSettled([
      runWorkflowCron(env),
      sendPendingIntakeConfirmations(env),
    ]);
    if (results.some((result) => result.status === "rejected")) {
      throw new Error("Een achtergrondtaak voor InternScout kon niet worden afgerond.");
    }
  },
} satisfies ExportedHandler<Env>;
