# InternScout

Een Nederlandstalige zoekdienst voor opleidingsgebonden stages, onderzoeksstages en afstudeeropdrachten. De site draait op één Cloudflare Worker met Static Assets en D1 voor aanvragen en zoekopdrachten. Het formulier mailt de aanmelding met het cv naar de ingestelde inbox. Op de live site staat `INTAKE_EMAIL_ONLY=true`. Het formulier stuurt de aanmelding dan rechtstreeks naar de inbox en InternScout antwoordt zelf. Voor deze modus zijn geen D1-migraties nodig. De D1-workflow kan worden ingeschakeld met `INTAKE_EMAIL_ONLY=false`.

## Lokaal draaien

Gebruik Node.js 22.12 of nieuwer.

```sh
npm ci
npm run db:local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Neem plaatselijke instellingen over uit `.dev.vars.example` naar `.dev.vars`. Stel een Gmail-webapp of Resend in en vul je ontvangstadres `CV_INBOX` in om echt te mailen. De geautomatiseerde test gebruikt gesimuleerde maildiensten. De app heeft zelf geen teststand voor beheerlogin of succesvolle mail.

```sh
npm run check
npm test
npm run build
```

De build bundelt de Worker zonder publicatie. Start de geplande taak in lokale ontwikkelmodus met `curl http://localhost:3000/cdn-cgi/local/scheduled?format=json`. Gebruik fictieve persoonsgegevens en een test-cv voor lokale proefaanmeldingen.

## Instellingen voor livegang

