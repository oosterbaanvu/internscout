import { page } from "./layout";
import type { Env } from "./platform";

export function interviewGuide(env: Env) {
  return page({
    title: "Je sollicitatiegesprek",
    description: "Zo bereid je je voor op een stagegesprek, online of op locatie.",
    env,
    body: `
      <article class="container content-page">
        <header class="page-intro">
          <h1>Je sollicitatiegesprek</h1>
          <p>Je bent uitgenodigd voor een stagegesprek. Misschien is dit je eerste. Het helpt als je vooraf weet met wie je praat, wat je graag wilt doen en wat je zelf aan het bedrijf wilt vragen.</p>
        </header>

        <div class="guide-copy prose">
          <section>
            <h2>Lees je sollicitatie en de uitnodiging nog een keer</h2>
            <p>Het bedrijf kent je van je sollicitatie, dus zorg dat je weet wat erin staat. Kijk met wie je het gesprek hebt en om welke stage het gaat. Lees de opdracht nog eens door en bekijk op de website wat het team doet. Schrijf één ding op dat je opvalt. Misschien werkt het team aan een app die je kent of zag je een project waar je nieuwsgierig naar bent. Dan heb je iets concreets om over te beginnen als ze vragen waarom je hier stage wilt lopen.</p>
          </section>

          <section>
            <h2>Bedenk wat je over jezelf wilt vertellen</h2>
            <p>Een gesprek begint vaak met de vraag of je iets over jezelf wilt vertellen. Leg kort uit wat je nu doet, wat je leuk vindt en wat je tijdens je stage wilt leren. Je hoeft je cv niet van boven naar beneden op te zeggen. Als je bijvoorbeeld graag wilt leren hoe je met klanten werkt, vertel dan waar die interesse vandaan komt.</p>
            <p>Bedenk ook een voorbeeld van iets waar je zelf aan hebt gewerkt. Dat kan een schoolopdracht, een bijbaan of iets thuis zijn. Stel dat een opdracht met je groep vastliep. Vertel wat er misging, wat jij hebt gedaan en hoe het afliep. Het maakt niet uit als het geen groot project was. De ander krijgt zo een idee van hoe jij werkt.</p>
          </section>

          <section>
            <h2>Zet je online gesprek klaar</h2>
            <p>Open de link uit de uitnodiging ruim van tevoren. Kijk of je iets moet installeren of ergens moet inloggen. Test je microfoon en camera. Ga op een plek zitten waar je goed te verstaan bent en zet meldingen uit. Log ongeveer vijf minuten voor het gesprek in. Als het geluid toch wegvalt, stuur de contactpersoon even een bericht. Je hoeft niet in stilte te blijven wachten tot het vanzelf werkt.</p>
            <p>Ga je naar het bedrijf toe? Zoek uit hoe je er komt en bij wie je je moet melden. Houd wat extra tijd over, zeker als je de route nog niet kent.</p>
          </section>

          <section>
            <h2>Vraag hoe de stage er echt uitziet</h2>
            <p>Probeer er tijdens het gesprek achter te komen hoe een gewone stagedag eruitziet. Je kunt bijvoorbeeld vragen wat je in de eerste weken gaat doen, met wie je samenwerkt en wie je helpt als je vastloopt. Als je opleiding eisen stelt aan de opdracht, begeleiding of het aantal uren, neem die dan mee. Zo merk je meteen of de stage past.</p>
            <p>Krijg je een vraag waar je niet direct een antwoord op hebt? Neem even de tijd of vraag wat ze precies bedoelen. Je mag ook gewoon zeggen dat je iets nog niet hebt gedaan en vertellen hoe je het zou aanpakken. Je komt er juist om te leren.</p>
          </section>

          <section>
            <h2>Check aan het einde wat er nu gebeurt</h2>
            <p>Vraag wanneer je iets hoort en of het bedrijf nog iets van je nodig heeft. Schrijf na het gesprek kort op wat je aansprak en waar je over twijfelt. Dat helpt als je later een aanbod krijgt of als je meer gesprekken hebt. Leek de stage je minder leuk dan vooraf? Dan mag je dat ook zeggen. Het gaat erom dat de plek bij jou past.</p>
          </section>
        </div>
      </article>`,
  });
}
