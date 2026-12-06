const word = document.querySelector("[data-hero-word]");

if (word && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  setTimeout(() => { word.textContent = "internship."; }, 1300);
  setTimeout(() => { word.textContent = "stage."; }, 2600);
  setTimeout(() => { word.textContent = "afstudeeropdracht."; }, 3900);
}
