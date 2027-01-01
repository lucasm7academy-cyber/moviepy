/**
 * MoviePy Ranking Companion — Sidepanel Logic
 */

// ── Configuration State ──
let API_URL = "http://localhost:8090";
let activeRankingId = "";
let activeRankingData = null;
let createProjectType = "ranking"; // último tipo escolhido no painel de criação: "ranking" | "montagem"
let currentTabVideoUrl = "";
let currentTabVideoTitle = "";
let activePositionEditing = 1; // Default position being edited
let pendingParentAction = null; // ação pedida pelo HUD da página (MP_EDIT_ITEM / MP_FOCUS_TITLE)
let tituloSaveTimer = null; // autosave do Título Geral (debounce enquanto digita)
const alturaSaveTimers = { title_y: null, itens_y: null }; // debounce por campo
// true = o proximo Z/X/Enter cria uma posicao NOVA (fluxo sequencial). O painel
// so espelha o tempo no preview; quem grava e o service worker. false = usuario
// clicou num card/+ posicao e esta editando explicitamente aquele item.
let planejandoNovo = true;

// Modo somente-preview: `sidepanel.html?preview=1` carregado no iframe flutuante
// que o content script abre do outro lado da página do YouTube quando o painel
// embutido está aberto (atalho Ç). Mostra só o preview 9:16, sem controles.
const MODO_PREVIEW = (() => {
  try { return new URLSearchParams(location.search).has("preview"); } catch (e) { return false; }
})();
if (MODO_PREVIEW) document.documentElement.classList.add("mpp-preview-only");
// `?embed=1`: iframe do painel embutido na página do YouTube. O preview 9:16
// não é desenhado dentro dele (fica no iframe flutuante do outro lado da tela).
const MODO_EMBED = (() => {
  try { return new URLSearchParams(location.search).has("embed"); } catch (e) { return false; }
})();
if (MODO_EMBED) document.documentElement.classList.add("mpp-embed");

