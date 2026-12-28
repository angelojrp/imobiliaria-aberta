// "Usar onde estou" na aba Localização do imóvel (#527), como melhoria
// progressiva: sem este script, o botão fica escondido e valem o link do mapa e
// os campos de latitude e longitude. A permissão do navegador só é pedida no
// clique, e o ponto só é gravado quando a pessoa salva a localização.
(() => {
  const box = document.querySelector("[data-locate]");
  if (!box || !navigator.geolocation) return;
  const form = box.closest("form");
  const button = box.querySelector("button");
  const status = box.querySelector('[role="status"]');
  const point = form.querySelector("[data-map-point]");
  box.hidden = false;

  const show = ({ coords }) => {
    const latitude = String(Number(coords.latitude.toFixed(6)));
    const longitude = String(Number(coords.longitude.toFixed(6)));
    form.elements.latitude.value = latitude;
    form.elements.longitude.value = longitude;
    // O link colado vale mais que os campos: apaga para não desfazer o ponto lido.
    form.elements.mapLink.value = "";
    point.querySelector("span").textContent = `Ponto informado: ${latitude}, ${longitude}`;
    point.querySelector("a").href =
      `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`;
    point.hidden = false;
    status.textContent = `Ponto lido, com precisão de cerca de ${Math.round(coords.accuracy)} m. Confira no mapa e salve a localização.`;
    button.disabled = false;
  };

  const fail = (error) => {
    status.textContent =
      error.code === 1
        ? "O navegador não deixou ler sua localização. Libere a permissão ou cole o link do mapa."
        : "Não foi possível ler sua localização agora. Tente de novo ou cole o link do mapa.";
    button.disabled = false;
  };

  button.addEventListener("click", () => {
    button.disabled = true;
    status.textContent = "Lendo sua localização…";
    navigator.geolocation.getCurrentPosition(show, fail, {
      enableHighAccuracy: true,
      timeout: 20000,
      maximumAge: 0,
    });
  });
})();
