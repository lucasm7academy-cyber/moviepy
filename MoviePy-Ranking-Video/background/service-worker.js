/**
 * MoviePy Ranking/Vídeo - Background Service Worker
 *
 * Responsabilidades:
 *   1. Abrir o side panel quando o ícone da extensão é clicado.
 *   2. Responder ao PANEL_PING (permite a caixinha de título na página do YouTube).
 *   3. Salvar os atalhos Z/X/Enter direto no backend, mesmo com o side panel
 *      fechado: guarda início/fim em chrome.storage.local e, no Enter do título,
 *      cria a posição no projeto ativo (lastRankingId) via POST /items + POST /items/{pos}.
 *      Depois avisa o side panel (COMPANION_ITEM_ADDED) para ele atualizar a lista.
 *   4. Alimentar os cards do HUD na página do YouTube (cor, esquema de cores,
 *      música, novo ranking/vídeo, itens), salvando tudo no backend.
 */

const API_URL = "http://localhost:8090";
const PENDING_KEY = "companionPending";
// Marca escolhida para NOVOS projetos (local da extensão). "" = Sem marca
// (legado). Nunca é aplicada retroativamente ao projeto ativo.
const MARCA_SELECAO_KEY = "selectedMarcaId";

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
});

// Quando o projeto ativo muda (HUD ou painel), avisa o HUD das abas do YouTube
// e descarta o pending (início/fim) de um projeto antigo para não vazar corte
// de um projeto para outro.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes) return;
  if (Object.prototype.hasOwnProperty.call(changes, "lastRankingId")) {
    notificarAbas({ type: "HUD_REFRESH" });
    const novo = changes.lastRankingId.newValue || "";
    const antigo = changes.lastRankingId.oldValue || "";
    if (novo !== antigo) {
      // (antigo mantido só para detectar mudança real de valor)
      enfileirarPending(async () => {
        const p = await getPending();
        if (!p || (!p.rid && p.inicio == null && p.fim == null)) return;
        // Pending sem projeto ou de outro projeto: descarta. Pending já criado
        // no projeto novo (rid == novo) é preservado.
        if (!novo || p.rid !== novo) {
          await setPending({});
        }
      });
    }
  }
  if (Object.prototype.hasOwnProperty.call(changes, MARCA_SELECAO_KEY)) {
    notificarAbas({ type: "HUD_REFRESH" });
  }
});

