import { handleContact } from "./contact";
import { publishedPhotoPaths } from "./experiences";
import { handleIntake, sendPendingIntakeConfirmations } from "./intake";
import type { Env } from "./platform";
import { interviewGuide } from "./interview-guide";
import { experiences, home, missingPage, privacy } from "./public-pages";
import { handleWorkflow, runWorkflowCron } from "./workflow";

const staticPaths = new Set([
  "/site.css", "/home.js", "/intake.css", "/intake.js", "/workflow.css",
  "/fonts/dm-sans-latin.woff2", "/fonts/OFL.txt",
]);

async function route(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url);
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

    switch (pathname) {
      case "/":
        return home(env);
      case "/ervaringen":
        return experiences(env);
      case "/je-sollicitatiegesprek":
        return interviewGuide(env);
      case "/privacy":
        return privacy(env);
      case "/ervaringen/":
      case "/je-sollicitatiegesprek/":
      case "/privacy/":
      case "/aanmelden/":
      case "/contact/":
        return new Response(null, { status: 308, headers: { Location: pathname.slice(0, -1) } });
      case "/favicon.ico":
        return new Response(null, { status: 204 });
      case "/robots.txt":
        return new Response("User-agent: *\nDisallow: /beheer\nDisallow: /uitnodiging/\nDisallow: /opdracht/\nDisallow: /gesprek/\nDisallow: /aanmelden/kennismaken/\n", {
          headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
        });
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
  async fetch(request, env) {
    const response = await route(request, env);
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
