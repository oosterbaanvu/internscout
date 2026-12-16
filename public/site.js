const toggle = document.querySelector(".menu-toggle");

if (toggle) {
  const navigation = toggle.closest("nav");
  const isOpen = () => toggle.getAttribute("aria-expanded") === "true";
  const closeMenu = () => toggle.setAttribute("aria-expanded", "false");
  toggle.hidden = false;
  toggle.addEventListener("click", () => toggle.setAttribute("aria-expanded", String(!isOpen())));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen()) {
      closeMenu();
      toggle.focus();
    }
  });
  for (const event of ["click", "focusin"]) {
    document.addEventListener(event, (e) => {
      if (!navigation.contains(e.target)) closeMenu();
    });
  }
}

const example = document.querySelector("[data-price-example]");

if (example) {
  document.addEventListener("click", (event) => {
    if (!example.contains(event.target)) example.open = false;
  });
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

const rotation = document.querySelector(".hero-rotation");
const words = document.querySelectorAll(".hero-words > span");

if (rotation && words.length > 1) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let index = 0;
  let timer;

  function setRotation(running) {
    clearInterval(timer);
    if (running) {
      timer = setInterval(() => {
        words[index].hidden = true;
        index = (index + 1) % words.length;
        words[index].hidden = false;
      }, 2400);
    }
    const label = running ? "Pauzeer de wisselende titel" : "Laat de titel wisselen";
    rotation.classList.toggle("paused", !running);
    rotation.setAttribute("aria-label", label);
    rotation.title = label;
  }

  rotation.addEventListener("click", () => setRotation(rotation.classList.contains("paused")));
  reducedMotion.addEventListener("change", (event) => setRotation(!event.matches));
  setRotation(!reducedMotion.matches);
  rotation.hidden = false;
}