// Extrai o ID do vídeo do YouTube (Shorts, watch, youtu.be, embed/live).
function extrairVideoId(url) {
  const s = String(url || "");
  if (!s) return "";
  let m = s.match(/\/shorts\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = s.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = s.match(/youtu\.be\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  m = s.match(/\/(?:embed|live)\/([A-Za-z0-9_-]{6,})/);
  if (m) return m[1];
  return "";
}

async function getPending() {
  try {
    const r = await chrome.storage.local.get(PENDING_KEY);
    return (r && r[PENDING_KEY]) || {};
  } catch (e) {
    return {};
  }
}

async function setPending(p) {
  try { await chrome.storage.local.set({ [PENDING_KEY]: p }); } catch (e) { /* ignore */ }
}

// Fila serial para operações que tocam o pending. Z/X e Enter chegam quase
// juntos: sem isso o Enter podia ler o pending antes do X gravar o fim (ou o X
// sobrescrever o pending já limpo pelo Enter), deixando o primeiro corte sem
// trim/link e contaminando o item seguinte.
let filaPending = Promise.resolve();
function enfileirarPending(fn) {
  const run = filaPending.then(fn, fn);
  filaPending = run.catch(() => {});
  return run;
}

function numeroValido(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Avisa o side panel (quando aberto) — silencioso se ninguém estiver ouvindo.
function avisarPainel(msg) {
  try {
    chrome.runtime.sendMessage(msg).catch(() => {});
  } catch (e) { /* ignore */ }
}

// Avisa os content scripts das abas do YouTube (HUD).
async function notificarAbas(msg) {
  try {
    const tabs = await chrome.tabs.query({ url: ["https://*.youtube.com/*", "https://youtu.be/*"] });
    for (const t of tabs) {
      if (t && t.id != null) {
        chrome.tabs.sendMessage(t.id, msg).catch(() => {});
      }
    }
  } catch (e) { /* ignore */ }
}

async function buscarMusicas() {
  try {
    const r = await fetch(`${API_URL}/api/music`);
    if (!r.ok) return [];
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch (e) {
    return [];
  }
}

// Lista de marcas do backend (inclui inativas). null = não foi possível ler
// (offline/erro), diferente de [] (nenhuma marca cadastrada).
async function buscarMarcas() {
  try {
    const r = await fetch(`${API_URL}/api/marcas`);
    if (!r.ok) return null;
    const j = await r.json();
    return Array.isArray(j) ? j : [];
  } catch (e) {
    return null;
  }
}

async function getMarcaSelecionadaId() {
  try {
    const r = await chrome.storage.local.get(MARCA_SELECAO_KEY);
    return String((r && r[MARCA_SELECAO_KEY]) || "");
  } catch (e) {
    return "";
  }
}

// Resolve a marca dos NOVOS projetos.
// - Sem seleção: criação legada (sem marca_id).
// - Seleção ativa: envia marca_id.
// - Seleção inativa/inexistente: bloqueia com feedback explícito; jamais vira
//   "Sem marca" em silêncio.
async function resolverMarcaParaCriacao() {
  const id = await getMarcaSelecionadaId();
  if (!id) return { ok: true, id: "", marca: null, semValidacao: false };
  const marcas = await buscarMarcas();
  if (marcas === null) {
    // Sem lista para validar agora: envia o id e o backend decide.
    return { ok: true, id, marca: null, semValidacao: true };
  }
  const marca = marcas.find((m) => m && String(m.id) === id);
  if (!marca) {
    return { ok: false, erro: "A marca selecionada não existe mais. Reselecione uma marca (B ou painel)." };
  }
  if (!marca.ativo) {
    return { ok: false, erro: `A marca "${marca.nome}" está inativa. Reselecione uma marca ativa (B ou painel).` };
  }
  return { ok: true, id, marca, semValidacao: false };
}

// Estado da marca dos NOVOS projetos para o HUD (painel fechado).
async function infoMarcaNova() {
  const id = await getMarcaSelecionadaId();
  if (!id) return { id: "", nome: "", ativo: true, valida: true, existe: true };
  const marcas = await buscarMarcas();
  if (marcas === null) {
    return { id, nome: id, ativo: true, valida: true, existe: true, offline: true };
  }
  const m = marcas.find((x) => x && String(x.id) === id);
  if (!m) return { id, nome: id, ativo: false, valida: false, existe: false };
  return { id, nome: m.nome || id, ativo: !!m.ativo, valida: !!m.ativo, existe: true };
}

// Ciclo da marca dos novos projetos: Sem marca -> ativas -> Sem marca.
async function ciclarMarcaNova() {
  const marcas = await buscarMarcas();
  if (marcas === null) return { ok: false, erro: "Backend offline (localhost:8090)" };
  const ativas = marcas
    .filter((m) => m && m.id && m.ativo)
    .map((m) => ({ id: String(m.id), nome: m.nome || String(m.id) }));
  const opcoes = [{ id: "", nome: "Sem marca" }, ...ativas];
  const atual = await getMarcaSelecionadaId();
  let idx = opcoes.findIndex((o) => o.id === atual);
  // Seleção inativa/desconhecida: o ciclo explícito recomeça em Sem marca.
  const next = idx < 0 ? opcoes[0] : opcoes[(idx + 1) % opcoes.length];
  await chrome.storage.local.set({ [MARCA_SELECAO_KEY]: next.id });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, id: next.id, label: next.nome, marca: { id: next.id, nome: next.nome, ativo: true } };
}

// Músicas permitidas para um projeto: respeita o snapshot `projeto.marca`
// (marca.musicas; vazia => nenhuma) e nunca a marca futura selecionada.
// Sem marca no snapshot (legado) => todas as músicas.
function musicasDoProjeto(rk, todas) {
  if (!rk || !rk.marca) return listaMusicasNormalizada(todas);
  const permitidas = Array.isArray(rk.marca.musicas) ? rk.marca.musicas.map(String) : [];
  const base = Array.isArray(todas) ? todas : [];
  return permitidas
    .map((file) => {
      const m = base.find((x) => x && x.file === file);
      return { file, label: (m && m.label) || labelMusica([], file) };
    })
    .filter((m) => m.file);
}

// Projeto ativo (lastRankingId). Limpa o storage se o projeto sumiu do backend.
async function getActiveRanking() {
  const { lastRankingId } = await chrome.storage.local.get("lastRankingId");
  if (!lastRankingId) return { ok: false, erro: "Crie um projeto primeiro!" };
  let g;
  try {
    g = await fetch(`${API_URL}/api/ranking/${lastRankingId}`);
  } catch (e) {
    return { ok: false, erro: "Backend offline (localhost:8090)" };
  }
  if (g.status === 404) {
    await chrome.storage.local.set({ lastRankingId: "" });
    return { ok: false, erro: "O projeto não existe mais." };
  }
  if (!g.ok) throw new Error(`GET ranking HTTP ${g.status}`);
  const rk = await g.json();
  return { ok: true, id: lastRankingId, rk };
}

function labelMusica(musicas, arquivo) {
  if (!arquivo || arquivo === "none") return "Sem música";
  const m = musicas.find((x) => x.file === arquivo);
  if (m && m.label) return m.label;
  return String(arquivo).replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
}

const CORES_LOOP = [
  { nome: "Branco", hex: "#FFFFFF" },
  { nome: "Amarelo", hex: "#FFD400" },
  { nome: "Preto", hex: "#000000" },
  { nome: "Vermelho", hex: "#FF3B30" },
  { nome: "Verde", hex: "#27E36B" },
  { nome: "Azul", hex: "#3B82F6" },
  { nome: "Rosa", hex: "#FF2D95" }
];

const ESQUEMAS_LOOP = [
  { valor: "roxo_verde", label: "Roxo + Verde" },
  { valor: "azul_amarelo", label: "Azul + Amarelo" },
  { valor: "cinza_ciano", label: "Cinza + Ciano" },
  { valor: "rosa_roxo", label: "Rosa + Roxo" },
  { valor: "amarelo_verde", label: "Amarelo + Verde" },
  { valor: "colorido", label: "Colorido" }
];

function labelEsquema(valor) {
  const e = ESQUEMAS_LOOP.find((x) => x.valor === valor);
  return e ? e.label : "Colorido";
}

// ── Criação de projeto (mesmos padrões do painel: ordem decrescente,
//    trilha 100% da marca/nossa = 100_musica; O alterna para baixa/sem) ──
const TRILHA_MODO_PRESET = "100_musica";
let criandoProjetoSw = false;

async function criarProjeto(tipo, titulo) {
  const tipoNorm = tipo === "montagem" ? "montagem" : "ranking";
  const isVideo = tipoNorm === "montagem";
  const marcaSel = await resolverMarcaParaCriacao();
  if (!marcaSel.ok) throw new Error(marcaSel.erro);
  const musicas = await buscarMusicas();
  // Ranking mantém o preset "RANKING"; vídeo fica sem título por padrão.
  const tituloFinal = (titulo || "").trim() || (isVideo ? "" : "RANKING");
  const payload = {
    titulo_geral: tituloFinal,
    tipo: tipoNorm,
    trilha_modo: TRILHA_MODO_PRESET
  };
  if (!isVideo) payload.ordem = "decrescente";
  if (marcaSel.id) {
    payload.marca_id = marcaSel.id;
    // Marca selecionada: sorteia só entre as músicas do preset (vazia => nenhuma).
    const permitidas = marcaSel.marca && Array.isArray(marcaSel.marca.musicas)
      ? marcaSel.marca.musicas.map(String)
      : [];
    const disponiveis = permitidas.filter((f) => musicas.some((m) => m && m.file === f));
    if (disponiveis.length > 0) {
      payload.trilha_fundo = disponiveis[Math.floor(Math.random() * disponiveis.length)];
    }
  } else if (musicas.length > 0) {
    // Sem marca: comportamento legado (sorteio na pasta music/ inteira).
    payload.trilha_fundo = musicas[Math.floor(Math.random() * musicas.length)].file;
  }
  const res = await fetch(`${API_URL}/api/ranking`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    let detalhe = "";
    try {
      const j = await res.json();
      detalhe = typeof j.detail === "string" ? j.detail : (j.detail ? JSON.stringify(j.detail) : "");
    } catch (e) { /* ignore */ }
    throw new Error(detalhe ? `${detalhe} (HTTP ${res.status})` : `POST /api/ranking HTTP ${res.status}`);
  }
  const rk = await res.json();
  await chrome.storage.local.set({ lastRankingId: rk.id, lastCompanionType: tipoNorm });
  // Projeto novo: zera início/fim pendentes de qualquer projeto anterior.
  await setPending({});
  return rk;
}

async function criarProjetoDoHud(tipo, titulo) {
  if (criandoProjetoSw) return { ok: false, erro: "Criando projeto..." };
  criandoProjetoSw = true;
  try {
    const rk = await criarProjeto(tipo, titulo);
    avisarPainel({ type: "COMPANION_PROJECT_CHANGED", rid: rk.id, tipo: rk.tipo || tipo });
    notificarAbas({ type: "HUD_REFRESH" });
    return { ok: true, rid: rk.id, tipo: rk.tipo || tipo, titulo_geral: rk.titulo_geral || titulo || "" };
  } catch (e) {
    return { ok: false, erro: String(e && e.message ? e.message : e) };
  } finally {
    criandoProjetoSw = false;
  }
}

async function buscarProjetoRanking(rid) {
  const g = await fetch(`${API_URL}/api/ranking/${rid}`);
  if (g.status === 404) return null;
  if (!g.ok) throw new Error(`GET ranking HTTP ${g.status}`);
  return g.json();
}

async function salvarCorteNoProjeto(titulo, url) {
  const p = await getPending();
  const { lastRankingId: lastIdStorage, lastCompanionType, panelEditing } =
    await chrome.storage.local.get(["lastRankingId", "lastCompanionType", "panelEditing"]);
  let lastRankingId = lastIdStorage || "";

  const link = (url || p.url || "").trim();
  const nome = (titulo || "").trim() || p.title || "Corte";

  // Pending vinculado a projeto/vídeo: se o projeto ou o vídeo atual mudou,
  // ignora início/fim antigos (não vaza corte de outro projeto/vídeo).
  const ridPendente = p.rid || "";
  const ridAtual = lastRankingId;
  const projetoMudou = !!(ridPendente && ridAtual && ridPendente !== ridAtual);
  const videoPendente = p.videoId || extrairVideoId(p.url || "");
  const videoAtual = extrairVideoId(link);
  const videoMudou = !!(videoPendente && videoAtual && videoPendente !== videoAtual);
  let inicioBruto = numeroValido(p.inicio);
  let fimBruto = numeroValido(p.fim);
  if (projetoMudou || videoMudou) {
    inicioBruto = null;
    fimBruto = null;
  }
  const inicio = inicioBruto !== null && inicioBruto >= 0 ? inicioBruto : 0;
  let fim = fimBruto !== null && fimBruto >= 0 ? fimBruto : 0;
  if (!(fim > inicio)) fim = Math.round((inicio + 5) * 1000) / 1000;

  // Ao criar automaticamente um projeto, respeita o último tipo usado no painel
  // ("montagem" = Novo Vídeo; qualquer outra coisa = ranking).
  const tipoAuto = lastCompanionType === "montagem" ? "montagem" : "ranking";
  let criouProjeto = false;
  let tipoCriado = tipoAuto;

  let rkAtual = null;
  if (lastRankingId) {
    rkAtual = await buscarProjetoRanking(lastRankingId);
    if (!rkAtual) lastRankingId = ""; // projeto sumiu do backend: recria
  }
  if (!lastRankingId) {
    const rk = await criarProjeto(tipoAuto);
    lastRankingId = rk.id;
    rkAtual = rk;
    criouProjeto = true;
    tipoCriado = rk.tipo || tipoAuto;
  }

  const itens = rkAtual && Array.isArray(rkAtual.itens) ? rkAtual.itens : [];
  let pos = null;
  let atualizouExistente = false;

  // 1) Posição escolhida explicitamente no painel (card, editar do HUD, + posição).
  const pe = panelEditing && typeof panelEditing === "object" ? panelEditing : null;
  if (pe && pe.rid === lastRankingId) {
    const posPe = Number(pe.pos);
    if (Number.isFinite(posPe) && itens.some((it) => Number(it.posicao) === posPe)) {
      pos = posPe;
      atualizouExistente = true;
    }
  }

  // 2) Sem escolha do painel: reaproveita a última posição se estiver vazia.
  if (pos === null) {
    let ultimo = null;
    for (const it of itens) {
      if (!ultimo || Number(it.posicao) > Number(ultimo.posicao)) ultimo = it;
    }
    if (ultimo) {
      const temLink = String(ultimo.link || "").trim() !== "";
      const temTitulo = String(ultimo.titulo_item || "").trim() !== "";
      if (!temLink && !temTitulo) {
        pos = Number(ultimo.posicao);
        atualizouExistente = true;
      }
    }
  }

  // 3) Caso contrário, cria uma nova posição no fim.
  if (pos === null) {
    const res = await fetch(`${API_URL}/api/ranking/${lastRankingId}/items`, { method: "POST" });
    if (!res.ok) throw new Error(`POST items HTTP ${res.status}`);
    const item = await res.json();
    pos = item && item.posicao;
    if (pos === null || pos === undefined) throw new Error("Backend não retornou a posição do item");
  }

  const salvar = await fetch(`${API_URL}/api/ranking/${lastRankingId}/items/${pos}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      link,
      titulo_item: nome,
      trim_inicio_s: inicio,
      trim_fim_s: fim
    })
  });
  if (!salvar.ok) throw new Error(`POST items/${pos} HTTP ${salvar.status}`);
  let salvo = null;
  try { salvo = await salvar.json(); } catch (e) { salvo = null; }

  await setPending({});
  try { await chrome.storage.local.remove("panelEditing"); } catch (e) { /* ignore */ }
  if (criouProjeto) {
    avisarPainel({ type: "COMPANION_PROJECT_CHANGED", rid: lastRankingId, tipo: tipoCriado });
  }
  avisarPainel({ type: "COMPANION_ITEM_ADDED", rid: lastRankingId, posicao: pos });
  notificarAbas({ type: "HUD_REFRESH" });
  return {
    ok: true,
    rid: lastRankingId,
    posicao: pos,
    atualizado: atualizouExistente,
    duracao_original_s: salvo ? salvo.duracao_original_s : null
  };
}

// ── Ações do HUD ────────────────────────────────────────────────────────────
function listaMusicasNormalizada(musicas) {
  return (musicas || [])
    .filter((m) => m && m.file)
    .map((m) => ({ file: m.file, label: m.label || labelMusica([], m.file) }));
}

async function hudEstado() {
  const [musicas, marcaNova] = await Promise.all([buscarMusicas(), infoMarcaNova()]);
  const musicasLista = listaMusicasNormalizada(musicas);
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro, musicas: musicasLista, marcaNova };
  const rk = a.rk;
  return {
    ok: true,
    musicas: musicasLista,
    marcaNova,
    project: {
      id: a.id,
      titulo_geral: rk.titulo_geral || "",
      tipo: rk.tipo || "ranking",
      cor_titulo: rk.cor_titulo || "Amarelo",
      esquema_cores: rk.esquema_cores || "colorido",
      esquema_label: labelEsquema(rk.esquema_cores || "colorido"),
      trilha_fundo: rk.trilha_fundo || "none",
      trilha_label: labelMusica(musicas, rk.trilha_fundo),
      trilha_modo: rk.trilha_modo || TRILHA_MODO_PRESET,
      overlay: rk.overlay ? String(rk.overlay) : "",
      itens: (rk.itens || []).map((it) => ({
        posicao: it.posicao,
        titulo_item: it.titulo_item || ""
      }))
    }
  };
}

async function hudListaMusicas() {
  const musicas = await buscarMusicas();
  const a = await getActiveRanking();
  if (!a.ok) {
    return { ok: false, erro: a.erro, musicas: listaMusicasNormalizada(musicas), marca_sem_musicas: false };
  }
  const permitidas = musicasDoProjeto(a.rk, musicas);
  return {
    ok: true,
    rid: a.id,
    musicas: permitidas,
    trilha_fundo: a.rk.trilha_fundo || "none",
    trilha_label: labelMusica(musicas, a.rk.trilha_fundo),
    trilha_modo: a.rk.trilha_modo || TRILHA_MODO_PRESET,
    marca_sem_musicas: !!(a.rk.marca && permitidas.length === 0)
  };
}

async function corTituloAtual() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const nome = a.rk.cor_titulo || "Amarelo";
  const c = CORES_LOOP.find((x) => x.nome === nome);
  return { ok: true, cor_titulo: nome, hex: c ? c.hex : "#FFD400" };
}

async function ciclarCorTitulo() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const atual = a.rk.cor_titulo || "Amarelo";
  const idx = CORES_LOOP.findIndex((c) => c.nome === atual);
  const next = CORES_LOOP[(idx + 1) % CORES_LOOP.length];
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cor_titulo: next.nome })
  });
  if (!p.ok) throw new Error(`PATCH cor HTTP ${p.status}`);
  avisarPainel({ type: "COMPANION_COLOR_CHANGED", rid: a.id, cor_titulo: next.nome });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, cor_titulo: next.nome, hex: next.hex };
}

async function ciclarEsquema() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const atual = a.rk.esquema_cores || "colorido";
  const idx = ESQUEMAS_LOOP.findIndex((x) => x.valor === atual);
  const next = ESQUEMAS_LOOP[(idx + 1) % ESQUEMAS_LOOP.length];
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ esquema_cores: next.valor })
  });
  if (!p.ok) throw new Error(`PATCH esquema HTTP ${p.status}`);
  avisarPainel({ type: "COMPANION_FIELD_CHANGED", rid: a.id, field: "esquema_cores", value: next.valor });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, esquema_cores: next.valor, label: next.label };
}

async function hudDefinirMusica(file) {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const musicas = await buscarMusicas();
  const pedido = String(file || "none").trim() || "none";
  const permitidas = musicasDoProjeto(a.rk, musicas);
  if (pedido !== "none" && !permitidas.some((m) => m.file === pedido)) {
    return {
      ok: false,
      erro: a.rk.marca ? "Música não permitida para a marca deste projeto: " + pedido : "Música não encontrada: " + pedido
    };
  }
  const patch = { trilha_fundo: pedido };
  const modoAtual = a.rk.trilha_modo || "";
  if (!modoAtual || modoAtual === "ducking") {
    patch.trilha_modo = TRILHA_MODO_PRESET;
  }
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
  if (!p.ok) throw new Error(`PATCH música HTTP ${p.status}`);
  const label = labelMusica(musicas, pedido);
  const modoFinal = patch.trilha_modo || a.rk.trilha_modo || TRILHA_MODO_PRESET;
  avisarPainel({
    type: "COMPANION_FIELD_CHANGED",
    rid: a.id,
    field: "trilha_fundo",
    value: pedido,
    trilha_modo: modoFinal
  });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, trilha_fundo: pedido, trilha_modo: modoFinal, label };
}

// Alterna o overlay em ciclo: Nenhum -> Overlay 1 -> Overlay 2 ... -> Nenhum.
async function ciclarOverlay() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  let overlays = [];
  try {
    const r = await fetch(`${API_URL}/api/overlays`);
    if (r.ok) overlays = await r.json();
  } catch (e) { /* ignore */ }
  const ids = (overlays || [])
    .filter((o) => o && o.id && o.exists !== false)
    .map((o) => String(o.id));
  let permitidos = ids;
  if (a.rk.marca) {
    // Snapshot da marca: alterna só entre Sem overlay e as alternativas do
    // snapshot (nunca usa a marca futura nem o catálogo inteiro).
    const alternativas = Array.isArray(a.rk.marca.overlays) ? a.rk.marca.overlays.map(String) : [];
    permitidos = ids.length
      ? alternativas.filter((id) => ids.includes(id))
      : alternativas;
  }
  const opcoes = ["", ...permitidos];
  const atual = a.rk.overlay ? String(a.rk.overlay) : "";
  let idx = opcoes.indexOf(atual);
  if (idx < 0) idx = 0;
  const next = opcoes[(idx + 1) % opcoes.length];
  if (next === atual) {
    return { ok: true, overlay: next, label: next ? "Overlay " + next : "Nenhum", sem_alternativas: true };
  }
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ overlay: next || "" })
  });
  if (!p.ok) throw new Error(`PATCH overlay HTTP ${p.status}`);
  const label = next ? "Overlay " + next : "Nenhum";
  avisarPainel({ type: "COMPANION_FIELD_CHANGED", rid: a.id, field: "overlay", value: next });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, overlay: next, label };
}

// Alterna o modo da musica em ciclo: 100% (sem audio original) -> baixa (50_50) -> sem musica.
async function ciclarModoMusica() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const musicas = await buscarMusicas();
  const permitidas = musicasDoProjeto(a.rk, musicas);
  const atualFundo = a.rk.trilha_fundo || "none";
  const atualModo = a.rk.trilha_modo || TRILHA_MODO_PRESET;
  const patch = {};
  let label = "";
  let modoLabel = "";
  if (!atualFundo || atualFundo === "none") {
    if (!permitidas.length) {
      return {
        ok: false,
        erro: a.rk.marca && !(Array.isArray(a.rk.marca.musicas) && a.rk.marca.musicas.length)
          ? "Esta marca não tem músicas vinculadas"
          : "Nenhuma musica disponivel"
      };
    }
    const m = permitidas[Math.floor(Math.random() * permitidas.length)];
    patch.trilha_fundo = m.file;
    patch.trilha_modo = TRILHA_MODO_PRESET;
    label = m.label || labelMusica([], m.file);
    modoLabel = "100%";
  } else if (atualModo === "100_musica") {
    patch.trilha_modo = "50_50";
    label = labelMusica(musicas, atualFundo);
    modoLabel = "baixa";
  } else {
    patch.trilha_fundo = "none";
    patch.trilha_modo = "50_50";
    label = "Sem musica";
    modoLabel = "sem";
  }
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch)
  });
  if (!p.ok) throw new Error(`PATCH modo musica HTTP ${p.status}`);
  avisarPainel({
    type: "COMPANION_FIELD_CHANGED",
    rid: a.id,
    field: "trilha_fundo",
    value: patch.trilha_fundo !== undefined ? patch.trilha_fundo : atualFundo,
    trilha_modo: patch.trilha_modo
  });
  notificarAbas({ type: "HUD_REFRESH" });
  return {
    ok: true,
    trilha_fundo: patch.trilha_fundo !== undefined ? patch.trilha_fundo : atualFundo,
    trilha_modo: patch.trilha_modo,
    label,
    modo_label: modoLabel
  };
}

async function hudDefinirTitulo(titulo) {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const nome = (titulo || "").trim();
  if (!nome) return { ok: false, erro: "Título vazio" };
  const p = await fetch(`${API_URL}/api/ranking/${a.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ titulo_geral: nome })
  });
  if (!p.ok) throw new Error(`PATCH título HTTP ${p.status}`);
  avisarPainel({ type: "COMPANION_FIELD_CHANGED", rid: a.id, field: "titulo_geral", value: nome });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, titulo_geral: nome };
}

