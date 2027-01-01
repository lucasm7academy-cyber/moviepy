// HTTP client for backend API

const BASE = ''   // proxy via vite → /api/*

export interface NarrationItem {
  id:          string
  text:        string
  start_sec:   number
  freeze?:     boolean
  legenda?:    boolean
  legenda_y?:  number
}

export interface VideoItem {
  id:         string
  url:        string
  title:      string
  /** Duração do vídeo em segundos (obtida via yt-dlp). */
  duration?:  number | null
  video_y?:   number
  overlay:    string
  /** Fonte do título (label de FONTS no backend). */
  font?:      string
  /** Altura vertical do título em px (maior = mais baixo). */
  title_y?:   number
  /** Filtro de vídeo: Nenhum | Suave | Preto e Branco. */
  filtro?:    string
  /** Cor do título (label de CORES_TITULO no backend). */
  cor_titulo?: string
  /** Borda preta + sombra no título (true = com borda). */
  titulo_borda?: boolean
  /** Tarja (caixa preta + texto) para cobrir marca d'água. */
  tarja?:     Tarja
  /** Se true, gera narração neural do título e mixa no clip final. */
  narrar_titulo?: boolean
  /** ID da voz para narração: 'padrao' (Piper) ou id de voz XTTS. */
  voice?: string
  /** Se true, trava o primeiro frame com som de notificação + narração do título (viral intro). */
  travar_inicio?: boolean
  /** Narrações personalizadas (texto + tempo de início). */
  narrations?: NarrationItem[]
  /** Se true, transcreve a fala e queima legenda animada (estilo TikTok). */
  gerar_legenda?: boolean
  /** Estilo da legenda: AMARELO_CLASSICO | POP_BRANCO | BOX_HORMOZI | NEON_VERDE. */
  estilo_legenda?: string
  /** Hook de 3s no início do vídeo. */
  hook_ativo?:   boolean
  hook_tipo?:    string
  hook_texto?:   string
  hook_som_entrada?: string
  hook_som_saida?:   string
  musica_fundo?: string
  musica_modo?:  string
  /** Se true, separa o áudio do clipe e descarta um dos lados. */
  limpar_audio?: boolean
  /** 'voz' descarta a música (copyright); 'sons' descarta a voz e o canto. */
  limpar_audio_modo?: string
  /** Início/fim do trecho em segundos (usado no trim local). */
  trim_inicio_s?: number
  trim_fim_s?: number
  status:     string
  processado: boolean
  output_path?: string
  /** epoch ms — quando entrou em "processando" */
  started_at?:  number
  /** epoch ms — quando saiu com "concluido"/"erro" */
  finished_at?: number
  /** ms decorridos do start ao fim (definido após terminar) */
  elapsed_ms?:  number
  /** Progresso global estimado 0..1 dentro do vídeo atual. */
  progress?:    number
  /** Drive: fileId após upload bem-sucedido. */
  drive_id?:    string
  /** Drive: webViewLink (link clicável para o arquivo). */
  drive_url?:   string
  /** Mensagem de erro de upload, quando status='erro_upload'. */
  upload_error?: string
}

export interface Tarja {
  ativo: boolean
  x: number   // fração 0..1 (canto superior-esquerdo)
  y: number
  w: number   // fração 0..1 (largura/altura)
  h: number
  texto: string
}

export interface DriveStatus {
  credentials_present: boolean
  token_present:       boolean
  credentials_path:    string
  pasta_destino:       string
}

export interface ClipFile {
  filename: string
  size_mb:  number
  url:      string
}

export interface Pasta {
  id:               string
  nome:             string
  drive_link:       string
  drive_folder_id:  string
}

export interface PastasResponse {
  pastas:       Pasta[]
  selecionada:  Pasta | null
}

export interface GpuStatus {
  available: boolean
  codec:     string
  label:     string
}

export interface OverlayInfo {
  id:     string
  exists: boolean
  url:    string
}

export interface MusicItem {
  id:    string
  file:  string
  label: string
}

export interface NarrationVoice {
  id:    string
  label: string
  desc:  string
  tipo:  string
}

