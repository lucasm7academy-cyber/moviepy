import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type SyntheticEvent } from 'react'
import {
  AlertCircle, ArrowUpDown, Captions, Check, CheckCircle2, Droplet, Film,
  Layers, Loader2, Music, RefreshCw, SlidersHorizontal, Smartphone,
  Trophy, Type,
} from 'lucide-react'
import {
  api, type Marca, type MusicItem, type OverlayInfo, type Ranking, type RankingItem,
  type SfxItem, type VideoItem,
} from '../api'
import {
  draftFromMarca, draftIsDirty, draftToPayload, MARCA_DRAFT_VAZIA, pastaLabel,
  trilhaLabel, type MarcaDraft,
} from '../marcas'
import { MarcaBar, MarcaEditor } from './MarcaPanel'

interface Props {
  onToast?: (msg: string, color?: 'green' | 'red' | 'yellow') => void
  /** Só faz polling ao vivo enquanto a aba Visual está visível. */
  active?: boolean
}

// ── Espelhos do backend (backend/config.py) ──────────────────────────────────

const VIDEO_TITLE_Y_DEFAULT   = 330
const RANKING_TITLE_Y_DEFAULT = 220
const ITENS_Y_DEFAULT         = 538
const VIDEO_TITLE_FONT_CQW    = (56 / 1080) * 100   // TITLE_FONT_SIZE sobre WIDTH
const RANKING_TITLE_FONT_CQW  = (78 / 1080) * 100   // RANKING_TITLE_FONT_SIZE sobre WIDTH

// Limites dos sliders de enquadramento do painel Visual
const TITLE_Y_MAX  = 600
const TITLE_Y_STEP = 5
const ITENS_Y_MAX  = 1200
const ITENS_Y_STEP = 10

const FONTES = [
  { label: 'Padrão',     family: 'tf-padrao',     hint: 'DejaVu Sans · sem serifa', amostra: '19px' },
  { label: 'Manuscrita', family: 'tf-manuscrita', hint: 'Caveat · manuscrita',      amostra: '25px' },
  { label: 'Estilo 1',   family: 'tf-estilo1',    hint: 'Times · serifada',         amostra: '19px' },
  { label: 'Estilo 2',   family: 'tf-estilo2',    hint: 'Arial · clássica',         amostra: '19px' },
] as const

const CORES = [
  { key: 'Branco',   hex: '#FFFFFF' },
  { key: 'Amarelo',  hex: '#FFD400' },
  { key: 'Preto',    hex: '#000000' },
  { key: 'Vermelho', hex: '#FF3B30' },
  { key: 'Verde',    hex: '#27E36B' },
  { key: 'Azul',     hex: '#3B82F6' },
  { key: 'Rosa',     hex: '#FF2D95' },
] as const

const ESTILOS_LEGENDA = [
  {
    key: 'AMARELO_CLASSICO',
    nome: 'Clássico TikTok',
    desc: 'Frase branca com contorno preto e a palavra atual em amarelo.',
  },
  {
    key: 'POP_BRANCO',
    nome: 'Pop Branco',
    desc: 'Só a palavra falada, em branco com contorno e efeito pop.',
  },
  {
    key: 'BOX_HORMOZI',
    nome: 'Box Hormozi',
    desc: 'Caixa branca com texto preto, duas a três palavras por vez.',
  },
  {
    key: 'NEON_VERDE',
    nome: 'Neon Verde',
    desc: 'Frase com brilho verde na palavra atual.',
  },
] as const

const FILTROS = [
  { key: 'Nenhum',          nome: 'Nenhum',          css: 'none' },
  { key: 'Suave',           nome: 'Suave',           css: 'brightness(1.06) contrast(0.92) saturate(1.05)' },
  { key: 'Preto e Branco',  nome: 'Preto e Branco',  css: 'grayscale(1) contrast(1.05)' },
] as const

// Esquema de cores dos números da lista (ranking/montagem) — espelha backend/ranking_processor.py
const ESQUEMA_CORES = [
  { key: 'roxo_verde',    label: 'Roxo + Verde (Padrão)', past: '#8B5CF6', current: '#00FF66' },
  { key: 'azul_amarelo',  label: 'Azul + Amarelo',        past: '#3B82F6', current: '#FFD400' },
  { key: 'cinza_ciano',   label: 'Cinza + Ciano',         past: '#A1A1AA', current: '#00BDFF' },
  { key: 'rosa_roxo',     label: 'Rosa + Roxo',           past: '#FF2D95', current: '#8B5CF6' },
  { key: 'amarelo_verde', label: 'Amarelo + Verde',       past: '#FFD400', current: '#00FF66' },
  { key: 'colorido',      label: 'Colorido',              past: '#8B5CF6', current: '#00FF66' },
] as const
const ESQUEMA_CORES_DEFAULT = 'colorido'
const COLORIDO_COLORS = ['#00FF66', '#FFD400', '#FF3333', '#FF2D95', '#8B5CF6', '#00BDFF', '#FF7F00', '#FF00FF', '#A3E635', '#14B8A6']

// Modo do layout do ranking/montagem — 'auto' detecta pela orientação real do vídeo
const LAYOUT_MODOS = [
  { key: 'auto',       label: 'Automático (detecta pelo vídeo)' },
  { key: 'horizontal', label: 'Horizontal (Live - Fundo Desfocado)' },
  { key: 'shorts',     label: 'Vertical (Shorts - Preencher Tela)' },
] as const
const LAYOUT_MODO_DEFAULT = 'auto'

function layoutLabel(key: string): string {
  return LAYOUT_MODOS.find(l => l.key === key)?.label ?? LAYOUT_MODOS[0].label
}

/** Extrai o id do YouTube de links watch?v=, youtu.be/, /shorts/, /embed/ e /live/. */
function extractYouTubeId(url: string): string | null {
  if (!url) return null
  const m = url.match(/(?:[?&]v=|\/embed\/|\/shorts\/|\/live\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/)
  return m ? m[1] : null
}

function esquemaLabel(key: string): string {
  return ESQUEMA_CORES.find(e => e.key === key)?.label ?? ESQUEMA_CORES[0].label
}

const GROUPS = ['Vídeos da fila', 'Rankings', 'Montagens'] as const

// ── Tipos internos ────────────────────────────────────────────────────────────

type TargetKind  = 'video' | 'ranking'
type TargetGroup = typeof GROUPS[number]

interface TargetOption {
  key:    string
  kind:   TargetKind
  group:  TargetGroup
  label:  string
  idx?:   number
  id?:    string
}

interface DesignValues {
  font:           string
  cor_titulo:     string
  overlay:        string | null
  estilo_legenda: string
  filtro:         string
  title_y:        number
  /** Altura da lista de itens do ranking/montagem (itens_y). */
  itens_y:        number
  titulo_borda:   boolean
  /** Enquadramento do ranking/montagem: 'auto' | 'horizontal' (fundo desfocado) | 'shorts'. */
  layout_modo:    string
  /** Cores dos números da lista do ranking/montagem (esquema_cores). */
  esquema_cores:  string
  /** Só projetos ranking/montagem têm o interruptor de legenda; vídeo usa null. */
  legenda_ativa:  boolean | null
  /** Trilha de fundo atual do projeto (arquivo ou null = sem música); só ranking/montagem. */
  trilha_fundo:   string | null
}

// Todos os campos usados aqui já existem no Pick de api.updateVideo (sem cast).
type VideoPatch = Partial<Pick<VideoItem, 'font' | 'cor_titulo' | 'overlay' | 'estilo_legenda' | 'filtro' | 'title_y' | 'titulo_borda'>>

const DEFAULT_DESIGN: DesignValues = {
  font:           'Padrão',
  cor_titulo:     'Branco',
  overlay:        '1',
  estilo_legenda: 'AMARELO_CLASSICO',
  filtro:         'Nenhum',
  title_y:        VIDEO_TITLE_Y_DEFAULT,
  itens_y:        ITENS_Y_DEFAULT,
  titulo_borda:   true,
  layout_modo:    'horizontal',
  esquema_cores:  ESQUEMA_CORES_DEFAULT,
  legenda_ativa:  null,
  trilha_fundo:   null,
}

function designFromVideo(v: VideoItem): DesignValues {
  return {
    font:           v.font ?? 'Padrão',
    cor_titulo:     v.cor_titulo ?? 'Branco',
    overlay:        v.overlay ?? '1',
    estilo_legenda: v.estilo_legenda ?? 'AMARELO_CLASSICO',
    filtro:         v.filtro ?? 'Nenhum',
    title_y:        v.title_y ?? VIDEO_TITLE_Y_DEFAULT,
    itens_y:        ITENS_Y_DEFAULT,
    titulo_borda:   v.titulo_borda ?? true,
    layout_modo:    'horizontal',
    esquema_cores:  ESQUEMA_CORES_DEFAULT,
    legenda_ativa:  null,
    trilha_fundo:   null,
  }
}

function designFromRanking(r: Ranking): DesignValues {
  return {
    font:           r.font ?? 'Padrão',
    cor_titulo:     r.cor_titulo ?? 'Branco',
    overlay:        r.overlay ?? null,
    estilo_legenda: r.legenda?.estilo ?? 'AMARELO_CLASSICO',
    filtro:         'Nenhum',
    title_y:        r.title_y ?? RANKING_TITLE_Y_DEFAULT,
    itens_y:        r.itens_y ?? ITENS_Y_DEFAULT,
    titulo_borda:   r.titulo_borda ?? true,
    layout_modo:    r.layout_modo ?? LAYOUT_MODO_DEFAULT,
    esquema_cores:  r.esquema_cores ?? ESQUEMA_CORES_DEFAULT,
    legenda_ativa:  r.legenda?.ativa ?? false,
    trilha_fundo:   trilhaLabel(r.trilha_fundo) ? (r.trilha_fundo ?? null) : null,
  }
}

// ── CSS específico do painel (keyframes/grade) ────────────────────────────────

const DESIGN_CSS = `
@keyframes dsg-pop {
  0%, 100% { transform: scale(1) rotate(-1.5deg); }
  50%      { transform: scale(1.09) rotate(-1.5deg); }
}
.dsg-pop {
  animation: dsg-pop 1.9s ease-in-out infinite;
  transform-origin: center;
}
.dsg-grid {
  background-image: radial-gradient(rgba(255,255,255,0.16) 0.6px, transparent 0.6px);
  background-size: 12px 12px;
}
@media (prefers-reduced-motion: reduce) {
  .dsg-pop { animation: none; }
}
`

// ── Helpers visuais ───────────────────────────────────────────────────────────

/** Contorno grosso em `em` (acompanha o font-size) — recria o outline do ASS. */
function outlineShadow(em: number, color = '#000000'): string {
  const parts: string[] = []
  const rings: Array<[number, number]> = [[em, 12], [em * 1.55, 8]]
  for (const [radius, count] of rings) {
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2
      parts.push(`${(Math.cos(angle) * radius).toFixed(3)}em ${(Math.sin(angle) * radius).toFixed(3)}em 0 ${color}`)
    }
  }
  return parts.join(', ')
}