async function hudEnfileirar() {
  const a = await getActiveRanking();
  if (!a.ok) return { ok: false, erro: a.erro };
  const p = await fetch(`${API_URL}/api/ranking/${a.id}/queue`, { method: "POST" });
  if (!p.ok) {
    let detalhe = "";
    try {
      const j = await p.json();
      detalhe = (j && (j.detail || j.erro || j.message)) || "";
    } catch (e) { /* ignore */ }
    return { ok: false, erro: detalhe ? `${detalhe} (HTTP ${p.status})` : `Fila HTTP ${p.status}` };
  }
  avisarPainel({ type: "COMPANION_QUEUED", rid: a.id });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, rid: a.id };
}

async function hudAdicionarItem() {
  if (criandoProjetoSw) return { ok: false, erro: "Criando projeto..." };
  let a = await getActiveRanking();
  if (!a.ok) {
    // Sem projeto ativo: cria um ranking e já adiciona a posição #1.
    criandoProjetoSw = true;
    try {
      const rk = await criarProjeto("ranking");
      a = { ok: true, id: rk.id, rk };
      avisarPainel({ type: "COMPANION_PROJECT_CHANGED", rid: rk.id, tipo: rk.tipo || "ranking" });
    } catch (e) {
      return { ok: false, erro: String(e && e.message ? e.message : e) };
    } finally {
      criandoProjetoSw = false;
    }
  }
  const res = await fetch(`${API_URL}/api/ranking/${a.id}/items`, { method: "POST" });
  if (!res.ok) return { ok: false, erro: `POST items HTTP ${res.status}` };
  const item = await res.json();
  avisarPainel({ type: "COMPANION_ITEM_ADDED", rid: a.id, posicao: item.posicao });
  notificarAbas({ type: "HUD_REFRESH" });
  return { ok: true, rid: a.id, posicao: item.posicao };
}

