// Barra fixa do anúncio no celular (#614), para o preço e o WhatsApp não
// aparecerem duas vezes: ela some enquanto o botão do topo está na tela e, com
// o preço do topo à vista e o botão ainda abaixo da tela, fica só com o botão.
// É melhoria progressiva: sem este script, a barra fica sempre à vista.
(() => {
  const chat = document.querySelector("[data-top-chat]");
  const bar = document.querySelector(".cta-bar");
  if (!chat || !bar) return;
  // Numa rolagem rápida chegam várias mudanças de uma vez: vale a última.
  const watch = (element, options, apply) => {
    if (element) {
      new IntersectionObserver((entries) => apply(entries[entries.length - 1]), options).observe(
        element,
      );
    }
  };
  // O botão conta até sair por cima; cortado embaixo, ficaria atrás da barra.
  watch(chat, { threshold: [0, 1] }, ({ isIntersecting, boundingClientRect, rootBounds }) => {
    bar.hidden = isIntersecting && boundingClientRect.bottom <= rootBounds.bottom + 1;
  });
  // A margem de baixo é a altura da barra: um preço atrás dela não está à vista.
  const barPrice = bar.querySelector(".p");
  const options = { rootMargin: "0px 0px -72px 0px", threshold: [0, 0.99] };
  watch(barPrice && document.querySelector(".pp-price .price-lg"), options, (entry) => {
    barPrice.hidden = entry.intersectionRatio >= 0.99;
  });
})();
