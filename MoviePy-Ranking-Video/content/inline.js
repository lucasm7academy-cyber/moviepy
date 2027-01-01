/**
 * MoviePy YouTube Shortcuts - Inline Script (roda no contexto da página)
 * Carregado via <script src> para bypassar CSP do YouTube.
 * Comunica com o content script via window.postMessage.
 */
(function () {
  "use strict";
  if (window.__mp_inline_rank) return;
  window.__mp_inline_rank = true;

  function getActiveVideo() {
    var todos = Array.prototype.slice.call(document.querySelectorAll("video"));
    if (!todos.length) return null;
    var ativoShorts = document.querySelector(
      "ytd-reel-video-renderer[is-active] video, ytd-shorts ytd-reel-video-renderer[is-active] video"
    );
    if (ativoShorts && ativoShorts.isConnected !== false) return ativoShorts;
    function visivel(v) {
      if (!v || typeof v.getBoundingClientRect !== "function") return false;
      var r = v.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    }
    var visiveis = todos.filter(visivel);
    var pool = visiveis.length ? visiveis : todos;
    for (var i = 0; i < pool.length; i++) {
      var v = pool[i];
      if (!v.paused && !v.ended && v.readyState > 0) return v;
    }
    for (var j = 0; j < pool.length; j++) {
      if (pool[j].classList && pool[j].classList.contains("html5-main-video")) return pool[j];
    }
    return pool[0];
  }

  function getTime() {
    var video = getActiveVideo();
    if (!video) return null;
    var tm = Number(video.currentTime);
    return Number.isFinite(tm) ? tm : null;
  }

  function getDuration() {
    var video = getActiveVideo();
    if (!video) return null;
    var dur = Number(video.duration);
    return Number.isFinite(dur) && dur > 0 ? dur : null;
  }

  function overlayAberto() {
    var el = document.getElementById("__mp_rank_title_overlay");
    return !!(el && String(el.className || "").split(/\s+/).indexOf("show") >= 0);
  }

  function seletorMusicaAberto() {
    var el = document.getElementById("__mp_rank_music_overlay");
    return !!(el && String(el.className || "").split(/\s+/).indexOf("show") >= 0);
  }

  // Notifica a extensão quando o YouTube navega via SPA
  function notifyNavigation() {
    window.postMessage({
      source: "MOVIEPY_RANK",
      type: "YOUTUBE_NAVIGATED",
      url: window.location.href,
      title: document.title
    }, "*");
  }

  window.addEventListener("yt-navigate-finish", notifyNavigation);
  window.addEventListener("spfdone", notifyNavigation);

  // Fallback para SPA Navigation (monitora mudanças de URL)
  var lastUrl = location.href;
  setInterval(function () {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      notifyNavigation();
    }
  }, 800);

  function emit(type, extra) {
    var msg = { source: "MOVIEPY_RANK", type: type };
    if (extra) {
      for (var k in extra) {
        if (Object.prototype.hasOwnProperty.call(extra, k)) msg[k] = extra[k];
      }
    }
    window.postMessage(msg, "*");
  }

  window.addEventListener("keydown", function (e) {
    var active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
      return;
    }
    // Enquanto a caixinha central ou o seletor de música está aberto (inclusive
    // antes do foco cair no input), as teclas pertencem a eles — não dispara
    // Z/X/N/V etc. por baixo.
    if (overlayAberto() || seletorMusicaAberto()) return;
    // Não sequestra Ctrl/Alt/Meta (Ctrl+V, Ctrl+N, Ctrl+T etc. continuam do navegador).
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.repeat) return;

    var key = e.key.toLowerCase();

    // Barra invertida (tecla ao lado do Z no ABNT2): seleciona o vídeo inteiro
    // (0.0 até a duração) como um corte, sem precisar marcar Z e X.
    if (key === "\\" || key === "|" || e.code === "Backslash" || e.code === "IntlBackslash" || e.keyCode === 220 || e.keyCode === 226) {
      e.preventDefault();
      e.stopPropagation();
      emit("FULL_VIDEO", { duration: getDuration() });
    } else if (key === "z") {
      e.preventDefault();
      e.stopPropagation();
      var t = getTime();
      if (t !== null) emit("TRIM_START", { time: t });
    } else if (key === "x") {
      e.preventDefault();
      e.stopPropagation();
      var t2 = getTime();
      if (t2 !== null) emit("TRIM_END", { time: t2 });
      emit("SHOW_OVERLAY");
    } else if (key === "c") {
      // C na página do YouTube troca a cor do título do projeto ativo (em loop).
      e.preventDefault();
      e.stopPropagation();
      emit("CYCLE_COLOR");
    } else if (key === "n") {
      // N abre a caixinha de título do novo ranking.
      e.preventDefault();
      e.stopPropagation();
      emit("NEW_PROJECT_OVERLAY", { tipo: "ranking" });
    } else if (key === "v") {
      // V abre a caixinha de título do novo vídeo (montagem).
      e.preventDefault();
      e.stopPropagation();
      emit("NEW_PROJECT_OVERLAY", { tipo: "montagem" });
    } else if (key === "t") {
      // T edita o Título Geral do projeto ativo.
      e.preventDefault();
      e.stopPropagation();
      emit("EDIT_TITLE_OVERLAY");
    } else if (key === "e") {
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "scheme" });
    } else if (key === "m") {
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "music" });
    } else if (key === "i") {
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "add_item" });
    } else if (key === "g") {
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "generate" });
    } else if (key === "a") {
      // A cicla o overlay/mascara do projeto ativo.
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "overlay" });
    } else if (key === "o") {
      // O alterna o modo da musica: 100% -> baixa (50_50) -> sem musica.
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "music_mode" });
    } else if (key === "b") {
      // B alterna a marca dos NOVOS projetos (local da extensão); não altera o
      // projeto atual nem os atalhos oficiais do YouTube.
      e.preventDefault();
      e.stopPropagation();
      emit("HUD_SHORTCUT", { action: "marca" });
    } else if (key === "ç") {
      // Cedilha abre/fecha o painel embutido (MP), sem mexer nos atalhos do YouTube.
      e.preventDefault();
      e.stopPropagation();
      emit("TOGGLE_EMBED");
    }
  }, true);
})();