// ── Mensagens ───────────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  // O content script pergunta se o painel está aberto antes de mostrar a
  // caixinha de título do X. O service worker responde que sim para os atalhos
  // funcionarem mesmo com o side panel fechado; quem salva é o próprio worker.
  if (message.type === "PANEL_PING") {
    sendResponse({ painel: true });
    return false;
  }

  if (message.type === "SHORTCUT_TRIM_START" || message.type === "SHORTCUT_TRIM_END" || message.type === "SHORTCUT_FULL_VIDEO") {
    enfileirarPending(async () => {
      const { lastRankingId } = await chrome.storage.local.get("lastRankingId");
      const ridAtual = lastRankingId || "";
      const p = await getPending();
      const vid = extrairVideoId(message.url || "");
      const vidPendente = p.videoId || extrairVideoId(p.url || "");
      const projetoMudou = !!(p.rid && p.rid !== ridAtual);
      const videoMudou = !!(vidPendente && vid && vidPendente !== vid);
      if (projetoMudou || videoMudou) {
        // Projeto ou vídeo diferente do pending: recomeça o corte do zero.
        p.inicio = null;
        p.fim = null;
      }
      if (message.url) p.url = message.url;
      if (message.title) p.title = message.title;
      p.rid = ridAtual;
      if (vid) p.videoId = vid;
      else if (projetoMudou || videoMudou) p.videoId = "";
      if (message.type === "SHORTCUT_FULL_VIDEO") {
        const duracao = numeroValido(message.duration);
        p.inicio = 0;
        p.fim = duracao !== null && duracao > 0 ? duracao : null;
      } else {
        const t = numeroValido(message.time);
        if (t !== null) {
          if (message.type === "SHORTCUT_TRIM_START") p.inicio = t;
          else p.fim = t;
        }
      }
      await setPending(p);
      return { ok: true };
    })
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "SHORTCUT_TITLE_SAVE_NEXT") {
    enfileirarPending(() => salvarCorteNoProjeto(message.title, message.url))
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao salvar corte:", e);
        sendResponse({ ok: false, erro: String(e && e.message ? e.message : e) });
      });
    return true;
  }

  if (message.type === "GET_TITLE_COLOR") {
    corTituloAtual()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "SHORTCUT_CYCLE_COLOR" || message.type === "HUD_CYCLE_COLOR") {
    ciclarCorTitulo()
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao trocar cor:", e);
        sendResponse({ ok: false, erro: String(e) });
      });
    return true;
  }

  if (message.type === "HUD_STATE") {
    hudEstado()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_CREATE_PROJECT") {
    criarProjetoDoHud(message.tipo, message.titulo)
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_SET_TITLE") {
    hudDefinirTitulo(message.titulo)
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_QUEUE") {
    hudEnfileirar()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_CYCLE_SCHEME") {
    ciclarEsquema()
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao trocar esquema:", e);
        sendResponse({ ok: false, erro: String(e) });
      });
    return true;
  }

  if (message.type === "HUD_MUSIC_LIST") {
    hudListaMusicas()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_SET_MUSIC") {
    hudDefinirMusica(message.file)
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao trocar música:", e);
        sendResponse({ ok: false, erro: String(e) });
      });
    return true;
  }

  if (message.type === "HUD_CYCLE_MARCA" || message.type === "SHORTCUT_CYCLE_MARCA") {
    ciclarMarcaNova()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "HUD_CYCLE_OVERLAY") {
    ciclarOverlay()
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao trocar overlay:", e);
        sendResponse({ ok: false, erro: String(e) });
      });
    return true;
  }

  if (message.type === "HUD_CYCLE_MUSIC_MODE") {
    ciclarModoMusica()
      .then((r) => sendResponse(r))
      .catch((e) => {
        console.error("MoviePy SW: falha ao alternar modo da musica:", e);
        sendResponse({ ok: false, erro: String(e) });
      });
    return true;
  }

  if (message.type === "HUD_ADD_ITEM") {
    hudAdicionarItem()
      .then((r) => sendResponse(r))
      .catch((e) => sendResponse({ ok: false, erro: String(e) }));
    return true;
  }

  if (message.type === "SIDEPANEL_PAGE_KEY") {
    (async () => {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        const tab = tabs && tabs[0];
        if (tab && tab.id != null) {
          let entregue = false;
          try {
            const resp = await chrome.tabs.sendMessage(tab.id, { type: "PAGE_KEY_FROM_PANEL", key: message.key });
            entregue = !!(resp && resp.ok);
          } catch (e) {
            entregue = false;
          }
          sendResponse(entregue ? { ok: true } : { ok: false, erro: "A aba ativa não é do YouTube" });
        } else {
          sendResponse({ ok: false, erro: "Nenhuma aba ativa" });
        }
      } catch (e) {
        sendResponse({ ok: false, erro: String(e) });
      }
    })();
    return true;
  }

  if (message.type === "YOUTUBE_NAVIGATED") {
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