/** Fundo abstrato de exemplo usado atrás das máscaras e no telefoninho. */
function SampleStage({ filter, className = '' }: { filter?: string; className?: string }) {
  return (
    <div className={`absolute inset-0 overflow-hidden ${className}`} style={{ filter }}>
      <div
        className="absolute inset-0"
        style={{ background: 'linear-gradient(165deg, #1d1d3d 0%, #0c0c1d 52%, #050510 100%)' }}
      />
      <div
        className="absolute -left-[22%] -top-[14%] h-[48%] w-[82%] rounded-full"
        style={{ background: 'radial-gradient(circle at 42% 42%, rgba(139,92,246,0.85) 0%, rgba(139,92,246,0.28) 45%, rgba(139,92,246,0) 72%)' }}
      />
      <div
        className="absolute -right-[24%] top-[16%] h-[42%] w-[78%] rounded-full"
        style={{ background: 'radial-gradient(circle at 50% 50%, rgba(0,187,255,0.72) 0%, rgba(0,187,255,0.22) 48%, rgba(0,187,255,0) 74%)' }}
      />
      <div
        className="absolute -bottom-[6%] left-[2%] h-[50%] w-[96%] rounded-full"
        style={{ background: 'radial-gradient(ellipse at 50% 72%, rgba(255,45,149,0.5) 0%, rgba(255,45,149,0.14) 50%, rgba(255,45,149,0) 72%)' }}
      />
      <div
        className="absolute inset-0 opacity-[0.14]"
        style={{ background: 'repeating-linear-gradient(118deg, rgba(255,255,255,0.5) 0px, rgba(255,255,255,0.5) 1px, transparent 1px, transparent 24px)' }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-[40%]"
        style={{ background: 'linear-gradient(180deg, rgba(4,4,12,0) 0%, rgba(4,4,12,0.82) 100%)' }}
      />
    </div>
  )
}

/**
 * Amostra da legenda com a frase "ESSA FRASE FICOU INCRÍVEL" e "FICOU" destacada.
 * `size` é o font-size base (px nos cards, cqw no telefoninho); o resto usa em.
 */
function Caption({ estilo, size }: { estilo: string; size: string }) {
  const base: CSSProperties = {
    fontFamily: "'Segoe UI', 'DejaVu Sans', Arial, sans-serif",
    fontWeight: 900,
    lineHeight: 1.04,
    textTransform: 'uppercase',
  }

  if (estilo === 'POP_BRANCO') {
    return (
      <span
        className="dsg-pop inline-block text-center"
        style={{
          ...base,
          fontSize: `calc(${size} * 1.75)`,
          color: '#ffffff',
          textShadow: outlineShadow(0.085),
        }}
      >
        FICOU
      </span>
    )
  }

  if (estilo === 'BOX_HORMOZI') {
    return (
      <span
        className="inline-block rounded-[0.1em] text-center"
        style={{
          ...base,
          fontSize: `calc(${size} * 0.94)`,
          color: '#000000',
          background: '#ffffff',
          padding: '0.06em 0.3em 0.12em',
          boxShadow: '0 0.08em 0 rgba(0,0,0,0.45), 0 0 0.9em rgba(0,0,0,0.35)',
        }}
      >
        FICOU INCRÍVEL
      </span>
    )
  }

  const neon = estilo === 'NEON_VERDE'
  const destaque: CSSProperties = neon
    ? {
        color: '#00ff88',
        textShadow: `0 0 0.22em #00ff88, 0 0 0.5em rgba(0,255,136,0.85), 0 0 0.95em rgba(0,255,136,0.55), ${outlineShadow(0.055, '#04261a')}`,
      }
    : {
        color: '#FFE500',
        textShadow: outlineShadow(0.08),
      }

  return (
    <span
      className="inline-block text-center"
      style={{
        ...base,
        fontSize: size,
        color: '#ffffff',
        textShadow: outlineShadow(0.08),
      }}
    >
      ESSA FRASE <span style={destaque}>FICOU</span> INCRÍVEL
    </span>
  )
}

function Section({ icon, title, hint, children }: {
  icon: ReactNode
  title: string
  hint?: string
  children: ReactNode
}) {
  return (
    <section className="card p-3">
      <div className="flex items-center gap-2 mb-2.5">
        <span className="section-bar" />
        {icon}
        <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/90 leading-none shrink-0">{title}</h2>
        {hint && <span className="text-[11px] text-muted ml-1 truncate">{hint}</span>}
      </div>
      {children}
    </section>
  )
}

function Chip({ label, value, dot }: { label: string; value: string; dot?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card2/80 px-2 py-1 text-[10px] leading-none">
      <span className="uppercase tracking-wider text-muted/80 font-semibold">{label}</span>
      {dot && <span className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0" style={{ backgroundColor: dot }} />}
      <span className="text-white font-semibold whitespace-nowrap">{value}</span>
    </span>
  )
}

const ACTIVE_CARD = 'border-accent bg-accent/[0.07] shadow-[0_0_0_1px_rgba(139,92,246,0.35),0_0_22px_-6px_rgba(139,92,246,0.85)]'
const IDLE_CARD   = 'border-border bg-card2/40 hover:border-accent/60 hover:bg-card2/70 hover:-translate-y-0.5'

// ── Persistência do alvo selecionado ("Aplicar em") ──────────────────────────

const TARGET_STORAGE_KEY = 'moviepy.visual.alvo.v1'

type StoredTarget =
  | { kind: 'video'; idx: number }
  | { kind: 'ranking' | 'montagem'; id: string }

function readStoredTarget(): StoredTarget | null {
  try {
    const raw = window.localStorage.getItem(TARGET_STORAGE_KEY)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    const obj = parsed as Record<string, unknown>
    if (obj.kind === 'video' && typeof obj.idx === 'number' && Number.isFinite(obj.idx) && obj.idx >= 0) {
      return { kind: 'video', idx: Math.trunc(obj.idx) }
    }
    if ((obj.kind === 'ranking' || obj.kind === 'montagem') && typeof obj.id === 'string' && obj.id.length > 0) {
      return { kind: obj.kind, id: obj.id }
    }
    return null
  } catch {
    return null
  }
}

function writeStoredTarget(value: StoredTarget): void {
  try {
    window.localStorage.setItem(TARGET_STORAGE_KEY, JSON.stringify(value))
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
}

function clearStoredTarget(): void {
  try {
    window.localStorage.removeItem(TARGET_STORAGE_KEY)
  } catch {
    /* idem */
  }
}

// ── Persistência da marca selecionada na barra de Marcas ─────────────────────

const MARCA_SELECTED_KEY = 'moviepy.visual.marca.v1'

function readStoredMarca(): string {
  try {
    return window.localStorage.getItem(MARCA_SELECTED_KEY) ?? ''
  } catch {
    return ''
  }
}

function writeStoredMarca(id: string): void {
  try {
    window.localStorage.setItem(MARCA_SELECTED_KEY, id)
  } catch {
    /* armazenamento indisponível: segue sem persistir */
  }
}

// ── Componente ────────────────────────────────────────────────────────────────

export default function DesignPanel({ onToast, active = true }: Props) {
  const [videos,          setVideos]          = useState<VideoItem[]>([])
  const [rankingProjects, setRankingProjects] = useState<Ranking[]>([])
  const [montagemProjects, setMontagemProjects] = useState<Ranking[]>([])
  const [overlays,        setOverlays]        = useState<OverlayInfo[]>([])
  const [loading,         setLoading]         = useState(false)
  const [refreshTick,     setRefreshTick]     = useState(0)
  const [targetKey,       setTargetKey]       = useState('')
  const [rankingDetail,   setRankingDetail]   = useState<Ranking | null>(null)
  const [detailLoading,   setDetailLoading]   = useState(false)
  const [design,          setDesign]          = useState<DesignValues>(DEFAULT_DESIGN)
  const [mediaErrorSrc,   setMediaErrorSrc]   = useState<string | null>(null)
  const [frameDims,       setFrameDims]       = useState<{ src: string; w: number; h: number } | null>(null)

  // ── Marcas (presets para novos projetos) — estado separado do projeto em "Aplicar em" ──
  const [marcas,          setMarcas]          = useState<Marca[]>([])
  const [marcasLoading,   setMarcasLoading]   = useState(false)
  const [marcasLoadError, setMarcasLoadError] = useState<string | null>(null)
  const [musicCatalog,    setMusicCatalog]    = useState<MusicItem[]>([])
  const [sfxCatalog,      setSfxCatalog]      = useState<SfxItem[]>([])
  const [marcaSelId,      setMarcaSelId]      = useState('')
  const [marcaEditing,    setMarcaEditing]    = useState(false)
  const [marcaEditingId,  setMarcaEditingId]  = useState<string | null>(null)
  const [marcaDraft,      setMarcaDraft]      = useState<MarcaDraft | null>(null)
  const [marcaBusy,       setMarcaBusy]       = useState(false)
  const [marcaError,      setMarcaError]      = useState<string | null>(null)
  const marcaEditingIdRef = useRef<string | null>(null)

  // Guarda o alvo ativo para descartar respostas atrasadas de um alvo já trocado.
  const activeTargetKeyRef = useRef(targetKey)
  activeTargetKeyRef.current = targetKey
  // Restaura o alvo salvo em localStorage só uma vez, depois que as listas chegam.
  const restoredRef = useRef(false)
  const activeRef = useRef(active)
  useEffect(() => { activeRef.current = active }, [active])

  // ── Refs de sincronização ao vivo (polling) ──
  const selectedTargetRef = useRef<TargetOption | null>(null)
  const lastServerDetailSigRef = useRef<string | null>(null)
  const latestServerDetailRef = useRef<Ranking | null>(null)
  const needDesignResyncRef = useRef(false)
  const detailPollInFlightRef = useRef(false)
  const listsPollInFlightRef = useRef(false)
  const patchInFlightRef = useRef(0)
  const localEditGraceUntilRef = useRef(0)
  const lastRawListsSigRef = useRef('')
  const knownProjectIdsRef = useRef<Set<string> | null>(null)

  // Marcas, catálogo de trilhas e lista de locuções locais (GET /api/marcas, /api/music, /api/sfx).
  const loadMarcas = useCallback(async () => {
    setMarcasLoading(true)
    try {
      const [ms, mus, sfx, ovs] = await Promise.all([
        api.listMarcas(),
        api.listMusic().catch(() => [] as MusicItem[]),
        api.listSfx().catch(() => [] as SfxItem[]),
        api.overlays().catch(() => [] as OverlayInfo[]),
      ])
      setMarcas(ms)
      setMusicCatalog(mus)
      setSfxCatalog(sfx)
      setOverlays(ovs)
      setMarcasLoadError(null)
      // Marca em edição sumiu da lista atualizada: fecha o editor em vez de apontar para algo morto.
      const editId = marcaEditingIdRef.current
      if (editId && !ms.some(m => m.id === editId)) {
        setMarcaEditing(false)
        setMarcaEditingId(null)
        setMarcaDraft(null)
        setMarcaError(null)
      }
      const stored = readStoredMarca()
      setMarcaSelId(prev => {
        const wanted = prev || stored
        if (wanted && ms.some(m => m.id === wanted)) return wanted
        const first = ms.find(m => m.ativo) ?? ms[0]
        return first?.id ?? ''
      })
    } catch (e) {
      setMarcasLoadError(e instanceof Error ? e.message : String(e))
    } finally {
      setMarcasLoading(false)
    }
  }, [])

  const refresh = useCallback(async () => {
    setLoading(true)
    void loadMarcas()
    try {
      const [vs, rks, mgs, ovs] = await Promise.all([
        api.getVideos().catch(() => [] as VideoItem[]),
        api.listRankingsByType('ranking').catch(() => [] as Ranking[]),
        api.listRankingsByType('montagem').catch(() => [] as Ranking[]),
        api.overlays().catch(() => [] as OverlayInfo[]),
      ])
      setVideos(vs)
      setRankingProjects(rks)
      setMontagemProjects(mgs)
      setOverlays(ovs)
      lastRawListsSigRef.current = JSON.stringify([vs, rks, mgs])
      knownProjectIdsRef.current = new Set([...rks.map(r => r.id), ...mgs.map(r => r.id)])

      // Restauração única: nunca sobrescreve a escolha do usuário (e o efeito
      // duplicado do StrictMode cai no restoredRef já verdadeiro).
      if (!restoredRef.current) {
        restoredRef.current = true
        const saved = readStoredTarget()
        if (saved?.kind === 'video') {
          if (saved.idx >= 0 && saved.idx < vs.length) setTargetKey(`video:${saved.idx}`)
        } else if (saved?.kind === 'ranking') {
          if (rks.some(r => r.id === saved.id)) setTargetKey(`ranking:${saved.id}`)
        } else if (saved?.kind === 'montagem') {
          if (mgs.some(r => r.id === saved.id)) setTargetKey(`montagem:${saved.id}`)
        }
        // Alvo salvo que não existe mais: ignora silenciosamente.
      }

      setRefreshTick(t => t + 1)
    } finally {
      setLoading(false)
    }
  }, [loadMarcas])

  useEffect(() => { refresh() }, [refresh])

  // Guarda a marca escolhida na barra; o restante do estado de marcas não é tocado pelo polling.
  useEffect(() => {
    if (marcaSelId) writeStoredMarca(marcaSelId)
  }, [marcaSelId])

  useEffect(() => {
    marcaEditingIdRef.current = marcaEditingId
  }, [marcaEditingId])

  const targets = useMemo<TargetOption[]>(() => [
    ...videos.map((v, idx): TargetOption => ({
      key:   `video:${idx}`,
      kind:  'video',
      group: 'Vídeos da fila',
      label: `Vídeo: ${v.title?.trim() || `sem título (${idx + 1})`}`,
      idx,
    })),
    ...rankingProjects.map((r): TargetOption => ({
      key:   `ranking:${r.id}`,
      kind:  'ranking',
      group: 'Rankings',
      label: `Ranking: ${r.titulo_geral?.trim() || 'Sem título'}`,
      id:    r.id,
    })),
    ...montagemProjects.map((r): TargetOption => ({
      key:   `montagem:${r.id}`,
      kind:  'ranking',
      group: 'Montagens',
      label: `Montagem: ${r.titulo_geral?.trim() || 'Sem título'}`,
      id:    r.id,
    })),
  ], [videos, rankingProjects, montagemProjects])

  const selectedTarget = useMemo(
    () => targets.find(t => t.key === targetKey) ?? null,
    [targets, targetKey],
  )
  useEffect(() => { selectedTargetRef.current = selectedTarget }, [selectedTarget])
  const hasTarget = selectedTarget !== null
  // Sem alvo o preview usa a base de vídeo (mostra também os filtros).
  const kind: TargetKind = selectedTarget?.kind ?? 'video'
  const isRanking = kind === 'ranking'

  // Troca manual de alvo: salva a escolha em localStorage (ou limpa em "Sem alvo").
  const handleTargetChange = useCallback((value: string) => {
    restoredRef.current = true
    setTargetKey(value)
    const t = targets.find(x => x.key === value)
    if (!t) {
      clearStoredTarget()
      return
    }
    if (t.kind === 'video') {
      if (t.idx !== undefined) writeStoredTarget({ kind: 'video', idx: t.idx })
    } else if (t.id) {
      writeStoredTarget({ kind: t.group === 'Montagens' ? 'montagem' : 'ranking', id: t.id })
    }
  }, [targets])

  // ── Marcas: valores derivados e ações (CRUD explícito, sem autosave cruzado) ──
  const marcaEditando = marcaEditingId ? marcas.find(m => m.id === marcaEditingId) ?? null : null
  const marcaModo = marcaEditing && marcaDraft !== null
  const marcaDirty = marcaModo && marcaDraft ? draftIsDirty(marcaDraft, marcaEditando) : false
  const marcaSelectValue = marcaModo && marcaEditingId === null ? '__new__' : marcaSelId

  const confirmDiscardMarca = useCallback((): boolean => {
    if (!marcaModo || !marcaDraft) return true
    if (!draftIsDirty(marcaDraft, marcaEditando)) return true
    return window.confirm('Descartar as alterações não salvas do preset desta marca?')
  }, [marcaDraft, marcaEditando, marcaModo])

  const handleMarcaSelect = useCallback((id: string) => {
    if (id === '__new__') return
    if (marcaEditing && !confirmDiscardMarca()) return
    setMarcaSelId(id)
    setMarcaError(null)
    if (!marcaEditing) return
    const m = marcas.find(x => x.id === id) ?? null
    if (m) {
      setMarcaEditingId(m.id)
      setMarcaDraft(draftFromMarca(m))
    } else {
      setMarcaEditing(false)
      setMarcaEditingId(null)
      setMarcaDraft(null)
    }
  }, [confirmDiscardMarca, marcaEditing, marcas])

  const handleNovaMarca = useCallback(() => {
    if (marcaEditing && !confirmDiscardMarca()) return
    setMarcaEditing(true)
    setMarcaEditingId(null)
    setMarcaDraft({ ...MARCA_DRAFT_VAZIA, overlays: [], musicas: [] })
    setMarcaError(null)
  }, [confirmDiscardMarca, marcaEditing])

  const handleToggleEditMarca = useCallback(() => {
    if (marcaEditing) {
      if (!confirmDiscardMarca()) return
      setMarcaEditing(false)
      setMarcaEditingId(null)
      setMarcaDraft(null)
      setMarcaError(null)
      return
    }
    const m = marcas.find(x => x.id === marcaSelId) ?? marcas.find(x => x.ativo) ?? marcas[0] ?? null
    if (!m) return
    setMarcaSelId(m.id)
    setMarcaEditing(true)
    setMarcaEditingId(m.id)
    setMarcaDraft(draftFromMarca(m))
    setMarcaError(null)
  }, [confirmDiscardMarca, marcaEditing, marcaSelId, marcas])

  const handlePatchMarcaDraft = useCallback((patch: Partial<MarcaDraft>) => {
    setMarcaDraft(d => d ? { ...d, ...patch } : d)
    setMarcaError(null)
  }, [])

  const handleDiscardMarca = useCallback(() => {
    if (!marcaDraft) return
    setMarcaDraft(
      marcaEditando
        ? draftFromMarca(marcaEditando)
        : { ...MARCA_DRAFT_VAZIA, overlays: [], musicas: [] },
    )
    setMarcaError(null)
  }, [marcaDraft, marcaEditando])

  const handleSaveMarca = useCallback(async () => {
    if (!marcaDraft || marcaBusy) return
    if (!marcaDraft.nome.trim()) {
      setMarcaError('Informe o nome da marca.')
      return
    }
    const criando = marcaEditingId === null
    setMarcaBusy(true)
    setMarcaError(null)
    try {
      const payload = draftToPayload(marcaDraft)
      const saved = marcaEditingId
        ? await api.updateMarca(marcaEditingId, payload)
        : await api.createMarca(payload)
      setMarcas(list => {
        const idx = list.findIndex(m => m.id === saved.id)
        if (idx >= 0) {
          const next = [...list]
          next[idx] = saved
          return next
        }
        return [...list, saved]
      })
      setMarcaSelId(saved.id)
      setMarcaEditing(true)
      setMarcaEditingId(saved.id)
      setMarcaDraft(draftFromMarca(saved))
      onToast?.(criando ? 'Marca criada' : 'Preset da marca salvo', 'green')
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      setMarcaError(detail)
      onToast?.('Não foi possível salvar a marca', 'red')
    } finally {
      setMarcaBusy(false)
    }
  }, [marcaBusy, marcaDraft, marcaEditingId, onToast])

  const handleToggleAtivoMarca = useCallback(async () => {
    const alvo = marcaEditando
    if (!alvo || marcaBusy) return
    if (alvo.ativo) {
      const extra = marcaDirty ? ' As alterações não salvas do preset serão descartadas.' : ''
      if (!window.confirm(`Desativar a marca "${alvo.nome}"?${extra} Ela deixa de ser oferecida para novos projetos; arquivos e clipes existentes são preservados.`)) return
    }
    setMarcaBusy(true)
    setMarcaError(null)
    try {
      const saved = await api.updateMarca(
        alvo.id,
        draftToPayload({ ...draftFromMarca(alvo), ativo: !alvo.ativo }),
      )
      setMarcas(list => list.map(m => m.id === saved.id ? saved : m))
      if (marcaEditingId === saved.id) setMarcaDraft(draftFromMarca(saved))
      onToast?.(
        saved.ativo ? 'Marca reativada' : 'Marca desativada — arquivos e clipes preservados',
        saved.ativo ? 'green' : 'yellow',
      )
    } catch (e) {
      const detail = e instanceof Error ? e.message : String(e)
      setMarcaError(detail)
      onToast?.('Não foi possível alterar o estado da marca', 'red')
    } finally {
      setMarcaBusy(false)
    }
  }, [marcaBusy, marcaDirty, marcaEditando, marcaEditingId, onToast])

  const handleUploadOverlayMarca = useCallback(async (file: File): Promise<OverlayInfo> => {
    const novo = await api.uploadOverlay(file)
    try {
      setOverlays(await api.overlays())
    } catch {
      setOverlays(prev => {
        const map = new Map(prev.map(o => [o.id, o]))
        map.set(novo.id, novo)
        return [...map.values()].sort((a, b) => Number(a.id) - Number(b.id))
      })
    }
    onToast?.(`Overlay ${novo.id} enviado — salve a marca para guardar a escolha`, 'green')
    return novo
  }, [onToast])

  // Carrega os valores atuais do alvo: vídeo vem da lista; ranking busca o detalhe.
  useEffect(() => {
    let cancelled = false
    const t = targets.find(x => x.key === targetKey) ?? null
    lastServerDetailSigRef.current = null
    latestServerDetailRef.current = null
    needDesignResyncRef.current = false

    if (!t) {
      setRankingDetail(null)
      setDetailLoading(false)
      setDesign(DEFAULT_DESIGN)
      return
    }

    if (t.kind === 'video') {
      const v = t.idx !== undefined ? videos[t.idx] : undefined
      setRankingDetail(null)
      setDetailLoading(false)
      setDesign(v ? designFromVideo(v) : DEFAULT_DESIGN)
      return
    }

    const id = t.id
    if (!id) return
    setRankingDetail(null)
    setDetailLoading(true)
    api.getRanking(id)
      .then(r => {
        if (cancelled) return
        lastServerDetailSigRef.current = JSON.stringify(r)
        latestServerDetailRef.current = r
        setRankingDetail(r)
        setDesign(designFromRanking(r))
        const sync = (list: Ranking[]) => list.map(x => x.id === r.id ? r : x)
        setRankingProjects(sync)
        setMontagemProjects(sync)
      })
      .catch(() => {
        if (cancelled) return
        const fromList = [...rankingProjects, ...montagemProjects].find(r => r.id === id)
        if (fromList) {
          lastServerDetailSigRef.current = JSON.stringify(fromList)
          latestServerDetailRef.current = fromList
          setRankingDetail(fromList)
          setDesign(designFromRanking(fromList))
        } else {
          onToast?.('Não foi possível carregar o projeto selecionado', 'red')
        }
      })
      .finally(() => { if (!cancelled) setDetailLoading(false) })

    return () => { cancelled = true }
    // Recarrega o alvo só quando troca a seleção ou quando a lista é atualizada de propósito;
    // as edições otimistas não devem disparar nova busca.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, refreshTick])

  const applyPatch = useCallback(async (patch: Partial<DesignValues>, msg: string, silent = false) => {
    if (detailLoading) return
    const t = selectedTarget
    const prevDesign = design

    setDesign(d => ({ ...d, ...patch }))
    if (!t) return // sem alvo: só navega no preview

    // Marca edição local em andamento: o polling não sobrescreve o design
    // enquanto o PATCH está em voo (e por uma pequena carência depois).
    patchInFlightRef.current += 1
    localEditGraceUntilRef.current = Date.now() + 1200
    try {
      if (t.kind === 'video') {
        const idx = t.idx
        if (idx === undefined) return
        const vp: VideoPatch = {}
        if (patch.font !== undefined) vp.font = patch.font
        if (patch.cor_titulo !== undefined) vp.cor_titulo = patch.cor_titulo
        if (patch.overlay !== undefined && patch.overlay !== null) vp.overlay = patch.overlay
        if (patch.estilo_legenda !== undefined) vp.estilo_legenda = patch.estilo_legenda
        if (patch.filtro !== undefined) vp.filtro = patch.filtro
        if (patch.title_y !== undefined) vp.title_y = patch.title_y
        if (patch.titulo_borda !== undefined) vp.titulo_borda = patch.titulo_borda

        setVideos(list => list.map((v, i) => i === idx ? { ...v, ...vp } : v))
        await api.updateVideo(idx, vp)
      } else {
        const id = t.id
        if (!id) return
        const rp: Partial<Ranking> = {}
        if (patch.font !== undefined) rp.font = patch.font
        if (patch.cor_titulo !== undefined) rp.cor_titulo = patch.cor_titulo
        if (patch.overlay !== undefined && patch.overlay !== null) rp.overlay = patch.overlay
        if (patch.estilo_legenda !== undefined) {
          const base = rankingDetail?.legenda ?? { ativa: false, estilo: 'AMARELO_CLASSICO' }
          rp.legenda = { ...base, estilo: patch.estilo_legenda }
        }
        if (patch.title_y !== undefined) rp.title_y = patch.title_y
        if (patch.itens_y !== undefined) rp.itens_y = patch.itens_y
        if (patch.titulo_borda !== undefined) rp.titulo_borda = patch.titulo_borda
        if (patch.layout_modo !== undefined) rp.layout_modo = patch.layout_modo
        if (patch.esquema_cores !== undefined) rp.esquema_cores = patch.esquema_cores
        // 'none' limpa a trilha: o backend ignora null no PATCH.
        if (patch.trilha_fundo !== undefined) rp.trilha_fundo = patch.trilha_fundo ?? 'none'

        setRankingDetail(r => r ? { ...r, ...rp } : r)
        const sync = (list: Ranking[]) => list.map(r => r.id === id ? { ...r, ...rp } : r)
        setRankingProjects(sync)
        setMontagemProjects(sync)
        await api.updateRanking(id, rp)
      }
      if (!silent) onToast?.(msg, 'green')
    } catch (e) {
      setDesign(prevDesign)
      const detail = e instanceof Error ? e.message : String(e)
      onToast?.(`Não foi possível aplicar: ${detail}`, 'red')

      // Restaura o estado real do alvo depois da falha.
      const targetKeyAtCall = t.key
      if (t.kind === 'video' && t.idx !== undefined) {
        const idx = t.idx
        api.getVideos().then(list => {
          setVideos(list)
          const v = list[idx]
          if (v && activeTargetKeyRef.current === targetKeyAtCall) setDesign(designFromVideo(v))
        }).catch(() => {})
      } else if (t.kind === 'ranking' && t.id) {
        const id = t.id
        api.getRanking(id).then(r => {
          setRankingDetail(cur => cur && cur.id === id ? r : cur)
          if (activeTargetKeyRef.current === targetKeyAtCall) setDesign(designFromRanking(r))
          const sync = (list: Ranking[]) => list.map(x => x.id === id ? r : x)
          setRankingProjects(sync)
          setMontagemProjects(sync)
        }).catch(() => {})
      }
    } finally {
      patchInFlightRef.current = Math.max(0, patchInFlightRef.current - 1)
      localEditGraceUntilRef.current = Math.max(localEditGraceUntilRef.current, Date.now() + 700)
    }
  }, [design, detailLoading, onToast, rankingDetail, selectedTarget])

  // Sliders de enquadramento: o preview acompanha na hora e o PATCH sai com
  // debounce (~200ms) depois que o usuário para de arrastar.
  const applyPatchRef = useRef(applyPatch)
  applyPatchRef.current = applyPatch
  const titleDebounceRef = useRef<number | null>(null)
  const itensDebounceRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (titleDebounceRef.current) window.clearTimeout(titleDebounceRef.current)
    if (itensDebounceRef.current) window.clearTimeout(itensDebounceRef.current)
  }, [])

  const handleTitleYInput = useCallback((val: number) => {
    setDesign(d => ({ ...d, title_y: val }))
    const keyAtSchedule = targetKey
    if (titleDebounceRef.current) window.clearTimeout(titleDebounceRef.current)
    titleDebounceRef.current = window.setTimeout(() => {
      titleDebounceRef.current = null
      if (activeTargetKeyRef.current !== keyAtSchedule) return
      void applyPatchRef.current({ title_y: val }, `Altura do título: ${val}px`, true)
    }, 200)
  }, [targetKey])

  const handleItensYInput = useCallback((val: number) => {
    setDesign(d => ({ ...d, itens_y: val }))
    const keyAtSchedule = targetKey
    if (itensDebounceRef.current) window.clearTimeout(itensDebounceRef.current)
    itensDebounceRef.current = window.setTimeout(() => {
      itensDebounceRef.current = null
      if (activeTargetKeyRef.current !== keyAtSchedule) return
      void applyPatchRef.current({ itens_y: val }, `Altura do ranking: ${val}px`, true)
    }, 200)
  }, [targetKey])

  // ── Sincronização ao vivo com o backend (extensão Chrome edita em tempo real) ──
  const isLocalEditPending = useCallback(() => (
    patchInFlightRef.current > 0 ||
    titleDebounceRef.current !== null ||
    itensDebounceRef.current !== null ||
    Date.now() < localEditGraceUntilRef.current
  ), [])

  const applyIncomingDetail = useCallback((r: Ranking) => {
    const sig = JSON.stringify(r)
    if (sig !== lastServerDetailSigRef.current) {
      lastServerDetailSigRef.current = sig
      latestServerDetailRef.current = r
      setRankingDetail(r)
      const sync = (list: Ranking[]) => list.map(x => x.id === r.id ? r : x)
      setRankingProjects(sync)
      setMontagemProjects(sync)
      if (isLocalEditPending()) {
        // Não atropela slider arrastando / PATCH em voo; reaplica no próximo tick livre.
        needDesignResyncRef.current = true
      } else {
        needDesignResyncRef.current = false
        setDesign(designFromRanking(r))
      }
      return
    }
    if (needDesignResyncRef.current && !isLocalEditPending()) {
      needDesignResyncRef.current = false
      const latest = latestServerDetailRef.current
      if (latest) setDesign(designFromRanking(latest))
    }
  }, [isLocalEditPending])

  const pollDetail = useCallback(async () => {
    if (!activeRef.current || document.hidden) return
    if (detailPollInFlightRef.current) return
    const t = selectedTargetRef.current
    if (!t || t.kind !== 'ranking' || !t.id) return
    const keyAtStart = t.key
    detailPollInFlightRef.current = true
    try {
      const r = await api.getRanking(t.id)
      if (activeTargetKeyRef.current !== keyAtStart) return
      applyIncomingDetail(r)
    } catch {
      /* alvo pode ter sido excluído; o polling das listas limpa a seleção */
    } finally {
      detailPollInFlightRef.current = false
    }
  }, [applyIncomingDetail])

  const applyListSnapshot = useCallback((vs: VideoItem[], rks: Ranking[], mgs: Ranking[], autoFollow: boolean) => {
    const rawSig = JSON.stringify([vs, rks, mgs])
    if (rawSig !== lastRawListsSigRef.current) {
      lastRawListsSigRef.current = rawSig
      setVideos(vs)
      setRankingProjects(rks)
      setMontagemProjects(mgs)
    }
    const currentIds = new Set<string>([...rks.map(r => r.id), ...mgs.map(r => r.id)])
    const prevIds = knownProjectIdsRef.current
    knownProjectIdsRef.current = currentIds
    if (!autoFollow || !activeRef.current || document.hidden || !prevIds) return

    // Projeto novo criado pela extensão (N/V): segue automaticamente o mais novo.
    const newRank = rks.filter(r => !prevIds.has(r.id))
    const newMont = mgs.filter(r => !prevIds.has(r.id))
    if (newRank.length > 0 || newMont.length > 0) {
      const picked = newRank.length > 0
        ? { id: newRank[newRank.length - 1].id, tipo: 'ranking' as const }
        : { id: newMont[newMont.length - 1].id, tipo: 'montagem' as const }
      restoredRef.current = true
      setTargetKey(`${picked.tipo}:${picked.id}`)
      writeStoredTarget({ kind: picked.tipo, id: picked.id })
      return
    }

    // Alvo atual sumiu (projeto excluído): limpa a seleção em vez de apontar para algo morto.
    const currentKey = activeTargetKeyRef.current
    if (currentKey.startsWith('ranking:') || currentKey.startsWith('montagem:')) {
      const id = currentKey.slice(currentKey.indexOf(':') + 1)
      if (!currentIds.has(id)) {
        restoredRef.current = true
        setTargetKey('')
        clearStoredTarget()
      }
    }
  }, [])

  const pollLists = useCallback(async () => {
    if (!activeRef.current || document.hidden) return
    if (listsPollInFlightRef.current) return
    listsPollInFlightRef.current = true
    try {
      const [vs, rks, mgs] = await Promise.all([
        api.getVideos().catch(() => null),
        api.listRankingsByType('ranking').catch(() => null),
        api.listRankingsByType('montagem').catch(() => null),
      ])
      if (!vs || !rks || !mgs) return
      applyListSnapshot(vs, rks, mgs, true)
    } finally {
      listsPollInFlightRef.current = false
    }
  }, [applyListSnapshot])

  // Polling leve só com a aba Visual ativa e a página visível.
  useEffect(() => {
    if (!active) return
    const tickDetail = () => { if (!document.hidden) void pollDetail() }
    const tickLists = () => { if (!document.hidden) void pollLists() }
    tickDetail()
    tickLists()
    const detailTimer = window.setInterval(tickDetail, 1000)
    const listsTimer = window.setInterval(tickLists, 2500)
    const onVisibility = () => {
      if (!document.hidden) { tickDetail(); tickLists() }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(detailTimer)
      window.clearInterval(listsTimer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [active, pollDetail, pollLists])

  // ── Valores derivados para preview e chips ──────────────────────────────────
  // No modo marca, o preview usa a composição do preset (fonte/overlay) sobre os
  // valores padrão — sem ler o projeto selecionado em "Aplicar em".
  const previewDesign = marcaModo && marcaDraft
    ? { ...DEFAULT_DESIGN, font: marcaDraft.fonte, overlay: marcaDraft.overlay }
    : design
  const previewRankingLike = marcaModo || isRanking

  const overlaySel  = overlays.find(o => o.id === previewDesign.overlay) ?? null
  const fontInfo    = FONTES.find(f => f.label === previewDesign.font) ?? FONTES[0]
  const estiloInfo  = ESTILOS_LEGENDA.find(e => e.key === previewDesign.estilo_legenda) ?? ESTILOS_LEGENDA[0]
  const corInfo     = CORES.find(c => c.key === previewDesign.cor_titulo) ?? CORES[0]
  const filtroInfo  = FILTROS.find(f => f.key === previewDesign.filtro) ?? FILTROS[0]
  const esquemaInfo = ESQUEMA_CORES.find(e => e.key === previewDesign.esquema_cores) ?? ESQUEMA_CORES[0]

  const corHex      = corInfo.hex
  const strokeColor = previewDesign.cor_titulo === 'Preto' ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.9)'
  const titleShadow = previewDesign.titulo_borda
    ? `0 2px 4px ${strokeColor}, 0 0 2px ${strokeColor}, -1px -1px 0 ${strokeColor}, 1px 1px 0 ${strokeColor}`
    : 'none'

  const titleTopPct    = (previewDesign.title_y / 1920) * 100
  const titleFontCqw   = previewRankingLike ? RANKING_TITLE_FONT_CQW : VIDEO_TITLE_FONT_CQW
  const titleWidthPct  = previewRankingLike ? 96 : 85
  const titleLeftPct   = (100 - titleWidthPct) / 2
  const filterCss      = previewRankingLike ? 'none' : filtroInfo.css
  const legendaDesligada = !marcaModo && isRanking && previewDesign.legenda_ativa === false
  // Ordem exibida na lista lateral do preview (mesma regra do backend/extensão).
  const itensPreviewOrdenados = rankingDetail && !marcaModo
    ? [...rankingDetail.itens].sort((a, b) =>
        rankingDetail.ordem === 'crescente' ? a.posicao - b.posicao : b.posicao - a.posicao)
    : []

  // ── Mídia real do preview (paridade com o preview da extensão) ──────────────
  const selectedVideo = selectedTarget?.kind === 'video' && selectedTarget.idx !== undefined
    ? videos[selectedTarget.idx]
    : undefined

  let frameLink = ''
  let frameTime = 0
  if (!marcaModo && isRanking) {
    if (rankingDetail) {
      // Prefere o item de maior posição que tenha link (último criado).
      let chosen: RankingItem | null = null
      for (const it of rankingDetail.itens) {
        if (!it.link?.trim()) continue
        if (!chosen || it.posicao > chosen.posicao) chosen = it
      }
      if (chosen) {
        frameLink = chosen.link.trim()
        frameTime = chosen.trim_inicio_s ?? 0
      }
    }
  } else if (!marcaModo && selectedVideo?.url?.trim()) {
    frameLink = selectedVideo.url.trim()
    frameTime = selectedVideo.trim_inicio_s ?? 0
  }

  const frameSrc = frameLink ? api.frameUrl(frameLink, frameTime) : ''
  const frameFailed = frameSrc !== '' && mediaErrorSrc === frameSrc
  const ytId = frameFailed && frameLink ? extractYouTubeId(frameLink) : null
  const thumbSrc = ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : ''
  const thumbFailed = thumbSrc !== '' && mediaErrorSrc === thumbSrc
  const mediaSrc = frameSrc && !frameFailed ? frameSrc : (thumbSrc && !thumbFailed ? thumbSrc : '')
  const horizontalLayout = marcaModo ? true : (isRanking && previewDesign.layout_modo !== 'shorts')
  const dimsForMedia = frameDims && frameDims.src === mediaSrc ? frameDims : null
  const mediaLandscape = dimsForMedia ? dimsForMedia.w >= dimsForMedia.h : true
  const previewTitleRaw = marcaModo
    ? ''
    : isRanking
      ? (rankingDetail?.titulo_geral?.trim() ?? '')
      : (selectedVideo?.title?.trim() ?? '')
  const previewTitle = previewTitleRaw || 'TÍTULO DO VÍDEO'
  const musicLabel = !marcaModo && isRanking ? trilhaLabel(rankingDetail?.trilha_fundo) : ''

  // Projeto selecionado marcado com marca: trilha limitada ao snapshot (Sem música sempre).
  const projectMarca = !marcaModo && isRanking ? (rankingDetail?.marca ?? null) : null
  const projectOverlays = projectMarca ? overlays.filter(ov => projectMarca.overlays.includes(ov.id)) : overlays
  const projectTrilhaAtual = rankingDetail?.trilha_fundo && rankingDetail.trilha_fundo !== 'none'
    ? rankingDetail.trilha_fundo
    : ''
  const projectMarcaMusicas = projectMarca?.musicas ?? []
  const projectTrilhaPermitida = projectTrilhaAtual === ''
    || projectMarcaMusicas.includes(projectTrilhaAtual)
  const projectMarcaMusicaOpts = projectMarcaMusicas.map(file => ({
    file,
    label: musicCatalog.find(m => m.file === file)?.label || trilhaLabel(file) || file,
  }))

  // Resumo do preset exibido no preview (modo marca).
  const marcaPreviewBase = marcaDraft ?? MARCA_DRAFT_VAZIA
  const marcaPreviewTrilhas = marcaPreviewBase.musicas.map(file => (
    musicCatalog.find(m => m.file === file)?.label || trilhaLabel(file) || file
  ))
  const marcaPreviewLocucao = marcaPreviewBase.locucao_final
    ? (sfxCatalog.find(s => s.file === marcaPreviewBase.locucao_final)?.label
       || trilhaLabel(marcaPreviewBase.locucao_final)
       || marcaPreviewBase.locucao_final)
    : ''
  const marcaPreviewAlternativos = marcaPreviewBase.overlays.filter(id => id !== marcaPreviewBase.overlay)
  const tituloVisivelPreview = marcaModo
    ? marcaPreviewBase.mostrar_titulo
    : (projectMarca ? projectMarca.mostrar_titulo !== false : true)

  const handleMediaError = (src: string) => () => setMediaErrorSrc(src)
  const handleMediaLoad = (e: SyntheticEvent<HTMLImageElement>, src: string) => {
    const img = e.currentTarget
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setFrameDims(prev => (
        prev && prev.src === src && prev.w === img.naturalWidth && prev.h === img.naturalHeight
          ? prev
          : { src, w: img.naturalWidth, h: img.naturalHeight }
      ))
    }
  }

  return (
    <div className="flex-1 min-h-0 flex gap-2.5 overflow-hidden animate-fade-in">
      <style>{DESIGN_CSS}</style>

      {/* ── Coluna esquerda: barra superior + galerias ─────────────────────── */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-2.5 overflow-hidden">

        {/* Barra superior: alvo + status */}
        <div className="card shrink-0 flex items-center gap-2 px-3 min-h-12 py-1.5 flex-wrap">
          <label htmlFor="design-target" className="text-[11px] font-semibold text-muted whitespace-nowrap">
            Aplicar em
          </label>
          <select
            id="design-target"
            value={targetKey}
            onChange={e => handleTargetChange(e.target.value)}
            title={selectedTarget?.label ?? 'Sem alvo selecionado'}
            className="w-[300px] max-w-[38vw] h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs font-medium text-white outline-none focus:border-accent transition-colors cursor-pointer"
          >
            <option value="">Sem alvo — só visualizar</option>
            {GROUPS.map(group => {
              const items = targets.filter(t => t.group === group)
              if (items.length === 0) return null
              return (
                <optgroup key={group} label={group}>
                  {items.map(t => (
                    <option key={t.key} value={t.key}>{t.label}</option>
                  ))}
                </optgroup>
              )
            })}
          </select>

          <button
            type="button"
            onClick={() => refresh()}
            disabled={loading}
            title="Atualizar lista de vídeos e projetos"
            className="w-8 h-8 rounded-lg border border-border bg-card2 text-muted hover:text-white hover:border-accent transition-all grid place-items-center shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-wait"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
          </button>

          {selectedTarget && (
            <span className="inline-flex items-center gap-1.5 h-7 px-2 rounded-lg border border-accent/40 bg-accent/10 text-[10px] font-bold uppercase tracking-wider text-[#c4b5fd] whitespace-nowrap">
              {selectedTarget.kind === 'video' ? <Film size={11} /> : <Trophy size={11} />}
              {selectedTarget.group === 'Montagens' ? 'Montagem' : selectedTarget.kind === 'video' ? 'Vídeo' : 'Ranking'}
            </span>
          )}

          <div className="ml-auto min-w-0">
            {marcaModo ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-warn">
                <AlertCircle size={14} className="shrink-0" />
                <span className="truncate">Aplicar em preservado — o preset não altera este projeto</span>
              </span>
            ) : hasTarget ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                <CheckCircle2 size={13} className="text-success shrink-0" />
                <span className="truncate">As escolhas são salvas na hora no alvo selecionado</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-warn">
                <AlertCircle size={14} className="shrink-0" />
                <span>Adicione um vídeo ou crie um projeto para aplicar</span>
              </span>
            )}
          </div>
        </div>

        {/* Barra de marcas: seleção + entrada do modo de configuração do preset */}
        <MarcaBar
          marcas={marcas}
          value={marcaSelectValue}
          editing={marcaModo}
          isNew={marcaEditing && marcaEditingId === null}
          loading={marcasLoading}
          busy={marcaBusy}
          error={marcasLoadError}
          onSelect={handleMarcaSelect}
          onNew={handleNovaMarca}
          onToggleEdit={handleToggleEditMarca}
          onRefresh={() => { void loadMarcas() }}
        />

        {marcaModo && marcaDraft ? (
          <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2.5">
            <MarcaEditor
              draft={marcaDraft}
              original={marcaEditando}
              dirty={marcaDirty}
              busy={marcaBusy}
              error={marcaError}
              overlays={overlays}
              fontes={FONTES}
              musicas={musicCatalog}
              sfx={sfxCatalog}
              onPatch={handlePatchMarcaDraft}
              onUploadOverlay={handleUploadOverlayMarca}
              onSave={() => { void handleSaveMarca() }}
              onDiscard={handleDiscardMarca}
              onToggleAtivo={() => { void handleToggleAtivoMarca() }}
            />
          </div>
        ) : (
        /* Galerias com scroll interno */
        <div className="flex-1 min-h-0 overflow-y-auto pr-1 space-y-2.5">

          {/* Estilos de legenda */}
          <Section
            icon={<Captions size={13} className="text-accent" />}
            title="Estilos de legenda"
            hint="Escolha como a legenda aparece no vídeo"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {ESTILOS_LEGENDA.map(estilo => {
                const ativo = design.estilo_legenda === estilo.key
                return (
                  <button
                    key={estilo.key}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() => applyPatch({ estilo_legenda: estilo.key }, `Legenda: ${estilo.nome}`)}
                    className={`group relative overflow-hidden rounded-xl border text-left transition-all duration-200 cursor-pointer ${ativo ? ACTIVE_CARD : IDLE_CARD}`}
                  >
                    <div className="relative h-[100px] flex items-center justify-center overflow-hidden px-6">
                      <div
                        className="absolute inset-0"
                        style={{ background: 'radial-gradient(120% 95% at 12% 0%, rgba(139,92,246,0.24) 0%, transparent 55%), radial-gradient(95% 85% at 100% 100%, rgba(0,187,255,0.18) 0%, transparent 60%), linear-gradient(180deg, #14142a 0%, #070711 100%)' }}
                      />
                      <div className="dsg-grid absolute inset-0 opacity-60" />
                      <div className="relative flex justify-center w-full">
                        <Caption estilo={estilo.key} size="20px" />
                      </div>
                    </div>
                    <div className="flex items-start gap-2 px-3.5 py-2.5 border-t border-border/60">
                      <div className="min-w-0 flex-1">
                        <p className="text-[13px] font-bold text-white leading-tight">{estilo.nome}</p>
                        <p className="text-[11px] text-muted leading-snug mt-0.5 line-clamp-2">{estilo.desc}</p>
                      </div>
                      {ativo && (
                        <span className="w-5 h-5 rounded-full bg-brand-gradient grid place-items-center shadow-glow-sm shrink-0 mt-0.5">
                          <Check size={12} className="text-white" strokeWidth={3} />
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </Section>

          {/* Fontes do título */}
          <Section
            icon={<Type size={13} className="text-accent" />}
            title="Fontes do título"
            hint="A amostra usa a fonte real do título"
          >
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {FONTES.map(fonte => {
                const ativo = design.font === fonte.label
                return (
                  <button
                    key={fonte.label}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() => applyPatch({ font: fonte.label }, `Fonte: ${fonte.label}`)}
                    className={`group relative overflow-hidden rounded-xl border text-left transition-all duration-200 cursor-pointer ${ativo ? ACTIVE_CARD : IDLE_CARD}`}
                  >
                    <div className="relative h-[80px] flex items-center justify-center px-3 overflow-hidden">
                      <div
                        className="absolute inset-0"
                        style={{ background: 'radial-gradient(100% 100% at 50% 0%, rgba(59,130,246,0.2) 0%, transparent 62%), linear-gradient(180deg, #121228 0%, #080812 100%)' }}
                      />
                      <span
                        className="relative text-white text-center leading-[1.05] whitespace-nowrap"
                        style={{
                          fontFamily: `'${fonte.family}', sans-serif`,
                          fontSize: fonte.amostra,
                          fontWeight: 700,
                          textShadow: '0 2px 0 rgba(0,0,0,0.7), 0 0 10px rgba(0,0,0,0.55)',
                        }}
                      >
                        TÍTULO DO VÍDEO
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border/60">
                      <div className="min-w-0">
                        <p className="text-[12px] font-bold text-white leading-tight truncate">{fonte.label}</p>
                        <p className="text-[10px] text-muted leading-tight mt-0.5 truncate">{fonte.hint}</p>
                      </div>
                      {ativo && (
                        <span className="w-5 h-5 rounded-full bg-brand-gradient grid place-items-center shadow-glow-sm shrink-0">
                          <Check size={12} className="text-white" strokeWidth={3} />
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>
          </Section>

          {/* Cores do título */}
          <Section
            icon={<Droplet size={13} className="text-accent" />}
            title="Cores do título"
            hint="Clique em uma cor para aplicar no título"
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-2">
              {CORES.map(cor => {
                const ativo = design.cor_titulo === cor.key
                const checkEscuro = cor.key === 'Branco' || cor.key === 'Amarelo' || cor.key === 'Verde'
                return (
                  <button
                    key={cor.key}
                    type="button"
                    aria-pressed={ativo}
                    onClick={() => applyPatch({ cor_titulo: cor.key }, `Cor do título: ${cor.key}`)}
                    title={`${cor.key} · ${cor.hex}`}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border transition-all duration-200 cursor-pointer ${
                      ativo
                        ? 'border-accent bg-accent/15 shadow-glow-sm'
                        : 'border-border bg-card2/40 hover:border-muted hover:bg-card2/80'
                    }`}
                  >
                    <span
                      className="w-5 h-5 rounded-full border border-white/25 shrink-0 grid place-items-center"
                      style={{ backgroundColor: cor.hex }}
                    >
                      {ativo && (
                        <Check size={11} strokeWidth={3.5} style={{ color: checkEscuro ? '#0b0b18' : '#ffffff' }} />
                      )}
                    </span>
                    <span className={`text-[11px] font-semibold truncate ${ativo ? 'text-white' : 'text-muted'}`}>
                      {cor.key}
                    </span>
                  </button>
                )
              })}
            </div>
          </Section>

          {/* Posição e enquadramento */}
          <Section
            icon={<ArrowUpDown size={13} className="text-accent" />}
            title="Posição e enquadramento"
            hint="Altura do título, altura do ranking, borda do texto e layout"
          >
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 gap-y-4">

              {/* Altura do título + borda/sombra */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="design-title-y" className="text-[11px] font-semibold text-white/90">
                    Altura do Título
                  </label>
                  <span className="text-cyan text-[10px] font-mono">{design.title_y}px</span>
                </div>
                <input
                  id="design-title-y"
                  type="range"
                  min={0}
                  max={TITLE_Y_MAX}
                  step={TITLE_Y_STEP}
                  value={Math.min(TITLE_Y_MAX, Math.max(0, design.title_y))}
                  onChange={e => handleTitleYInput(Number(e.target.value))}
                  className="w-full neon-range cursor-pointer"
                />
                <div className="flex justify-between text-muted text-[9px]">
                  <span>Topo</span>
                  <span>Base</span>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-border/50">
                  <span className="text-[11px] font-semibold text-white/90">Borda e sombra do título</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={design.titulo_borda}
                    aria-label="Borda e sombra do título"
                    onClick={() => applyPatch(
                      { titulo_borda: !design.titulo_borda },
                      design.titulo_borda ? 'Borda do título: desligada' : 'Borda do título: ligada',
                    )}
                    className={`relative w-9 h-5 rounded-full border transition-all duration-200 cursor-pointer shrink-0 ${
                      design.titulo_borda
                        ? 'bg-accent/80 border-accent shadow-glow-sm'
                        : 'bg-card2 border-border hover:border-muted'
                    }`}
                  >
                    <span
                      className={`absolute top-[2px] left-[2px] w-3.5 h-3.5 rounded-full bg-white shadow transition-transform duration-200 ${
                        design.titulo_borda ? 'translate-x-4' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Altura do ranking + layout + cores dos itens (somente ranking/montagem) */}
              {isRanking && (
                <div className="space-y-2.5 lg:border-l lg:border-border/60 lg:pl-5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="design-itens-y" className="text-[11px] font-semibold text-white/90">
                      Altura do Ranking
                    </label>
                    <span className="text-cyan text-[10px] font-mono">{design.itens_y}px</span>
                  </div>
                  <input
                    id="design-itens-y"
                    type="range"
                    min={0}
                    max={ITENS_Y_MAX}
                    step={ITENS_Y_STEP}
                    value={Math.min(ITENS_Y_MAX, Math.max(0, design.itens_y))}
                    onChange={e => handleItensYInput(Number(e.target.value))}
                    className="w-full neon-range cursor-pointer"
                  />
                  <div className="flex justify-between text-muted text-[9px]">
                    <span>Topo</span>
                    <span>Base</span>
                  </div>

                  <div className="pt-2.5 border-t border-border/50 space-y-2.5">
                    <div className="space-y-1.5">
                      <label htmlFor="design-layout" className="text-[11px] font-semibold text-white/90 block">
                        Modo do Layout
                      </label>
                      <select
                        id="design-layout"
                        value={LAYOUT_MODOS.some(l => l.key === design.layout_modo) ? design.layout_modo : LAYOUT_MODO_DEFAULT}
                        onChange={e => applyPatch(
                          { layout_modo: e.target.value },
                          `Layout: ${layoutLabel(e.target.value)}`,
                        )}
                        className="w-full h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white outline-none focus:border-accent transition-colors cursor-pointer"
                      >
                        {LAYOUT_MODOS.map(modo => (
                          <option key={modo.key} value={modo.key}>{modo.label}</option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="design-esquema" className="text-[11px] font-semibold text-white/90 block">
                        Cores dos itens
                      </label>
                      <select
                        id="design-esquema"
                        value={ESQUEMA_CORES.some(e => e.key === design.esquema_cores) ? design.esquema_cores : ESQUEMA_CORES_DEFAULT}
                        onChange={e => applyPatch(
                          { esquema_cores: e.target.value },
                          `Cores dos itens: ${esquemaLabel(e.target.value)}`,
                        )}
                        className="w-full h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white outline-none focus:border-accent transition-colors cursor-pointer"
                      >
                        {ESQUEMA_CORES.map(esq => (
                          <option key={esq.key} value={esq.key}>{esq.label}</option>
                        ))}
                      </select>
                      <p className="text-[10px] text-muted leading-snug">
                        Cor dos números da lista lateral do ranking/montagem.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Section>

          {/* Máscaras / Overlays */}
          <Section
            icon={<Layers size={13} className="text-accent" />}
            title="Máscaras e overlays"
            hint={projectMarca
              ? `Limitado ao snapshot da marca ${projectMarca.nome} — edite o preset acima para novos projetos`
              : 'A máscara fica por cima do vídeo, abaixo do título e da legenda'}
          >
            {projectMarca && (
              <p className="text-[10px] text-muted leading-snug mb-2.5">
                Este projeto foi criado com a marca {projectMarca.nome} e usa somente as máscaras marcadas no preset dela.
                Para oferecer mais máscaras, edite o preset da marca acima: a mudança vale para novos projetos e não altera este projeto.
              </p>
            )}
            {projectOverlays.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border px-3 py-5 text-center text-[11px] text-muted">
                {projectMarca ? 'Nenhum overlay disponível no preset deste projeto.' : 'Nenhum overlay encontrado na pasta de máscaras.'}
              </div>
            ) : (
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                {projectOverlays.map(ov => {
                  const ativo = design.overlay === ov.id
                  return (
                    <button
                      key={ov.id}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => applyPatch({ overlay: ov.id }, `Overlay ${ov.id} aplicado`)}
                      title={`Overlay ${ov.id}`}
                      className={`group relative rounded-xl border p-2 transition-all duration-200 cursor-pointer ${ativo ? ACTIVE_CARD : IDLE_CARD}`}
                    >
                      <div className="relative mx-auto w-full max-w-[98px] aspect-[9/16] rounded-lg overflow-hidden border border-white/10 bg-black">
                        <SampleStage />
                        {ov.exists ? (
                          <img
                            src={ov.url}
                            alt={`Overlay ${ov.id}`}
                            className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                            onError={e => { e.currentTarget.style.display = 'none' }}
                          />
                        ) : (
                          <div className="absolute inset-0 grid place-items-center text-[9px] text-muted">sem arquivo</div>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-center gap-1">
                        <span className={`text-[11px] font-semibold ${ativo ? 'text-white' : 'text-muted group-hover:text-white'}`}>
                          Overlay {ov.id}
                        </span>
                        {ativo && <Check size={11} strokeWidth={3} className="text-accent shrink-0" />}
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </Section>

          {/* Trilha do projeto marcado com marca: opções limitadas ao snapshot */}
          {projectMarca && (
            <Section
              icon={<Music size={13} className="text-accent" />}
              title="Trilha do projeto"
              hint={`Limitada ao preset da marca ${projectMarca.nome}`}
            >
              <div className="space-y-2">
                <label htmlFor="design-project-trilha" className="text-[11px] font-semibold text-white/90 block">
                  Trilha de fundo
                </label>
                <select
                  id="design-project-trilha"
                  value={projectTrilhaPermitida ? projectTrilhaAtual : '__invalida'}
                  onChange={e => {
                    if (e.target.value === '__invalida') return
                    const file = e.target.value || null
                    applyPatch(
                      { trilha_fundo: file },
                      file ? `Trilha: ${trilhaLabel(file)}` : 'Sem música',
                    )
                  }}
                  className="w-full max-w-[420px] h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white outline-none focus:border-accent transition-colors cursor-pointer"
                >
                  {!projectTrilhaPermitida && (
                    <option value="__invalida" disabled>Trilha atual fora do preset</option>
                  )}
                  <option value="">Sem música</option>
                  {projectMarcaMusicaOpts.map(opt => (
                    <option key={opt.file} value={opt.file}>{opt.label}</option>
                  ))}
                </select>
                {!projectTrilhaPermitida && (
                  <p className="inline-flex items-start gap-1.5 text-[10.5px] text-warn leading-snug">
                    <AlertCircle size={12} className="shrink-0 mt-[1px]" />
                    <span>A trilha atual não faz parte do preset da marca. Escolha Sem música ou uma das trilhas permitidas.</span>
                  </p>
                )}
                <p className="text-[10px] text-muted leading-snug">
                  Este projeto foi criado com a marca {projectMarca.nome}; a trilha só pode ser Sem música ou uma das trilhas do preset. Projetos sem marca mantêm a seleção livre.
                </p>
              </div>
            </Section>
          )}

          {/* Filtros do vídeo */}
          {kind === 'video' && (
            <Section
              icon={<SlidersHorizontal size={13} className="text-accent" />}
              title="Filtros do vídeo"
              hint="Aplicado só no vídeo, sem afetar máscara, título ou legenda"
            >
              <div className="grid grid-cols-3 gap-2.5">
                {FILTROS.map(filtro => {
                  const ativo = design.filtro === filtro.key
                  return (
                    <button
                      key={filtro.key}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => applyPatch({ filtro: filtro.key }, `Filtro: ${filtro.key}`)}
                      className={`group relative overflow-hidden rounded-xl border text-left transition-all duration-200 cursor-pointer ${ativo ? ACTIVE_CARD : IDLE_CARD}`}
                    >
                      <div className="relative h-[68px] overflow-hidden">
                        <SampleStage filter={filtro.css} />
                      </div>
                      <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-border/60">
                        <span className={`text-[12px] font-bold ${ativo ? 'text-white' : 'text-muted group-hover:text-white'}`}>
                          {filtro.nome}
                        </span>
                        {ativo && (
                          <span className="w-5 h-5 rounded-full bg-brand-gradient grid place-items-center shadow-glow-sm shrink-0">
                            <Check size={12} className="text-white" strokeWidth={3} />
                          </span>
                        )}
                      </div>
                    </button>
                  )
                })}
              </div>
            </Section>
          )}
        </div>
        )}
      </div>

      {/* ── Coluna direita: preview ao vivo ─────────────────────────────────── */}
      <aside className="w-[350px] shrink-0 min-h-0 overflow-hidden flex">
        <div className="card w-full min-h-0 overflow-y-auto p-3 flex flex-col items-center gap-2.5">

          <div className="w-full flex items-center justify-between gap-2 shrink-0 h-5">
            <h2 className="section-title">
              <span className="section-bar" />
              <Smartphone size={13} className="text-accent" />
              {marcaModo ? 'Preview do preset' : 'Preview ao vivo'}
            </h2>
            <span className="text-[9px] font-bold uppercase tracking-[0.16em] px-1.5 py-0.5 rounded border border-border bg-card2 text-muted">
              9:16
            </span>
          </div>

          {/* Telefoninho 9:16 */}
          <div className="relative w-full max-w-[280px] shrink-0">
            <div
              className="pointer-events-none absolute -inset-4 rounded-[36px] opacity-70 blur-2xl"
              style={{ background: 'radial-gradient(55% 45% at 50% 25%, rgba(139,92,246,0.5) 0%, rgba(0,187,255,0.18) 45%, transparent 72%)' }}
            />
            <div
              className="relative w-full aspect-[9/16] rounded-[22px] overflow-hidden border border-white/15 bg-black phone-frame"
              style={{ containerType: 'inline-size' }}
            >
              {/* Mídia real do alvo (frame do backend, com fallback para a
                  thumbnail do YouTube e, por último, o fundo de exemplo).
                  No ranking: layout horizontal usa fundo desfocado + frame
                  central; shorts preenche o 9:16. Vídeo preenche com filtro. */}
              {mediaSrc ? (
                horizontalLayout ? (
                  <>
                    <img
                      src={mediaSrc}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover scale-110 pointer-events-none"
                      style={{ filter: 'blur(8px) brightness(0.65)' }}
                      onError={handleMediaError(mediaSrc)}
                    />
                    <img
                      src={mediaSrc}
                      alt=""
                      data-preview-frame="true"
                      className="absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2 pointer-events-none"
                      style={{
                        width: mediaLandscape ? '165%' : 'auto',
                        height: mediaLandscape ? 'auto' : '93.7%',
                        filter: filterCss === 'none' ? undefined : filterCss,
                      }}
                      onLoad={e => handleMediaLoad(e, mediaSrc)}
                      onError={handleMediaError(mediaSrc)}
                    />
                  </>
                ) : (
                  <img
                    src={mediaSrc}
                    alt=""
                    data-preview-frame="true"
                    className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    style={filterCss === 'none' ? undefined : { filter: filterCss }}
                    onLoad={e => handleMediaLoad(e, mediaSrc)}
                    onError={handleMediaError(mediaSrc)}
                  />
                )
              ) : horizontalLayout ? (
                <>
                  <SampleStage className="scale-110 blur-2xl opacity-80" />
                  <div className="absolute left-1/2 top-1/2 aspect-[9/16] w-[84%] -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-md border border-white/10">
                    <SampleStage />
                  </div>
                </>
              ) : (
                <SampleStage filter={filterCss} />
              )}

              {/* Máscara escolhida */}
              {overlaySel && overlaySel.exists && (
                <img
                  src={overlaySel.url}
                  alt={`Overlay ${overlaySel.id}`}
                  className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                  onError={e => { e.currentTarget.style.display = 'none' }}
                />
              )}

              {/* Lista de itens do ranking (mesmo visual do preview do Ranking):
                  número colorido pelo esquema escolhido, título branco. */}
              {!marcaModo && isRanking && rankingDetail && itensPreviewOrdenados.length > 0 && (rankingDetail.tipo ?? 'ranking') === 'ranking' && (
                <div
                  className="absolute left-[3.7%] w-[80%] flex flex-col pointer-events-none"
                  style={{ top: `${design.itens_y / 19.2}%`, gap: '2.6cqw' }}
                >
                  {itensPreviewOrdenados.map((it, idx) => {
                    // Colorido: cada número com sua cor. Fixo: histórico na cor "past" e o último (atual) na "current".
                    const corNumero = esquemaInfo.key === 'colorido'
                      ? COLORIDO_COLORS[((it.posicao - 1) % COLORIDO_COLORS.length + COLORIDO_COLORS.length) % COLORIDO_COLORS.length]
                      : (idx === itensPreviewOrdenados.length - 1 ? esquemaInfo.current : esquemaInfo.past)
                    return (
                      <div
                        key={it.posicao}
                        className="text-left font-black leading-none"
                        style={{
                          fontSize: '4.5cqw',
                          textShadow: '0.14em 0.14em 0 #000, -0.14em -0.14em 0 #000, 0.14em -0.14em 0 #000, -0.14em 0.14em 0 #000, 0 0.28em 0.28em rgba(0,0,0,0.8)',
                        }}
                      >
                        <span style={{ color: corNumero }}>{it.posicao}º</span>
                        <span className="text-white">
                          {' '}{it.titulo_item || `Item ${it.posicao}`}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Título na posição, fonte e cor escolhidas */}
              {tituloVisivelPreview && (
                <div
                  className="absolute text-center"
                  style={{
                    top:   `${titleTopPct}%`,
                    left:  `${titleLeftPct}%`,
                    width: `${titleWidthPct}%`,
                  }}
                >
                  <p
                    className="font-bold leading-tight whitespace-pre-line"
                    style={{
                      color: corHex,
                      fontFamily: `'${fontInfo.family}', sans-serif`,
                      fontSize: `${titleFontCqw}cqw`,
                      textShadow: titleShadow,
                    }}
                  >
                    {previewTitle}
                  </p>
                </div>
              )}

              {/* Legenda de exemplo no estilo escolhido */}
              <div className="absolute left-[7%] w-[86%] flex justify-center" style={{ bottom: '22%' }}>
                <Caption estilo={previewDesign.estilo_legenda} size="7.4cqw" />
              </div>

              {detailLoading && !marcaModo && (
                <div className="absolute inset-0 z-10 grid place-items-center bg-black/55 backdrop-blur-[2px]">
                  <Loader2 size={22} className="animate-spin text-accent" />
                </div>
              )}
            </div>
          </div>

          {/* Chips com os valores ativos */}
          <div className="w-full flex flex-wrap justify-center gap-1.5 shrink-0">
            {marcaModo ? (
              <>
                <Chip label="Marca" value={marcaPreviewBase.nome.trim() || (marcaEditingId ? 'Sem nome' : 'Nova marca')} />
                <Chip label="Overlay" value={marcaPreviewBase.overlay ? `Overlay ${marcaPreviewBase.overlay}` : 'Nenhum'} />
                <Chip label="Alternativos" value={marcaPreviewAlternativos.length === 0 ? 'Nenhum' : `${marcaPreviewAlternativos.length}`} />
                <Chip label="Fonte" value={fontInfo.label} />
                <Chip label="Trilhas" value={marcaPreviewBase.musicas.length === 0 ? 'Só Sem música' : `${marcaPreviewBase.musicas.length}`} />
                <Chip label="Locução final" value={marcaPreviewLocucao || 'Nenhuma'} />
                <Chip label="Pasta" value={pastaLabel(marcaEditando?.pasta)} />
                <Chip label="Título no vídeo" value={marcaPreviewBase.mostrar_titulo ? 'Sim' : 'Oculto'} />
              </>
            ) : (
              <>
                {projectMarca && <Chip label="Marca" value={projectMarca.nome} />}
                <Chip label="Estilo" value={estiloInfo.nome} />
                <Chip label="Fonte" value={fontInfo.label} />
                <Chip label="Cor" value={corInfo.key} dot={corHex} />
                <Chip label="Overlay" value={design.overlay ? `Overlay ${design.overlay}` : 'Nenhuma'} />
                {!isRanking && <Chip label="Filtro" value={filtroInfo.key} />}
                <Chip label="Título" value={`${design.title_y}px`} />
                {isRanking && <Chip label="Lista" value={`${design.itens_y}px`} />}
                {isRanking && <Chip label="Layout" value={design.layout_modo === 'shorts' ? 'Shorts' : design.layout_modo === 'auto' ? 'Automático' : 'Horizontal'} />}
                {isRanking && musicLabel && <Chip label="Música" value={musicLabel} />}
              </>
            )}
          </div>

          {marcaModo && (
            <div className="w-full space-y-1 text-[10.5px] text-muted leading-snug text-center shrink-0">
              <p>
                <span className="font-semibold text-white/80">Trilhas permitidas:</span>{' '}
                {marcaPreviewBase.musicas.length === 0 ? 'nenhuma — só Sem música' : marcaPreviewTrilhas.join(', ')}
              </p>
              <p>
                <span className="font-semibold text-white/80">Locução final:</span>{' '}
                {marcaPreviewLocucao || 'nenhuma — sem voz final nem CTA genérico'}
              </p>
              <p>
                <span className="font-semibold text-white/80">Pasta dos clipes:</span>{' '}
                <span className="font-mono text-white/80">{pastaLabel(marcaEditando?.pasta)}</span>
              </p>
            </div>
          )}

          {legendaDesligada && (
            <div className="w-full flex items-start gap-2 rounded-lg border border-warn/30 bg-warn/[0.07] px-2.5 py-2 text-[10.5px] leading-snug text-warn/90">
              <AlertCircle size={13} className="shrink-0 mt-[1px]" />
              <span>
                A legenda está desligada neste projeto; o estilo escolhido aparece aqui e vale quando a legenda for ativada.
              </span>
            </div>
          )}

          <p className="text-[10.5px] text-muted text-center leading-snug shrink-0">
            {marcaModo
              ? 'Prévia do preset da marca com a composição do preview. Salvar não altera o projeto em "Aplicar em".'
              : hasTarget
                ? 'O preview reflete o alvo selecionado. Cada escolha é aplicada na hora.'
                : 'Prévia com valores padrão. Selecione um alvo em "Aplicar em" para salvar.'}
          </p>
        </div>
      </aside>
    </div>
  )
}