function escapeHtml(v) {
  return String(v == null ? "" : v).replace(/[&<>"\']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

// Posicao escolhida explicitamente no painel (card, editar do HUD, + posicao).
// O service worker consulta isto no Enter para atualizar a posicao existente
// em vez de criar outra (sem duplicar nem deixar buraco).
function registrarEdicaoManual(posicao) {
  try {
    if (activeRankingId && posicao) chrome.storage.local.set({ panelEditing: { rid: activeRankingId, pos: Number(posicao) } });
    else chrome.storage.local.remove("panelEditing");
  } catch (e) { /* ignore */ }
}
let draggedCard = null; // Track currently dragged position card
let availableMusicList = [];
// Marca para NOVOS projetos (local da extensão). "" = Sem marca (legado).
// Nunca é aplicada retroativamente ao projeto já selecionado.
const MARCA_SELECAO_KEY = "selectedMarcaId";
let marcasLista = []; // GET /api/marcas (inclui inativas)
let marcasCarregadas = false; // true = GET /api/marcas respondeu com sucesso
let marcaSelecionadaId = "";
let overlaysCatalogo = []; // GET /api/overlays filtrado (exists !== false)

// ── Constants for UI Preview ──
// Presets de projeto novo — espelham RANKING_COR_TITULO_DEFAULT e
// RANKING_TRILHA_MODO_DEFAULT no backend. Sao so o ponto de partida:
// os dois seguem editaveis no painel depois de criado.
const COR_TITULO_PRESET = "Amarelo";
// Modo da trilha não é mais editável no painel: projetos novos nascem em
// 100_musica (música nossa em 100%, áudio original mudo); O alterna no HUD.
const TRILHA_MODO_PRESET = "100_musica";

const CORES_HEX = {
  Branco: '#FFFFFF', Amarelo: '#FFD400', Preto: '#000000',
  Vermelho: '#FF3B30', Verde: '#27E36B', Azul: '#3B82F6', Rosa: '#FF2D95',
};

// ── DOM Elements ──
const connDot = document.getElementById("connDot");
const connMsg = document.getElementById("connMsg");
const heroStatus = document.getElementById("heroStatus");
const marcaNovaSelect = document.getElementById("marcaNovaSelect");

const rankingSelect = document.getElementById("rankingSelect");
const rankingStatusBadge = document.getElementById("rankingStatusBadge");
const btnNewRanking = document.getElementById("btnNewRanking");
const btnNewVideo = document.getElementById("btnNewVideo");
const rankingSelectLabel = document.getElementById("rankingSelectLabel");
const globalTitleLabel = document.getElementById("globalTitleLabel");
const rankingColorSchemeField = document.getElementById("rankingColorSchemeField");
const itemTitleLabel = document.getElementById("itemTitleLabel");
const rankingItemsTitle = document.getElementById("rankingItemsTitle");

const selectedRankingConfig = document.getElementById("selectedRankingConfig");
const globalTitleInput = document.getElementById("globalTitleInput");
const globalColorSelect = document.getElementById("globalColorSelect");
const globalOverlaySelect = document.getElementById("globalOverlaySelect");
const btnDeleteRanking = document.getElementById("btnDeleteRanking");
const rankingColorSchemeSelect = document.getElementById("rankingColorSchemeSelect");
const rankingLayoutModoSelect = document.getElementById("rankingLayoutModoSelect");
const globalTrilhaFundoSelect = document.getElementById("globalTrilhaFundoSelect");
const globalTitleYInput = document.getElementById("globalTitleYInput");
const globalTitleYVal = document.getElementById("globalTitleYVal");
const globalItensYInput = document.getElementById("globalItensYInput");
const globalItensYVal = document.getElementById("globalItensYVal");
const globalItensYField = document.getElementById("globalItensYField");

const itemTitleInput = document.getElementById("itemTitleInput");
const itemUrlInput = document.getElementById("itemUrlInput");

// Double Range Slider
const trimInicioSlider = document.getElementById("trimInicioSlider");
const trimFimSlider = document.getElementById("trimFimSlider");
const trimTrackFill = document.getElementById("trimTrackFill");
const trimValDisplay = document.getElementById("trimValDisplay");
const btnSyncTrimInicio = document.getElementById("btnSyncTrimInicio");
const btnSyncTrimFim = document.getElementById("btnSyncTrimFim");
const videoYInput = document.getElementById("videoYInput");
const videoYVal = document.getElementById("videoYVal");

// Duração real conhecida do vídeo atualmente carregado no editor.
// `duracaoAtualUrl` amarra o valor ao link do item: respostas atrasadas de
// duração de outro vídeo/item são descartadas em vez de mexer no slider.
let editorDuracaoReal = null;
let editorDuracaoUrl = "";
let loadedRankingId = "";

// Item Editor Section
const itemEditorSection = document.getElementById("itemEditorSection");
const btnCancelEdit = document.getElementById("btnCancelEdit");
const itemEditorTitle = document.getElementById("itemEditorTitle");

const noRankingSelectedMsg = document.getElementById("noRankingSelectedMsg");
const rankingItemsList = document.getElementById("rankingItemsList");
const btnAddPosition = document.getElementById("btnAddPosition");

const rankingActionsSection = document.getElementById("rankingActionsSection");
const btnProcessRanking = document.getElementById("btnProcessRanking");

// Live 9:16 Preview Box
const livePreviewArea = document.getElementById("livePreviewArea");
const livePreviewContainer = document.getElementById("livePreviewContainer");
const livePreviewFallback = document.getElementById("livePreviewFallback");
const livePreviewBlurBg = document.getElementById("livePreviewBlurBg");
const livePreviewFrame = document.getElementById("livePreviewFrame");
const livePreviewOverlay = document.getElementById("livePreviewOverlay");
const livePreviewTitle = document.getElementById("livePreviewTitle");
const livePreviewItemsList = document.getElementById("livePreviewItemsList");
const previewLoadingBadge = document.getElementById("previewLoadingBadge");

// Live Preview Tarja Overlay
const livePreviewTarja = document.getElementById("livePreviewTarja");
const livePreviewTarjaText = document.getElementById("livePreviewTarjaText");
const livePreviewTarjaResize = document.getElementById("livePreviewTarjaResize");

// ── Tipo de projeto (ranking x vídeo/montagem) ──
// O backend compartilha as mesmas rotas para os dois tipos; o campo `tipo`
// ("ranking" | "montagem") decide a lista de origem e os blocos de UI.
const PROJETO_TIPO_STORAGE_KEY = "lastCompanionType";

function normalizarTipoProjeto(tipo) {
  return tipo === "montagem" ? "montagem" : "ranking";
}

function isProjetoVideo(projeto) {
  return normalizarTipoProjeto(projeto && projeto.tipo) === "montagem";
}

function tipoProjetoAtual() {
  if (activeRankingData) return normalizarTipoProjeto(activeRankingData.tipo);
  return normalizarTipoProjeto(createProjectType);
}

// Destaque dos botões Novo Ranking / Novo Vídeo (último tipo escolhido).
function atualizarPainelCriacao() {
  const isVideo = normalizarTipoProjeto(createProjectType) === "montagem";
  if (btnNewRanking) {
    btnNewRanking.classList.toggle("active", !isVideo);
    btnNewRanking.setAttribute("aria-pressed", String(!isVideo));
  }
  if (btnNewVideo) {
    btnNewVideo.classList.toggle("active", isVideo);
    btnNewVideo.setAttribute("aria-pressed", String(isVideo));
  }
}

// Adapta a UI ao projeto selecionado. Vídeo (montagem) esconde os blocos
// exclusivos de ranking (ordem, esquema de cores, altura da lista e lista
// lateral do preview); ranking mantém tudo como antes.
function aplicarModoProjeto(tipo) {
  const isVideo = normalizarTipoProjeto(tipo) === "montagem";
  if (rankingSelectLabel) rankingSelectLabel.textContent = "Projeto";
  if (globalTitleLabel) globalTitleLabel.textContent = isVideo ? "Título do vídeo" : "Título do ranking";
  if (btnDeleteRanking) btnDeleteRanking.title = isVideo ? "Excluir vídeo" : "Excluir ranking";
  if (rankingColorSchemeField) rankingColorSchemeField.style.display = isVideo ? "none" : "";
  if (globalItensYField) globalItensYField.style.display = isVideo ? "none" : "";
  if (livePreviewItemsList) {
    livePreviewItemsList.style.display = isVideo ? "none" : "";
    if (isVideo) livePreviewItemsList.innerHTML = "";
  }
  if (rankingItemsTitle) rankingItemsTitle.textContent = "Itens";
  if (noRankingSelectedMsg) noRankingSelectedMsg.textContent = "Selecione ou crie um projeto.";
  if (itemTitleLabel) itemTitleLabel.textContent = "Título do item";
  if (btnAddPosition) btnAddPosition.textContent = isVideo ? "+ Novo corte" : "+ Nova posição";
  if (btnProcessRanking) btnProcessRanking.textContent = "Gerar Vídeo";
}

// ── Initialize ──
// Recarrega TODO o estado que depende da API. Usada no boot, ao salvar as
// configurações e no botão de atualizar.
//
// Existe como função única de propósito: essa sequência já esteve copiada em
// três lugares e o botão de atualizar tinha ficado para trás sem o loadMusic().
// Resultado: se o boot pegasse a API fora do ar (um restart do backend, por
// exemplo), o refresh trazia rankings e pastas de volta — dando a impressão de
// que estava tudo certo — mas a lista de músicas ficava vazia para sempre.
async function recarregarTudo() {
  const ok = await checkApiConnection();
  if (!ok) return false;
  loadRankings();
  loadMusic();
  loadOverlays();
  loadMarcas();
  startRankingStatusPolling();
  return true;
}

// ── Marca para NOVOS projetos ──────────────────────────────────────────────
function normalizarMarcas(lista) {
  return (Array.isArray(lista) ? lista : [])
    .filter((m) => m && m.id)
    .map((m) => ({
      id: String(m.id),
      nome: m.nome || String(m.id),
      ativo: !!m.ativo,
      pasta: m.pasta || "",
      overlay: m.overlay == null ? null : String(m.overlay),
      overlays: Array.isArray(m.overlays) ? m.overlays.map(String) : [],
      fonte: m.fonte || "",
      musicas: Array.isArray(m.musicas) ? m.musicas.map(String) : [],
      locucao_final: m.locucao_final == null ? null : String(m.locucao_final)
    }));
}

async function loadMarcas() {
  try {
    const res = await fetch(`${API_URL}/api/marcas`);
    if (!res.ok) return false;
    marcasLista = normalizarMarcas(await res.json());
    marcasCarregadas = true;
    renderMarcaNovaSelect();
    return true;
  } catch (e) {
    return false;
  }
}

function renderMarcaNovaSelect() {
  if (!marcaNovaSelect) return;
  const id = marcaSelecionadaId || "";
  let html = '<option value="">Sem marca</option>';
  let achouAtual = false;
  marcasLista.forEach((m) => {
    const selecionada = m.id === id;
    if (selecionada) achouAtual = true;
    const label = m.ativo ? m.nome : `${m.nome} (inativa)`;
    const disabled = !m.ativo && !selecionada ? " disabled" : "";
    html += `<option value="${escapeHtml(m.id)}"${disabled}>${escapeHtml(label)}</option>`;
  });
  if (id && !achouAtual) {
    html += `<option value="${escapeHtml(id)}">${escapeHtml(id)} (indisponível)</option>`;
  }
  marcaNovaSelect.innerHTML = html;
  marcaNovaSelect.value = id;
  const marcaAtual = marcasLista.find((m) => m.id === id);
  const invalida = !!id && marcasCarregadas && (!marcaAtual || !marcaAtual.ativo);
  marcaNovaSelect.classList.toggle("inativa", invalida);
}

// Ciclo local (fallback sem aba do YouTube): delega ao SW, que é dono do ciclo
// e dispara HUD_REFRESH para as abas abertas.
async function ciclarMarcaNovaLocal() {
  const res = await new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "HUD_CYCLE_MARCA" }, (r) => {
        if (chrome.runtime.lastError) return resolve(null);
        resolve(r || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
  if (res && res.ok) {
    marcaSelecionadaId = String(res.id || "");
    renderMarcaNovaSelect();
    showStatusMessage("Novos projetos: " + (res.label || "Sem marca"), "success");
  } else {
    showStatusMessage((res && res.erro) || "Não foi possível trocar a marca", "error");
  }
}

// ── Modo somente-preview (iframe flutuante da página do YouTube) ──────────────
let previewSomenteAssinatura = "";
let previewSomenteMidiaKey = "";
let previewSomenteTimer = null;

function assinaturaPreviewSomente(ranking, posEditing) {
  const itens = (ranking.itens || []).map((it) => [
    it.posicao, it.titulo_item || "", it.link || "",
    Number(it.trim_inicio_s) || 0, Number(it.trim_fim_s) || 0,
    it.video_y != null ? it.video_y : "",
    it.tarja ? JSON.stringify(it.tarja) : "",
    it.duracao_original_s != null ? it.duracao_original_s : ""
  ]);
  return JSON.stringify([
    ranking.id, ranking.tipo || "ranking", ranking.titulo_geral || "",
    ranking.title_y, ranking.itens_y, ranking.overlay || "",
    ranking.cor_titulo || "", ranking.esquema_cores || "",
    ranking.layout_modo || "",
    ranking.marca ? [ranking.marca.id, ranking.marca.mostrar_titulo] : null,
    posEditing, itens
  ]);
}

function aplicarPreviewSomente(ranking) {
  activeRankingData = ranking;
  if (!Array.isArray(activeRankingData.itens)) activeRankingData.itens = [];
  aplicarModoProjeto(activeRankingData.tipo || "ranking");
  if (livePreviewArea) livePreviewArea.style.display = "flex";

  const itens = activeRankingData.itens.slice().sort((a, b) => (a.posicao || 0) - (b.posicao || 0));
  if (itens.length === 0) {
    activePositionEditing = null;
    previewSomenteMidiaKey = "";
    limparMidiaPreview();
    updateLivePreviewTarjaDOM(null);
  } else {
    let item = itens.find((it) => it.posicao === activePositionEditing);
    if (!item) {
      item = itens[0];
      activePositionEditing = item.posicao;
    }
    updateLivePreviewTarjaDOM(item);
    const mediaKey = `${item.link || ""}|${Number(item.trim_inicio_s) || 0}`;
    if (mediaKey !== previewSomenteMidiaKey) {
      previewSomenteMidiaKey = mediaKey;
      if (item.link) {
        triggerLivePreviewLoading(item.link, item.titulo_item || "", Number(item.trim_inicio_s) || 0);
      } else {
        limparMidiaPreview();
      }
    }
  }
  updateLivePreviewOverlay();
  updateLivePreviewItems();
  // video_y / layout também mudam o enquadramento do frame no preview.
  updateLivePreviewPlacement();
}

async function atualizarPreviewSomente() {
  if (!activeRankingId) return;
  try {
    const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`);
    if (!res.ok) return;
    const ranking = await res.json();
    if (!ranking || ranking.id !== activeRankingId) return;
    const assinatura = assinaturaPreviewSomente(ranking, activePositionEditing);
    if (assinatura === previewSomenteAssinatura) return;
    aplicarPreviewSomente(ranking);
    previewSomenteAssinatura = assinaturaPreviewSomente(ranking, activePositionEditing);
  } catch (e) {
    /* API fora do ar: mantém o último preview */
  }
}

function configurarListenersMidiaPreview() {
  // Refresh frame placement when the live preview image finishes loading
  livePreviewFrame.addEventListener("load", () => {
    previewLoadingBadge.style.display = "none";
    livePreviewFallback.style.opacity = "0";
    livePreviewBlurBg.style.opacity = livePreviewBlurBg.style.display === "none" ? "0" : "1";
    livePreviewFrame.style.opacity = "1";
    updateLivePreviewPlacement();
  });
  livePreviewFrame.addEventListener("error", () => {
    previewLoadingBadge.style.display = "none";
    // O backend devolve 404 para alguns links (ex.: Shorts sem stream via
    // yt-dlp). Nesse caso o preview segue com a thumbnail do YouTube, sem
    // travar no "Carregando..." nem deixar o quadro em branco.
    livePreviewFallback.style.opacity = "1";
    livePreviewBlurBg.style.opacity = "0";
    livePreviewFrame.style.opacity = "0";
  });
  livePreviewBlurBg.addEventListener("error", () => {
    livePreviewBlurBg.style.opacity = "0";
    livePreviewBlurBg.style.display = "none";
  });
}

function iniciarPreviewSomente() {
  configurarListenersMidiaPreview();
  configurarMensagensPainel();

  chrome.storage.local.get(["apiUrl", "lastRankingId", "panelEditing"], (result) => {
    if (result.apiUrl) API_URL = result.apiUrl;
    if (result.lastRankingId) activeRankingId = result.lastRankingId;
    const pe = result.panelEditing;
    if (pe && pe.rid === activeRankingId && pe.pos != null) {
      activePositionEditing = Number(pe.pos) || 1;
    }
    void atualizarPreviewSomente();
    if (previewSomenteTimer) clearInterval(previewSomenteTimer);
    previewSomenteTimer = setInterval(() => {
      if (!document.hidden) void atualizarPreviewSomente();
    }, 600);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.lastRankingId) {
      const novo = changes.lastRankingId.newValue || "";
      if (novo && novo !== activeRankingId) {
        activeRankingId = novo;
        activePositionEditing = null;
        previewSomenteAssinatura = "";
        previewSomenteMidiaKey = "";
        void atualizarPreviewSomente();
      }
    }
    if (changes.panelEditing) {
      const pe = changes.panelEditing.newValue;
      if (pe && pe.rid === activeRankingId && pe.pos != null) {
        const pos = Number(pe.pos);
        if (pos !== activePositionEditing) {
          activePositionEditing = pos;
          void atualizarPreviewSomente();
        }
      }
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  if (MODO_PREVIEW) {
    iniciarPreviewSomente();
    return;
  }
  // Carrega o último projeto e a última escolha de tipo (API URL fixa em localhost:8090).
  chrome.storage.local.get(["apiUrl", "lastRankingId", PROJETO_TIPO_STORAGE_KEY, MARCA_SELECAO_KEY], (result) => {
    if (result.apiUrl) {
      API_URL = result.apiUrl;
    }
    if (result.lastRankingId) {
      activeRankingId = result.lastRankingId;
    }
    createProjectType = normalizarTipoProjeto(result[PROJETO_TIPO_STORAGE_KEY]);
    marcaSelecionadaId = String(result[MARCA_SELECAO_KEY] || "");
    renderMarcaNovaSelect();
    atualizarPainelCriacao();
    aplicarModoProjeto(createProjectType);
    recarregarTudo();
  });

  // B no HUD/painel embutido ou troca feita em outra aba reflete aqui.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes) return;
    if (Object.prototype.hasOwnProperty.call(changes, MARCA_SELECAO_KEY)) {
      marcaSelecionadaId = String(changes[MARCA_SELECAO_KEY].newValue || "");
      renderMarcaNovaSelect();
    }
  });

  // Mensagens do content script (HUD embutido na página do YouTube).
  window.addEventListener("message", (event) => {
    const d = event.data;
    if (!d || d.source !== "MOVIEPY_PARENT") return;
    if (d.type === "MP_FOCUS_TITLE") {
      if (activeRankingData) focarTituloGeralDoProjeto();
      else pendingParentAction = { type: "MP_FOCUS_TITLE" };
    } else if (d.type === "MP_EDIT_ITEM") {
      if (activeRankingData) void editarItemDoHud(d.posicao);
      else pendingParentAction = { type: "MP_EDIT_ITEM", posicao: d.posicao };
    }
  });

  setupEventListeners();
  updateActiveTabInfo();
});

// ── Setup Listeners ──
function setupEventListeners() {
  // Marca dos NOVOS projetos: salva a preferência local, não toca no projeto ativo.
  if (marcaNovaSelect) {
    marcaNovaSelect.addEventListener("change", (e) => {
      marcaSelecionadaId = e.target.value || "";
      try { chrome.storage.local.set({ [MARCA_SELECAO_KEY]: marcaSelecionadaId }); } catch (err) { /* ignore */ }
      const m = marcasLista.find((x) => x.id === marcaSelecionadaId);
      renderMarcaNovaSelect();
      showStatusMessage(
        marcaSelecionadaId ? "Novos projetos: " + (m ? m.nome : marcaSelecionadaId) : "Novos projetos: sem marca",
        "success"
      );
    });
  }

  // Change selected project
  rankingSelect.addEventListener("change", (e) => {
    activeRankingId = e.target.value;
    chrome.storage.local.set({ lastRankingId: activeRankingId });
    try { chrome.storage.local.remove("panelEditing"); } catch (err) { /* ignore */ }
    planejandoNovo = true;
    if (activeRankingId) {
      loadRankingDetails(activeRankingId);
    } else {
      renderSelectedStatusBadge(null);
      hideRankingDetails();
    }
  });

  // Delete project (ranking or video)
  if (btnDeleteRanking) {
    btnDeleteRanking.addEventListener("click", async () => {
      if (!activeRankingId) return;
      const isVideo = isProjetoVideo(activeRankingData);
      const confirmDelete = confirm(isVideo ? "Tem certeza de que deseja excluir este vídeo?" : "Tem certeza de que deseja excluir este ranking?");
      if (!confirmDelete) return;

      updateStatus("Excluindo...", "checking");
      try {
        const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
          method: "DELETE"
        });
        if (res.ok) {
          showStatusMessage(isVideo ? "Vídeo excluído com sucesso!" : "Ranking excluído com sucesso!", "success");
          activeRankingId = "";
          chrome.storage.local.set({ lastRankingId: "" });
          hideRankingDetails();
          loadRankings();
        } else {
          throw new Error("Erro HTTP");
        }
      } catch (err) {
        console.error("Erro ao excluir projeto:", err);
        showStatusMessage(isVideo ? "Erro ao excluir vídeo" : "Erro ao excluir ranking", "error");
        checkApiConnection();
      }
    });
  }

  // Alturas do título e da lista: preview acompanha na hora, PATCH com debounce
  function agendarSalvarAltura(campo, valor) {
    if (!activeRankingId) return;
    if (alturaSaveTimers[campo]) clearTimeout(alturaSaveTimers[campo]);
    const rid = activeRankingId;
    alturaSaveTimers[campo] = setTimeout(async () => {
      alturaSaveTimers[campo] = null;
      if (!rid || rid !== activeRankingId) return;
      try {
        await fetch(`${API_URL}/api/ranking/${rid}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ [campo]: valor })
        });
      } catch (err) { /* silencioso */ }
    }, 250);
  }
  if (globalTitleYInput) {
    globalTitleYInput.addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10) || 220;
      if (globalTitleYVal) globalTitleYVal.textContent = val + "px";
      if (activeRankingData) { activeRankingData.title_y = val; updateLivePreviewItems(); }
      agendarSalvarAltura("title_y", val);
    });
  }
  if (globalItensYInput) {
    globalItensYInput.addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10) || 820;
      if (globalItensYVal) globalItensYVal.textContent = val + "px";
      if (activeRankingData) { activeRankingData.itens_y = val; updateLivePreviewItems(); }
      agendarSalvarAltura("itens_y", val);
    });
  }

  // Edit general ranking title in real-time
  globalTitleInput.addEventListener("input", (e) => {
    const val = e.target.value;
    if (activeRankingData) {
      activeRankingData.titulo_geral = val;
      updateLivePreviewItems();
      // Sync the option label inside select dropdown
      const selectedOpt = rankingSelect.options[rankingSelect.selectedIndex];
      if (selectedOpt) {
        const sufixo = isProjetoVideo(activeRankingData) ? "cortes" : "itens";
        selectedOpt.text = `${val || "(Sem título)"} [${activeRankingData.itens.length} ${sufixo}]`;
      }
    }
    // Autosave (debounce): o título chega ao backend (e ao preview do app) sem
    // precisar sair do campo; Enter continua livre para a segunda linha.
    if (tituloSaveTimer) clearTimeout(tituloSaveTimer);
    const rid = activeRankingId;
    const valor = val.trim();
    tituloSaveTimer = setTimeout(async () => {
      tituloSaveTimer = null;
      if (!rid || rid !== activeRankingId) return;
      try {
        await fetch(`${API_URL}/api/ranking/${rid}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ titulo_geral: valor })
        });
      } catch (err) { /* silencioso: o change ainda tenta salvar */ }
    }, 500);
  });

  globalTitleInput.addEventListener("change", async (e) => {
    if (!activeRankingId) return;
    const val = e.target.value.trim();
    try {
      const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo_geral: val })
      });
      if (res.ok) {
        showStatusMessage(isProjetoVideo(activeRankingData) ? "Título do vídeo atualizado!" : "Título do ranking atualizado!", "success");
      }
    } catch (err) {
      console.error("Erro ao salvar título geral:", err);
      showStatusMessage("Erro ao salvar título", "error");
    }
  });

  // Change overlay/mascara for the selected ranking
  if (globalOverlaySelect) {
    globalOverlaySelect.addEventListener("change", async (e) => {
      if (!activeRankingId) return;
      const overlayVal = e.target.value || "";
      try {
        const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ overlay: overlayVal })
        });
        if (res.ok) {
          if (activeRankingData) activeRankingData.overlay = overlayVal || null;
          updateLivePreviewOverlay();
          showStatusMessage("Overlay atualizado!", "success");
        }
      } catch (err) {
        console.error("Erro ao salvar overlay:", err);
        showStatusMessage("Erro ao salvar overlay", "error");
      }
    });
  }

  // Change global title color select for the selected ranking
  globalColorSelect.addEventListener("change", async (e) => {
    if (!activeRankingId) return;
    const colorVal = e.target.value;
    try {
      const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cor_titulo: colorVal })
      });
      if (res.ok) {
        activeRankingData.cor_titulo = colorVal;
        showStatusMessage("Cor do título atualizada!", "success");
        updateLivePreviewItems();
      }
    } catch (err) {
      console.error("Erro ao salvar cor do título:", err);
      showStatusMessage("Erro ao salvar cor", "error");
    }
  });

  // Change item color scheme for the selected ranking
  rankingColorSchemeSelect.addEventListener("change", async (e) => {
    if (!activeRankingId) return;
    const colorVal = e.target.value;
    try {
      const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ esquema_cores: colorVal })
      });
      if (res.ok) {
        activeRankingData.esquema_cores = colorVal;
        showStatusMessage("Esquema de cores atualizado!", "success");
        updateLivePreviewItems();
      }
    } catch (err) {
      console.error("Erro ao salvar esquema de cores:", err);
      showStatusMessage("Erro ao salvar esquema de cores", "error");
    }
  });

  // Change layout mode for the selected ranking
  rankingLayoutModoSelect.addEventListener("change", async (e) => {
    if (!activeRankingId) return;
    const layoutVal = e.target.value;
    try {
      const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ layout_modo: layoutVal })
      });
      if (res.ok) {
        activeRankingData.layout_modo = layoutVal;
        showStatusMessage("Modo de layout atualizado!", "success");
        // Reload details to trigger preview refresh
        await loadRankingDetails(activeRankingId);
      }
    } catch (err) {
      console.error("Erro ao salvar modo de layout:", err);
      showStatusMessage("Erro ao salvar layout", "error");
    }
  });

  // Change global background music select
  globalTrilhaFundoSelect.addEventListener("change", async (e) => {
    if (!activeRankingId) return;
    // Manda a STRING "none", nao null. Duas razoes: editar_ranking ignora null
    // (`if req[c] is not None`), entao a escolha nunca salvava e a trilha
    // sorteada ficava; e o preset automatico trata null como "nunca escolheu" e
    // sorteia outra no sync seguinte. Com "none" a escolha e explicita e gruda.
    const musicVal = e.target.value;
    try {
      const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trilha_fundo: musicVal })
      });
      if (res.ok) {
        activeRankingData.trilha_fundo = musicVal;
        showStatusMessage(
          musicVal === "none" ? "Sem música" : "Música atualizada!",
          "success"
        );
      }
    } catch (err) {
      console.error("Erro ao salvar música de fundo:", err);
      showStatusMessage("Erro ao salvar música", "error");
    }
  });

  // Novo Ranking / Novo Vídeo: cria o projeto na hora (sem formulário
  // intermediário), seleciona e leva o foco ao campo Título Geral.
  const abrirCriacao = (tipo) => {
    void criarProjetoImediato(tipo);
  };
  window.__mpAbrirCriacao = abrirCriacao;
  if (btnNewRanking) btnNewRanking.addEventListener("click", () => abrirCriacao("ranking"));
  if (btnNewVideo) btnNewVideo.addEventListener("click", () => abrirCriacao("montagem"));

  // Cria uma posição sem depender do Enter no YouTube.
  btnAddPosition.addEventListener("click", () => criarNovaPosicao());

  // Sync double range slider values
  trimInicioSlider.addEventListener("input", () => updateDoubleSlider(true));
  trimFimSlider.addEventListener("input", () => updateDoubleSlider(false));

  // Real-time update live preview title as user types
  itemTitleInput.addEventListener("input", () => {
    updateLivePreviewItems();
  });

  // Close Editor Button listener
  if (btnCancelEdit) {
    btnCancelEdit.addEventListener("click", () => {
      itemEditorSection.style.display = "none";
      activePositionEditing = null;
      if (activeRankingData) renderRankingItems(activeRankingData);
      if (livePreviewTarja) livePreviewTarja.style.display = "none";
    });
  }

  // Auto-save other item editor fields on change
  itemTitleInput.addEventListener("change", saveCurrentItemEditorData);
  itemUrlInput.addEventListener("change", saveCurrentItemEditorData);

  // Double Range Slider Change Save
  trimInicioSlider.addEventListener("change", saveCurrentItemEditorData);
  trimFimSlider.addEventListener("change", saveCurrentItemEditorData);

  // Altura do vídeo (video_y do item): preview acompanha ao vivo enquanto
  // arrasta e o item é salvo no backend com debounce (o preview flutuante do
  // YouTube também recebe a mudança pelo polling).
  let videoYSaveTimer = null;
  function agendarSalvarVideoY() {
    if (!activeRankingId || !activePositionEditing) return;
    const rid = activeRankingId;
    const pos = activePositionEditing;
    if (videoYSaveTimer) clearTimeout(videoYSaveTimer);
    videoYSaveTimer = setTimeout(() => {
      videoYSaveTimer = null;
      if (rid !== activeRankingId || pos !== activePositionEditing) return;
      void saveCurrentItemEditorData();
    }, 250);
  }
  if (videoYInput) {
    videoYInput.addEventListener("input", (e) => {
      const parsed = parseInt(e.target.value, 10);
      const val = Number.isFinite(parsed) ? Math.max(-800, Math.min(800, parsed)) : 150;
      if (videoYVal) videoYVal.textContent = val + "px";
      if (activeRankingData && Array.isArray(activeRankingData.itens)) {
        const item = activeRankingData.itens.find((it) => it.posicao === activePositionEditing);
        if (item) item.video_y = val;
      }
      updateLivePreviewPlacement();
      agendarSalvarVideoY();
    });
    videoYInput.addEventListener("change", () => {
      if (videoYSaveTimer) { clearTimeout(videoYSaveTimer); videoYSaveTimer = null; }
      void saveCurrentItemEditorData();
    });
  }

  // Sync cut ranges with active YouTube tab time
  btnSyncTrimInicio.addEventListener("click", async () => {
    const time = await getYouTubeActiveTabTime();
    if (time !== null) {
      const aplicado = aplicarTempoAoSilder("inicio", time);
      if (!aplicado) return;
      await saveCurrentItemEditorData();
      
      // Load start frame in preview
      const url = itemUrlInput.value.trim();
      const title = itemTitleInput.value.trim();
      if (url) {
        triggerLivePreviewLoading(url, title, aplicado.valStart);
      }
      showStatusMessage("Ponto de início capturado!", "success");
    }
  });

  btnSyncTrimFim.addEventListener("click", async () => {
    const time = await getYouTubeActiveTabTime();
    if (time !== null) {
      const aplicado = aplicarTempoAoSilder("fim", time);
      if (!aplicado) return;
      await saveCurrentItemEditorData();
      
      // Load end frame in preview
      const url = itemUrlInput.value.trim();
      const title = itemTitleInput.value.trim();
      if (url) {
        triggerLivePreviewLoading(url, title, aplicado.valEnd);
      }
      showStatusMessage("Ponto de término capturado!", "success");
    }
  });

  // Mouse interaction with Tarja Box in preview
  if (livePreviewTarja) {
    livePreviewTarja.addEventListener("mousedown", (e) => {
      startDrag("move", e);
    });
  }
  if (livePreviewTarjaResize) {
    livePreviewTarjaResize.addEventListener("mousedown", (e) => {
      e.stopPropagation(); // Avoid triggering parent move drag
      startDrag("resize", e);
    });
  }

  // Process ranking
  btnProcessRanking.addEventListener("click", queueAndProcessRanking);

  // Keyboard Shortcuts (K for start, L for end)
  document.addEventListener("keydown", (e) => {
    // Avoid triggering when user is typing in inputs or textareas!
    const active = document.activeElement;
    if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.isContentEditable)) {
      return;
    }
    
    const key = e.key.toLowerCase();
    if (key === "k") {
      e.preventDefault();
      btnSyncTrimInicio.click();
    } else if (key === "l") {
      e.preventDefault();
      btnSyncTrimFim.click();
    }
  });

  // Tab Activation/Update Listeners to dynamically grab video URL
  chrome.tabs.onActivated.addListener(() => {
    setTimeout(updateActiveTabInfo, 150);
  });
  
  chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === "complete" || changeInfo.title || changeInfo.url) {
      updateActiveTabInfo();
    }
  });

  configurarListenersMidiaPreview();
  configurarMensagensPainel();
}

// YouTube shortcuts: quem salva é o service worker (funciona com o painel
// fechado). O painel só responde ao ping e atualiza a lista quando o worker
// avisa que uma posição nova foi criada.
function configurarMensagensPainel() {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || !message.type) return false;
    if (MODO_PREVIEW) {
      // O iframe do preview só observa: o painel embutido é quem responde ao
      // PANEL_PING e trata os atalhos. Aqui recarregamos o projeto quando o
      // worker avisa que algo mudou (criar projeto, cortes, campo, fila).
      if (message.type === "PANEL_PING") return false;
      if (message.type === "COMPANION_PROJECT_CHANGED") {
        if (message.rid && message.rid !== activeRankingId) {
          activeRankingId = message.rid;
          activePositionEditing = null;
          previewSomenteAssinatura = "";
          previewSomenteMidiaKey = "";
        }
      } else if (message.type === "COMPANION_ITEM_ADDED") {
        if (message.rid) activeRankingId = message.rid;
        if (message.posicao) activePositionEditing = Number(message.posicao);
      }
      if (message.type === "SHORTCUT_TRIM_START" || message.type === "SHORTCUT_TRIM_END" || message.type === "SHORTCUT_FULL_VIDEO") {
        // Z/X/\\: mostra o frame do ponto capturado no preview flutuante na hora,
        // mesmo antes do Enter salvar o item (o embed não tem preview visível).
        const t = message.type === "SHORTCUT_FULL_VIDEO" ? 0 : Number(message.time);
        const u = String(message.url || "").trim();
        if (Number.isFinite(t) && u) {
          triggerLivePreviewLoading(u, message.title || "", t);
        }
        return false;
      }
      if (message.type.indexOf("COMPANION_") === 0) {
        void atualizarPreviewSomente();
      }
      return false;
    }
    if (message.type === "PANEL_PING") {
      sendResponse({ painel: true });
      return false;
    }
    // Atalhos Z/X/\ da página: o service worker guarda o pending e cria o item
    // no Enter; o painel acompanha o mesmo tempo no editor/preview na hora.
    if (message.type === "SHORTCUT_FULL_VIDEO") {
      aplicarVideoInteiroNoPainel(message).catch((err) => console.error("Atalho vídeo inteiro no painel falhou:", err));
      return false;
    }
    if (message.type === "SHORTCUT_TRIM_START" || message.type === "SHORTCUT_TRIM_END") {
      aplicarTrimDoAtalho(message).catch((err) => console.error("Atalho Z/X no painel falhou:", err));
      return false;
    }
    if (message.type === "COMPANION_COLOR_CHANGED") {
      if (activeRankingData && (!message.rid || message.rid === activeRankingId)) {
        activeRankingData.cor_titulo = message.cor_titulo;
        if (globalColorSelect) globalColorSelect.value = message.cor_titulo;
        updateLivePreviewItems();
        showStatusMessage("Cor do título: " + message.cor_titulo, "success");
      }
      return false;
    }
    if (message.type === "COMPANION_PROJECT_CHANGED") {
      if (message.rid) {
        activeRankingId = message.rid;
        activePositionEditing = null;
        planejandoNovo = true;
        try { chrome.storage.local.remove("panelEditing"); } catch (err) { /* ignore */ }
        if (message.tipo) {
          createProjectType = normalizarTipoProjeto(message.tipo);
          atualizarPainelCriacao();
        }
        chrome.storage.local.set({ lastRankingId: activeRankingId });
        loadRankings()
          .then(async () => {
            if (!activeRankingId) return;
            await loadRankingDetails(activeRankingId);
          })
          .catch((err) => console.error("Falha ao atualizar projeto criado no HUD:", err));
      }
      return false;
    }
    if (message.type === "COMPANION_FIELD_CHANGED") {
      if (activeRankingData && (!message.rid || message.rid === activeRankingId)) {
        if (message.field === "titulo_geral") {
          activeRankingData.titulo_geral = message.value;
          if (globalTitleInput) globalTitleInput.value = message.value;
          if (rankingSelect) {
            const opt = Array.from(rankingSelect.options).find((o) => o.value === activeRankingId);
            if (opt) opt.textContent = rankingOptionLabel(activeRankingData);
          }
          updateLivePreviewItems();
          showStatusMessage("Título atualizado!", "success");
        } else if (message.field === "esquema_cores") {
          activeRankingData.esquema_cores = message.value;
          if (rankingColorSchemeSelect) rankingColorSchemeSelect.value = message.value;
          updateLivePreviewItems();
          showStatusMessage("Esquema de cores atualizado!", "success");
        } else if (message.field === "overlay") {
          activeRankingData.overlay = message.value || null;
          if (globalOverlaySelect) globalOverlaySelect.value = message.value || "";
          updateLivePreviewOverlay();
          showStatusMessage("Overlay atualizado!", "success");
        } else if (message.field === "trilha_fundo") {
          activeRankingData.trilha_fundo = message.value;
          if (message.trilha_modo) activeRankingData.trilha_modo = message.trilha_modo;
          if (globalTrilhaFundoSelect) globalTrilhaFundoSelect.value = message.value;
          showStatusMessage("Trilha atualizada!", "success");
        }
      }
      return false;
    }
    if (message.type === "COMPANION_QUEUED") {
      if (activeRankingId) {
        refreshRankingStatuses();
        loadRankingDetails(activeRankingId);
      }
      return false;
    }
    if (message.type === "COMPANION_ITEM_ADDED") {
      (async () => {
        const mesmaProjeto = !message.rid || message.rid === activeRankingId;
        const mesmoItem = message.posicao != null && Number(message.posicao) === Number(activePositionEditing);
        // Se o worker acabou de salvar a MESMA posicao que esta no editor, nao
        // reenvia o formulario antigo por cima (o worker e a fonte da verdade).
        if (mesmaProjeto && !mesmoItem && !planejandoNovo && activePositionEditing && itemAtualExiste()) {
          try { await saveCurrentItemEditorData(); } catch (e) { /* ignore */ }
        }
        if (message.rid) activeRankingId = message.rid;
        await loadRankings();
        if (!activeRankingId) return;
        await loadRankingDetails(activeRankingId);
        if (message.posicao) activePositionEditing = message.posicao;
        const it = ((activeRankingData && activeRankingData.itens) || []).find(
          (i) => i.posicao === activePositionEditing
        );
        if (it) populateFormWithItem(it);
        // O worker acabou de gravar; o proximo Z/X/Enter cria posicao nova.
        planejandoNovo = true;
        try { chrome.storage.local.remove("panelEditing"); } catch (e) { /* ignore */ }
        if (activeRankingData) renderRankingItems(activeRankingData);
        updateLivePreviewItems();
      })().catch((err) => console.error("Falha ao atualizar após corte do YouTube:", err));
      return false;
    }
    return false;
  });
}

// ── YouTube Shortcut Message Handler ──────────────────────────────────────────
// Z/X chegam do content script (broadcast do runtime). O service worker guarda
// o pending e cria/avança a posição no Enter; o painel espelha o tempo no item
// em edição na hora (inclusive salvando o trim se o item já existe).
async function aplicarVideoInteiroNoPainel(message) {
  if (!message || !activeRankingId) return;
  if (!activeRankingData) {
    try { await loadRankingDetails(activeRankingId); } catch (e) { /* ignore */ }
  }
  if (!activeRankingData) return;
  const dur = Number(message.duration);
  if (!Number.isFinite(dur) || dur <= 0) return;
  const msgUrl = (message.url || currentTabVideoUrl || "").trim();
  const msgTitle = message.title || currentTabVideoTitle || "";
  if (msgUrl) currentTabVideoUrl = msgUrl;
  if (msgTitle) currentTabVideoTitle = msgTitle;

  const itens = activeRankingData.itens || [];
  const seq = itens.length === 0 || planejandoNovo || !activePositionEditing ||
    !itens.some((it) => it.posicao === activePositionEditing);
  if (seq) {
    if (msgUrl) triggerLivePreviewLoading(msgUrl, msgTitle || itemTitleInput.value.trim(), 0);
    showStatusMessage(`Vídeo inteiro: 0.0s — ${dur.toFixed(1)}s`, "success");
    return;
  }
  const item = itens.find((it) => it.posicao === activePositionEditing);
  if (!item) return;
  if (item.link && msgUrl && !sameVideoUrl(item.link, msgUrl)) return;
  if (!item.link && msgUrl) {
    itemUrlInput.value = msgUrl;
    item.link = msgUrl;
    editorDuracaoReal = null;
    editorDuracaoUrl = msgUrl;
  }
  if (itemEditorSection.style.display === "none") itemEditorSection.style.display = "flex";
  definirMaxSliders(dur);
  trimInicioSlider.value = "0";
  trimFimSlider.value = String(trimToStep(dur));
  updateDoubleSlider(true);
  item.trim_inicio_s = 0;
  item.trim_fim_s = dur;
  await saveCurrentItemEditorData();
  if (msgUrl) triggerLivePreviewLoading(msgUrl, itemTitleInput.value.trim(), 0);
  showStatusMessage(`Vídeo inteiro: 0.0s — ${dur.toFixed(1)}s (Posição #${activePositionEditing || 1})`, "success");
}

async function aplicarTrimDoAtalho(message) {
  if (!message || !activeRankingId) return;
  if (!activeRankingData) {
    try { await loadRankingDetails(activeRankingId); } catch (e) { /* ignore */ }
  }
  if (!activeRankingData) return;
  const time = Number(message.time);
  if (!Number.isFinite(time)) return;
  const tipo = message.type === "SHORTCUT_TRIM_END" ? "fim" : "inicio";
  const msgUrl = (message.url || currentTabVideoUrl || "").trim();
  const msgTitle = message.title || currentTabVideoTitle || "";
  if (msgUrl) currentTabVideoUrl = msgUrl;
  if (msgTitle) currentTabVideoTitle = msgTitle;

  const itens = activeRankingData.itens || [];
  if (itens.length === 0) {
    // Projeto vazio: a posição #1 nasce no Enter (service worker). Aqui só
    // mostramos o frame/tempo no preview, sem criar um item duplicado.
    if (msgUrl) triggerLivePreviewLoading(msgUrl, msgTitle || itemTitleInput.value.trim(), time);
    showStatusMessage(`${tipo === "inicio" ? "Início" : "Fim"}: ${time.toFixed(1)}s`, "success");
    return;
  }
  if (planejandoNovo || !activePositionEditing || !itens.some((it) => it.posicao === activePositionEditing)) {
    // Fluxo sequencial: o SW guarda o pending e cria a nova posicao no Enter.
    // Aqui so mostramos o tempo/frame no preview, sem sobrescrever o item salvo.
    if (msgUrl) triggerLivePreviewLoading(msgUrl, msgTitle || itemTitleInput.value.trim(), time);
    showStatusMessage(`${tipo === "inicio" ? "In\u00edcio" : "Fim"}: ${time.toFixed(1)}s`, "success");
    return;
  }
  const item = itens.find((it) => it.posicao === activePositionEditing);
  if (!item) return;
  if (item.link && msgUrl && !sameVideoUrl(item.link, msgUrl)) {
    // Atalho veio de outro vídeo; não altera o item atual.
    return;
  }
  if (!item.link && msgUrl) {
    itemUrlInput.value = msgUrl;
    item.link = msgUrl;
    editorDuracaoReal = null;
    editorDuracaoUrl = msgUrl;
  }
  if (itemEditorSection.style.display === "none") {
    itemEditorSection.style.display = "flex";
  }
  const aplicado = aplicarTempoAoSilder(tipo, time);
  if (!aplicado) return;
  item.trim_inicio_s = aplicado.valStart;
  item.trim_fim_s = aplicado.valEnd;
  await saveCurrentItemEditorData();
  const url = itemUrlInput.value.trim() || msgUrl;
  if (url) triggerLivePreviewLoading(url, itemTitleInput.value.trim(), tipo === "inicio" ? aplicado.valStart : aplicado.valEnd);
  showStatusMessage(`${tipo === "inicio" ? "Início" : "Fim"}: ${time.toFixed(1)}s (Posição #${activePositionEditing || 1})`, "success");
}
function trimToStep(valor) {
  return Math.round((Number(valor) || 0) * 10) / 10;
}

function duracaoValida(valor) {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function sameVideoUrl(a, b) {
  if (!a || !b) return false;
  const ia = extractVideoId(a);
  const ib = extractVideoId(b);
  if (ia && ib) return ia === ib;
  return String(a).trim() === String(b).trim();
}

// Quando a duração real é desconhecida (Shorts que o yt-dlp não resolve, link
// ainda não validado etc.) NÃO usamos mais um 180 fixo: o maximo vira um
// envelope em volta do próprio trecho, para o trilho/thumbs continuarem
// utilizáveis em vez de virar um risco de 1% na ponta da barra.
function calcularMaxFallback(inicio, fim) {
  const maior = Math.max(Number(inicio) || 0, Number(fim) || 0, 0);
  return Math.max(10, Math.ceil(maior * 2 * 10) / 10);
}

function definirMaxSliders(maxValor) {
  const m = trimToStep(Math.max(1, Number(maxValor) || 10));
  trimInicioSlider.max = String(m);
  trimFimSlider.max = String(m);
  return m;
}

function updateDoubleSlider(adjustingStart = true) {
  let maxVal = parseFloat(trimInicioSlider.max);
  if (!Number.isFinite(maxVal) || maxVal <= 0) maxVal = 10;
  // Os dois inputs precisam compartilhar o mesmo max; antes só o de início era
  // lido e um max defasado no fim deixava os thumbs fora do trilho.
  trimInicioSlider.max = String(maxVal);
  trimFimSlider.max = String(maxVal);

  let valStart = parseFloat(trimInicioSlider.value);
  let valEnd = parseFloat(trimFimSlider.value);
  if (!Number.isFinite(valStart)) valStart = 0;
  if (!Number.isFinite(valEnd)) valEnd = 0;
  valStart = trimToStep(Math.min(Math.max(valStart, 0), maxVal));
  valEnd = trimToStep(Math.min(Math.max(valEnd, 0), maxVal));

  if (valEnd <= valStart) {
    if (adjustingStart) {
      // If we adjusted start and it crossed end, push end forward
      valEnd = trimToStep(Math.min(valStart + 10.0, maxVal));
      if (valEnd <= valStart) {
        // If we hit the end of the video, pull start back instead
        valStart = trimToStep(Math.max(0, valEnd - 0.5));
        if (valStart >= valEnd) {
          valStart = 0;
          valEnd = trimToStep(Math.min(0.5, maxVal));
        }
      }
    } else {
      // If we adjusted end and it crossed start, pull start back
      valStart = trimToStep(Math.max(0, valEnd - 10.0));
      if (valStart >= valEnd) {
        valEnd = trimToStep(Math.min(maxVal, valStart + 0.5));
        if (valStart >= valEnd) {
          valStart = trimToStep(Math.max(0, valEnd - 0.5));
        }
      }
    }
  }

  // Escreve os valores saneados de volta nos inputs: o polegar do range usa
  // input.value/max, então trilho e thumbs só ficam alinhados se os dois
  // saírem daqui já clampados.
  trimInicioSlider.value = String(valStart);
  trimFimSlider.value = String(valEnd);

  const leftPct = Math.max(0, Math.min(100, (valStart / maxVal) * 100));
  const widthPct = Math.max(0, Math.min(100 - leftPct, ((valEnd - valStart) / maxVal) * 100));

  trimTrackFill.style.left = `${leftPct}%`;
  trimTrackFill.style.width = `${widthPct}%`;

  trimValDisplay.textContent = `${valStart.toFixed(1)}s — ${valEnd.toFixed(1)}s`;
  return { valStart, valEnd, maxVal };
}

// Aplica uma duração real (segundos) ao editor atual, preservando o trecho
// escolhido e apenas clampeando o que passar do fim do vídeo.
function aplicarDuracaoConhecida(duracao, url = "") {
  const d = duracaoValida(duracao);
  if (!d) return false;
  const editorUrl = itemUrlInput.value.trim();
  if (url && editorUrl && !sameVideoUrl(url, editorUrl)) return false;
  if (!editorUrl && !url) return false;

  editorDuracaoReal = d;
  editorDuracaoUrl = editorUrl || url;
  definirMaxSliders(d);
  const r = updateDoubleSlider(true);
  if (url) guardarDuracaoNoItemAtual(url, d);
  return r;
}

function guardarDuracaoNoItemAtual(url, duracao) {
  if (!activeRankingData || !activeRankingData.itens) return;
  const item = activeRankingData.itens.find((it) => it.posicao === activePositionEditing);
  if (!item || !item.link) return;
  if (!sameVideoUrl(item.link, url)) return;
  item.duracao_original_s = duracao;
}

// Aplica um tempo vindo da aba YouTube / atalho Z-X. Se a duração real ainda é
// desconhecida e o tempo passa do envelope atual, o max cresce para caber o
// tempo (em vez de clampar o corte para um max falso).
function aplicarTempoAoSilder(qual, time) {
  const t = Number(time);
  if (!Number.isFinite(t)) return null;
  const alvo = qual === "inicio" ? trimInicioSlider : trimFimSlider;
  let maxVal = parseFloat(trimInicioSlider.max) || 10;
  const valor = trimToStep(Math.max(0, t));
  if (valor > maxVal && !editorDuracaoReal) {
    maxVal = Math.max(trimToStep(valor + 1), Math.ceil(valor * 1.25 * 10) / 10);
    definirMaxSliders(maxVal);
  }
  alvo.value = String(Math.min(valor, maxVal));
  return updateDoubleSlider(qual === "inicio");
}

// ── API Operations ──
async function checkApiConnection() {
  updateStatus("Verificando...", "checking");
  try {
    const res = await fetch(`${API_URL}/api/gpu`, { method: "GET" });
    if (res.ok) {
      updateStatus("Online", "online");
      return true;
    } else {
      updateStatus("Offline", "offline");
      return false;
    }
  } catch (e) {
    updateStatus("Offline", "offline");
    return false;
  }
}

function updateStatus(message, state) {
  if (!connMsg || !connDot) return;
  connMsg.textContent = message;
  connDot.className = "conn-dot";
  if (heroStatus) heroStatus.title = `API: ${API_URL} — ${message}`;
  if (state === "online") {
    connDot.classList.add("online");
    connMsg.style.color = "var(--green)";
  } else if (state === "checking") {
    connMsg.style.color = "var(--text-muted)";
  } else {
    connDot.classList.add("offline");
    connMsg.style.color = "var(--text-muted)";
  }
}

// Overlays disponíveis no projeto: com snapshot `projeto.marca`, só as
// alternativas de marca.overlays (+ Nenhum manual); sem marca, catálogo todo.
function renderOverlaySelect(ranking) {
  if (!globalOverlaySelect) return;
  const idsBase = overlaysCatalogo.map((o) => String(o.id));
  let ids = idsBase;
  if (ranking && ranking.marca) {
    const alternativas = Array.isArray(ranking.marca.overlays) ? ranking.marca.overlays.map(String) : [];
    ids = idsBase.length ? alternativas.filter((id) => idsBase.includes(id)) : alternativas;
  }
  const atual = ranking && ranking.overlay ? String(ranking.overlay) : "";
  // Overlay já gravado fora da lista continua visível (verdade do projeto).
  if (atual && !ids.includes(atual)) ids = ids.concat([atual]);
  globalOverlaySelect.innerHTML =
    '<option value="">Nenhum</option>' +
    ids.map((id) => `<option value="${escapeHtml(id)}">Overlay ${escapeHtml(id)}</option>`).join("");
  globalOverlaySelect.value = atual ? atual : "";
}

async function loadOverlays() {
  if (!globalOverlaySelect) return;
  try {
    const res = await fetch(`${API_URL}/api/overlays`);
    if (!res.ok) return;
    const lista = await res.json();
    overlaysCatalogo = (lista || []).filter((o) => o && o.id && o.exists !== false);
    renderOverlaySelect(activeRankingData);
  } catch (e) { /* silencioso */ }
}

// Músicas permitidas no projeto: com snapshot `projeto.marca`, só
// marca.musicas (vazia => nenhuma); sem marca, pasta music/ inteira (legado).
function musicasPermitidasDoProjeto(projeto, todas) {
  const base = (Array.isArray(todas) ? todas : []).filter((m) => m && m.file);
  if (!projeto || !projeto.marca) return base;
  const permitidas = Array.isArray(projeto.marca.musicas) ? projeto.marca.musicas.map(String) : [];
  return permitidas
    .map((file) => {
      const m = base.find((x) => x.file === file);
      return m || { file, label: file.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ") };
    })
    .filter((m) => m && m.file);
}

function renderMusicasSelect(ranking) {
  if (!globalTrilhaFundoSelect) return;
  const permitidas = musicasPermitidasDoProjeto(ranking, availableMusicList);
  const atual = ranking && ranking.trilha_fundo && ranking.trilha_fundo !== "none" ? String(ranking.trilha_fundo) : "none";
  const vistos = new Set();
  let html = '<option value="none">Sem música</option>';
  permitidas.forEach((m) => {
    if (vistos.has(m.file)) return;
    vistos.add(m.file);
    html += `<option value="${escapeHtml(m.file)}">${escapeHtml(m.label || m.file)}</option>`;
  });
  if (atual !== "none" && !vistos.has(atual)) {
    const full = (availableMusicList || []).find((m) => m && m.file === atual);
    const label = (full && full.label) || atual.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
    html += `<option value="${escapeHtml(atual)}">${escapeHtml(label)}</option>`;
  }
  globalTrilhaFundoSelect.innerHTML = html;
  globalTrilhaFundoSelect.value = atual;
}

async function loadMusic() {
  try {
    const res = await fetch(`${API_URL}/api/music`);
    if (res.ok) {
      availableMusicList = await res.json();
      renderMusicasSelect(activeRankingData);
    }
  } catch (e) {
    console.error("Erro ao carregar músicas:", e);
  }
}

async function loadRankings() {
  try {
    const [resRank, resMont] = await Promise.all([
      fetch(`${API_URL}/api/ranking?tipo=ranking`),
      fetch(`${API_URL}/api/ranking?tipo=montagem`)
    ]);
    if (!resRank.ok || !resMont.ok) throw new Error("Falha ao buscar projetos");
    const rankings = await resRank.json();
    const montagens = await resMont.json();

    if (rankings.length === 0 && montagens.length === 0) {
      rankingSelect.innerHTML = '<option value="">Nenhum projeto criado</option>';
      hideRankingDetails();
      return;
    }

    const optionHtml = (r) => {
      const isSelected = r.id === activeRankingId ? "selected" : "";
      return `<option value="${escapeHtml(r.id)}" ${isSelected}>${escapeHtml(rankingOptionLabel(r))}</option>`;
    };
    let optionsHtml = '<option value="">-- Escolha um Projeto --</option>';
    if (rankings.length > 0) {
      optionsHtml += `<optgroup label="Rankings">${rankings.map(optionHtml).join("")}</optgroup>`;
    }
    if (montagens.length > 0) {
      optionsHtml += `<optgroup label="Vídeos">${montagens.map(optionHtml).join("")}</optgroup>`;
    }
    rankingSelect.innerHTML = optionsHtml;

    const projetos = [...rankings, ...montagens];
    const active = projetos.find((r) => r.id === activeRankingId);
    renderSelectedStatusBadge(active ? rankingStatusMeta(active) : null);

    if (active) {
      rankingSelect.value = activeRankingId;
      await loadRankingDetails(activeRankingId);
    } else {
      activeRankingId = projetos[0].id;
      chrome.storage.local.set({ lastRankingId: activeRankingId });
      rankingSelect.value = activeRankingId;
      await loadRankingDetails(activeRankingId);
    }
  } catch (e) {
    console.error(e);
    rankingSelect.innerHTML = '<option value="">Erro ao conectar</option>';
    hideRankingDetails();
  }
}

// ── Status visual dos rankings ──
// Mapeia o campo `status` do backend para um indicador colorido.
// Valores possíveis no backend: editando | na_fila | processando |
// enviando_drive | concluido | erro | erro_upload.
function rankingStatusMeta(r) {
  const st = (r && r.status) || "editando";
  switch (st) {
    case "concluido":      return { icon: "", label: "Concluído",             cls: "st-done" };
    case "na_fila":        return { icon: "", label: "Na fila",               cls: "st-queue" };
    case "processando":    return { icon: "", label: "Processando...",        cls: "st-proc" };
    case "enviando_drive": return { icon: "", label: "Enviando ao Drive...",  cls: "st-proc" };
    case "erro":           return { icon: "", label: "Erro",                  cls: "st-err" };
    case "erro_upload":    return { icon: "", label: "Erro no upload",         cls: "st-err" };
    default:               return { icon: "",   label: "Rascunho",              cls: "st-draft" };
  }
}

// Monta o rótulo da <option> com o indicador de status na frente.
function rankingOptionLabel(r) {
  const meta = rankingStatusMeta(r);
  const n = (r.itens || []).length;
  const prefix = meta.icon ? `${meta.icon} ` : "";
  const sufixo = isProjetoVideo(r) ? "cortes" : "itens";
  return `${prefix}${r.titulo_geral || "(Sem título)"} [${n} ${sufixo}]`;
}

// Etiqueta de status ao lado do select (para o ranking selecionado).
function renderSelectedStatusBadge(meta) {
  if (!rankingStatusBadge) return;
  if (!activeRankingId || !meta) {
    rankingStatusBadge.style.display = "none";
    return;
  }
  rankingStatusBadge.textContent = `${meta.icon ? meta.icon + " " : ""}${meta.label}`;
  rankingStatusBadge.className = `ranking-status-badge ${meta.cls}`;
  rankingStatusBadge.style.display = "inline-flex";
}

// Atualiza APENAS os rótulos das options existentes (sem reconstruir o select,
// preservando a seleção atual) + a etiqueta do ranking ativo.
function applyRankingStatusesToSelect(rankings) {
  const byId = {};
  rankings.forEach((r) => { byId[r.id] = r; });
  Array.from(rankingSelect.options).forEach((opt) => {
    if (!opt.value) return;
    const r = byId[opt.value];
    if (!r) return;
    const label = rankingOptionLabel(r);
    if (opt.textContent !== label) opt.textContent = label;
  });
  const active = byId[activeRankingId];
  renderSelectedStatusBadge(active ? rankingStatusMeta(active) : null);
}

// Polling leve: como não há WebSocket no painel, recarrega os status
// periodicamente para refletir fila/processando/concluído em tempo real.
let rankingStatusPoller = null;
function startRankingStatusPolling() {
  if (rankingStatusPoller) return;
  rankingStatusPoller = setInterval(refreshRankingStatuses, 3000);
}
async function refreshRankingStatuses() {
  if (!rankingSelect || rankingSelect.options.length <= 1) return;
  try {
    const [resRank, resMont] = await Promise.all([
      fetch(`${API_URL}/api/ranking?tipo=ranking`),
      fetch(`${API_URL}/api/ranking?tipo=montagem`)
    ]);
    if (!resRank.ok || !resMont.ok) return;
    const rankings = await resRank.json();
    const montagens = await resMont.json();
    applyRankingStatusesToSelect([...rankings, ...montagens]);
  } catch (e) {
    /* silencioso: offline ou API indisponível */
  }
}

async function loadRankingDetails(rid) {
  try {
    const res = await fetch(`${API_URL}/api/ranking/${rid}`);
    if (!res.ok) throw new Error("Erro ao ler ranking");
    const ranking = await res.json();
    activeRankingData = ranking;
    aplicarModoProjeto(ranking.tipo || "ranking");
    renderSelectedStatusBadge(rankingStatusMeta(ranking));

    noRankingSelectedMsg.style.display = "none";
    rankingItemsList.style.display = "flex";
    rankingActionsSection.style.display = "flex";
    selectedRankingConfig.style.display = "flex";
    if (btnAddPosition) btnAddPosition.style.display = "inline-flex";

    // Projeto diferente: zera a seleção/editor para não herdar a posição nem
    // os valores do projeto anterior (nem deixar o editor fechado no primeiro
    // carregamento, quando activePositionEditing já nascia 1).
    if (ranking.id !== loadedRankingId) {
      loadedRankingId = ranking.id;
      activePositionEditing = null;
      limparEditorItem();
    }

    if (document.activeElement !== globalTitleInput) globalTitleInput.value = ranking.titulo_geral || "";
    renderOverlaySelect(ranking);
    if (globalColorSelect) globalColorSelect.value = ranking.cor_titulo || COR_TITULO_PRESET;
    if (rankingColorSchemeSelect) rankingColorSchemeSelect.value = ranking.esquema_cores || "colorido";
    const layoutModoVal = ranking.layout_modo || "auto";
    if (rankingLayoutModoSelect) rankingLayoutModoSelect.value = ["auto", "horizontal", "shorts"].includes(layoutModoVal) ? layoutModoVal : "auto";
    const titleYAtual = (ranking.title_y === null || ranking.title_y === undefined) ? 220 : (Number(ranking.title_y) || 220);
    const itensYAtual = (ranking.itens_y === null || ranking.itens_y === undefined) ? 820 : (Number(ranking.itens_y) || 820);
    if (globalTitleYInput) globalTitleYInput.value = titleYAtual;
    if (globalTitleYVal) globalTitleYVal.textContent = titleYAtual + "px";
    if (globalItensYInput) globalItensYInput.value = itensYAtual;
    if (globalItensYVal) globalItensYVal.textContent = itensYAtual + "px";

    // Sync music inputs (Preset automático com música aleatória + 50_50)
    if (globalTrilhaFundoSelect) {
      // O preset automático de trilha é uma escrita: se o projeto já está na
      // fila ou renderizando, o backend responde 409 e o usuário via um aviso
      // de "não dá para editar" logo depois de mandar processar, sem ter
      // editado nada. Projeto travado só é lido.
      const travado = ["na_fila", "processando", "enviando_drive"].includes(ranking.status);
      // `== null` (null ou undefined) = NUNCA escolheu, e ai o preset pode agir.
      // A string "none" e escolha explicita do usuario e tem que ser respeitada.
      // Antes esta condicao tratava "none" como vazio: escolher "Sem musica de
      // fundo" era desfeito no sync seguinte por uma trilha sorteada, e nao havia
      // como renderizar um ranking sem musica.
      const temSnapshotMarca = !!(ranking.marca && typeof ranking.marca === "object");
      if (!travado && ranking.trilha_fundo == null) {
        // Com snapshot de marca, o sorteio usa só marca.musicas (vazia =>
        // nenhuma música; nunca cai na pasta music/ inteira nem na marca futura).
        const permitidasPreset = temSnapshotMarca
          ? musicasPermitidasDoProjeto(ranking, availableMusicList)
          : [];
        if (!temSnapshotMarca && availableMusicList && availableMusicList.length > 0) {
          const randomIndex = Math.floor(Math.random() * availableMusicList.length);
          const randomMusic = availableMusicList[randomIndex].file;
          ranking.trilha_fundo = randomMusic;
          ranking.trilha_modo = TRILHA_MODO_PRESET;
          // Salva o preset automático no backend
          fetch(`${API_URL}/api/ranking/${rid}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ trilha_fundo: randomMusic, trilha_modo: TRILHA_MODO_PRESET })
          }).catch(e => console.warn(e));
        } else if (temSnapshotMarca && permitidasPreset.length > 0) {
          const randomMusic = permitidasPreset[Math.floor(Math.random() * permitidasPreset.length)].file;
          ranking.trilha_fundo = randomMusic;
          ranking.trilha_modo = TRILHA_MODO_PRESET;
          fetch(`${API_URL}/api/ranking/${rid}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ trilha_fundo: randomMusic, trilha_modo: TRILHA_MODO_PRESET })
          }).catch(e => console.warn(e));
        }
      }

      renderMusicasSelect(ranking);
    }

    if (!ranking.itens || ranking.itens.length === 0) {
      activePositionEditing = null;
      limparEditorItem();
      limparMidiaPreview();
      // Projeto novo/vazio: mantem o preview 9:16 visivel (titulo/mascara/placeholder).
      if (livePreviewArea) livePreviewArea.style.display = "flex";
      renderRankingItems(ranking);
      updateLivePreviewOverlay();
      updateLivePreviewItems();
      executarPendingParentAction();
      return;
    }

    if (!activePositionEditing || !ranking.itens.some(it => it.posicao === activePositionEditing)) {
      activePositionEditing = ranking.itens[0].posicao || 1;
      populateFormWithItem(ranking.itens[0]);
    }

    renderRankingItems(ranking);
    updateLivePreviewOverlay();
    updateLivePreviewItems();
    executarPendingParentAction();
  } catch (e) {
    console.error(e);
    showStatusMessage("Erro ao carregar itens do ranking", "error");
  }
}

function limparEditorItem() {
  if (itemEditorSection) itemEditorSection.style.display = "none";
  if (itemTitleInput) itemTitleInput.value = "";
  if (itemUrlInput) itemUrlInput.value = "";
  editorDuracaoReal = null;
  editorDuracaoUrl = "";
  definirMaxSliders(10);
  trimInicioSlider.value = "0";
  trimFimSlider.value = "10";
  updateDoubleSlider(true);
  if (livePreviewTarja) livePreviewTarja.style.display = "none";
}

function limparMidiaPreview() {
  previewLoadingBadge.style.display = "none";
  livePreviewFrame.style.opacity = "0";
  livePreviewFrame.removeAttribute("src");
  livePreviewBlurBg.style.opacity = "0";
  livePreviewBlurBg.removeAttribute("src");
  livePreviewFallback.onerror = null;
  livePreviewFallback.style.opacity = "1";
  livePreviewFallback.style.display = "none";
  livePreviewFallback.removeAttribute("src");
}

function hideRankingDetails() {
  noRankingSelectedMsg.style.display = "block";
  rankingItemsList.style.display = "none";
  if (btnAddPosition) btnAddPosition.style.display = "none";
  rankingActionsSection.style.display = "none";
  selectedRankingConfig.style.display = "none";
  activeRankingData = null;
  loadedRankingId = "";
  activePositionEditing = null;
  limparEditorItem();
  limparMidiaPreview();
  livePreviewArea.style.display = "none";
}

function renderRankingItems(ranking) {
  rankingItemsList.innerHTML = "";
  const isVideo = isProjetoVideo(ranking);
  if (!ranking.itens || ranking.itens.length === 0) {
    rankingItemsList.innerHTML = isVideo
      ? '<div class="empty-hint">Sem cortes. Aperte Enter no YouTube ou use + Novo corte.</div>'
      : '<div class="empty-hint">Sem itens. Aperte Enter no YouTube ou use + Nova posição.</div>';
    return;
  }

  const sortedItens = [...ranking.itens].sort((a, b) => a.posicao - b.posicao);

  sortedItens.forEach((item, idx) => {
    const hasLink = !!item.link;
    const isTopItem = item.posicao === 1;
    // O backend descarta a posição vazia do FIM (sobra normal do Enter) mas
    // falha alto na do meio, que furaria a numeração. O card avisa qual é qual.
    const ehUltima = idx === sortedItens.length - 1;

    let metaHtml = "";
    if (hasLink) {
      const formatMMSS = (sec) => {
        if (typeof sec !== "number" || isNaN(sec)) return "00:00";
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      };
      // Duração do trecho ao lado do intervalo: sem ela dava para ver onde o
      // corte começa e termina, mas não quanto tempo ele ocupa no vídeo final.
      // Uma casa decimal só quando existe — 10s lê melhor que 10.0s.
      const dur = (item.trim_fim_s || 0) - (item.trim_inicio_s || 0);
      const durTxt = dur > 0 ? `${Math.round(dur * 10) / 10}s` : "—";
      metaHtml = `
        <span class="position-meta-item">${formatMMSS(item.trim_inicio_s)} - ${formatMMSS(item.trim_fim_s)} - ${durTxt}</span>
      `;
    } else if (ehUltima) {
      metaHtml = `<span class="position-meta-item">${isVideo ? "Sem vídeo — não entra no vídeo" : "Sem vídeo — descartada ao gerar"}</span>`;
    } else {
      metaHtml = `<span class="position-meta-item">${isVideo ? "Sem vídeo — não entra no vídeo" : "Sem vídeo — vai travar o ranking"}</span>`;
    }

    const card = document.createElement("div");
    card.className = hasLink ? "position-card" : "position-card pos-empty";
    card.draggable = true;
    card.setAttribute("data-old-pos", item.posicao);
    card.setAttribute("data-pos", item.posicao);

    if (item.posicao === activePositionEditing) {
      card.style.borderColor = "var(--cyan)";
      card.style.background = "var(--cyan-soft)";
    }

    card.innerHTML = `
      <div class="position-badge ${isTopItem ? "pos-top" : ""}">${item.posicao}</div>
      <div class="position-info">
        <div class="position-title ${!hasLink ? "empty" : ""}">
          ${item.titulo_item ? escapeHtml(item.titulo_item) : (hasLink ? "Vídeo #" + item.posicao : "Posição #" + item.posicao + " (Sem vídeo)")}
        </div>
        <div class="position-meta">${metaHtml}</div>
      </div>
      <button type="button" class="btn-icon-only btn-danger-text btn-del-pos" title="Apagar posição #${item.posicao}">&times;</button>
    `;

    // stopPropagation: sem isso o clique na lixeira também selecionaria o card.
    card.querySelector(".btn-del-pos").addEventListener("click", (e) => {
      e.stopPropagation();
      apagarPosicao(item.posicao);
    });

    // Drag and Drop Event Listeners
    card.addEventListener("dragstart", (e) => {
      draggedCard = card;
      card.classList.add("dragging");
      e.dataTransfer.effectAllowed = "move";
    });

    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      if (draggedCard !== card) {
        card.classList.add("drag-over");
      }
    });

    card.addEventListener("dragleave", () => {
      card.classList.remove("drag-over");
    });

    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      rankingItemsList.querySelectorAll(".position-card").forEach(c => c.classList.remove("drag-over"));
    });

    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");

      if (draggedCard && draggedCard !== card) {
        const parent = card.parentNode;
        const cards = Array.from(parent.querySelectorAll(".position-card"));
        const draggedIndex = cards.indexOf(draggedCard);
        const targetIndex = cards.indexOf(card);

        if (draggedIndex < targetIndex) {
          parent.insertBefore(draggedCard, card.nextSibling);
        } else {
          parent.insertBefore(draggedCard, card);
        }

        // Get the new order of positions based on DOM children sequence
        const updatedCards = Array.from(parent.querySelectorAll(".position-card"));
        const newOrder = updatedCards.map(c => parseInt(c.getAttribute("data-old-pos"), 10));

        // Submit PATCH /api/ranking/{rid}/reorder to save layout reorder
        updateStatus("Reordenando...", "checking");
        try {
          const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}/reorder`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ order: newOrder })
          });
          if (res.ok) {
            showStatusMessage("Ordem atualizada!", "success");
            // Reload the details to sync list and live preview instantly
            await loadRankingDetails(activeRankingId);
          } else {
            throw new Error("Erro na reordenação");
          }
        } catch (err) {
          console.error("Erro ao reordenar ranking:", err);
          showStatusMessage("Erro ao reordenar", "error");
          checkApiConnection();
        }
      }
    });

    // Clicar no card seleciona a posição para edição
    card.addEventListener("click", () => {
      if (!planejandoNovo && activePositionEditing && activePositionEditing !== item.posicao && itemAtualExiste()) {
        // Garante que o que está no editor vá para o item anterior antes de
        // trocar de card (o POST captura os valores antes do await).
        void saveCurrentItemEditorData();
      }
      activePositionEditing = item.posicao;
      planejandoNovo = false;
      registrarEdicaoManual(item.posicao);
      populateFormWithItem(item);
    });

    rankingItemsList.appendChild(card);
  });
}

// Trava de criação: evita duplo clique / POST duplicado enquanto o projeto nasce.
let criandoProjeto = false;

function focarTituloGeralDoProjeto() {
  if (!globalTitleInput) return;
  if (typeof globalTitleInput.scrollIntoView === "function") {
    globalTitleInput.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  globalTitleInput.focus();
  if (typeof globalTitleInput.select === "function") globalTitleInput.select();
}

function focarBotaoNovoProjeto() {
  if (!btnNewRanking) return;
  if (typeof btnNewRanking.scrollIntoView === "function") {
    btnNewRanking.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  btnNewRanking.focus();
}

// Criação imediata (Novo Ranking / Novo Vídeo, atalhos N/V e fallback do
// Enter no YouTube): POST /api/ranking sem formulário intermediário, seleciona
// o projeto novo, carrega os detalhes e foca o campo Título Geral para digitar.
async function criarProjetoImediato(tipo) {
  if (criandoProjeto) return;
  criandoProjeto = true;

  const tipoNorm = normalizarTipoProjeto(tipo || createProjectType);
  const isVideo = tipoNorm === "montagem";
  createProjectType = tipoNorm;
  chrome.storage.local.set({ [PROJETO_TIPO_STORAGE_KEY]: tipoNorm });
  atualizarPainelCriacao();

  try {
    // Marca dos NOVOS projetos (preferência local). Seleção inativa/inexistente
    // bloqueia a criação com aviso — nunca cai em "Sem marca" em silêncio.
    let marcaCriacao = null;
    const marcaIdSel = marcaSelecionadaId || "";
    if (marcaIdSel) {
      if (!marcasCarregadas) await loadMarcas();
      marcaCriacao = marcasLista.find((m) => m.id === marcaIdSel) || null;
      if (marcasCarregadas && (!marcaCriacao || !marcaCriacao.ativo)) {
        renderMarcaNovaSelect();
        showStatusMessage(
          marcaCriacao
            ? `Marca "${marcaCriacao.nome}" está inativa — reselecione a marca para novos projetos`
            : "Marca selecionada não existe mais — reselecione a marca para novos projetos",
          "error",
          true
        );
        if (marcaNovaSelect) { try { marcaNovaSelect.focus(); } catch (e) { /* ignore */ } }
        return;
      }
    }

    let defaultMusic = null;
    const todasMusicas = Array.isArray(availableMusicList) ? availableMusicList : [];
    if (marcaIdSel) {
      // Só músicas do preset da marca (vazia => nenhuma).
      const permitidas = marcaCriacao && Array.isArray(marcaCriacao.musicas) ? marcaCriacao.musicas : [];
      const disponiveis = permitidas.filter((f) => todasMusicas.some((m) => m && m.file === f));
      if (disponiveis.length > 0) {
        defaultMusic = disponiveis[Math.floor(Math.random() * disponiveis.length)];
      }
    } else if (todasMusicas.length > 0) {
      const randomIndex = Math.floor(Math.random() * todasMusicas.length);
      defaultMusic = todasMusicas[randomIndex].file;
    }

    // Sem `quantidade`: o projeto nasce vazio e cresce a cada Enter.
    // Todo projeto novo é decrescente; `ordem` só vai para ranking.
    const payload = {
      // Ranking mantém o preset "RANKING"; vídeo fica sem título por padrão.
      titulo_geral: isVideo ? "" : "RANKING",
      tipo: tipoNorm,
      trilha_modo: TRILHA_MODO_PRESET
    };
    if (!isVideo) {
      payload.ordem = "decrescente";
    }
    if (marcaIdSel) {
      payload.marca_id = marcaIdSel;
    }
    if (defaultMusic) {
      payload.trilha_fundo = defaultMusic;
    }

    const res = await fetch(`${API_URL}/api/ranking`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      let detalhe = "";
      try {
        const errText = await res.text();
        console.error("Erro ao criar projeto:", res.status, errText);
        try {
          const j = JSON.parse(errText);
          detalhe = typeof j.detail === "string" ? j.detail : (j.detail ? JSON.stringify(j.detail) : "");
        } catch (e2) { detalhe = ""; }
      } catch (e) { /* ignore */ }
      throw new Error(detalhe ? `${detalhe} (HTTP ${res.status})` : `HTTP ${res.status}`);
    }
    const newRanking = await res.json();

    activeRankingId = newRanking.id;
    // Nasce sem posições: zerar aqui evita herdar a posição em edição do
    // projeto anterior, que não existe neste.
    activePositionEditing = null;
    planejandoNovo = true;
    chrome.storage.local.set({ lastRankingId: activeRankingId });
    showStatusMessage(
      isVideo
        ? "Vídeo criado! Título opcional — Z início · X fim."
        : "Ranking criado! Digite o título para começar.",
      "success"
    );

    await loadRankings();
    await loadRankingDetails(activeRankingId);
    focarTituloGeralDoProjeto();
  } catch (e) {
    console.error("Erro em criarProjetoImediato:", e);
    showStatusMessage(
      (isVideo ? "Falha ao criar o vídeo" : "Falha ao criar o ranking") +
        (e && e.message ? `: ${e.message}` : ""),
      "error",
      true
    );
  } finally {
    criandoProjeto = false;
  }
}

// Usada pelo fallback do Enter no YouTube quando ainda não há projeto.
async function createNewRanking() {
  return criarProjetoImediato(createProjectType);
}

// ── Posições dinâmicas ──
// O ranking não tem mais posições pré-alocadas: cada uma é criada sob demanda
// (Enter no YouTube ou botão "+ Nova posição") e pode ser apagada a qualquer
// hora. A lista lateral do vídeo é desenhada só na hora de gerar, quando o
// total já é conhecido.

function itemAtualExiste() {
  return !!(activeRankingData && activeRankingData.itens &&
    activeRankingData.itens.some((it) => it.posicao === activePositionEditing));
}

async function criarNovaPosicao({ silencioso = false, salvarAntes = true } = {}) {
  if (!activeRankingId) {
    showStatusMessage("Crie um projeto primeiro!", "error");
    return null;
  }
  try {
    // O que está no editor (título/trim/altura/tarja) precisa ir para o item
    // atual ANTES de abrir a próxima posição; senão, ao voltar para ele, o
    // backend devolve os valores antigos e a barra/valores parecem trocar.
    if (salvarAntes && itemAtualExiste()) {
      await saveCurrentItemEditorData();
    }
    const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}/items`, {
      method: "POST",
      headers: { "Content-Type": "application/json" }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const nova = await res.json();

    activePositionEditing = nova.posicao;
    planejandoNovo = false;
    registrarEdicaoManual(nova.posicao);
    await loadRankingDetails(activeRankingId);
    populateFormWithItem(nova);
    // Se há um vídeo do YouTube aberto na aba, já preenche o link do novo
    // corte (item vazio) e o preview, em vez de deixar o editor sem link.
    void updateActiveTabInfo(true);
    if (!silencioso) showStatusMessage(`Posição #${nova.posicao} criada`, "success");
    return nova;
  } catch (e) {
    console.error("Erro ao criar posição:", e);
    showStatusMessage("Falha ao criar a posição", "error");
    return null;
  }
}

async function apagarPosicao(posicao) {
  if (!activeRankingId) return;
  try {
    const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}/items/${posicao}`, {
      method: "DELETE"
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    // O backend renumera 1..N, então a posição em edição pode ter mudado de
    // significado. Volta para a anterior (ou nenhuma, se a lista esvaziou).
    const restantes = (await res.json()).itens || [];
    if (restantes.length === 0) {
      activePositionEditing = null;
      itemEditorSection.style.display = "none";
    } else if (activePositionEditing >= posicao) {
      activePositionEditing = Math.max(1, Math.min(posicao, restantes.length));
    }

    try { await chrome.storage.local.remove("panelEditing"); } catch (e) { /* ignore */ }
    planejandoNovo = true;
    await loadRankingDetails(activeRankingId);
    // loadRankingDetails nao repopula se a posicao ativa ainda existe; apos
    // apagar a ultima posicao o editor ficava com os dados do item apagado.
    const itemRestante = ((activeRankingData && activeRankingData.itens) || []).find((it) => it.posicao === activePositionEditing);
    if (itemRestante) populateFormWithItem(itemRestante);
    else limparEditorItem();
    showStatusMessage("Posição apagada", "success");
  } catch (e) {
    console.error("Erro ao apagar posição:", e);
    showStatusMessage("Falha ao apagar a posição", "error");
  }
}

async function autoAssignTabVideoToPosition(posicao, url, title) {
  if (!activeRankingId) {
    showStatusMessage("Selecione um projeto primeiro!", "error");
    return;
  }

  updateStatus("Salvando item...", "checking");

  try {
    // If the card already has the exact same link, we keep its parameters (so clicking it doesn't overwrite edits!).
    // Otherwise, we default the new video to 0s-10s trim and 150px Y offset.
    const existingItem = activeRankingData && activeRankingData.itens ? activeRankingData.itens.find(it => it.posicao === posicao) : null;
    const sameVideo = existingItem && existingItem.link === url;
    
    const trimInicio = sameVideo ? (existingItem.trim_inicio_s !== undefined ? existingItem.trim_inicio_s : 0.0) : 0.0;
    const trimFim = sameVideo ? (existingItem.trim_fim_s !== undefined ? existingItem.trim_fim_s : 10.0) : 10.0;
    const videoY = sameVideo ? (existingItem.video_y !== undefined ? existingItem.video_y : 150) : 150;
    const narration = sameVideo ? (existingItem.narracao_texto || "") : "";
    const transicaoSfx = sameVideo ? (existingItem.transicao_sfx || "click") : "click";
    const transicaoTipo = sameVideo ? (existingItem.transicao_tipo || "fade_preto") : "fade_preto";
    const tarja = sameVideo ? (existingItem.tarja || null) : null;

    const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}/items/${posicao}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        link: url,
        titulo_item: sameVideo ? (existingItem.titulo_item || "") : "",
        trim_inicio_s: trimInicio,
        trim_fim_s: trimFim,
        video_y: videoY,
        narracao_texto: narration,
        transicao_sfx: transicaoSfx,
        transicao_tipo: transicaoTipo,
        tarja: tarja
      })
    });

    if (!res.ok) throw new Error("Falha ao atualizar");
    
    showStatusMessage(`Posição ${posicao} atualizada!`, "success");
    await checkApiConnection();
    await loadRankingDetails(activeRankingId);

    // After updating, immediately load this item's details into the editor form!
    if (activeRankingData && activeRankingData.itens) {
      const updatedItem = activeRankingData.itens.find(it => it.posicao === posicao);
      if (updatedItem) {
        populateFormWithItem(updatedItem);
      }
    }
  } catch (e) {
    console.error(e);
    showStatusMessage(`Erro ao atualizar posição ${posicao}`, "error");
    checkApiConnection();
  }
}

// Ações pedidas pelo HUD da página do YouTube (cards / atalhos).
async function editarItemDoHud(posicao) {
  const pos = Number(posicao) || 1;
  try {
    const st = await chrome.storage.local.get("lastRankingId");
    if (st && st.lastRankingId && st.lastRankingId !== activeRankingId) {
      activeRankingId = st.lastRankingId;
      if (rankingSelect) rankingSelect.value = activeRankingId;
    }
  } catch (e) { /* ignore */ }
  if (!activeRankingId) return;
  if (!planejandoNovo && activePositionEditing && activePositionEditing !== pos && itemAtualExiste()) {
    await saveCurrentItemEditorData();
  }
  await loadRankingDetails(activeRankingId);
  if (!activeRankingData) return;
  const item = (activeRankingData.itens || []).find((it) => it.posicao === pos);
  if (!item) return;
  activePositionEditing = pos;
  planejandoNovo = false;
  registrarEdicaoManual(pos);
  populateFormWithItem(item);
  renderRankingItems(activeRankingData);
  updateLivePreviewItems();
  if (itemEditorSection && typeof itemEditorSection.scrollIntoView === "function") {
    itemEditorSection.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  // Sem itemTitleInput.focus(): o foco fica na pagina do YouTube para Z/X/Enter
  // continuarem funcionando logo apos clicar no card do HUD.
}

function executarPendingParentAction() {
  if (!pendingParentAction) return;
  const acao = pendingParentAction;
  pendingParentAction = null;
  if (acao.type === "MP_FOCUS_TITLE") {
    if (activeRankingData) focarTituloGeralDoProjeto();
  } else if (acao.type === "MP_EDIT_ITEM") {
    if (activeRankingData) void editarItemDoHud(acao.posicao);
  }
}

function populateFormWithItem(item) {
  if (!item) return;
  const link = (item.link || "").trim();
  itemTitleInput.value = item.titulo_item || "";
  itemUrlInput.value = link;

  // Max do slider = duração REAL do vídeo quando conhecida; para Shorts/links
  // sem duração não usamos mais 180 fixo (deixava o trilho 2.2–8.0 com ~3% de
  // largura e os thumbs desalinhados): usamos um envelope em volta do trecho
  // até a duração real chegar.
  const duracaoItem = duracaoValida(item.duracao_original_s);
  const inicioRaw = Number(item.trim_inicio_s);
  const fimRaw = Number(item.trim_fim_s);
  const inicio = Number.isFinite(inicioRaw) ? inicioRaw : 0;
  const fim = Number.isFinite(fimRaw) ? fimRaw : 0;
  editorDuracaoReal = duracaoItem;
  editorDuracaoUrl = link;
  const maxInicial = duracaoItem || calcularMaxFallback(inicio, fim);
  definirMaxSliders(maxInicial);
  trimInicioSlider.value = String(trimToStep(Math.min(Math.max(inicio, 0), maxInicial)));
  trimFimSlider.value = String(trimToStep(Math.min(Math.max(fim, 0), maxInicial)));
  const trimAplicado = updateDoubleSlider(true);

  // Altura do vídeo do item (default do backend é VIDEO_Y_DEFAULT = 150).
  const videoYItemRaw = item.video_y === null || item.video_y === undefined
    ? 150 : Number(item.video_y);
  const videoYItem = Number.isFinite(videoYItemRaw)
    ? Math.max(-800, Math.min(800, Math.round(videoYItemRaw))) : 150;
  if (videoYInput) videoYInput.value = String(videoYItem);
  if (videoYVal) videoYVal.textContent = videoYItem + "px";

  // Show editor panel and configure title
  itemEditorSection.style.display = "flex";
  itemEditorTitle.textContent = isProjetoVideo(activeRankingData)
    ? `Corte #${item.posicao}`
    : `Posição #${item.posicao}`;

  // Tarja é só leitura na UI (sem controles no editor), mas continua visível no preview.
  updateLivePreviewTarjaDOM(item);

  // Render video preview in real time
  currentTabVideoUrl = link;
  triggerLivePreviewLoading(link, item.titulo_item, trimAplicado ? trimAplicado.valStart : inicio);

  // Descobre a duração real (API e/ou aba do YouTube) sem sobrescrever o trim
  // que o item já tinha.
  if (link && !duracaoItem) {
    void buscarDuracaoDoEditor(link);
  }

  // Refresh items list view to highlight active editing item
  if (activeRankingData) {
    renderRankingItems(activeRankingData);
    updateLivePreviewItems();
  }

  showStatusMessage("Dados carregados no formulário!", "success");
}

async function queueAndProcessRanking() {
  if (!activeRankingId) return;

  try {
    updateStatus("Enfileirando...", "checking");
    
    // Só este projeto vai para a fila. Antes havia também um POST em
    // /api/ranking/process, que varre a lista e enfileira TODO rascunho em
    // "editando" — gerar um vídeo arrastava junto todos os outros. Era
    // inofensivo até a trava de edição existir; com ela, cada rascunho
    // enfileirado virava somente leitura (cor não salvava, Enter não gravava).
    // A chamada era redundante: o worker varre "na_fila" sozinho, sem parar.
    const queueRes = await fetch(`${API_URL}/api/ranking/${activeRankingId}/queue`, { method: "POST" });
    if (!queueRes.ok) throw new Error("Erro ao enfileirar");

    showStatusMessage("Ranking enfileirado! Renderização iniciada.", "success");
    await checkApiConnection();
    await refreshRankingStatuses();
    await loadRankingDetails(activeRankingId);
    // Volta ao topo, em Novo Ranking, sem criar nada: N depois cria o próximo.
    focarBotaoNovoProjeto();
  } catch (e) {
    console.error(e);
    showStatusMessage("Erro ao processar ranking", "error");
    checkApiConnection();
  }
}

// ── Tab Management & YouTube Scraper ──
async function consultarDadosDoVideoNaAba(tab) {
  if (!tab || !tab.id) return null;
  const tabUrl = tab.url || "";
  if (!tabUrl || (!tabUrl.includes("youtube.com") && !tabUrl.includes("youtu.be") && !tabUrl.includes("instagram.com"))) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const video = document.querySelector("video");
        if (!video) return null;
        return {
          duration: Number.isFinite(video.duration) ? video.duration : null,
          currentTime: Number.isFinite(video.currentTime) ? video.currentTime : null
        };
      }
    });
    return results && results[0] && results[0].result ? results[0].result : null;
  } catch (e) {
    console.warn("Could not query tab details directly:", e);
    return null;
  }
}

