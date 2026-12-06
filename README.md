# InternScout

Een Nederlandstalige zoekdienst voor opleidingsgebonden stages, onderzoeksstages en afstudeeropdrachten. De site draait op één Cloudflare Worker met Static Assets, D1 voor aanvragen en zoekopdrachten, een private R2-bucket voor cv's en Resend voor zakelijke e-mail.

## Lokaal draaien

Gebruik Node.js 22.12 of nieuwer.

```sh
npm ci
npm run db:local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Neem plaatselijke instellingen over uit `.dev.vars.example` naar `.dev.vars`. Zet daarin een geldige Resend-sleutel en afzender om echt te mailen. De geautomatiseerde test gebruikt een onderschepte maildienst binnen de testruntime. De app heeft zelf geen teststand voor beheerlogin of succesvolle mail.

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

Gebruik voor openbare productie-instellingen `vars` in `wrangler.jsonc` of behoud bewust dashboard-instellingen met Wrangler `keep_vars`. Zet `RESEND_API_KEY` en `LINK_SIGNING_SECRET` als secrets in Cloudflare. Configureer persoonlijke overeenkomstteksten buiten de openbare repository via Worker-instellingen of secrets. Voeg `.dev.vars` en sleutels nooit aan Git toe. De Worker-cron verwerkt wachtende verzendingen en geplande gespreksopvolging iedere 15 minuten.

[Cloudflare D1-migraties](https://developers.cloudflare.com/d1/reference/migrations/) · [Private R2-instellingen](https://developers.cloudflare.com/r2/buckets/public-buckets/) · [Cloudflare Access voor een Worker](https://developers.cloudflare.com/workers/configuration/cloudflare-access/) · [Resend-domeinen](https://resend.com/docs/dashboard/domains/introduction)

## Vrijblijvende aanvragen en betaalde zoekopdrachten

De betaalde zoekopdracht staat standaard uit (`PAID_ENABLED=false`). Vrijblijvende aanvragen werken onafhankelijk. Laat de consumententeksten beoordelen, vul `AGREEMENT_TERMS` (waaronder hoe de student stopt), `AGREEMENT_WITHDRAWAL` en `AGREEMENT_VERSION` in en zet daarna `PAID_ENABLED=true` om persoonlijke opdrachten te kunnen versturen. Gebruik een nieuwe versie bij een inhoudelijke wijziging. De persoonlijke uitnodiging bevat de afgesproken criteria en voorwaarden. Het akkoord bewaart de exacte aanvaarde tekst en het acceptatietijdstip.

Het beheer houdt verschuldigd en betaald apart. Een gevoerd eerste gesprek telt eenmaal per geschikte aangedragen plek. Een kwalificerende plaatsing vult het totaal aan tot €50. Stuur in de pilot facturen en betaalverzoeken handmatig aan de hand van het openstaande bedrag.

## Teams-kennismaking

Zet `INTRO_ENABLED=true` en vul `INTRO_BOOKING_URL` in met de openbare HTTPS-boekingslink van je Teams-afspraakdienst. Leeg laten kan ook. Stel dan als secret `LINK_SIGNING_SECRET` in met minstens 32 willekeurige tekens, bijvoorbeeld via `openssl rand -hex 32`, en gebruik een geldige `SITE_URL` voor de links in e-mails. Kennismakingsverzoeken verschijnen in beheer. Zet `INTRO_ENABLED=false` om de optie weer uit te zetten.

## Een studentenervaring publiceren

Voeg een goedgekeurde case toe aan `src/experiences.ts`. Beschrijf wat de student zocht, wat InternScout deed en wat eruit kwam. Gebruik alleen goedgekeurde gegevens over opleiding, niveau, opdrachttype en regio. Zet `status` op `gepubliceerd` en `publicationApproved` op `true` nadat de toestemming voor de case is vastgelegd. De eerste gepubliceerde case verschijnt ook op de homepage.

Laat naam en bedrijfsnaam weg voor een anonieme case. Voeg optionele velden `studentName`, `companyName` en `quote` als `{ value, permissionRecorded }` toe wanneer toestemming voor elk specifiek onderdeel is vastgelegd. Een goedgekeurde foto gebruikt `{ src, alt, permissionRecorded }` en een WebP-, JPEG- of PNG-bestand in `public/ervaringen-media/`. Verwijs met `src` naar het publieke pad, bijvoorbeeld `/ervaringen-media/bestandsnaam.webp`, en beschrijf de foto in `alt`. Bewaar concepten, foto's zonder toestemming en toestemmingsbewijzen buiten dit openbare GitHub-project en de statische bestanden.