1. Maak in je Cloudflare-account een D1-database aan. Vul het D1-ID en de databanknaam in `wrangler.jsonc` in. D1 bewaart de aanvragen. De pdf gaat naar je zakelijke inbox.
2. De Worker is bereikbaar op zijn `workers.dev`-adres. Voor een eigen HTTPS-domein configureer je een Custom Domain in `wrangler.jsonc` met `"routes": [{ "pattern": "jouw-echte-domein.nl", "custom_domain": true }]`. Zet `SITE_URL` op het adres dat je wilt gebruiken in e-mails.
3. Maak in Cloudflare Zero Trust een zelfgehoste Access-app voor `/beheer` en de onderliggende paden. Stel een `Allow`-beleid in voor de eigen beheeraccounts. Geef de Worker het teamdomein (bijv. `https://jouwteam.cloudflareaccess.com`), de Audience (`ACCESS_AUD`) en e-mailadressen (`ADMIN_EMAILS`, kommagescheiden). De Worker controleert de handtekening van het Access-token, de uitgever, de vervaldatum, de Audience en het beheeradres.
4. Stel [Gmail in](#mailen-via-gmail) of verifieer je eigen verzenddomein in Resend en stel `MAIL_FROM` en `RESEND_API_KEY` in. `CV_INBOX` (het adres dat de cv’s ontvangt) en `CONTACT_EMAIL` staan in `wrangler.jsonc` en worden bij iedere deploy ingesteld. Controleer de pdf-bijlage en de bevestiging aan de student met een testaanvraag.
5. Vul de echte handelsnaam, het adres, het KvK-nummer, een eventueel toepasselijk btw-nummer, de contactinformatie en de privacytekst in. Stel de gepubliceerde privacytekst in op het feitelijke proces voor aanvragen, cv's en bedrijfscontact.
6. Pas de migraties toe op de bedoelde database. Publiceer vervolgens handmatig op het ingestelde domein wanneer je de instellingen hebt gecontroleerd.

```sh
npx wrangler d1 migrations apply DB --remote
npx wrangler deploy
```

Dashboardvariabelen worden bij deploy behouden met Wrangler `keep_vars`. Zet `RESEND_API_KEY` en `LINK_SIGNING_SECRET` als secrets in Cloudflare. Configureer persoonlijke overeenkomstteksten buiten de openbare repository via Worker-instellingen of secrets. Voeg `.dev.vars` en sleutels nooit aan Git toe. De Worker-cron verwerkt wachtende verzendingen en geplande gespreksopvolging iedere 15 minuten.

[Cloudflare D1-migraties](https://developers.cloudflare.com/d1/reference/migrations/) · [Cloudflare Access voor een Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Resend-domeinen](https://resend.com/docs/dashboard/domains/introduction)

Voor eventuele eerder in R2 ontvangen cv’s kan een bestaande private bucket optioneel worden gekoppeld als `CVS`. Nieuwe cv’s gaan altijd naar de ingestelde inbox.

## Mailen via Gmail

1. Log in bij [Google Apps Script](https://script.google.com/home) als `contactinternscout@gmail.com`. Kies **New project**, vervang de inhoud van `Code.gs` door het [InternScout-mailscript](tools/gmail-relay.gs) en sla het project op.
2. Maak een geheime sleutel met `openssl rand -hex 32`. Open in Apps Script **Project Settings** via het tandwiel en voeg onder **Script properties** `GMAIL_WEB_APP_SECRET` toe met die sleutel als waarde.
3. Kies **Deploy → New deployment → Web app**. Stel **Execute as** in op **Me** en **Who has access** op **Anyone**. Autoriseer de toegang om e-mail te versturen. Kopieer de webapp-URL die eindigt op `/exec`. Het script controleert de handtekening van Cloudflare vóór het een mail verstuurt.
4. Ga in Cloudflare naar **Workers & Pages → internscout → Settings → Variables and Secrets**. Voeg onderstaande instellingen toe en publiceer de gewijzigde instellingen.

   | Naam | Type | Waarde |
   | --- | --- | --- |
   | `GMAIL_WEB_APP_URL` | Text | De gekopieerde `/exec`-URL |
   | `GMAIL_WEB_APP_SECRET` | Secret | Dezelfde sleutel als in Apps Script |

   `CV_INBOX` en `CONTACT_EMAIL` staan op `contact@intern-scout.nl` in `wrangler.jsonc`. Aanmeldingen en contactberichten gaan daarheen; Gmail blijft alleen de afzender. Laat `MAIL_REPLY_TO` leeg of vul het Gmail-adres in. Gmail verstuurt de mails vanuit het Google-account dat de webapp publiceerde. Stuur jezelf een testaanmelding met een eigen tweede e-mailadres en een test-pdf. Controleer of de aanvraag en de pdf in de InternScout-inbox aankomen. Met de D1-workflow aan kun je ook de automatische bevestiging in de tweede inbox testen.

Op Windows kun je de sleutel in PowerShell maken als OpenSSL niet beschikbaar is.

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
```

Bewaar de sleutel alleen in Apps Script en als Cloudflare-secret. Google staat via Apps Script voor een gratis Gmail-account 100 ontvangers per dag toe. Iedere volledig afgehandelde aanmelding gebruikt twee ontvangers. [Google Apps Script-limieten](https://developers.google.com/apps-script/guides/services/quotas)

## Vrijblijvende aanvragen en betaalde zoekopdrachten

De betaalde zoekopdracht staat standaard uit (`PAID_ENABLED=false`). Vrijblijvende aanvragen werken onafhankelijk. Laat de consumententeksten beoordelen, vul `AGREEMENT_TERMS` (waaronder hoe de student stopt), `AGREEMENT_WITHDRAWAL` en `AGREEMENT_VERSION` in en zet daarna `PAID_ENABLED=true` om persoonlijke opdrachten te kunnen versturen. Gebruik een nieuwe versie bij een inhoudelijke wijziging. De persoonlijke uitnodiging bevat de afgesproken criteria en voorwaarden. Het akkoord bewaart de exacte aanvaarde tekst en het acceptatietijdstip.

De aanmeldmail bevat de werkwijze en volledige prijsuitleg. Voor nieuwe opdrachten betaal je één keer €10 per bedrijf, na het eerste gevoerde sollicitatiegesprek dat InternScout regelde. Kies in beheer dezelfde bedrijfsnaam voor iedere plek bij hetzelfde bedrijf. Bij een aangenomen stage via InternScout komt het totaal op €50 zodra eventuele vereiste opleidingsgoedkeuring rond is. Eerder gefactureerde gesprekskosten tellen mee. Het beheer houdt verschuldigd, gefactureerd en betaald apart. Facturen en betaalverzoeken worden handmatig verstuurd.

Migratie `0007_company_pricing.sql` bewaart de eerdere prijsafspraak voor bestaande opdrachten. Migratie `0008_company_price.sql` houdt €5 per bedrijf aan voor opdrachten van vóór de verhoging naar €10. De eerdere uitnodigings- en Stripe-registraties blijven als gegevens in D1 staan. Rond eventueel lopende eerdere betaalafspraken af op basis van het oorspronkelijke akkoord.

## Teams-kennismaking

Zet `INTRO_ENABLED=true` en vul `INTRO_BOOKING_URL` in met de openbare HTTPS-boekingslink van je Teams-afspraakdienst. Leeg laten kan ook. Stel dan als secret `LINK_SIGNING_SECRET` in met minstens 32 willekeurige tekens, bijvoorbeeld via `openssl rand -hex 32`, en gebruik een geldige `SITE_URL` voor de links in e-mails. Kennismakingsverzoeken verschijnen in beheer. Zet `INTRO_ENABLED=false` om de optie weer uit te zetten.

## Een studentenervaring publiceren

Voeg een goedgekeurde case toe aan `src/experiences.ts`. Beschrijf wat de student zocht, wat InternScout deed en wat eruit kwam. Gebruik alleen goedgekeurde gegevens over opleiding, niveau, opdrachttype en regio. Zet `status` op `gepubliceerd` en `publicationApproved` op `true` nadat de toestemming voor de case is vastgelegd. De eerste gepubliceerde case verschijnt ook op de homepage.

Laat naam en bedrijfsnaam weg voor een anonieme case. Voeg optionele velden `studentName`, `companyName` en `quote` als `{ value, permissionRecorded }` toe wanneer toestemming voor elk specifiek onderdeel is vastgelegd. Een goedgekeurde foto gebruikt `{ src, alt, permissionRecorded }` en een WebP-, JPEG- of PNG-bestand in `public/ervaringen-media/`. Verwijs met `src` naar het publieke pad, bijvoorbeeld `/ervaringen-media/bestandsnaam.webp`, en beschrijf de foto in `alt`. Bewaar concepten, foto's zonder toestemming en toestemmingsbewijzen buiten dit openbare GitHub-project en de statische bestanden.

## Links voor reviews

De link naar het [Nederlandse Trustpilot-profiel](https://nl.trustpilot.com/review/intern-scout.nl) staat in `wrangler.jsonc` onder `TRUSTPILOT_REVIEW_URL`. De site toont die link op de ervaringenpagina en in de voettekst. Er wordt geen widget van derden geladen. Voor Google kun je `GOOGLE_REVIEW_URL` instellen op de reviewlink uit het Google Bedrijfsprofiel.

## Zoekmachines

De pagina’s in `src/seo.ts` bepalen de inhoud van `/sitemap.xml`, de paginatitels en de metabeschrijvingen. Gebruik daar alleen openbare paden. De canonieke URL’s en sitemap gebruiken `SITE_URL` of standaard `https://intern-scout.nl`. Controleer na publicatie of [de sitemap](https://intern-scout.nl/sitemap.xml) het juiste domein gebruikt.

Kies in [Google Search Console](https://search.google.com/search-console/) **Property toevoegen → Domein** en vul `intern-scout.nl` in. Voeg de TXT-waarde van Google aan de DNS-records van het hoofddomein toe (naam `@`). Klik op **Verifiëren** en laat het record staan. Dien bij **Sitemaps** de URL `https://intern-scout.nl/sitemap.xml` in.

## Verwijzingen via AI

De Worker telt openbare paginaverzoeken met een herkenbare verwijzer of `utm_source`, zoals `chatgpt.com`. De teller gebruikt geen cookies en bewaart alleen de dag (UTC), de dienst, het openbare pad en het aantal bezoeken. Herhaalde bezoeken tellen mee. Verwijzingen zonder herkenbare bron ontbreken. Dit meet geen vermeldingen in antwoorden.

De tabel ontstaat bij de eerste herkende verwijzing, ook in de e-mailmodus. Open in Cloudflare **D1 → db01 → Console** en voer deze query uit voor de laatste 30 dagen.

```sql
SELECT source, page, SUM(visits) AS bezoeken
FROM ai_referrals
WHERE day >= date('now', '-29 days')
GROUP BY source, page
ORDER BY bezoeken DESC;
```

## Foto en woordmerk

De [foto van het Roeterseiland in Amsterdam](https://unsplash.com/photos/mKhhuEHrXnQ) is gemaakt door Liam McGarry en op 12 oktober 2020 gepubliceerd onder de [Unsplash-licentie](https://unsplash.com/license). De homepage serveert de foto lokaal in twee formaten. Het woordmerk bevat de lettercontouren van [Newsreader](https://github.com/productiontype/Newsreader) van Production Type, beschikbaar onder de SIL Open Font License 1.1.
