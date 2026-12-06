# InternScout

Een Nederlandstalige zoekdienst voor opleidingsgebonden stages, onderzoeksstages en afstudeeropdrachten. De site draait op één Cloudflare Worker met Static Assets, D1 voor aanvragen, uitnodigingen en betalingen, een private R2-bucket voor cv's, Resend voor e-mail en Stripe Checkout voor betalingen.

## Lokaal draaien

Gebruik Node.js 22.12 of nieuwer.

```sh
npm ci
npm run db:local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Neem plaatselijke instellingen over uit `.dev.vars.example` naar `.dev.vars`. Zet daarin een geldige Resend-sleutel en afzender om echt te mailen. De integratietests onderscheppen Stripe en Resend binnen een geïsoleerde Workers-runtime. De app heeft zelf geen teststand voor beheerlogin of succesvolle mail.

```sh
npm run check
npm test
npm run build
```

De build bundelt de Worker zonder publicatie. Start de geplande taak in lokale ontwikkelmodus met `curl http://localhost:3000/cdn-cgi/local/scheduled?format=json`. Gebruik fictieve persoonsgegevens en een test-cv voor lokale proefaanmeldingen.

## Instellingen voor livegang

1. Maak in je Cloudflare-account een D1-database en een R2-bucket aan. Vul het D1-ID en de werkelijke namen in `wrangler.jsonc` in. Houd R2 privé door de openbare ontwikkel-URL en openbare domeinen uit te laten. Het beheer downloadt cv's via de Worker.
2. Configureer je eigen HTTPS-domein als Custom Domain in `wrangler.jsonc` met `"routes": [{ "pattern": "jouw-echte-domein.nl", "custom_domain": true }]`. Zet `SITE_URL` op dezelfde HTTPS-origin. Het standaarddomein `workers.dev` en publieke preview-URL's staan in de configuratie uit.
3. Maak in Cloudflare Zero Trust een zelfgehoste Access-app voor `/beheer` en de onderliggende paden, inclusief cv-downloads. Stel een `Allow`-beleid in voor de eigen beheeraccounts. Geef de Worker het teamdomein (bijv. `https://jouwteam.cloudflareaccess.com`), de Audience (`ACCESS_AUD`) en e-mailadressen (`ADMIN_EMAILS`, kommagescheiden). De Worker controleert de handtekening van het Access-token, de uitgever, de vervaldatum, de Audience en het beheeradres.
4. Verifieer je eigen verzenddomein in Resend, stel `MAIL_FROM` in en voeg `RESEND_API_KEY` toe als Worker-secret. Gebruik de zakelijke mailbox als `MAIL_REPLY_TO` of `CONTACT_EMAIL`, zodat antwoorden daar terechtkomen. Controleer ontvangst en antwoordadres met een testaanvraag.
5. Vul de echte handelsnaam, het adres, het KvK-nummer, een eventueel toepasselijk btw-nummer, de contactinformatie en de privacytekst in. Stel de gepubliceerde privacytekst in op het feitelijke proces voor aanvragen, cv's en bedrijfscontact.
6. Pas de migraties toe op de bedoelde database. Publiceer vervolgens handmatig op het ingestelde domein wanneer je de instellingen hebt gecontroleerd.

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

Gebruik voor openbare productie-instellingen `vars` in `wrangler.jsonc` of behoud bewust dashboard-instellingen met Wrangler `keep_vars`. Zet `RESEND_API_KEY` en `LINK_SIGNING_SECRET` als secrets in Cloudflare. Configureer persoonlijke overeenkomstteksten buiten de openbare repository via Worker-instellingen of secrets. Voeg `.dev.vars` en sleutels nooit aan Git toe. De Worker probeert wachtende e-mails iedere 15 minuten opnieuw te versturen.