async function updateActiveTabInfo(force = false) {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs && tabs.length > 0 ? tabs[0] : null;
  if (!tab || !tab.url) {
    if (!itemUrlInput.value) {
      showNoVideoDetected();
    }
    return;
  }

  const url = tab.url;
  const title = tab.title || "";

  const isYouTube = url.includes("youtube.com/watch") || url.includes("youtube.com/shorts") || url.includes("youtu.be/");
  const isInstagram = url.includes("instagram.com/reel/") || url.includes("instagram.com/p/");

  if (!isYouTube && !isInstagram) {
    if (!itemUrlInput.value) {
      showNoVideoDetected();
    }
    return;
  }

  const cleanedTitle = title.replace(/ - YouTube$/, "").replace(/^\(\d+\)\s+/, "");
  const urlMudou = currentTabVideoUrl !== url;
  currentTabVideoUrl = url;
  currentTabVideoTitle = cleanedTitle;

  if (!activeRankingData) return;

  const editorUrl = itemUrlInput.value.trim();
  const ehMesmoVideo = !!editorUrl && sameVideoUrl(editorUrl, url);
  // Só preenche o link quando o item em edição ainda não tem link (ex.: nova
  // posição). Antes o link do item salvo era sobrescrito pelo vídeo da aba,
  // e junto ia o max/valores do trim, defasando o slider.
  const editorSemLink = !editorUrl && !!activePositionEditing && itemAtualExiste();

  if (!ehMesmoVideo && !editorSemLink) return;
  if (!force && !urlMudou && ehMesmoVideo && editorDuracaoReal) return;

  if (editorSemLink) {
    itemUrlInput.value = url;
    const curItem = activeRankingData.itens.find((it) => it.posicao === activePositionEditing);
    if (curItem && !curItem.link) curItem.link = url;
    editorDuracaoReal = null;
    editorDuracaoUrl = url;
  }

  const dadosAba = await consultarDadosDoVideoNaAba(tab);
  if (dadosAba && duracaoValida(dadosAba.duration)) {
    aplicarDuracaoConhecida(dadosAba.duration, url);
  } else if (!editorDuracaoReal) {
    void fetchVideoDurationAndSetupSlider(url);
  }

  const editorUrlAtual = itemUrlInput.value.trim();
  if (editorUrlAtual) {
    const tempoAtual = parseFloat(trimInicioSlider.value);
    triggerLivePreviewLoading(
      editorUrlAtual,
      itemTitleInput.value.trim(),
      Number.isFinite(tempoAtual) ? tempoAtual : null
    );
  }
}

