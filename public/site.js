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
