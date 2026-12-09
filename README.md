# InternScout

Een Nederlandstalige stagezoekdienst voor mbo-, hbo- en wo-studenten. De site draait op één Cloudflare Worker met Static Assets en een D1-database (gratis tier). Mail gaat via een Gmail-webapp of Resend.

## Werkwijze

1. De student meldt zich aan met cv, telefoonnummer en wensen. Het cv gaat als bijlage naar `CV_INBOX`; de gegevens komen in D1.
2. Je belt de student en legt de uitkomst vast in `/beheer`.
3. Je stuurt vanuit het beheer een voorstel. De student geeft op een persoonlijke pagina akkoord (met bedenktijd) of vraagt een wijziging.
4. Je mailt bedrijven in naam van de student en houdt ze bij onder **Benaderde bedrijven** (meerdere tegelijk, één per regel: `Bedrijf | contact@bedrijf.nl`).
5. Wil een bedrijf een gesprek, dan stuur je een gespreksaanbod. De student ziet alleen de omschrijving, plaats en tijd, en kiest of die het gesprek wil.
6. Na betaling van €5 klik je op **Betaling ontvangen, stuur gegevens**. De student krijgt dan de bedrijfsnaam, de link en je extra informatie.
7. Een uur na het gesprek krijgt de student automatisch een korte vragenlijst. De antwoorden zie je in het beheer en in je inbox.
8. Vervolggesprekken bij hetzelfde bedrijf zijn gratis. Zegt een bedrijf af na betaling, dan staat de terugbetaling open tot je die markeert.
9. Bij een plaatsing rekent het beheer het restbedrag uit: €50 min de betaalde gesprekken. Een student betaalt nooit meer dan €50. Na een plaatsing zijn nieuwe gesprekken gratis.

Betalen gaat buiten de site om: via een betaallink per aanbod (bijvoorbeeld Tikkie), via `PAYMENT_IBAN` en `PAYMENT_NAME`, of via een betaalverzoek dat je zelf stuurt. Iedere betaling heeft een kenmerk (`IS-…`). Het beheer toont per student en in totaal wat ontvangen, openstaand en terug te betalen is.

Kan de database tijdelijk niet worden bereikt, dan gaat de aanmelding met cv alsnog naar de inbox. Met `INTAKE_EMAIL_ONLY=true` werkt de site helemaal zonder database: alleen aanmelden per mail, zonder beheer.

## Lokaal draaien

Gebruik Node.js 22.12 of nieuwer.

```sh
npm ci
npm run db:local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Neem plaatselijke instellingen over uit `.dev.vars.example` naar `.dev.vars`. Stel een Gmail-webapp of Resend in en vul `CV_INBOX` in om echt te mailen. De tests gebruiken gesimuleerde maildiensten en een gesimuleerde Access-login.

```sh
npm run check
npm test
npm run build
```

De build bundelt de Worker zonder publicatie. Start de geplande taak lokaal met `curl http://localhost:3000/cdn-cgi/local/scheduled?format=json`. Gebruik fictieve gegevens en een test-cv.

## Livegang

Volg deze volgorde. `wrangler.jsonc` zet `INTAKE_EMAIL_ONLY` op `false`, dus de tabellen moeten er staan voordat je publiceert.

1. Controleer dat het D1-ID en de databasenaam in `wrangler.jsonc` kloppen.
2. Pas de migraties toe op de echte database:

   ```sh
   npx wrangler d1 migrations apply DB --remote
   ```