// Tenta descobrir a duração real primeiro na aba do YouTube (cobre Shorts que
// o yt-dlp/backend não resolvem) e, se não der, na API. Em nenhum caso os
// valores do trim são zerados: só o max é corrigido e o trecho é preservado.
async function buscarDuracaoDoEditor(url) {
  if (!url || !activeRankingId) return null;
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs && tabs[0];
    if (tab && tab.id && tab.url && sameVideoUrl(tab.url, url)) {
      const dados = await consultarDadosDoVideoNaAba(tab);
      const durAba = dados ? duracaoValida(dados.duration) : null;
      if (durAba) {
        const r = aplicarDuracaoConhecida(durAba, url);
        if (r) return durAba;
      }
    }
  } catch (e) { /* sem aba acessível */ }
  return fetchVideoDurationAndSetupSlider(url);
}

async function fetchVideoDurationAndSetupSlider(url) {
  if (!url) return null;
  try {
    const res = await fetch(`${API_URL}/api/ranking/items/duracao`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ link: url })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const dur = duracaoValida(data.duracao);
    if (!dur) return null;
    // Resposta atrasada de outro item/vídeo não pode mexer no slider atual.
    const editorUrl = itemUrlInput.value.trim();
    if (!editorUrl || !sameVideoUrl(editorUrl, url)) return dur;
    aplicarDuracaoConhecida(dur, url);
    return dur;
  } catch (e) {
    console.error("Erro ao obter duração do vídeo da API:", e);
    return null;
  }
}

