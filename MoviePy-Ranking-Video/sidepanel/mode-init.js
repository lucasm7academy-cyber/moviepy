// Define o modo da página antes do CSS carregar (evita flash do painel inteiro
// no iframe flutuante). ?preview=1 = só preview; ?embed=1 = painel embutido.
(function () {
  try {
    var qp = new URLSearchParams(location.search);
    if (qp.has("preview")) document.documentElement.classList.add("mpp-preview-only");
    if (qp.has("embed")) document.documentElement.classList.add("mpp-embed");
  } catch (e) {}
})();