3. Stel [Gmail in](#mailen-via-gmail) of Resend (`MAIL_FROM`, `RESEND_API_KEY`) en vul `CV_INBOX` en `CONTACT_EMAIL` in onder **Workers & Pages → internscout → Settings → Variables and Secrets**. Zet `SITE_URL` op het adres dat in mails moet staan.
4. Maak in Cloudflare Zero Trust een zelfgehoste Access-app voor `/beheer` en de onderliggende paden, met een `Allow`-beleid voor je eigen account. Vul in de Worker `ACCESS_TEAM_DOMAIN` (bijv. `jouwteam.cloudflareaccess.com`), `ACCESS_AUD` en `ADMIN_EMAILS` (kommagescheiden) in. De Worker controleert zelf de handtekening, uitgever, vervaldatum, Audience en het e-mailadres.
5. Vul de bedrijfsgegevens in: `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_KVK`, eventueel `COMPANY_VAT`, en `PRIVACY_TEXT`. Vul voor het voorstel `AGREEMENT_TERMS` (inclusief hoe de student stopt), `AGREEMENT_WITHDRAWAL` en `AGREEMENT_VERSION` in. Laat deze teksten eerst beoordelen. Zet daarna `PAID_ENABLED` op `true`. Zonder deze instellingen kun je wel bellen en notities maken, maar geen voorstellen versturen.
6. Vul optioneel `PAYMENT_IBAN` en `PAYMENT_NAME` in voor betaalinstructies.
7. Publiceer:

   ```sh
   npx wrangler deploy
   ```

8. Doe een proefaanmelding met een tweede e-mailadres en een test-pdf, en loop het hele traject één keer door: voorstel, akkoord, gespreksaanbod, betaling, gegevens, vragenlijst.

Dashboardvariabelen blijven bij deploy behouden (`keep_vars`). Zet `RESEND_API_KEY` en `GMAIL_WEB_APP_SECRET` als secrets. Zet persoonlijke voorwaarden en teksten niet in deze openbare repository. Voeg `.dev.vars` en sleutels nooit aan Git toe. De cron draait iedere 15 minuten: hij verstuurt wachtende mails en de vragenlijsten na gesprekken.

[Cloudflare D1-migraties](https://developers.cloudflare.com/d1/reference/migrations/) · [Cloudflare Access voor een Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Resend-domeinen](https://resend.com/docs/dashboard/domains/introduction)

Eerder in R2 ontvangen cv’s kunnen optioneel via een private bucket als `CVS` worden gekoppeld. Nieuwe cv’s gaan altijd naar de inbox.

## Mailen via Gmail

1. Log in bij [Google Apps Script](https://script.google.com/home) als `contactinternscout@gmail.com`. Kies **New project**, vervang de inhoud van `Code.gs` door het [InternScout-mailscript](tools/gmail-relay.gs) en sla het project op.
2. Maak een geheime sleutel met `openssl rand -hex 32`. Open in Apps Script **Project Settings** via het tandwiel en voeg onder **Script properties** `GMAIL_WEB_APP_SECRET` toe met die sleutel als waarde.
3. Kies **Deploy → New deployment → Web app**. Stel **Execute as** in op **Me** en **Who has access** op **Anyone**. Autoriseer de toegang om e-mail te versturen. Kopieer de webapp-URL die eindigt op `/exec`. Het script controleert de handtekening van Cloudflare vóór het een mail verstuurt.
4. Ga in Cloudflare naar **Workers & Pages → internscout → Settings → Variables and Secrets**. Voeg onderstaande instellingen toe en publiceer de gewijzigde instellingen.

   | Naam | Type | Waarde |
   | --- | --- | --- |
   | `GMAIL_WEB_APP_URL` | Text | De gekopieerde `/exec`-URL |
   | `GMAIL_WEB_APP_SECRET` | Secret | Dezelfde sleutel als in Apps Script |
   | `CV_INBOX` | Text | `contactinternscout@gmail.com` |
   | `CONTACT_EMAIL` | Text | `contactinternscout@gmail.com` voor de contactlink op de site |

   Laat `MAIL_REPLY_TO` leeg of vul het Gmail-adres in. Gmail verstuurt de mails vanuit het Google-account dat de webapp publiceerde. Stuur jezelf een testaanmelding met een eigen tweede e-mailadres en een test-pdf. Controleer of de aanvraag en de pdf in de InternScout-inbox aankomen. Controleer ook de automatische bevestiging in de tweede inbox.

Op Windows kun je de sleutel in PowerShell maken als OpenSSL niet beschikbaar is.

```powershell
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
```

Bewaar de sleutel alleen in Apps Script en als Cloudflare-secret. Google staat via Apps Script voor een gratis Gmail-account 100 ontvangers per dag toe. Iedere aanmelding gebruikt twee ontvangers; elk voorstel, gespreksaanbod, betaling en vragenlijst één of twee extra. Voor een pilot is dat ruim genoeg. [Google Apps Script-limieten](https://developers.google.com/apps-script/guides/services/quotas)

## Eerdere gegevens

Migratie `0008_pilot_workflow.sql` voegt de pilotwerkwijze toe: telefoonnummer en belgesprek, benaderde bedrijven, gespreksaanbiedingen, vragenlijsten en het restbedrag bij plaatsing. Bestaande tabellen en gegevens blijven staan; alleen de oude view `agreement_balances` vervalt. Rond eventueel lopende afspraken uit een eerdere versie af op basis van het oorspronkelijke akkoord.

## Een studentenervaring publiceren

Voeg een goedgekeurde case toe aan `src/experiences.ts`. Beschrijf wat de student zocht, wat InternScout deed en wat eruit kwam. Gebruik alleen goedgekeurde gegevens over opleiding, niveau, opdrachttype en regio. Zet `status` op `gepubliceerd` en `publicationApproved` op `true` nadat de toestemming voor de case is vastgelegd. De eerste gepubliceerde case verschijnt ook op de homepage.

Laat naam en bedrijfsnaam weg voor een anonieme case. Voeg optionele velden `studentName`, `companyName` en `quote` als `{ value, permissionRecorded }` toe wanneer toestemming voor elk specifiek onderdeel is vastgelegd. Een goedgekeurde foto gebruikt `{ src, alt, permissionRecorded }` en een WebP-, JPEG- of PNG-bestand in `public/ervaringen-media/`. Verwijs met `src` naar het publieke pad, bijvoorbeeld `/ervaringen-media/bestandsnaam.webp`, en beschrijf de foto in `alt`. Bewaar concepten, foto's zonder toestemming en toestemmingsbewijzen buiten dit openbare GitHub-project en de statische bestanden.

## Links voor reviews

Stel `TRUSTPILOT_REVIEW_URL` en eventueel `GOOGLE_REVIEW_URL` in als Worker-variabelen. Gebruik de openbare HTTPS-link naar het Trustpilot-profiel of het reviewformulier en voor Google de link uit het Google Bedrijfsprofiel. Iedere ingestelde link krijgt een eigen knop op `/ervaringen`. Laat een variabele leeg als er nog geen profiel is.