/** Preset visual de uma marca (GET/POST/PUT /api/marcas e snapshot em Ranking.marca). */
export interface Marca {
  id:            string
  nome:          string
  ativo:         boolean
  /** Slug do diretório dos clipes da marca, sem prefixo: `clips/{pasta}/`. */
  pasta:         string
  /** Overlay padrão dos novos projetos (id do GET /api/overlays) ou null. */
  overlay:       string | null
  /** Overlays alternativos permitidos nos novos projetos. */
  overlays:      string[]
  /** Rótulo de fonte aceito pelo app (Padrão, Manuscrita, Estilo 1, Estilo 2). */
  fonte:         string
  /** Arquivos `file` do GET /api/music permitidos nos novos projetos. */
  musicas:       string[]
  /** Arquivo `file` do GET /api/sfx (locução final) ou null. */
  locucao_final: string | null
  /** O título do projeto aparece no vídeo renderizado? Desligado: nome só do arquivo. */
  mostrar_titulo: boolean
}

export type MarcaPayload = Pick<Marca, 'nome' | 'ativo' | 'overlay' | 'overlays' | 'fonte' | 'musicas' | 'locucao_final' | 'mostrar_titulo'>

/** Item de /api/sfx (mesma forma de MusicItem). */
export interface SfxItem {
  id:    string
  file:  string
  label: string
}

// ── Ranking (Top N) ─────────────────────────────────────────────────────────────

export interface RankingHook {
  ativo:   boolean
  tipo:    string   // 'textao' | 'corte_seco'
  texto:   string
  som_entrada: string
  som_saida:   string
}

export interface RankingOutro {
  texto:  string
  estilo: string   // 'none' | 'textao'
}

export interface RankingLegenda {
  ativa:  boolean
  estilo: string   // AMARELO_CLASSICO | POP_BRANCO | BOX_HORMOZI | NEON_VERDE
}

export interface RankingItem {
  posicao:           number
  link:              string
  duracao_original_s: number | null
  trim_inicio_s:     number
  trim_fim_s:        number
  titulo_item:       string
  video_y:           number
  overlay:           string | null
  filtro:            string
  narracao_texto:    string | null
  thumb_cache:       string | null
  status_link:       string   // 'ok' | 'invalido' | 'verificando'
  tarja?:            Tarja
  // Sobrescrevem o global do ranking quando presentes. O backend já persiste
  // e devolve os dois; faltava apenas declará-los aqui.
  transicao_tipo?:   string
  transicao_sfx?:    string
  title_y?:          number
  font?:             string
  cor_titulo?:       string
  titulo_borda?:     boolean
}

export interface Ranking {
  id:             string
  /** 'ranking' (Top N) ou 'montagem' (ordem de cortes); ausente = ranking. */
  tipo?:          'ranking' | 'montagem'
  titulo_geral:   string
  ordem:          string   // 'decrescente' | 'crescente'
  quantidade:     number
  overlay:        string | null
  narrar_titulo_geral: boolean
  narrar_titulos_itens: boolean
  legendar_titulo_geral: boolean
  title_y?:          number
  font?:             string
  cor_titulo?:       string
  titulo_borda?:     boolean
  itens_y?:          number
  transicao_tipo: string   // 'flash' | 'zoom_corte' | 'glitch'
  transicao_sfx:  string
  trilha_fundo:   string | null
  trilha_modo:    string   // '50_50' | 'ducking' | '100_musica'
  /** Se true, separa o áudio dos trechos e descarta um dos lados. */
  limpar_audio?:  boolean
  /** 'voz' descarta a música (copyright); 'sons' descarta a voz e o canto. */
  limpar_audio_modo?: string
  hook:           RankingHook | null
  outro:          RankingOutro | null
  legenda:        RankingLegenda | null
  status:         string   // editando | na_fila | processando | enviando_drive | concluido | erro
  processado:     boolean
  itens:          RankingItem[]
  /** Snapshot do preset da marca no momento da criação; ausente/null = projeto legado. */
  marca?:         Marca | null
  drive_url?:     string
  upload_error?:  string
  // Campos que o backend já aceita no PATCH e devolve no GET.
  esquema_cores?: string   // 'colorido' | 'roxo_verde' | 'azul_amarelo' | 'cinza_ciano' | 'rosa_roxo' | 'amarelo_verde'
  layout_modo?:   string   // 'auto' | 'horizontal' | 'shorts'
  started_at?:    number
  finished_at?:   number
  elapsed_ms?:    number
  progress?:      number
  atual?:         number
  total?:         number
  output_path?:   string | null
  drive_id?:      string | null
}

