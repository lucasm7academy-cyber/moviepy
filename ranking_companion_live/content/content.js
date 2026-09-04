(function () {
  "use strict";

  if (window.__moviepy_cs_rank) return;
  window.__moviepy_cs_rank = true;

  // Envia mensagem de forma segura sem estourar "Extension context invalidated"
  function safeSendMessage(msg, callback) {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id) {
        chrome.runtime.sendMessage(msg, function (res) {
          if (chrome.runtime.lastError) {
            // Ignora silenciosamente erros de desconexão
          }
          if (callback) callback(res);
        });
      }
    } catch (err) {
      console.warn("MoviePy CS: extensão desconectada ou recarregada.", err);
    }
  }

  // Garante inclusão no DOM mesmo se document.body ainda não existir
  function appendToBody(el) {
    if (document.body) {
      document.body.appendChild(el);
    } else {
      document.addEventListener("DOMContentLoaded", function () {
        if (document.body) document.body.appendChild(el);
      });
    }
  }

  // Badge no topo da tela do YouTube
  var badge = document.createElement("div");
  badge.style.cssText = "position:fixed;top:0;left:0;z-index:9999999;background:#FFD400;color:#000;padding:3px 10px;font:bold 11px monospace;border-bottom-right-radius:4px;";
  badge.textContent = "MP RANKING ✓ Z-início X-fim+título";
  appendToBody(badge);

  // Notificação Toast
  var toastTimer = null;
  var toastEl = null;
  function showToast(text) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "__mp_rank_toast";
      appendToBody(toastEl);
    }
    toastEl.textContent = text;
    toastEl.className = "show";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.className = ""; }, 2500);
  }

  // Limpa o título do vídeo do YouTube
  function cleanYTTitle(rawTitle) {
    if (!rawTitle) return "";
    return rawTitle
      .replace(/\s*-\s*YouTube$/i, "")
      .replace(/^\(\d+\)\s*/, "")
      .replace(/\[\s*Official Video\s*\]/i, "")
      .replace(/\(\s*Official Video\s*\)/i, "")
      .replace(/\(\s*Official Music Video\s*\)/i, "")
      .replace(/\[4K\]/i, "")
      .trim();
  }

  // Lista de palavras genéricas de "hype" para presetar o título do ranking.
  // Serve pra qualquer tipo de vídeo. Pode adicionar/remover à vontade.
  var RANKING_WORDS = [
    // PT / mistura
    "Goat", "Cold", "Insane", "Pedrada", "Sinistro", "Toma", "???", "OMG", "Receba",
    "Monstro", "Absurdo", "Surreal", "Épico", "Lendário", "Clássico", "Icônico",
    "Brabo", "Sensacional", "Perfeito", "Nível Deus", "Chocante", "Impossível",
    "Genial", "Obra-prima", "Bizarro", "Mitou", "Detonou", "Arrepiei", "Nostalgia",
    "Hino", "Pancada", "Nota 1000", "Fenômeno", "Craque", "Alucinante", "Espetacular",
    "Rei", "Cinema", "Fora da Curva", "Nasceu Pronto", "Brutal",
    // Inglês
    "Fire", "Hype", "Viral", "Top", "Banger", "Wow", "Clutch", "Nasty", "Filthy",
    "Legend", "Beast", "Godlike", "Unreal", "Sheesh", "Savage", "Peak", "Respect",
    "Flawless", "Smooth", "Clean", "Elite", "No Way", "Slaps", "Certified", "Heat"
  ];

  // Sorteia uma palavra aleatória, evitando repetir a última usada.
  var _lastWord = "";
  function pickRandomWord() {
    if (RANKING_WORDS.length <= 1) return RANKING_WORDS[0] || "";
    var w;
    do {
      w = RANKING_WORDS[Math.floor(Math.random() * RANKING_WORDS.length)];
    } while (w === _lastWord);
    _lastWord = w;
    return w;
  }

  // Caixinha simples de entrada de título
  var overlayEl = null;
  var overlayInput = null;

  function submitTitle() {
    // Pega exatamente o que está no input (se estiver vazio, respeita o vazio!)
    var title = overlayInput ? overlayInput.value.trim() : "";
    hideOverlay();
    var currentUrl = window.location.href;
    safeSendMessage({
      type: "SHORTCUT_TITLE_SAVE_NEXT",
      title: title,
      url: currentUrl
    });
    showToast(title ? "✅ Salvo: '" + title + "'! Avançando..." : "✅ Salvo (sem título)! Avançando...");
  }

  function createOverlay() {
    // Evita duplicar o card se já existir no DOM
    var existing = document.getElementById("__mp_rank_title_overlay");
    if (existing) {
      overlayEl = existing;
      overlayInput = document.getElementById("__mp_rank_title_input");
      return;
    }

    overlayEl = document.createElement("div");
    overlayEl.id = "__mp_rank_title_overlay";
    overlayEl.innerHTML =
      '<div class="__mp_title_box">' +
      '<span style="font-weight:bold;color:#FFD400;font-size:14px;display:block;">🎬 Título do Item do Ranking:</span>' +
      '<input type="text" id="__mp_rank_title_input" placeholder="Digite o título (ou deixe em branco)..." autocomplete="off" />' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11px;color:#999;">' +
      '<span>↵ Enter = Salvar | Esc = Cancelar</span>' +
      '<button id="__mp_rank_title_btn_save" style="background:#FFD400;color:#000;border:none;padding:6px 16px;border-radius:6px;font-weight:bold;cursor:pointer;">Salvar e Avançar ➔</button>' +
      '</div>' +
      '</div>';
    appendToBody(overlayEl);
    overlayInput = document.getElementById("__mp_rank_title_input");

    var saveBtn = document.getElementById("__mp_rank_title_btn_save");
    if (saveBtn) {
      saveBtn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        submitTitle();
      });
    }

    overlayInput.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.keyCode === 13) {
        e.preventDefault();
        e.stopPropagation();
        submitTitle();
      } else if (e.key === "Escape" || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        hideOverlay();
      }
    }, true);

    overlayEl.addEventListener("click", function (e) {
      if (e.target === overlayEl) hideOverlay();
    });
  }

  // Pergunta ao painel DESTA extensão se ele está aberto. Painel fechado =
  // ninguém responde, o Chrome seta runtime.lastError e `res` vem undefined.
  // É o que faz só uma extensão MoviePy reagir por aba: as duas recebem o
  // mesmo SHOW_OVERLAY (postMessage é broadcast), mas só a que você está
  // usando de fato desenha a caixinha.
  function painelAberto(cb) {
    try {
      if (!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id)) {
        return cb(false);
      }
      chrome.runtime.sendMessage({ type: "PANEL_PING" }, function (res) {
        // Ler o lastError aqui evita o aviso "Unchecked runtime.lastError".
        var semResposta = chrome.runtime.lastError;
        cb(!semResposta && !!res && res.painel === true);
      });
    } catch (e) {
      cb(false);
    }
  }

  function showOverlay() {
    painelAberto(function (aberto) {
      if (!aberto) return;
      createOverlay();
      // Presetar com uma palavra genérica aleatória (Goat, Insane, Receba...).
      // O usuário pode dar Enter pra manter, ou digitar/apagar pra trocar.
      overlayInput.value = pickRandomWord();
      overlayEl.className = "show";
      setTimeout(function () {
        if (overlayInput) {
          overlayInput.focus();
          overlayInput.select();
        }
      }, 50);
    });
  }

  function hideOverlay() {
    if (overlayEl) overlayEl.className = "";
    var video = document.querySelector("video");
    if (video) video.focus();
  }

  // Intercepta a tecla Enter quando a caixinha está visível na tela
  window.addEventListener("keydown", function (e) {
    if (!overlayEl || overlayEl.className !== "show") return;
    if (e.key === "Enter" || e.keyCode === 13) {
      e.preventDefault();
      e.stopPropagation();
      submitTitle();
    } else if (e.key === "Escape" || e.keyCode === 27) {
      e.preventDefault();
      e.stopPropagation();
      hideOverlay();
    }
  }, true);

  // Comunicação entre inline.js e content.js
  window.addEventListener("message", function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.source !== "MOVIEPY_RANK") return;

    var currentUrl = window.location.href;
    var currentTitle = cleanYTTitle(document.title);

    if (data.type === "TRIM_START") {
      safeSendMessage({
        type: "SHORTCUT_TRIM_START",
        time: data.time,
        url: currentUrl,
        title: currentTitle
      });
      showToast("⏱️ Início capturado: " + data.time.toFixed(1) + "s");
    } else if (data.type === "TRIM_END") {
      safeSendMessage({
        type: "SHORTCUT_TRIM_END",
        time: data.time,
        url: currentUrl,
        title: currentTitle
      });
      showToast("⏱️ Fim capturado: " + data.time.toFixed(1) + "s");
    } else if (data.type === "SHOW_OVERLAY") {
      showOverlay();
    } else if (data.type === "YOUTUBE_NAVIGATED") {
      safeSendMessage({
        type: "YOUTUBE_NAVIGATED",
        url: data.url || currentUrl,
        title: data.title || currentTitle
      });
    }
  });

  // Injeta inline.js no contexto da página
  try {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.getURL) {
      var script = document.createElement("script");
      script.src = chrome.runtime.getURL("content/inline.js");
      (document.head || document.documentElement).appendChild(script);
    }
  } catch (err) {
    console.warn("MoviePy CS: erro ao injetar inline.js", err);
  }

  // ── Painel embutido na página (lateral direita, sobre os sugeridos) ────────
  var EMBED_PREFIX = "rank";
  var embedOpen = false;
  var embedWrap = null;
  var embedToggle = null;

  function _embedStyles() {
    var s = document.createElement("style");
    s.id = "__mp_" + EMBED_PREFIX + "_embed_style";
    s.textContent =
      "#__mp_" + EMBED_PREFIX + "_embed_toggle{" +
      "position:fixed;right:0;top:42%;z-index:9999998;" +
      "background:#FFD400;color:#000;border:none;padding:12px 8px;" +
      "border-radius:8px 0 0 8px;font:bold 12px/1.2 'Segoe UI',Arial,sans-serif;" +
      "cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,.35);writing-mode:vertical-rl;" +
      "letter-spacing:1px;user-select:none;}" +
      "#__mp_" + EMBED_PREFIX + "_embed_toggle:hover{background:#fff0a0;}" +
      "#__mp_" + EMBED_PREFIX + "_embed{position:fixed;top:56px;right:0;bottom:0;" +
      "width:400px;max-width:100vw;z-index:9999997;display:none;flex-direction:column;" +
      "background:#0d0d14;border-left:1px solid #333;box-shadow:-8px 0 30px rgba(0,0,0,.5);}" +
      "#__mp_" + EMBED_PREFIX + "_embed.open{display:flex;}" +
      "#__mp_" + EMBED_PREFIX + "_embed_close{position:absolute;top:8px;right:10px;z-index:2;" +
      "background:#111;color:#fff;border:1px solid #444;border-radius:6px;width:28px;height:28px;" +
      "font:14px Arial;cursor:pointer;}" +
      "#__mp_" + EMBED_PREFIX + "_embed_close:hover{background:#333;}" +
      "#__mp_" + EMBED_PREFIX + "_embed_frame{flex:1;border:none;width:100%;background:#0d0d14;}" +
      "@media(max-width:700px){#__mp_" + EMBED_PREFIX + "_embed{top:auto;left:0;right:0;bottom:0;" +
      "height:70vh;width:100vw;border-left:none;border-top:1px solid #333;box-shadow:0 -8px 30px rgba(0,0,0,.5);}}";
    document.head.appendChild(s);
  }

  function _ensureEmbedFrame() {
    var frame = embedWrap.querySelector("iframe");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.id = "__mp_" + EMBED_PREFIX + "_embed_frame";
      frame.src = chrome.runtime.getURL("sidepanel/sidepanel.html");
      frame.setAttribute("allow", "clipboard-write");
      embedWrap.appendChild(frame);
    }
  }

  function openEmbed() {
    if (!embedWrap) {
      embedWrap = document.createElement("div");
      embedWrap.id = "__mp_" + EMBED_PREFIX + "_embed";
      var closeBtn = document.createElement("button");
      closeBtn.id = "__mp_" + EMBED_PREFIX + "_embed_close";
      closeBtn.textContent = "✕";
      closeBtn.title = "Fechar painel";
      closeBtn.addEventListener("click", closeEmbed);
      embedWrap.appendChild(closeBtn);
      appendToBody(embedWrap);
    }
    _ensureEmbedFrame();
    embedWrap.classList.add("open");
    embedOpen = true;
    if (embedToggle) embedToggle.textContent = "MP RANKING ✕";
  }

  function closeEmbed() {
    if (embedWrap) {
      var frame = embedWrap.querySelector("iframe");
      if (frame) frame.remove();
      embedWrap.classList.remove("open");
    }
    embedOpen = false;
    if (embedToggle) embedToggle.textContent = "MP RANKING";
  }

  function buildEmbedToggle() {
    if (embedToggle) return;
    embedToggle = document.createElement("div");
    embedToggle.id = "__mp_" + EMBED_PREFIX + "_embed_toggle";
    embedToggle.textContent = "MP RANKING";
    embedToggle.title = "Abrir/fechar painel MoviePy na página";
    embedToggle.addEventListener("click", function () {
      if (embedOpen) closeEmbed(); else openEmbed();
    });
    appendToBody(embedToggle);
  }

  _embedStyles();
  buildEmbedToggle();
})();