function showNoVideoDetected() {
  currentTabVideoUrl = "";
  currentTabVideoTitle = "";
  // Não esconde o preview aqui: o painel pode estar editando um item salvo
  // (ou uma posição nova) mesmo sem aba do YouTube ativa. Quem esconde o
  // preview é hideRankingDetails/loadRankingDetails sem itens.
}

function extractVideoId(url) {
  if (!url) return null;
  if (url.includes("shorts/")) {
    return url.split("shorts/")[1].split("?")[0].split("&")[0];
  }
  if (url.includes("v=")) {
    return url.split("v=")[1].split("&")[0];
  }
  if (url.includes("youtu.be/")) {
    return url.split("youtu.be/")[1].split("?")[0];
  }
  if (url.includes("/reel/")) {
    return url.split("/reel/")[1].split("/")[0].split("?")[0].split("&")[0];
  }
  if (url.includes("/p/")) {
    return url.split("/p/")[1].split("/")[0].split("?")[0].split("&")[0];
  }
  return null;
}

// ── Real-time 9:16 Live Preview ──
let previewBadgeTimer = null;

function layoutModoEfetivo(url) {
  let modo = activeRankingData ? activeRankingData.layout_modo || "auto" : "auto";
  if (modo === "auto") {
    return url && (url.includes("/shorts/") || url.includes("/reel/")) ? "shorts" : "horizontal";
  }
  return modo === "shorts" ? "shorts" : "horizontal";
}