[Cloudflare D1-migraties](https://developers.cloudflare.com/d1/reference/migrations/) · [Private R2-instellingen](https://developers.cloudflare.com/r2/buckets/public-buckets/) · [Cloudflare Access voor een Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Resend-domeinen](https://resend.com/docs/dashboard/domains/introduction)

## Uitnodigingen en betalingen

Aanmelden is gratis. Registreer in beheer alleen uitnodigingen die een bedrijf persoonlijk aan de student heeft gericht. Bewaar de oorspronkelijke tekst, bedrijfsnaam en afzender. De student krijgt per mail een privélink naar een preview met soort stage, regio en bekende datum en tijd. De link vervalt na 90 dagen.

Aan het genormaliseerde e-mailadres koppelt InternScout één traject, ook als iemand zich meer dan eens met dat adres aanmeldt. Gebruik daarom voor dezelfde student steeds hetzelfde adres. Een bevestigde betaling van €5 geeft toegang tot de uitnodigingen in dit traject. Een uitkomst zonder plaatsing voegt geen kosten toe. Bevestigt de student een schriftelijke stageovereenkomst via onze uitnodiging én dat de eventuele opleidingsgoedkeuring rond is, dan kan de student de eenmalige €45 afzonderlijk betalen. Het beheer zet geen factuur of afschrijving in gang bij een uitnodiging, stilte, gesprek of aanbod. Er worden geen uitkomsten bij werkgevers opgevraagd.

De Stripe-route staat standaard uit met `PAID_ENABLED=false`.

1. Configureer in Stripe de gewenste betaalmethoden voor eurobetalingen. Gebruik eerst Stripe-testmodus met `STRIPE_MODE=test`. Gebruik voor livegang `STRIPE_MODE=live` en een live sleutel.
2. Voeg `STRIPE_SECRET_KEY` toe als Worker-secret. Schakel in Stripe een webhook voor `https://jouw-domein.nl/stripe/webhook` in voor `checkout.session.completed`, `checkout.session.async_payment_succeeded` en `charge.refunded`. Zet het ondertekeningsgeheim van dat endpoint in `STRIPE_WEBHOOK_SECRET`.
3. Configureer de bedrijfs- en contactgegevens, Resend, de privacytekst en de geldende `CHECKOUT_TERMS`, `CHECKOUT_WITHDRAWAL` en `CHECKOUT_TERMS_VERSION`. Neem de werkwijze voor herroeping en het modelformulier op in de tekst vóór de koop. Beoordeel de teksten voor livegang.
4. Zet `PAID_ENABLED=true`. Probeer de hele flow met Stripe-testsleutels en een echt bereikbaar testmailadres. Controleer ook een afgebroken betaling, een volledige terugbetaling en levering na de bedenktijd.

Het prijsakkoord, tijdstip, uitnodigingsnummer, versie en afzonderlijke verzoek om directe levering worden vastgelegd. De betaalbevestiging bevat een kopie. Zonder verzoek om directe levering wacht de site tot na de bedenktijd. Een prijsakkoord geldt niet als afstand van bedenktijd. Behandel herroepingen via het opgegeven contactadres en voer eventuele terugbetalingen uit in Stripe. De Worker verwerkt bevestigde volledige terugbetalingen via de webhook.

Migratie `0004_invitations.sql` voegt het nieuwe traject toe. Eerder vastgelegde akkoorden en transacties blijven in D1 staan. Onder een aanvraag met een eerder akkoord is de originele tekst via beheer te downloaden. Behandel een eventueel lopend eerder traject volgens het eerder vastgelegde akkoord.

[Stripe Checkout en webhooks](https://docs.stripe.com/checkout/fulfillment?ui=full-page) · [ACM over bedenktijd](https://www.acm.nl/nl/verkoop-aan-consumenten/klantenservice/bedenktijd) · [ACM over schriftelijke bevestiging](https://www.acm.nl/nl/verkoop-aan-consumenten/de-koop-sluiten/schriftelijk-bevestigen)

## Teams-kennismaking

Zet `INTRO_ENABLED=true` en vul `INTRO_BOOKING_URL` in met de openbare HTTPS-boekingslink van je Teams-afspraakdienst. Leeg laten kan ook. Stel dan als secret `LINK_SIGNING_SECRET` in met minstens 32 willekeurige tekens, bijvoorbeeld via `openssl rand -hex 32`, en gebruik een geldige `SITE_URL` voor de links in e-mails. Kennismakingsverzoeken verschijnen in beheer. Zet `INTRO_ENABLED=false` om de optie weer uit te zetten.

## Een studentenervaring publiceren

Voeg een goedgekeurde case toe aan `src/experiences.ts`. Beschrijf wat de student zocht, wat InternScout deed en wat eruit kwam. Gebruik alleen goedgekeurde gegevens over opleiding, niveau, opdrachttype en regio. Zet `status` op `gepubliceerd` en `publicationApproved` op `true` nadat de toestemming voor de case is vastgelegd. De eerste gepubliceerde case verschijnt ook op de homepage.

Laat naam en bedrijfsnaam weg voor een anonieme case. Voeg optionele velden `studentName`, `companyName` en `quote` als `{ value, permissionRecorded }` toe wanneer toestemming voor elk specifiek onderdeel is vastgelegd. Een goedgekeurde foto gebruikt `{ src, alt, permissionRecorded }` en een WebP-, JPEG- of PNG-bestand in `public/ervaringen-media/`. Verwijs met `src` naar het publieke pad, bijvoorbeeld `/ervaringen-media/bestandsnaam.webp`, en beschrijf de foto in `alt`. Bewaar concepten, foto's zonder toestemming en toestemmingsbewijzen buiten dit openbare GitHub-project en de statische bestanden.
