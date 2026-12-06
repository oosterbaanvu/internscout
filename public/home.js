const word = document.querySelector("[data-hero-word]");
const pause = document.querySelector("[data-hero-pause]");

if (word && pause) {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const words = ["afstudeeropdracht.", "internship.", "stage."];
  let index = 0;
  let timer;

  function start() {
    pause.textContent = "Pauzeer de kop";
    timer = setInterval(() => {
      index = (index + 1) % words.length;
      word.textContent = words[index];
    }, 2800);
  }

  function applyPreference() {
    clearInterval(timer);
    timer = undefined;
    pause.hidden = preference.matches;
    if (preference.matches) word.textContent = words[0];
    else start();
  }

  pause.addEventListener("click", () => {
    if (timer === undefined) {
      start();
    } else {
      clearInterval(timer);
      timer = undefined;
      pause.textContent = "Hervat de kop";
    }
  });
  preference.addEventListener("change", applyPreference);
  applyPreference();
}