function montarCadeiaThumb(url) {
  const videoId = extractVideoId(url);
  if (!videoId) return [];
  // Shorts: `oar2` é a miniatura vertical real; nos vídeos comuns, a melhor
  // resolução disponível. A cadeia de onerror evita ficar em branco quando
  // uma delas responde 404.
  const isShorts = /\/shorts\/|\/reel\//.test(url);
  if (isShorts) {
    return [
      `https://img.youtube.com/vi/${videoId}/oar2.jpg`,
      `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
      `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`
    ];
  }
  return [
    `https://img.youtube.com/vi/${videoId}/maxresdefault.jpg`,
    `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`,
    `https://img.youtube.com/vi/${videoId}/mqdefault.jpg`
  ];
}

function carregarThumbFallback(url) {
  const cadeia = montarCadeiaThumb(url);
  livePreviewFallback.onerror = null;
  if (!cadeia.length) {
    livePreviewFallback.style.display = "none";
    livePreviewFallback.removeAttribute("src");
    return;
  }
  let idx = 0;
  const tentarProxima = () => {
    if (idx >= cadeia.length) {
      livePreviewFallback.onerror = null;
      livePreviewFallback.style.display = "none";
      return;
    }
    livePreviewFallback.src = cadeia[idx++];
  };
  livePreviewFallback.onerror = tentarProxima;
  livePreviewFallback.style.display = "block";
  tentarProxima();
}

function triggerLivePreviewLoading(url, title, time = null) {
  if (!activeRankingId) return;
  if (previewBadgeTimer) {
    clearTimeout(previewBadgeTimer);
    previewBadgeTimer = null;
  }
  livePreviewArea.style.display = "flex";

  const urlLimpa = (url || "").trim();
  if (!urlLimpa) {
    limparMidiaPreview();
    updateLivePreviewOverlay();
    updateLivePreviewItems();
    return;
  }

  previewLoadingBadge.style.display = "inline";
  livePreviewFrame.style.opacity = "0";
  livePreviewFallback.style.opacity = "1";
  livePreviewFallback.style.display = "block";

  // Thumbnail do YouTube aparece de imediato; o frame do backend entra por
  // cima quando (e se) carregar.
  carregarThumbFallback(urlLimpa);

  const layoutModo = layoutModoEfetivo(urlLimpa);
  livePreviewBlurBg.style.display = layoutModo === "shorts" ? "none" : "block";
  livePreviewBlurBg.style.opacity = "0";

  // Load high-quality frame from backend
  const tempoNum = Number(time);
  let frameUrl = `${API_URL}/api/frame?url=${encodeURIComponent(urlLimpa)}`;
  if (time !== null && Number.isFinite(tempoNum)) {
    frameUrl += `&t=${tempoNum.toFixed(1)}`;
  }
  frameUrl += `&v=${Date.now()}`;
  livePreviewFrame.src = frameUrl;
  livePreviewBlurBg.src = frameUrl;
  // Se o backend demorar/404ar (comum em Shorts), o "Carregando..." não pode
  // ficar preso para sempre: a thumbnail já está visível.
  previewBadgeTimer = setTimeout(() => {
    previewBadgeTimer = null;
    previewLoadingBadge.style.display = "none";
  }, 12000);
  
  updateLivePreviewOverlay();
  updateLivePreviewItems();
}

function updateLivePreviewOverlay() {
  if (!activeRankingData) return;
  if (activeRankingData.overlay) {
    livePreviewOverlay.src = `${API_URL}/api/overlay/${activeRankingData.overlay}`;
    livePreviewOverlay.style.display = "block";
  } else {
    livePreviewOverlay.style.display = "none";
    livePreviewOverlay.src = "";
  }
}

function updateLivePreviewItems() {
  if (!livePreviewItemsList) return;
  livePreviewItemsList.innerHTML = "";
  
  if (!activeRankingData) return;

  // Title rendering
  const title = (activeRankingData.titulo_geral || "").trim();
  if (livePreviewTitle) {
    // Marca com mostrar_titulo=false: o título vira só nome de arquivo e não
    // aparece no preview (nem no render).
    const marcaProj = activeRankingData.marca;
    if (marcaProj && marcaProj.mostrar_titulo === false) {
      livePreviewTitle.style.display = "none";
      livePreviewTitle.innerHTML = "";
    } else {
      livePreviewTitle.style.display = "";
      const titleY = activeRankingData.title_y || 220;
    livePreviewTitle.style.top = `${(titleY / 19.2)}%`;
    
    const fontLabel = activeRankingData.font || "Padrão";
    const fontFamily = fontLabel === "Manuscrita" ? "MoviePyManuscrita" : fontLabel === "Estilo 1" ? "Times New Roman" : fontLabel === "Estilo 2" ? "Arial" : "MoviePyPadrao";
    livePreviewTitle.style.fontFamily = fontFamily;

    const corLabel = activeRankingData.cor_titulo || COR_TITULO_PRESET;
    const targetColor = CORES_HEX[corLabel] || "#FFFFFF";

    if (!title) {
      livePreviewTitle.textContent = "Digite um título...";
      livePreviewTitle.style.color = "#FFFFFF";
    } else {
      const lines = title.split("\n").map(l => l.trim()).filter(l => l);
      if (lines.length > 1) {
        livePreviewTitle.style.color = "";
        livePreviewTitle.innerHTML = "";
        
        const span1 = document.createElement("span");
        span1.textContent = lines[0];
        span1.style.color = "#FFFFFF";
        span1.style.display = "block";
        
        const span2 = document.createElement("span");
        span2.textContent = lines.slice(1).join(" ");
        span2.style.color = targetColor;
        span2.style.display = "block";
        
        livePreviewTitle.appendChild(span1);
        livePreviewTitle.appendChild(span2);
      } else {
        livePreviewTitle.textContent = title;
        livePreviewTitle.style.color = "#FFFFFF"; // If only 1 line, always white
      }
    }
    }
  }

  // Vídeo (montagem) não desenha a lista lateral no preview.
  if (isProjetoVideo(activeRankingData)) {
    livePreviewItemsList.innerHTML = "";
    livePreviewItemsList.style.display = "none";
    return;
  }
  livePreviewItemsList.style.display = "";

  // Items positioning
  const itensY = activeRankingData.itens_y || 820;
  livePreviewItemsList.style.top = `${(itensY / 19.2)}%`;

  // Sort and render items (always show 1 at the top, N at the bottom)
  const sorted = [...activeRankingData.itens].sort((a, b) => a.posicao - b.posicao);

  const COLORIDO_COLORS = ["#00FF66", "#FFD400", "#FF3333", "#FF2D95", "#8B5CF6", "#00BDFF", "#FF7F00", "#FF00FF", "#A3E635", "#14B8A6"];
  const esquema = activeRankingData.esquema_cores || "colorido";
  const isColorido = esquema === "colorido";
  const colorMap = {
    roxo_verde: { past: '#8B5CF6', current: '#00FF66' },
    azul_amarelo: { past: '#3B82F6', current: '#FFD400' },
    cinza_ciano: { past: '#A1A1AA', current: '#00BDFF' },
    rosa_roxo: { past: '#FF2D95', current: '#8B5CF6' },
    amarelo_verde: { past: '#FFD400', current: '#00FF66' }
  };
  const colors = colorMap[esquema] || colorMap.roxo_verde;

  sorted.forEach((it) => {
    const isActive = it.posicao === activePositionEditing;
    let displayTitle = it.titulo_item || `Item ${it.posicao}`;
    
    if (isActive) {
      displayTitle = itemTitleInput.value.trim() || displayTitle;
    }

    const itemDiv = document.createElement("div");
    itemDiv.className = "live-preview-item";
    
    let textColor = "#FFFFFF";
    let numStyle = "";
    if (isColorido) {
      const numColor = COLORIDO_COLORS[(it.posicao - 1) % COLORIDO_COLORS.length];
      numStyle = ` style="color: ${numColor} !important;"`;
    } else {
      const numColor = isActive ? colors.current : colors.past;
      numStyle = ` style="color: ${numColor} !important;"`;
    }
    
    itemDiv.innerHTML = `
      <span class="live-preview-item-num"${numStyle}>${it.posicao}.</span>
      <span class="live-preview-item-text" style="color: ${textColor} !important;">${escapeHtml(displayTitle)}</span>
    `;
    livePreviewItemsList.appendChild(itemDiv);
  });
}

function updateLivePreviewPlacement() {
  if (!livePreviewFrame || !livePreviewFrame.naturalWidth) return;

  const imgW = livePreviewFrame.naturalWidth;
  const imgH = livePreviewFrame.naturalHeight;

  // _SHORTS_SCALE espelha RANKING_SHORTS_SCALE_RATIO no backend.
  const _W = 1080, _H = 1920, _VSCALE = 0.937, _HSCALE = 1.65, _SHORTS_SCALE = 1.0;
  const activeItem = activeRankingData && activeRankingData.itens ? activeRankingData.itens.find(it => it.posicao === activePositionEditing) : null;
  // Altura vertical editável no editor do item (slider "Altura do vídeo");
  // default 150 igual ao VIDEO_Y_DEFAULT do backend quando o item não tem o campo.
  const videoYRaw = activeItem && activeItem.video_y != null ? Number(activeItem.video_y) : 150;
  const videoY = Number.isFinite(videoYRaw) ? videoYRaw : 150;
  const urlPreview = (activeItem && activeItem.link) || itemUrlInput.value.trim() || "";
  const layoutModo = layoutModoEfetivo(urlPreview);

  const isHorizontal = imgW > imgH;
  let dispW, dispH;

  if (layoutModo === "shorts") {
    // Modo Shorts: largura travada no quadro (parede a parede), altura livre —
    // igual ao scale={WIDTH}:-2 do backend. A sobra lateral de 0.937 existia
    // para a borda da máscara antiga aparecer; a máscara atual não tem borda.
    dispW = _SHORTS_SCALE * _W;
    dispH = dispW * (imgH / imgW);
  } else {
    // Modo Horizontal (Live): Horizontal usa _HSCALE (1.65), Vertical usa _VSCALE (0.937)
    if (!isHorizontal) {
      dispH = _VSCALE * _H;
      dispW = dispH * (imgW / imgH);
    } else {
      dispW = _HSCALE * _W;
      dispH = dispW * (imgH / imgW);
    }
  }

  const wPct = (dispW / _W) * 100;
  const hPct = (dispH / _H) * 100;
  const yOff = (videoY / _H) * 100;

  livePreviewFrame.style.position = 'absolute';
  livePreviewFrame.style.left = '50%';
  livePreviewFrame.style.top = `calc(50% + ${yOff}%)`;
  livePreviewFrame.style.width = `${wPct}%`;
  livePreviewFrame.style.height = `${hPct}%`;
  livePreviewFrame.style.objectFit = 'fill'; // reset
  livePreviewFrame.style.objectPosition = '50% 50%'; // reset
  livePreviewFrame.style.transform = 'translate(-50%, -50%)';
  
  if (livePreviewBlurBg) {
    if (layoutModo === "shorts") {
      livePreviewBlurBg.style.display = 'none';
    } else {
      if (livePreviewFrame.src && !livePreviewFrame.src.includes('undefined')) {
        livePreviewBlurBg.style.display = 'block';
      }
    }
  }
}

// ── Helper UI Status ──
let statusTimeout;
// ── 409 = projeto travado (na fila ou renderizando) ──
// As rotas de mutação fazem `if (res.ok) {...}` sem else, então um 409 passava
// batido: você mexia no slider durante o render e simplesmente não acontecia
// nada, sem aviso nenhum. Interceptamos num lugar só, em vez de espalhar um
// else por ~15 handlers idênticos. A resposta segue intacta para quem chamou.
const fetchOriginal = window.fetch.bind(window);
window.fetch = async (...args) => {
  const res = await fetchOriginal(...args);
  if (res.status === 409) {
    try {
      const { detail } = await res.clone().json();
      if (detail) showStatusMessage(detail, "error", true);
    } catch (e) {
      /* 409 sem corpo JSON: deixa o chamador tratar do jeito dele */
    }
  }
  return res;
};

// Mensagem prioritária (ex.: "A montagem está renderizando") não pode ser
// atropelada pelo "Erro ao salvar X" genérico que o chamador dispara logo
// depois — a específica é a que explica o que de fato aconteceu.
let statusPrioritarioAte = 0;

function showStatusMessage(text, type = "success", prioritario = false) {
  const agora = Date.now();
  if (!prioritario && agora < statusPrioritarioAte) return;
  if (prioritario) statusPrioritarioAte = agora + 3000;

  clearTimeout(statusTimeout);
  const originalMsg = connMsg.textContent;
  const originalClass = connDot.className;
  const originalColor = connMsg.style.color;

  connMsg.textContent = text;
  connMsg.style.color = type === "success" ? "var(--green)" : "var(--red)";
  connDot.className = `conn-dot ${type === "success" ? "online" : ""}`;

  statusTimeout = setTimeout(() => {
    connMsg.textContent = originalMsg;
    connMsg.style.color = originalColor;
    connDot.className = originalClass;
  }, 3000);
}

// ── Interactive Preview Tarja Math & Saving ──
async function saveCurrentItemEditorData() {
  if (!activeRankingId || !activeRankingData) return;
  if (!activePositionEditing) activePositionEditing = 1;
  if (!itemAtualExiste()) return;

  const posSalva = activePositionEditing;
  const itemAtual = (activeRankingData.itens || []).find((it) => it.posicao === posSalva) || null;
  const url = itemUrlInput.value.trim();
  const title = itemTitleInput.value.trim();
  const trimInicio = parseFloat(trimInicioSlider.value) || 0;
  const trimFim = parseFloat(trimFimSlider.value) || 10;
  // Campos que saíram da UI (narração, transição, tarja) são preservados
  // como estão no item, sem sobrescrever o que foi salvo antes. A altura do
  // vídeo vem do slider do editor do item (fallback para o valor salvo).
  const videoYRaw = videoYInput ? parseInt(videoYInput.value, 10) : NaN;
  const videoY = Number.isFinite(videoYRaw)
    ? Math.max(-800, Math.min(800, videoYRaw))
    : (Number(itemAtual && itemAtual.video_y) || 0);
  const narration = itemAtual && itemAtual.narracao_texto ? itemAtual.narracao_texto : null;
  const transicaoSfx = (itemAtual && itemAtual.transicao_sfx) || "none";
  const transicaoTipo = (itemAtual && itemAtual.transicao_tipo) || "default";
  const tarjaPayload = itemAtual && itemAtual.tarja ? itemAtual.tarja : null;

  try {
    const res = await fetch(`${API_URL}/api/ranking/${activeRankingId}/items/${posSalva}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        link: url,
        titulo_item: title,
        trim_inicio_s: trimInicio,
        trim_fim_s: trimFim,
        video_y: videoY,
        narracao_texto: narration,
        transicao_sfx: transicaoSfx,
        transicao_tipo: transicaoTipo,
        tarja: tarjaPayload
      })
    });
    if (res.ok) {
      const savedItem = await res.json();
      // Update local cache with exact saved item from backend
      if (activeRankingData && activeRankingData.itens) {
        const idx = activeRankingData.itens.findIndex(it => it.posicao === (savedItem.posicao || posSalva));
        if (idx !== -1) {
          activeRankingData.itens[idx] = savedItem;
        }
      }
      // O backend valida o link e preenche `duracao_original_s` ao salvar.
      // Aproveita a duração que chegou agora para corrigir o max do slider
      // sem perder o trecho que o usuário escolheu.
      if (activePositionEditing === (savedItem.posicao || posSalva)) {
        const linkSalvo = savedItem.link || url;
        const dur = duracaoValida(savedItem.duracao_original_s);
        if (dur && linkSalvo && sameVideoUrl(linkSalvo, url || linkSalvo) && editorDuracaoReal !== dur) {
          aplicarDuracaoConhecida(dur, linkSalvo);
        }
        // Se o backend clampeou o trim (ex.: fim maior que a duração real),
        // reflete o valor salvo nos dois inputs/trilho.
        const stSaved = Number(savedItem.trim_inicio_s);
        const enSaved = Number(savedItem.trim_fim_s);
        if (Number.isFinite(stSaved) && Number.isFinite(enSaved)) {
          const curSt = parseFloat(trimInicioSlider.value) || 0;
          const curEn = parseFloat(trimFimSlider.value) || 0;
          if (Math.abs(stSaved - curSt) > 0.051 || Math.abs(enSaved - curEn) > 0.051) {
            const maxAtual = parseFloat(trimInicioSlider.max) || 10;
            trimInicioSlider.value = String(trimToStep(Math.min(Math.max(stSaved, 0), maxAtual)));
            trimFimSlider.value = String(trimToStep(Math.min(Math.max(enSaved, 0), maxAtual)));
            updateDoubleSlider(true);
          }
        }
      }
      renderRankingItems(activeRankingData);
      updateLivePreviewItems();
      return savedItem;
    }
  } catch (err) {
    console.error("Erro ao salvar dados do formulário:", err);
  }
}

function updateLivePreviewTarjaDOM(item) {
  if (!livePreviewTarja) return;
  if (!item || !item.tarja || !item.tarja.ativo) {
    livePreviewTarja.style.display = "none";
    return;
  }
  const t = item.tarja;
  livePreviewTarja.style.display = "flex";
  livePreviewTarja.style.left = `${t.x * 100}%`;
  livePreviewTarja.style.top = `${t.y * 100}%`;
  livePreviewTarja.style.width = `${t.w * 100}%`;
  livePreviewTarja.style.height = `${t.h * 100}%`;
  livePreviewTarjaText.textContent = t.texto || "";
}

let dragMode = null; // 'move' or 'resize'
let dragStartX = 0, dragStartY = 0;
let dragOrigX = 0, dragOrigY = 0, dragOrigW = 0, dragOrigH = 0;

function startDrag(mode, e) {
  if (!activeRankingData || !activePositionEditing) return;
  const item = activeRankingData.itens.find(it => it.posicao === activePositionEditing);
  if (!item) return;

  dragMode = mode;
  dragStartX = e.clientX;
  dragStartY = e.clientY;

  const t = item.tarja || { x: 0.35, y: 0.45, w: 0.30, h: 0.07 };
  dragOrigX = t.x;
  dragOrigY = t.y;
  dragOrigW = t.w;
  dragOrigH = t.h;

  document.addEventListener("mousemove", onDragMove);
  document.addEventListener("mouseup", onDragUp);
  e.preventDefault();
}

function onDragMove(e) {
  if (!dragMode || !activeRankingData || !activePositionEditing) return;
  const item = activeRankingData.itens.find(it => it.posicao === activePositionEditing);
  if (!item) return;

  const rect = livePreviewContainer.getBoundingClientRect();
  if (!rect.width || !rect.height) return;

  const dx = (e.clientX - dragStartX) / rect.width;
  const dy = (e.clientY - dragStartY) / rect.height;

  if (!item.tarja) item.tarja = { ativo: true, texto: "", x: 0.35, y: 0.45, w: 0.30, h: 0.07 };

  if (dragMode === "move") {
    item.tarja.x = Math.max(0, Math.min(1 - item.tarja.w, dragOrigX + dx));
    item.tarja.y = Math.max(0, Math.min(1 - item.tarja.h, dragOrigY + dy));
  } else if (dragMode === "resize") {
    item.tarja.w = Math.max(0.05, Math.min(1 - item.tarja.x, dragOrigW + dx));
    item.tarja.h = Math.max(0.02, Math.min(1 - item.tarja.y, dragOrigH + dy));
  }

  updateLivePreviewTarjaDOM(item);
}

function onDragUp() {
  document.removeEventListener("mousemove", onDragMove);
  document.removeEventListener("mouseup", onDragUp);
  dragMode = null;
  saveCurrentItemEditorData();
}

async function getYouTubeActiveTabTime() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) return null;
  if (!tab.url || (!tab.url.includes("youtube.com") && !tab.url.includes("youtu.be"))) {
    showStatusMessage("Abra um vídeo no YouTube na aba ativa!", "error");
    return null;
  }

  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const video = document.querySelector("video");
        return video ? video.currentTime : null;
      }
    });
    return result ? result.result : null;
  } catch (err) {
    console.error("Erro ao injetar script de tempo:", err);
    showStatusMessage("Erro ao ler tempo da aba", "error");
    return null;
  }
}

// ── Atalhos de teclado (criação rápida 100% teclado) ──────────────────────
// N / Alt+N: cria um "Novo Ranking" na hora e foca o Título Geral
// V / Alt+V: cria um "Novo Vídeo" na hora e foca o Título Geral
// T / Alt+T: rola até e foca o Título Geral (do projeto selecionado)
// C / Alt+C: rola até a Cor do Título e cicla em loop (Branco > Amarelo > Preto > Vermelho > Verde > Azul > Rosa)
// G / Alt+G: gera o vídeo do projeto e volta ao topo em "Novo Ranking" (sem criar)
function abrirCriacao(tipo) { abrirCriacaoGlobal(tipo); }
function abrirCriacaoGlobal(tipo) {
  if (typeof window.__mpAbrirCriacao === "function") { window.__mpAbrirCriacao(tipo); return; }
  const b = document.getElementById(tipo === "montagem" ? "btnNewVideo" : "btnNewRanking");
  if (b) b.click();
}
(function () {
  const CORES_LOOP = ["Branco", "Amarelo", "Preto", "Vermelho", "Verde", "Azul", "Rosa"];
  function focarTituloGeral() {
    if (!globalTitleInput) return;
    globalTitleInput.scrollIntoView({ block: "center", behavior: "smooth" });
    globalTitleInput.focus();
    if (typeof globalTitleInput.select === "function") globalTitleInput.select();
    showStatusMessage("Editando título...", "success");
  }
  function ciclarCor() {
    if (!activeRankingId) { showStatusMessage("Selecione ou crie um projeto primeiro!", "error"); return; }
    if (!globalColorSelect) return;
    const campoCor = globalColorSelect.closest(".field") || globalColorSelect;
    if (typeof campoCor.scrollIntoView === "function") {
      campoCor.scrollIntoView({ block: "center", behavior: "smooth" });
    }
    const atual = globalColorSelect.value || COR_TITULO_PRESET;
    const idx = CORES_LOOP.indexOf(atual);
    const prox = CORES_LOOP[(idx + 1) % CORES_LOOP.length];
    globalColorSelect.value = prox;
    globalColorSelect.dispatchEvent(new Event("change", { bubbles: true }));
    try { globalColorSelect.focus({ preventScroll: true }); } catch (e) { globalColorSelect.focus(); }
    showStatusMessage("Cor do título: " + prox, "success");
  }
  async function gerarVideoEVoltar() {
    if (!activeRankingId) { showStatusMessage("Selecione ou crie um projeto primeiro!", "error"); return; }
    await queueAndProcessRanking();
    focarBotaoNovoProjeto();
    showStatusMessage("Pronto! N para novo ranking · V para novo vídeo", "success");
  }
  window.addEventListener("keydown", function (e) {
    if (e.repeat) return;
    if (e.ctrlKey || e.metaKey) return;
    const alvo = e.target;
    const digitando = alvo && (alvo.tagName === "INPUT" || alvo.tagName === "TEXTAREA" || alvo.tagName === "SELECT" || alvo.isContentEditable);
    const key = (e.key || "").toLowerCase();
    const comAlt = e.altKey;
    if ((!digitando && !comAlt) || comAlt) {
      const teclasPagina = ["n", "v", "t", "c", "e", "m", "i", "g", "z", "x", "\\", "o", "a", "b", "ç"];
      if (!teclasPagina.includes(key)) return;
      // Com foco no painel, os atalhos pertencem à página do YouTube (mesma
      // caixa central de título, Z/X etc.). Sem aba do YouTube, cai no local.
      const localPorTecla = {
        n: () => abrirCriacaoGlobal("ranking"),
        v: () => abrirCriacaoGlobal("montagem"),
        t: () => focarTituloGeral(),
        c: () => ciclarCor(),
        g: () => void gerarVideoEVoltar(),
        b: () => void ciclarMarcaNovaLocal(),
      };
      e.preventDefault();
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ source: "MOVIEPY_EMBED", type: "PAGE_KEY", key: key }, "*");
        return;
      }
      try {
        chrome.runtime.sendMessage({ type: "SIDEPANEL_PAGE_KEY", key: key }, (res) => {
          const semResposta = chrome.runtime.lastError;
          if (semResposta || !res || !res.ok) {
            const fn = localPorTecla[key];
            if (fn) fn();
          }
        });
      } catch (err) {
        const fn = localPorTecla[key];
        if (fn) fn();
      }
    }
  }, true);
})();