export const RANKING_QUANTIDADES = [3, 4, 5]
export const RANKING_TRANSICOES   = ['nenhum', 'flash', 'zoom_corte', 'glitch']
export const RANKING_ESTILOS_LEGENDA = ['AMARELO_CLASSICO', 'POP_BRANCO', 'BOX_HORMOZI', 'NEON_VERDE']


// ── helpers ──────────────────────────────────────────────────────────────────

async function req<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body:    body ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) {
    let msg = `${method} ${path} → ${res.status}`
    try {
      const j = await res.json()
      if (j?.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail)
    } catch { /* resposta sem JSON */ }
    throw new Error(msg)
  }
  return res.json() as Promise<T>
}

// ── API ───────────────────────────────────────────────────────────────────────

export const api = {
  gpu:         ()                           => req<GpuStatus>('GET',    '/api/gpu'),
  getVideos:   ()                           => req<VideoItem[]>('GET',  '/api/videos'),
  addVideo:    (url: string, title?: string)=> req<{idx:number;video:VideoItem}>('POST', '/api/videos', { url, title }),
  deleteVideo: (idx: number)               => req<unknown>('DELETE', `/api/videos/${idx}`),
  updateVideo: (idx: number, patch: Partial<Pick<VideoItem,'title'|'video_y'|'overlay'|'font'|'title_y'|'filtro'|'cor_titulo'|'titulo_borda'|'tarja'|'narrar_titulo'|'travar_inicio'|'narrations'|'gerar_legenda'|'estilo_legenda'|'voice'|'hook_ativo'|'hook_tipo'|'hook_texto'|'hook_som_entrada'|'hook_som_saida'|'musica_fundo'|'musica_modo'|'limpar_audio'|'limpar_audio_modo'|'trim_inicio_s'|'trim_fim_s'>>) =>
                                              req<VideoItem>('PATCH', `/api/videos/${idx}`, patch),
  frameUrl:    (url: string, t?: number) => {
    const base = `/api/frame?url=${encodeURIComponent(url)}`
    return t !== undefined && Number.isFinite(t) ? `${base}&t=${t}` : base
  },
  search:      (tema: string, quantidade: number) =>
                                              req<{added:{idx:number;video:VideoItem}[];total:number}>('POST', '/api/search', { tema, quantidade }),
  process:     ()                           => req<{started:boolean;enfileirados:number;total:number}>('POST', '/api/process'),
  clips:       ()                           => req<ClipFile[]>('GET', '/api/clips'),
  overlays:    ()                           => req<OverlayInfo[]>('GET', '/api/overlays'),
  listMusic:   ()                           => req<MusicItem[]>('GET', '/api/music'),
  uploadOverlay: async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    const res = await fetch(`${BASE}/api/overlays`, { method: 'POST', body: fd })
    if (!res.ok) {
      let msg = `POST /api/overlays → ${res.status}`
      try { const j = await res.json(); if (j?.detail) msg = j.detail } catch { /* ignore */ }
      throw new Error(msg)
    }
    return res.json() as Promise<OverlayInfo>
  },
  deleteOverlay: (key: string)              => req<{ok:boolean;deleted:string}>('DELETE', `/api/overlays/${key}`),
  // Pastas (destino do upload no Drive)
  listPastas:  ()                           => req<PastasResponse>('GET', '/api/pastas'),
  addPasta:    (nome: string, drive_link: string) => req<Pasta>('POST', '/api/pastas', { nome, drive_link }),
  deletePasta: (id: string)                 => req<{ok:boolean}>('DELETE', `/api/pastas/${id}`),
  selectPasta: (id: string)                 => req<{ok:boolean;pasta:Pasta|null}>('PUT', '/api/pastas/selecionada', { id }),
  // Drive
  driveStatus: ()                           => req<DriveStatus>('GET', '/api/drive/status'),
  retryUpload: (idx: number)                => req<{ok:boolean;drive_url?:string}>('POST', `/api/videos/${idx}/retry-upload`),
  deleteLocal: (idx: number)                => req<{ok:boolean}>('DELETE', `/api/videos/${idx}/local`),
  queueVideo:  (idx: number)                => req<{ok:boolean}>('POST', `/api/videos/${idx}/queue`),
  dequeueVideo:(idx: number)                => req<{ok:boolean}>('DELETE', `/api/videos/${idx}/queue`),
  // ── Ranking ──────────────────────────────────────────────────────────────────

  createRanking:  (payload?: Partial<Pick<Ranking, 'titulo_geral' | 'tipo' | 'ordem' | 'trilha_fundo' | 'trilha_modo'>> & { quantidade?: number; marca_id?: string }) =>
                                                 req<Ranking>('POST', '/api/ranking', payload ?? {}),
  listRankings:   ()                           => req<Ranking[]>('GET', '/api/ranking'),
  listRankingsByType: (tipo: 'ranking' | 'montagem') => req<Ranking[]>('GET', '/api/ranking?tipo=' + tipo),
  getRanking:     (id: string)                 => req<Ranking>('GET', `/api/ranking/${id}`),
  updateRanking:  (id: string, patch: Partial<Ranking>) => req<Ranking>('PATCH', `/api/ranking/${id}`, patch),
  deleteRanking:  (id: string)                 => req<{ok:boolean}>('DELETE', `/api/ranking/${id}`),
  addRankingItem: (id: string)                 => req<RankingItem>('POST', `/api/ranking/${id}/items`),
  setRankingItem: (id: string, pos: number, patch: Partial<RankingItem>) => req<RankingItem>('POST', `/api/ranking/${id}/items/${pos}`, patch),
  deleteRankingItem: (id: string, pos: number)=> req<unknown>('DELETE', `/api/ranking/${id}/items/${pos}`),
  rankingItemDuration: async (id: string, pos: number): Promise<{duracao_original_s:number}> => {
    // A rota real recebe o link do item (POST /api/ranking/items/duracao);
    // resolve id/pos → link pelo ranking antes de consultar.
    const rk = await req<Ranking>('GET', `/api/ranking/${id}`)
    const item = rk.itens.find(i => i.posicao === pos)
    if (!item?.link) throw new Error(`Ranking ${id}: item ${pos} sem link`)
    const { duracao } = await req<{duracao: number | null}>('POST', '/api/ranking/items/duracao', { link: item.link })
    return { duracao_original_s: duracao ?? 0 }
  },
  reorderRanking: (id: string, order: number[])  => req<Ranking>('PATCH', `/api/ranking/${id}/reorder`, { order }),
  queueRanking:   (id: string)                 => req<{ok:boolean}>('POST', `/api/ranking/${id}/queue`),
  dequeueRanking: (id: string)                 => req<{ok:boolean}>('DELETE', `/api/ranking/${id}/queue`),
  reprocessRanking: (id: string)               => req<{ok:boolean}>('POST', `/api/ranking/${id}/reprocess`),
  processRanking: ()                           => req<{started:boolean}>('POST', `/api/ranking/process`),
  rankingFrameUrl:(id: string, pos: number)   => `/api/ranking/${id}/frame?posicao=${pos}`,

  // Voz de narração (seletor do pipeline de vídeo/ranking)
  narrationVoices:  ()                     => req<NarrationVoice[]>('GET', '/api/narration-voices'),

  // ── Marcas (presets visuais para novos projetos) ─────────────────────────────
  listMarcas:   ()                             => req<Marca[]>('GET', '/api/marcas'),
  createMarca:  (payload: MarcaPayload)         => req<Marca>('POST', '/api/marcas', payload),
  updateMarca:  (id: string, payload: MarcaPayload) => req<Marca>('PUT', `/api/marcas/${encodeURIComponent(id)}`, payload),
  listSfx:      ()                             => req<SfxItem[]>('GET', '/api/sfx'),
}
