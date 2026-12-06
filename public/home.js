const word = document.querySelector("[data-hero-word]");
const rotation = document.querySelector("[data-hero-rotation]");

if (word && rotation) {
  const words = ["afstudeeropdracht.", "internship.", "stage."];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let timer;

  function setRotation(running) {
    clearInterval(timer);
    timer = running ? setInterval(() => {
      index = (index + 1) % words.length;
      word.textContent = words[index];
    }, 1100) : undefined;

    const label = running ? "Pauzeer de wisselende titel" : "Laat de titel wisselen";
    rotation.textContent = running ? "Ⅱ" : "▶";
    rotation.setAttribute("aria-label", label);
    rotation.title = label;
  }

  rotation.addEventListener("click", () => setRotation(timer === undefined));
  reducedMotion.addEventListener("change", (event) => setRotation(!event.matches));
  setRotation(!reducedMotion.matches);
  rotation.hidden = false;
}

const example = document.querySelector("[data-price-example]");

if (example) {
  let hovered = false;

  example.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") {
      hovered = true;
      example.open = true;
    }
  });
  example.addEventListener("pointerleave", (event) => {
    if (event.pointerType === "mouse") {
      hovered = false;
      example.open = false;
    }
  });
  example.querySelector("summary").addEventListener("click", (event) => {
    if (hovered && event.detail > 0) {
      event.preventDefault();
      example.open = true;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && example.open) example.open = false;
  });
}
