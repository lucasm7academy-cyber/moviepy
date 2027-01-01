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

  // Vídeo ativo na página. No YouTube normal há um <video class="video-stream
  // html5-main-video">; nos Shorts existem vários renderers pré-carregados
  // (inclusive o próximo Short) e o primeiro do DOM pode ser um deles. Prefere
  // o renderer ativo/visível/tocando para pegar o tempo certo.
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

  function getVideoTime() {
    var vid = getActiveVideo();
    if (!vid) return null;
    var tm = Number(vid.currentTime);
    return Number.isFinite(tm) ? tm : null;
  }

  function getVideoDuration() {
    var vid = getActiveVideo();
    if (!vid) return null;
    var dur = Number(vid.duration);
    return Number.isFinite(dur) && dur > 0 ? dur : null;
  }

  function capturarVideoInteiro(duracao) {
    var dur = Number(duracao);
    if (!Number.isFinite(dur) || dur <= 0) dur = getVideoDuration();
    if (!Number.isFinite(dur) || dur <= 0) {
      showToast("Não achei a duração deste vídeo");
      return;
    }
    dur = Math.round(dur * 1000) / 1000;
    var curUrl = window.location.href;
    var curTitle = getPageTitle();
    safeSendMessage({
      type: "SHORTCUT_FULL_VIDEO",
      duration: dur,
      url: curUrl,
      title: curTitle
    });
    showToast("Vídeo inteiro: 0.0s – " + dur.toFixed(1) + "s · Enter título");
    showOverlay();
  }

  // Título da página. Nos Shorts o document.title pode chegar como "YouTube"
  // antes do título real; tenta og:title/h1/renderer ativo como fallback.
  function getPageTitle() {
    var t = cleanYTTitle(document.title || "");
    if (t && !/^YouTube$/i.test(t) && t !== "YouTube Shorts") return t;
    var meta = document.querySelector('meta[property="og:title"], meta[name="title"]');
    if (meta && meta.content) {
      var mt = cleanYTTitle(meta.content);
      if (mt && !/^YouTube$/i.test(mt)) return mt;
    }
    var el = document.querySelector(
      "ytd-reel-video-renderer[is-active] h2, ytd-reel-video-renderer[is-active] #video-title, h1.title, h1"
    );
    if (el && el.textContent) {
      var ht = cleanYTTitle(el.textContent);
      if (ht) return ht;
    }
    return t || "";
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

  // Caixinha central de entrada de título: item do ranking (Z/X/Enter), novo
  // ranking/vídeo (N/V) e título geral do projeto (T). Reutiliza o mesmo card.
  var overlayEl = null;
  var overlayInput = null;
  var overlayLabel = null;
  var overlaySaveBtn = null;
  var overlayHint = null;
  var overlayModo = "item";
  var hudUltimoEstado = null;

  // Seletor central de música de fundo (abre no card Música / tecla M).
  var seletorMusicaEl = null;
  var seletorMusicaLista = null;
  var seletorMusicaOpcoes = [];
  var seletorMusicaIdx = 0;
  var seletorMusicaAtual = "none";
  var seletorMusicaAposCriar = false;

  function textoOverlay(modo) {
    if (modo === "new_ranking") {
      return { rotulo: "Título do Novo Ranking:", placeholder: "RANKING", botao: "Criar ranking", dica: "Enter = criar | Esc = cancelar" };
    }
    if (modo === "new_video") {
      return { rotulo: "Título do Novo Vídeo:", placeholder: "Sem título (opcional)", botao: "Criar vídeo", dica: "Enter = criar | Esc = cancelar" };
    }
    if (modo === "project_title") {
      return { rotulo: "Título Geral do Projeto:", placeholder: "Digite o título...", botao: "Salvar", dica: "Enter = salvar | Esc = cancelar" };
    }
    return { rotulo: "Título do Item do Ranking:", placeholder: "Digite o título (ou deixe em branco)...", botao: "Salvar e Avançar", dica: "Enter = salvar | Esc = cancelar" };
  }

  function submitTitle() {
    if (!overlayEl || overlayEl.className !== "show") return;
    var title = overlayInput ? overlayInput.value.trim() : "";
    var modo = overlayModo;
    hideOverlay();

    if (modo === "new_ranking" || modo === "new_video") {
      var tipo = modo === "new_video" ? "montagem" : "ranking";
      // Ranking mantém o preset "RANKING"; vídeo fica sem título por padrão
      // (o título é opcional e o usuário digita se quiser).
      var tituloFinal = title || (tipo === "montagem" ? "" : "RANKING");
      safeSendMessage({ type: "HUD_CREATE_PROJECT", tipo: tipo, titulo: tituloFinal }, function (res) {
        if (res && res.ok) {
          var nomeTipo = tipo === "montagem" ? "Vídeo" : "Ranking";
          showToast((tituloFinal ? nomeTipo + " criado: " + tituloFinal : nomeTipo + " criado") + " · Z início · X fim");
          hudRefresh();
          // Vai direto para o corte (Z/X/Enter). A música é opcional pelo
          // card "Música" / tecla M, que abre o seletor central.
          var v = document.querySelector("video");
          if (v && typeof v.focus === "function") { try { v.focus(); } catch (e) {} }
        } else {
          showToast((res && res.erro) || "Falha ao criar projeto");
          hudRefresh();
        }
      });
      return;
    }

    if (modo === "project_title") {
      if (!title) {
        showToast("Título vazio - nada alterado");
        return;
      }
      safeSendMessage({ type: "HUD_SET_TITLE", titulo: title }, function (res) {
        if (res && res.ok) showToast("Título: " + res.titulo_geral);
        else showToast((res && res.erro) || "Falha ao salvar título");
        hudRefresh();
      });
      return;
    }

    var currentUrl = window.location.href;
    showToast(title ? "Salvando: '" + title + "'..." : "Salvando corte...");
    safeSendMessage({
      type: "SHORTCUT_TITLE_SAVE_NEXT",
      title: title,
      url: currentUrl
    }, function (res) {
      if (res && res.ok) {
        showToast(
          (title ? "Salvo: '" + title + "'" : "Salvo (sem título)") +
          (res.posicao ? " (#" + res.posicao + ")" : "")
        );
      } else {
        showToast((res && res.erro) || "Falha ao salvar corte");
      }
      hudRefresh();
    });
  }

  function createOverlay() {
    var existing = document.getElementById("__mp_rank_title_overlay");
    if (existing) {
      overlayEl = existing;
      overlayInput = document.getElementById("__mp_rank_title_input");
      overlayLabel = document.getElementById("__mp_rank_title_label");
      overlaySaveBtn = document.getElementById("__mp_rank_title_btn_save");
      overlayHint = document.getElementById("__mp_rank_title_hint");
      return;
    }

    overlayEl = document.createElement("div");
    overlayEl.id = "__mp_rank_title_overlay";
    overlayEl.innerHTML =
      '<div class="__mp_title_box">' +
      '<span id="__mp_rank_title_label" class="__mp_title_label" style="font-weight:bold;color:#FFD400;font-size:14px;display:block;">Título do Item do Ranking:</span>' +
      '<input type="text" id="__mp_rank_title_input" placeholder="Digite o título (ou deixe em branco)..." autocomplete="off" />' +
      '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:6px;font-size:11px;color:#999;">' +
      '<span id="__mp_rank_title_hint">Enter = salvar | Esc = cancelar</span>' +
      '<button id="__mp_rank_title_btn_save" type="button" style="background:#FFD400;color:#000;border:none;padding:6px 16px;border-radius:6px;font-weight:bold;cursor:pointer;">Salvar e Avançar</button>' +
      '</div>' +
      '</div>';
    appendToBody(overlayEl);
    overlayInput = document.getElementById("__mp_rank_title_input");
    overlayLabel = document.getElementById("__mp_rank_title_label");
    overlaySaveBtn = document.getElementById("__mp_rank_title_btn_save");
    overlayHint = document.getElementById("__mp_rank_title_hint");

    if (overlaySaveBtn) {
      overlaySaveBtn.addEventListener("click", function (e) {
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

  function abrirOverlay(modo) {
    overlayModo = modo || "item";
    createOverlay();
    var cfg = textoOverlay(overlayModo);
    if (overlayLabel) overlayLabel.textContent = cfg.rotulo;
    if (overlaySaveBtn) overlaySaveBtn.textContent = cfg.botao;
    if (overlayHint) overlayHint.textContent = cfg.dica;
    if (overlayInput) {
      overlayInput.placeholder = cfg.placeholder;
      if (overlayModo === "item") {
        overlayInput.value = pickRandomWord();
      } else if (overlayModo === "project_title") {
        var atual = (hudUltimoEstado && hudUltimoEstado.ok && hudUltimoEstado.project && hudUltimoEstado.project.titulo_geral) || "";
        overlayInput.value = atual;
      } else {
        overlayInput.value = "";
      }
    }
    overlayEl.className = "show";
    if (overlayInput) {
      overlayInput.focus();
      overlayInput.select();
    }
    setTimeout(function () {
      if (overlayEl && overlayEl.className === "show" && overlayInput) {
        overlayInput.focus();
        overlayInput.select();
      }
    }, 50);
  }

  // Pergunta ao painel DESTA extensão se ele está aberto. O service worker
  // responde que sim para os atalhos funcionarem mesmo com o side panel fechado
  // (quem salva é o próprio worker); se ninguém responder, não há extensão ativa.
  // Executa Z ou X como se a tecla tivesse sido pressionada na página
  // (usado pelo painel embutido e pelo side panel standalone).
  function executarTeclaPagina(key) {
    key = String(key || "").toLowerCase();
    if (key === "n") { showOverlay("new_ranking"); return; }
    if (key === "v") { showOverlay("new_video"); return; }
    if (key === "t") { showOverlay("project_title"); return; }
    if (key === "c") { hudExecutarAtalho("color"); return; }
    if (key === "e") { hudExecutarAtalho("scheme"); return; }
    if (key === "m") { hudExecutarAtalho("music"); return; }
    if (key === "i") { hudExecutarAtalho("add_item"); return; }
    if (key === "g") { hudExecutarAtalho("generate"); return; }
    if (key === "a") { hudExecutarAtalho("overlay"); return; }
    if (key === "o") { hudExecutarAtalho("music_mode"); return; }
    if (key === "b") { hudExecutarAtalho("marca"); return; }
    if (key === "ç") { toggleEmbed(); return; }
    if (key === "\\" || key === "|") { capturarVideoInteiro(); return; }
    var tm = getVideoTime();
    var curUrl = window.location.href;
    var curTitle = getPageTitle();
    if (key === "z") {
      if (tm !== null) {
        safeSendMessage({ type: "SHORTCUT_TRIM_START", time: tm, url: curUrl, title: curTitle });
        showToast("Início capturado: " + tm.toFixed(1) + "s");
      } else {
        showToast("Vídeo não encontrado");
      }
    } else if (key === "x") {
      if (tm !== null) {
        safeSendMessage({ type: "SHORTCUT_TRIM_END", time: tm, url: curUrl, title: curTitle });
        showToast("Fim capturado: " + tm.toFixed(1) + "s");
      } else {
        showToast("Vídeo não encontrado");
      }
      showOverlay();
    }
  }

  function painelAberto(cb) {
    try {
      if (!(typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.id)) {
        return cb(false);
      }
      chrome.runtime.sendMessage({ type: "PANEL_PING" }, function (res) {
        var semResposta = chrome.runtime.lastError;
        cb(!semResposta && !!res && res.painel === true);
      });
    } catch (e) {
      cb(false);
    }
  }

  function showOverlay(modo) {
    modo = modo || "item";
    if (modo === "item") {
      painelAberto(function (aberto) {
        if (!aberto) return;
        abrirOverlay(modo);
      });
      return;
    }
    abrirOverlay(modo);
  }

  function hideOverlay() {
    if (overlayEl) overlayEl.className = "";
    var video = getActiveVideo();
    if (video && typeof video.focus === "function") video.focus();
  }

  // ── Seletor central de música de fundo ────────────────────────────────────
  function seletorMusicaVisivel() {
    return !!(seletorMusicaEl && seletorMusicaEl.classList.contains("show"));
  }

  function criarSeletorMusica() {
    var existing = document.getElementById("__mp_rank_music_overlay");
    if (existing) {
      seletorMusicaEl = existing;
      seletorMusicaLista = document.getElementById("__mp_rank_music_list");
      return;
    }
    seletorMusicaEl = document.createElement("div");
    seletorMusicaEl.id = "__mp_rank_music_overlay";
    seletorMusicaEl.innerHTML =
      '<div class="mp-music-box">' +
      '<span class="mp-music-title">Música de fundo</span>' +
      '<div class="mp-music-list" id="__mp_rank_music_list" role="listbox"></div>' +
      '<div class="mp-music-foot">' +
      '<span id="__mp_rank_music_hint">↑/↓ navegar · Enter escolher · Esc pular</span>' +
      '<button type="button" id="__mp_rank_music_skip">Pular (Esc)</button>' +
      '</div>' +
      '</div>';
    appendToBody(seletorMusicaEl);
    seletorMusicaLista = document.getElementById("__mp_rank_music_list");

    var skipFs = document.getElementById("__mp_rank_music_skip");
    if (skipFs) {
      skipFs.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        pularSeletorMusica();
      });
    }
    seletorMusicaEl.addEventListener("click", function (e) {
      if (e.target === seletorMusicaEl) pularSeletorMusica();
    });
  }

  function marcarOpcaoMusica(idx) {
    if (!seletorMusicaLista) return;
    var opts = seletorMusicaLista.querySelectorAll(".mp-music-opt");
    if (!opts.length) return;
    idx = ((idx % opts.length) + opts.length) % opts.length;
    seletorMusicaIdx = idx;
    for (var i = 0; i < opts.length; i++) {
      if (i === idx) opts[i].classList.add("sel");
      else opts[i].classList.remove("sel");
    }
    if (typeof opts[idx].scrollIntoView === "function") {
      opts[idx].scrollIntoView({ block: "nearest" });
    }
  }

  function renderSeletorMusica(musicas, atual, vazioMsg) {
    if (!seletorMusicaLista) return;
    seletorMusicaAtual = atual || "none";
    seletorMusicaOpcoes = [{ file: "none", label: "Sem música" }].concat(
      (musicas || []).filter(function (m) { return m && m.file; }).map(function (m) {
        return { file: m.file, label: m.label || m.file };
      })
    );
    seletorMusicaLista.innerHTML = "";
    var idxAtual = 0;
    seletorMusicaOpcoes.forEach(function (op, idx) {
      if (op.file === seletorMusicaAtual) idxAtual = idx;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mp-music-opt";
      b.tabIndex = -1;
      b.setAttribute("role", "option");
      var lbl = document.createElement("span");
      lbl.className = "mp-music-opt-label";
      lbl.textContent = op.label;
      b.appendChild(lbl);
      if (op.file === seletorMusicaAtual) {
        var tag = document.createElement("span");
        tag.className = "mp-music-atual";
        tag.textContent = "atual";
        b.appendChild(tag);
      }
      b.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        escolherMusica(idx);
      });
      b.addEventListener("mouseenter", function () { marcarOpcaoMusica(idx); });
      seletorMusicaLista.appendChild(b);
    });
    if ((musicas || []).length === 0) {
      var vazio = document.createElement("div");
      vazio.className = "mp-music-empty";
      vazio.textContent = vazioMsg || "Nenhuma trilha encontrada na pasta music/.";
      seletorMusicaLista.appendChild(vazio);
    }
    marcarOpcaoMusica(idxAtual);
  }

  function fecharSeletorMusica() {
    if (seletorMusicaEl) seletorMusicaEl.classList.remove("show");
    var video = getActiveVideo();
    if (video && typeof video.focus === "function") video.focus();
  }

  function pularSeletorMusica() {
    var aposCriar = seletorMusicaAposCriar;
    seletorMusicaAposCriar = false;
    fecharSeletorMusica();
    if (aposCriar) showToast("Pronto: Z início · X fim · Enter título");
  }

  function escolherMusica(idx) {
    var op = seletorMusicaOpcoes[idx];
    if (!op) return;
    var aposCriar = seletorMusicaAposCriar;
    seletorMusicaAposCriar = false;
    fecharSeletorMusica();
    safeSendMessage({ type: "HUD_SET_MUSIC", file: op.file }, function (res) {
      if (res && res.ok) {
        if (aposCriar) showToast("Pronto: Z início · X fim · Enter título");
        else showToast("Música: " + (res.label || op.label));
      } else {
        showToast((res && res.erro) || "Falha ao salvar música");
      }
      hudRefresh();
    });
  }

  function abrirSeletorMusica(opcoes) {
    opcoes = opcoes || {};
    seletorMusicaAposCriar = !!opcoes.aposCriar;
    safeSendMessage({ type: "HUD_MUSIC_LIST" }, function (res) {
      if (!res || !res.ok) {
        seletorMusicaAposCriar = false;
        showToast((res && res.erro) || "Crie um projeto primeiro (N ou V)");
        return;
      }
      criarSeletorMusica();
      var vazioMsg = res.marca_sem_musicas ? "Nenhuma música vinculada a esta marca." : "";
      renderSeletorMusica(res.musicas || [], res.trilha_fundo || "none", vazioMsg);
      seletorMusicaEl.classList.add("show");
    });
  }

  // Intercepta as teclas da caixinha de título e do seletor de música.
  window.addEventListener("keydown", function (e) {
    if (seletorMusicaVisivel()) {
      var k = e.key;
      if (k === "ArrowDown" || k === "Down" || e.keyCode === 40) {
        e.preventDefault();
        e.stopPropagation();
        marcarOpcaoMusica(seletorMusicaIdx + 1);
      } else if (k === "ArrowUp" || k === "Up" || e.keyCode === 38) {
        e.preventDefault();
        e.stopPropagation();
        marcarOpcaoMusica(seletorMusicaIdx - 1);
      } else if (k === "Enter" || e.keyCode === 13) {
        e.preventDefault();
        e.stopPropagation();
        escolherMusica(seletorMusicaIdx);
      } else if (k === "Escape" || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        pularSeletorMusica();
      } else if (k && k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Enquanto o seletor está aberto, letras não disparam atalhos do YouTube.
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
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

  // Comunicação entre inline.js e content.js (e atalhos Z/X do painel embutido).
  window.addEventListener("message", function (event) {
    if (event.source !== window) {
      var emb = event.data;
      if (!emb || emb.source !== "MOVIEPY_EMBED" || emb.type !== "PAGE_KEY") return;
      if (emb.key) executarTeclaPagina(emb.key);
      return;
    }
    var data = event.data;
    if (!data || data.source !== "MOVIEPY_RANK") return;

    var currentUrl = window.location.href;
    var currentTitle = getPageTitle();

    if (data.type === "TRIM_START") {
      safeSendMessage({
        type: "SHORTCUT_TRIM_START",
        time: data.time,
        url: currentUrl,
        title: currentTitle
      });
      showToast("Início capturado: " + data.time.toFixed(1) + "s");
    } else if (data.type === "TRIM_END") {
      safeSendMessage({
        type: "SHORTCUT_TRIM_END",
        time: data.time,
        url: currentUrl,
        title: currentTitle
      });
      showToast("Fim capturado: " + data.time.toFixed(1) + "s");
    } else if (data.type === "FULL_VIDEO") {
      capturarVideoInteiro(data.duration);
    } else if (data.type === "SHOW_OVERLAY") {
      showOverlay();
    } else if (data.type === "CYCLE_COLOR") {
      safeSendMessage({ type: "SHORTCUT_CYCLE_COLOR" }, function (res) {
        if (res && res.ok) {
          showToast("Cor do título: " + res.cor_titulo);
        } else if (res) {
          showToast(res.erro || "Selecione um projeto na extensão");
        }
        hudRefresh();
      });
    } else if (data.type === "NEW_PROJECT_OVERLAY") {
      showOverlay(data.tipo === "montagem" ? "new_video" : "new_ranking");
    } else if (data.type === "EDIT_TITLE_OVERLAY") {
      showOverlay("project_title");
    } else if (data.type === "TOGGLE_EMBED") {
      toggleEmbed();
    } else if (data.type === "HUD_SHORTCUT") {
      hudExecutarAtalho(data.action);
    } else if (data.type === "YOUTUBE_NAVIGATED") {
      safeSendMessage({
        type: "YOUTUBE_NAVIGATED",
        url: data.url || currentUrl,
        title: currentTitle || cleanYTTitle(data.title)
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
  var previewWrap = null;

  function _embedStyles() {
    var s = document.createElement("style");
    s.id = "__mp_" + EMBED_PREFIX + "_embed_style";
    s.textContent =
      "#__mp_" + EMBED_PREFIX + "_embed_toggle{" +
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
      // Preview flutuante do OUTRO lado da tela (esquerda), só o 9:16, sem
      // controles; vive junto com o painel embutido (abre/fecha no Ç).
      "#__mp_" + EMBED_PREFIX + "_preview{position:fixed;left:12px;top:50%;" +
      "transform:translateY(-50%);height:min(70vh,760px);width:auto;aspect-ratio:9/16;" +
      "max-width:calc(100vw - 24px);z-index:9999997;display:none;pointer-events:none;" +
      "border-radius:12px;overflow:hidden;border:1px solid #333;background:#040408;" +
      "box-shadow:0 10px 34px rgba(0,0,0,.6);}" +
      "#__mp_" + EMBED_PREFIX + "_preview.open{display:block;}" +
      "#__mp_" + EMBED_PREFIX + "_preview iframe{width:100%;height:100%;border:none;display:block;background:#040408;}" +
      "@media(max-width:700px){#__mp_" + EMBED_PREFIX + "_embed{top:auto;left:0;right:0;bottom:0;" +
      "height:70vh;width:100vw;border-left:none;border-top:1px solid #333;box-shadow:0 -8px 30px rgba(0,0,0,.5);}" +
      "#__mp_" + EMBED_PREFIX + "_preview{height:min(42vh,420px);left:8px;}}";
    document.head.appendChild(s);
  }

  function _ensureEmbedFrame() {
    var frame = embedWrap.querySelector("iframe");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.id = "__mp_" + EMBED_PREFIX + "_embed_frame";
      // ?embed=1: o painel embutido não desenha o preview dentro dele (o
      // preview fica no iframe flutuante do outro lado da tela, ?preview=1).
      frame.src = chrome.runtime.getURL("sidepanel/sidepanel.html?embed=1");
      frame.setAttribute("allow", "clipboard-write");
      frame.addEventListener("load", function () { frame.dataset.loaded = "1"; });
      embedWrap.appendChild(frame);
    }
  }

  function openEmbedPreview() {
    if (!previewWrap) {
      previewWrap = document.createElement("div");
      previewWrap.id = "__mp_" + EMBED_PREFIX + "_preview";
      appendToBody(previewWrap);
    }
    if (!previewWrap.querySelector("iframe")) {
      var pf = document.createElement("iframe");
      pf.id = "__mp_" + EMBED_PREFIX + "_preview_frame";
      pf.src = chrome.runtime.getURL("sidepanel/sidepanel.html?preview=1");
      pf.setAttribute("allow", "clipboard-write");
      pf.setAttribute("tabindex", "-1");
      pf.setAttribute("aria-hidden", "true");
      previewWrap.appendChild(pf);
    }
    previewWrap.classList.add("open");
  }

  function closeEmbedPreview() {
    if (previewWrap) {
      var pf = previewWrap.querySelector("iframe");
      if (pf) pf.remove();
      previewWrap.classList.remove("open");
    }
  }

  function openEmbed() {
    if (!embedWrap) {
      embedWrap = document.createElement("div");
      embedWrap.id = "__mp_" + EMBED_PREFIX + "_embed";
      var closeBtn = document.createElement("button");
      closeBtn.id = "__mp_" + EMBED_PREFIX + "_embed_close";
      closeBtn.textContent = "×";
      closeBtn.title = "Fechar painel";
      closeBtn.addEventListener("click", closeEmbed);
      embedWrap.appendChild(closeBtn);
      appendToBody(embedWrap);
    }
    _ensureEmbedFrame();
    embedWrap.classList.add("open");
    embedOpen = true;
    openEmbedPreview();
    hudAjustarDeslocamento();
  }

  function toggleEmbed() {
    if (embedOpen) closeEmbed(); else openEmbed();
  }

  function closeEmbed() {
    if (embedWrap) {
      var frame = embedWrap.querySelector("iframe");
      if (frame) frame.remove();
      embedWrap.classList.remove("open");
    }
    closeEmbedPreview();
    embedOpen = false;
    hudAjustarDeslocamento();
  }

  // Envia uma mensagem para o sidepanel carregado no iframe (espera o load).
  function enviarParaEmbed(msg, tentativas) {
    var frame = embedWrap && embedWrap.querySelector("iframe");
    if (!frame || !frame.contentWindow) return;
    var t = tentativas || 0;
    if (!frame.dataset.loaded && t < 50) {
      setTimeout(function () { enviarParaEmbed(msg, t + 1); }, 120);
      return;
    }
    try {
      var payload = { source: "MOVIEPY_PARENT", type: msg.type };
      if (msg.posicao !== undefined) payload.posicao = msg.posicao;
      frame.contentWindow.postMessage(payload, "*");
    } catch (e) { /* ignore */ }
  }

  _embedStyles();

  // ── HUD de cards na página (canto inferior direito, estilo do MP) ──────────
  // Pilha de cards fixos na borda direita: itens do projeto, + Item, Novo
  // Ranking, Novo Vídeo, Música, Gerar Vídeo e MP (abre/fecha o painel
  // embutido). Cor e Esquema ficam só nos atalhos C/E (e no painel). Tudo
  // salva direto no backend pelo service worker.
  var HUD_ID = "__mp_rank_hud";
  var hudEl = null;
  var hudItensEl = null;
  var hudRefs = {};

  function hudBotao(id, classes, texto) {
    var b = document.createElement("button");
    b.type = "button";
    if (id) b.id = id;
    b.className = classes;
    if (typeof texto === "string") b.textContent = texto;
    b.addEventListener("click", function (e) { e.preventDefault(); e.stopPropagation(); });
    return b;
  }

  function hudCardEstado(idBase, rotulo) {
    var b = hudBotao(idBase, "mp-hud-card mp-hud-state");
    var lbl = document.createElement("span");
    lbl.className = "mp-hud-lbl";
    lbl.textContent = rotulo;
    var val = document.createElement("span");
    val.className = "mp-hud-val";
    val.id = idBase + "_val";
    val.textContent = "-";
    b.appendChild(lbl);
    b.appendChild(val);
    return b;
  }

  function hudAjustarDeslocamento() {
    if (!hudEl) return;
    if (embedOpen) hudEl.classList.add("shift"); else hudEl.classList.remove("shift");
  }

  function hudResumir(texto, maxPalavras, maxChars) {
    var s = String(texto || "").replace(/\s+/g, " ").trim();
    if (!s) return "-";
    var partes = s.split(" ");
    var curto = partes.slice(0, maxPalavras).join(" ");
    if (curto.length > maxChars) curto = curto.slice(0, maxChars - 1).trim() + "…";
    else if (partes.length > maxPalavras) curto += "…";
    return curto;
  }

  function hudRenderItens(itens) {
    if (!hudItensEl) return;
    var lista = itens || [];
    var sig = lista.map(function (i) { return i.posicao + ":" + (i.titulo_item || ""); }).join("|");
    if (hudItensEl.dataset.sig === sig) return;
    hudItensEl.dataset.sig = sig;
    hudItensEl.innerHTML = "";
    lista.forEach(function (it) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mp-hud-card mp-hud-item";
      b.title = "Editar " + (it.titulo_item || "item #" + it.posicao);
      var num = document.createElement("span");
      num.className = "mp-hud-num";
      num.textContent = "#" + it.posicao;
      var t = document.createElement("span");
      t.className = "mp-hud-item-title";
      t.textContent = it.titulo_item || "(sem título)";
      b.appendChild(num);
      b.appendChild(t);
      b.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openEmbed();
        enviarParaEmbed({ type: "MP_EDIT_ITEM", posicao: it.posicao });
      });
      hudItensEl.appendChild(b);
    });
  }

  function hudRender(state) {
    hudUltimoEstado = state || null;
    var p = state && state.ok ? state.project : null;
    if (hudRefs.music) {
      if (p) {
        var lbl = p.trilha_label || "Sem música";
        var semMusica = !p.trilha_fundo || p.trilha_fundo === "none";
        var modoTxt = semMusica ? "sem" : (p.trilha_modo === "100_musica" ? "100%" : "baixa");
        hudRefs.music.textContent = semMusica ? "Sem música" : (hudResumir(lbl, 3, 22) + " · " + modoTxt);
        hudRefs.music.title = "Música: " + lbl + " · modo " + modoTxt + " (M escolher · O alternar modo)";
      } else {
        hudRefs.music.textContent = "-";
        hudRefs.music.title = "Escolher a música de fundo";
      }
    }
    if (hudRefs.marca) {
      var mn = state && state.marcaNova ? state.marcaNova : null;
      if (mn && mn.id) {
        hudRefs.marca.textContent = mn.ativo ? mn.nome : (mn.nome + " (inativa)");
        hudRefs.marca.classList.toggle("mp-hud-warn", !mn.ativo);
      } else {
        hudRefs.marca.textContent = "Sem marca";
        hudRefs.marca.classList.remove("mp-hud-warn");
      }
      hudRefs.marca.title = "Marca dos NOVOS projetos (B alterna). Não altera o projeto atual.";
    }
    if (hudRefs.hint) {
      hudRefs.hint.style.display = p ? "" : "none";
    }
    hudRenderItens(p ? p.itens : []);
  }

  function hudRefresh() {
    safeSendMessage({ type: "HUD_STATE" }, function (res) {
      if (res) hudRender(res);
    });
  }

  function hudChamar(msg, onOk) {
    safeSendMessage(msg, function (res) {
      if (res && res.ok) {
        if (typeof onOk === "function") onOk(res);
      } else {
        showToast((res && res.erro) || "Selecione um projeto na extensão");
      }
      hudRefresh();
    });
  }

  function hudExecutarAtalho(acao) {
    if (acao === "color") {
      hudChamar({ type: "SHORTCUT_CYCLE_COLOR" }, function (res) { showToast("Cor do título: " + res.cor_titulo); });
    } else if (acao === "scheme") {
      hudChamar({ type: "HUD_CYCLE_SCHEME" }, function (res) { showToast("Esquema: " + res.label); });
    } else if (acao === "music") {
      abrirSeletorMusica();
    } else if (acao === "overlay") {
      hudChamar({ type: "HUD_CYCLE_OVERLAY" }, function (res) { showToast("Overlay: " + res.label); });
    } else if (acao === "marca") {
      hudChamar({ type: "HUD_CYCLE_MARCA" }, function (res) {
        showToast("Novos projetos: " + (res.label || "Sem marca"));
      });
    } else if (acao === "music_mode") {
      hudChamar({ type: "HUD_CYCLE_MUSIC_MODE" }, function (res) {
        var txt = (res.trilha_fundo === "none" || res.trilha_fundo === "Sem musica")
          ? "Sem música"
          : "Música: " + hudResumir(res.label, 3, 20) + " · " + res.modo_label;
        showToast(txt);
      });
    } else if (acao === "add_item") {
      hudAdicionarItem();
    } else if (acao === "generate") {
      hudGerarVideo();
    }
  }

  function hudGerarVideo() {
    hudChamar({ type: "HUD_QUEUE" }, function () {
      showToast("Na fila! N novo ranking · V novo vídeo");
    });
  }

  function hudTecla(b, tecla) {
    var k = document.createElement("span");
    k.className = "mp-hud-key";
    k.textContent = tecla;
    b.appendChild(k);
  }

  function hudCriarProjeto(tipo) {
    // Abre a mesma caixinha central de título usada pelas teclas N/V; o projeto
    // só é criado no Enter, com o título digitado.
    showOverlay(tipo === "montagem" ? "new_video" : "new_ranking");
  }

  function hudAdicionarItem() {
    hudChamar({ type: "HUD_ADD_ITEM" }, function (res) {
      // So cria a posicao vazia; no abrir o painel embutido (o Chefe quer
      // continuar na pagina do YouTube e cortar com Z/X/Enter direto).
      showToast("Posição #" + res.posicao + " criada · Z início · X fim");
    });
  }

  function construirHud() {
    var box = document.createElement("div");
    box.id = HUD_ID;

    var itens = document.createElement("div");
    itens.id = HUD_ID + "_items";
    box.appendChild(itens);
    hudItensEl = itens;

    var btnItem = hudBotao(HUD_ID + "_add_item", "mp-hud-card mp-hud-action", "+ Item");
    btnItem.title = "Adiciona uma nova posição ao projeto ativo (atalho: I)";
    btnItem.addEventListener("click", hudAdicionarItem);
    hudTecla(btnItem, "I");
    box.appendChild(btnItem);

    var btnRank = hudBotao(HUD_ID + "_new_ranking", "mp-hud-card mp-hud-action", "Novo Ranking");
    btnRank.title = "Cria um ranking novo e abre o título (atalho: N)";
    btnRank.addEventListener("click", function () { hudCriarProjeto("ranking"); });
    hudTecla(btnRank, "N");
    box.appendChild(btnRank);

    var btnVideo = hudBotao(HUD_ID + "_new_video", "mp-hud-card mp-hud-action", "Novo Vídeo");
    btnVideo.title = "Cria um vídeo (montagem) novo e abre o título (atalho: V)";
    btnVideo.addEventListener("click", function () { hudCriarProjeto("montagem"); });
    hudTecla(btnVideo, "V");
    box.appendChild(btnVideo);

    var btnMarca = hudCardEstado(HUD_ID + "_marca", "Marca");
    btnMarca.title = "Marca para os NOVOS projetos (atalho: B). Não altera o projeto atual.";
    btnMarca.addEventListener("click", function () { hudExecutarAtalho("marca"); });
    hudTecla(btnMarca, "B");
    box.appendChild(btnMarca);

    var btnMusica = hudCardEstado(HUD_ID + "_music", "Música");
    btnMusica.title = "M escolher música · O alternar modo (100% / baixa / sem)";
    btnMusica.addEventListener("click", function () { abrirSeletorMusica(); });
    hudTecla(btnMusica, "M");
    hudTecla(btnMusica, "O");
    box.appendChild(btnMusica);

    var btnGerar = hudBotao(HUD_ID + "_generate", "mp-hud-card mp-hud-action", "Gerar Vídeo");
    btnGerar.title = "Enfileirar o projeto ativo para gerar o vídeo (atalho: G)";
    btnGerar.addEventListener("click", hudGerarVideo);
    hudTecla(btnGerar, "G");
    box.appendChild(btnGerar);

    var hint = document.createElement("div");
    hint.id = HUD_ID + "_hint";
    hint.className = "mp-hud-hint";
    hint.textContent = "Z início · X fim · \\ vídeo inteiro · Enter título · A overlay · O modo · B marca · Ç painel";
    hint.style.display = "none";
    box.appendChild(hint);

    var mp = hudBotao("__mp_" + EMBED_PREFIX + "_embed_toggle", "", "MP");
    mp.title = "Abrir/fechar painel MoviePy na página (atalho: Ç)\nAtalhos: N novo ranking · V novo vídeo · T título · C cor · E esquema · M música · O modo da música · A overlay · B marca · I + item · G gerar · Z/X/Enter corte · \\ vídeo inteiro";
    mp.addEventListener("click", function () { toggleEmbed(); });
    box.appendChild(mp);
    embedToggle = mp;

    hudRefs = {
      root: box,
      music: btnMusica.querySelector(".mp-hud-val"),
      marca: btnMarca.querySelector(".mp-hud-val"),
      hint: hint
    };
    appendToBody(box);
    hudEl = box;
    hudAjustarDeslocamento();
  }

  function garantirHud() {
    var existente = document.getElementById(HUD_ID);
    if (existente) {
      hudEl = existente;
      return;
    }
    // YouTube pode limpar o body em navegações: recria HUD e painel embutido.
    hudEl = null;
    hudItensEl = null;
    embedWrap = null;
    embedToggle = null;
    previewWrap = null;
    embedOpen = false;
    construirHud();
    hudRefresh();
  }

  garantirHud();
  hudRefresh();
  setInterval(garantirHud, 3000);
  setInterval(function () {
    if (!document.hidden) hudRefresh();
  }, 5000);
  window.addEventListener("focus", function () { hudRefresh(); });
  window.addEventListener("yt-navigate-finish", function () {
    setTimeout(function () { garantirHud(); hudRefresh(); }, 200);
  });
  try {
    if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
        if (!message) return;
        if (message.type === "PAGE_KEY_FROM_PANEL") {
          if (message.key) executarTeclaPagina(message.key);
          try { sendResponse({ ok: true }); } catch (e) { /* ignore */ }
          return;
        }
        if (message.type === "HUD_REFRESH" ||
            message.type === "COMPANION_ITEM_ADDED" ||
            message.type === "COMPANION_COLOR_CHANGED" ||
            message.type === "COMPANION_FIELD_CHANGED") {
          hudRefresh();
        }
      });
    }
  } catch (e) { /* ignore */ }
})();
