import { useEffect, useMemo, useState } from 'react'
import {
  Clapperboard, Trophy, Layers, Play, XCircle, Trash2, RefreshCw, Cloud, CloudOff,
  Upload, ExternalLink, Plus, Search, Loader2, Inbox, FolderPlus, PlayCircle,
  CheckCircle2, Hourglass, PencilLine, Settings, AlertTriangle, Film, X,
  type LucideIcon,
} from 'lucide-react'
import { api, type ClipFile, type Ranking, type VideoItem } from '../api'
import ClipsPanel from './ClipsPanel'

type StatusKey = 'processando' | 'na_fila' | 'editando' | 'erro' | 'concluido'
type Filtro = 'todos' | 'videos' | 'rankings' | 'montagens'

interface Props {
  videos:      VideoItem[]
  rankings:    Ranking[]
  onAddUrl:    (url: string) => Promise<void>
  onSearch:    (tema: string, qtd: number) => Promise<void>
  searching:   boolean
  onCreateProject: (titulo: string, tipo: 'ranking' | 'montagem') => Promise<void>
  onProcessAll:    () => void
  processing:      boolean
  onQueueVideo:      (idx: number) => void
  onDequeueVideo:    (idx: number) => void
  onDeleteVideo:     (idx: number) => void
  onRetryUploadVideo: (idx: number) => void
  onDeleteLocalVideo: (idx: number) => void
  onQueueRanking:      (id: string) => void
  onDequeueRanking:    (id: string) => void
  onReprocessRanking:  (id: string) => void
  onDeleteRanking:     (id: string) => void
  onRefresh:   () => void
}

interface VideoEntry {
  kind:   'video'
  key:    string
  idx:    number
  video:  VideoItem
  status: StatusKey
  pct:    number
  detail: string
  timeMs: number | null
}

interface RankingEntry {
  kind:    'ranking'
  key:     string
  ranking: Ranking
  status:  StatusKey
  pct:     number
  detail: string
  timeMs:  number | null
}

type FilaEntry = VideoEntry | RankingEntry

const GROUP_ORDER: StatusKey[] = ['processando', 'na_fila', 'editando', 'erro', 'concluido']

const GROUP_LABEL: Record<StatusKey, string> = {
  processando: 'Em andamento',
  na_fila:     'Na fila',
  editando:    'Editando',
  erro:        'Erro',
  concluido:   'Concluídos',
}

const CHIP: Record<StatusKey, { label: string; cls: string; icon: LucideIcon }> = {
  processando: { label: 'Processando', cls: 'bg-warn/10 border-warn/40 text-warn',       icon: Settings },
  na_fila:     { label: 'Na fila',     cls: 'bg-cyan/10 border-cyan/40 text-cyan',       icon: Hourglass },
  editando:    { label: 'Editando',    cls: 'bg-card2 border-border text-muted',         icon: PencilLine },
  erro:        { label: 'Erro',        cls: 'bg-danger/10 border-danger/40 text-danger', icon: AlertTriangle },
  concluido:   { label: 'Concluído',   cls: 'bg-success/10 border-success/40 text-success', icon: CheckCircle2 },
}

const VIDEO_STEP_PCT: Record<string, number> = {
  na_fila: 0, baixando: 5, convertendo: 35, exportando: 50,
  legendando: 60, narrando: 70, processando: 40, enviando_drive: 90,
}

function normalizeStatus(raw: string, processado: boolean): StatusKey {
  const s = raw || 'editando'
  if (s === 'erro' || s === 'erro_upload') return 'erro'
  if (s === 'concluido' || processado) return 'concluido'
  if (s === 'na_fila') return 'na_fila'
  if (s === 'editando') return 'editando'
  return 'processando'
}

function videoPct(v: VideoItem, status: StatusKey): number {
  if (typeof v.progress === 'number' && Number.isFinite(v.progress)) {
    return Math.round(Math.max(0, Math.min(1, v.progress)) * 100)
  }
  if (status === 'concluido') return 100
  const step = VIDEO_STEP_PCT[v.status]
  if (step !== undefined) return step
  return 0
}

function rankingPct(r: Ranking): number {
  if (typeof r.progress === 'number' && Number.isFinite(r.progress)) {
    return Math.round(Math.max(0, Math.min(1, r.progress)) * 100)
  }
  if (r.atual != null && r.total != null && r.total > 0) {
    return Math.round(Math.max(0, Math.min(1, r.atual / r.total)) * 100)
  }
  if (r.status === 'concluido' || r.processado) return 100
  return 0
}

function videoDetail(v: VideoItem): string {
  if (v.status === 'erro_upload' && v.upload_error) return v.upload_error
  if (v.status === 'erro' && v.upload_error) return v.upload_error
  if (v.drive_url) return 'Enviado para o Drive'
  return v.url
}

function rankingDetail(r: Ranking, status: StatusKey): string {
  const tipo = r.tipo === 'montagem' ? 'Montagem' : 'Ranking'
  if (status === 'erro' && r.upload_error) return r.upload_error
  if (r.drive_url) return `${tipo} · enviado para o Drive`
  return `${tipo} · ${r.itens.length} ${r.itens.length === 1 ? 'item' : 'itens'}`
}

function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 3600) {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${sec.toString().padStart(2, '0')}`
  }
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${h}h${m.toString().padStart(2, '0')}m`
}

/** Tick de 1s apenas enquanto há algum item em execução. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [active])
  return now
}

const btnMini =
  'inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ' +
  'bg-card2 border-border text-muted hover:text-white hover:border-accent disabled:opacity-40 disabled:cursor-not-allowed'

const btnPrimaryMini =
  'inline-flex items-center gap-1 h-8 px-3 rounded-lg text-[11px] font-semibold border border-white/10 ' +
  'bg-brand-gradient text-white shadow-glow hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer ' +
  'disabled:opacity-40 disabled:saturate-50 disabled:shadow-none disabled:cursor-not-allowed'

const inputCls =
  'flex-1 min-w-0 h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white placeholder-muted outline-none focus:border-accent transition-colors'

const FILTROS: { key: Filtro; label: string }[] = [
  { key: 'todos',     label: 'Todos' },
  { key: 'videos',    label: 'Vídeos' },
  { key: 'rankings',  label: 'Rankings' },
  { key: 'montagens', label: 'Montagens' },
]

export default function FilaPanel({
  videos, rankings,
  onAddUrl, onSearch, searching,
  onCreateProject, onProcessAll, processing,
  onQueueVideo, onDequeueVideo, onDeleteVideo, onRetryUploadVideo, onDeleteLocalVideo,
  onQueueRanking, onDequeueRanking, onReprocessRanking, onDeleteRanking,
  onRefresh,
}: Props) {
  const [addOpen,     setAddOpen]     = useState(false)
  const [url,         setUrl]         = useState('')
  const [adding,      setAdding]      = useState(false)
  const [searchOpen,  setSearchOpen]  = useState(false)
  const [tema,        setTema]        = useState('league of legends')
  const [qtd,         setQtd]         = useState(3)
  const [projectOpen, setProjectOpen] = useState(false)
  const [projNome,    setProjNome]    = useState('')
  const [projTipo,    setProjTipo]    = useState<'ranking' | 'montagem'>('ranking')
  const [creating,    setCreating]    = useState(false)
  const [filtro,      setFiltro]      = useState<Filtro>('todos')
  const [clipsOpen,   setClipsOpen]   = useState(false)
  const [clips,       setClips]       = useState<ClipFile[]>([])

  async function handleAdd() {
    const alvo = url.trim()
    if (!alvo || adding) return
    setAdding(true)
    try {
      await onAddUrl(alvo)
      setUrl('')
    } catch {
      /* erro já apresentado pela App */
    } finally {
      setAdding(false)
    }
  }

  async function handleCreate() {
    if (creating) return
    setCreating(true)
    try {
      await onCreateProject(projNome.trim(), projTipo)
      setProjNome('')
      setProjectOpen(false)
    } catch {
      /* erro já apresentado pela App */
    } finally {
      setCreating(false)
    }
  }

  async function loadClips() {
    const list = await api.clips().catch(() => [] as ClipFile[])
    setClips(list)
  }

  function openClips() {
    setClipsOpen(true)
    loadClips()
  }

  const anyActive = videos.some(v => v.started_at && !v.finished_at)
    || rankings.some(r => r.started_at && !r.finished_at)
  const now = useNow(anyActive)

  const groups = useMemo(() => {
    const videoEntries: VideoEntry[] = videos
      .filter(() => filtro === 'todos' || filtro === 'videos')
      .map((video, idx): VideoEntry => {
        const status = normalizeStatus(video.status, video.processado)
        const live = video.started_at && !video.finished_at ? Math.max(0, now - video.started_at) : null
        return {
          kind: 'video',
          key: `video-${idx}`,
          idx,
          video,
          status,
          pct: videoPct(video, status),
          detail: videoDetail(video),
          timeMs: video.elapsed_ms ?? live,
        }
      })

    const rankingEntries: RankingEntry[] = rankings
      .filter(r => {
        if (filtro === 'todos') return true
        if (filtro === 'rankings') return (r.tipo ?? 'ranking') === 'ranking'
        if (filtro === 'montagens') return r.tipo === 'montagem'
        return false
      })
      .map((ranking): RankingEntry => {
        const status = normalizeStatus(ranking.status, ranking.processado)
        const live = ranking.started_at && !ranking.finished_at ? Math.max(0, now - ranking.started_at) : null
        return {
          kind: 'ranking',
          key: `ranking-${ranking.id}`,
          ranking,
          status,
          pct: rankingPct(ranking),
          detail: rankingDetail(ranking, status),
          timeMs: ranking.elapsed_ms ?? live,
        }
      })

    const entries: FilaEntry[] = [...videoEntries, ...rankingEntries]
    return GROUP_ORDER
      .map(status => ({ status, label: GROUP_LABEL[status], items: entries.filter(e => e.status === status) }))
      .filter(g => g.items.length > 0)
  }, [videos, rankings, filtro, now])

  const total = videos.length + rankings.length
  const filtroCount: Record<Filtro, number> = {
    todos: total,
    videos: videos.length,
    rankings: rankings.filter(r => (r.tipo ?? 'ranking') === 'ranking').length,
    montagens: rankings.filter(r => r.tipo === 'montagem').length,
  }
  const shown = groups.reduce((s, g) => s + g.items.length, 0)

  return (
    <div className="flex flex-col flex-1 min-h-0 w-full max-w-[1180px] mx-auto overflow-hidden">
      <div className="card flex flex-col flex-1 min-h-0 overflow-hidden">
        {/* Barra única: título/contagem + filtros + ações */}
        <div className="flex items-center gap-2 px-3 min-h-12 py-1.5 border-b border-border shrink-0 flex-wrap">
          <span className="section-title shrink-0">
            <span className="section-bar" />
            Fila
            {total > 0 && (
              <span className="px-1.5 py-0.5 bg-accent/15 text-accent border border-accent/30 text-[10px] font-mono rounded-md tracking-normal normal-case">
                {total}
              </span>
            )}
          </span>

          <div className="flex items-center gap-1 ml-1">
            {FILTROS.map(f => (
              <button
                key={f.key}
                onClick={() => setFiltro(f.key)}
                className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg text-[11px] font-semibold border transition-all cursor-pointer ${
                  filtro === f.key
                    ? 'bg-accent/15 border-accent/60 text-white shadow-glow-sm'
                    : 'bg-transparent border-border text-muted hover:text-white hover:bg-card2'
                }`}
              >
                {f.label}
                <span className="font-mono text-[10px] text-muted">{filtroCount[f.key]}</span>
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button
              onClick={openClips}
              className={btnMini}
              title="Clips prontos para baixar"
            >
              <Film size={13} /> Clipes
            </button>
            <button
              onClick={onRefresh}
              className="h-8 w-8 grid place-items-center rounded-lg text-muted hover:text-white hover:bg-card2 transition-colors cursor-pointer"
              title="Atualizar"
            >
              <RefreshCw size={14} />
            </button>
            <span className="w-px h-5 bg-border mx-0.5" aria-hidden="true" />
            <button
              onClick={() => { setAddOpen(v => !v); setProjectOpen(false) }}
              className={`${btnMini} ${addOpen ? 'border-accent text-white' : ''}`}
            >
              <Plus size={14} /> Vídeo por link
            </button>
            <button
              onClick={() => { setProjectOpen(v => !v); setAddOpen(false) }}
              className={`${btnMini} ${projectOpen ? 'border-accent text-white' : ''}`}
            >
              <FolderPlus size={14} /> Projeto
            </button>
            <button
              onClick={onProcessAll}
              disabled={processing}
              className={btnPrimaryMini}
              title="Enfileira vídeos e projetos em edição para processamento"
            >
              {processing
                ? <Loader2 size={14} className="animate-spin" />
                : <PlayCircle size={14} />}
              Processar fila
            </button>
          </div>
        </div>

        {/* Formulários de adição (vídeo por link / projeto) */}
        {(addOpen || projectOpen) && (
          <div className="px-3 py-2.5 border-b border-border shrink-0 space-y-2">
            {addOpen && (
              <div className="space-y-2">
                <div className="flex gap-2">
                  <input
                    className={inputCls}
                    placeholder="https://youtube.com/watch?v=..."
                    value={url}
                    onChange={e => setUrl(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleAdd()}
                    onDrop={e => { e.preventDefault(); setUrl(e.dataTransfer.getData('text')) }}
                    onDragOver={e => e.preventDefault()}
                  />
                  <button
                    onClick={handleAdd}
                    disabled={adding || !url.trim()}
                    className={btnPrimaryMini}
                  >
                    {adding ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                    Adicionar
                  </button>
                </div>
                <button
                  onClick={() => setSearchOpen(v => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-cyan transition-colors cursor-pointer"
                >
                  <Search size={11} /> Busca viral
                </button>
                {searchOpen && (
                  <div className="flex gap-2">
                    <input
                      className={inputCls}
                      placeholder="Tema para buscar..."
                      value={tema}
                      onChange={e => setTema(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && tema.trim() && onSearch(tema, qtd)}
                    />
                    <input
                      type="number"
                      min={1}
                      max={20}
                      className="w-16 h-8 bg-card2 border border-border rounded-lg px-2 text-xs text-white text-center outline-none focus:border-accent transition-colors"
                      value={qtd}
                      onChange={e => setQtd(Number(e.target.value))}
                    />
                    <button
                      onClick={() => onSearch(tema, qtd)}
                      disabled={searching || !tema.trim()}
                      className={btnMini}
                    >
                      {searching ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                      Buscar
                    </button>
                  </div>
                )}
              </div>
            )}

            {projectOpen && (
              <div className="flex gap-2">
                <input
                  className={inputCls}
                  placeholder="Nome do projeto..."
                  value={projNome}
                  onChange={e => setProjNome(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleCreate()}
                  autoFocus
                />
                <select
                  value={projTipo}
                  onChange={e => setProjTipo(e.target.value === 'montagem' ? 'montagem' : 'ranking')}
                  className="h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white outline-none focus:border-accent transition-colors cursor-pointer"
                >
                  <option value="ranking">Ranking</option>
                  <option value="montagem">Montagem</option>
                </select>
                <button
                  onClick={handleCreate}
                  disabled={creating}
                  className={btnPrimaryMini}
                >
                  {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
                  Criar
                </button>
              </div>
            )}
          </div>
        )}

        {/* Lista unificada */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
          {total === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-16 text-center">
              <Inbox size={40} className="text-muted/50 mb-3" />
              <p className="text-muted text-sm">Fila vazia.</p>
              <p className="text-muted text-xs mt-1">Adicione um vídeo por link ou crie um projeto.</p>
            </div>
          ) : shown === 0 ? (
            <div className="flex flex-col items-center justify-center h-full py-16 text-center">
              <Inbox size={36} className="text-muted/50 mb-3" />
              <p className="text-muted text-sm">Nenhum item neste filtro.</p>
            </div>
          ) : (
            groups.map(group => (
              <div key={group.status} className="space-y-1">
                <div className="flex items-center gap-2 px-1 pt-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted">
                    {group.label}
                  </span>
                  <span className="text-[10px] font-mono text-muted/70">{group.items.length}</span>
                  <div className="flex-1 h-px bg-border/70" />
                </div>

                {group.items.map(e => {
                  const chip = CHIP[e.status]
                  const ChipIcon = chip.icon
                  const shownPct = Math.max(0, Math.min(100, e.pct))
                  const showBar = e.status === 'processando' || e.status === 'na_fila'
                  const timeTxt = e.timeMs != null && e.timeMs > 0 ? fmtElapsed(e.timeMs) : null

                  if (e.kind === 'video') {
                    const v = e.video
                    const rawStatus = v.status || 'editando'
                    const canQueue = !v.processado && (e.status === 'editando' || e.status === 'erro')
                    return (
                      <div
                        key={e.key}
                        className="flex items-start gap-3 px-3 py-2.5 rounded-lg bg-card2/40 hover:bg-card2/75 transition-colors"
                      >
                        <span className="shrink-0 w-8 h-8 rounded-lg border border-cyan/30 bg-cyan/10 text-cyan flex items-center justify-center">
                          <Clapperboard size={15} />
                        </span>

                        <div className="flex-1 min-w-0 space-y-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <p className="text-white text-sm font-medium truncate flex-1 min-w-0 flex items-center gap-1.5">
                              <span className="truncate">{v.title || 'Sem título'}</span>
                              {v.drive_url && <Cloud size={12} className="text-success shrink-0" />}
                            </p>
                            {timeTxt && (
                              <span className="shrink-0 text-[11px] font-mono text-muted">{timeTxt}</span>
                            )}
                            <span className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${chip.cls}`}>
                              <ChipIcon size={10} />
                              {chip.label}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 min-w-0">
                            <p className="text-[11px] text-muted truncate min-w-0" title={e.detail}>{e.detail}</p>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {v.drive_url && (
                                <button
                                  onClick={() => window.open(v.drive_url, '_blank')}
                                  className="p-1 text-success hover:text-white transition-colors cursor-pointer"
                                  title="Abrir no Google Drive"
                                >
                                  <Cloud size={14} />
                                </button>
                              )}
                              {canQueue && (
                                <button
                                  onClick={() => onQueueVideo(e.idx)}
                                  className="p-1 text-accent hover:text-white transition-colors cursor-pointer"
                                  title="Enfileirar vídeo"
                                >
                                  <Play size={14} />
                                </button>
                              )}
                              {e.status === 'na_fila' && !v.processado && (
                                <button
                                  onClick={() => onDequeueVideo(e.idx)}
                                  className="p-1 text-warn hover:text-white transition-colors cursor-pointer"
                                  title="Tirar da fila"
                                >
                                  <XCircle size={14} />
                                </button>
                              )}
                              {rawStatus === 'erro_upload' && (
                                <>
                                  <button
                                    onClick={() => onRetryUploadVideo(e.idx)}
                                    className="p-1 text-accent hover:text-white transition-colors cursor-pointer"
                                    title="Tentar enviar para o Drive novamente"
                                  >
                                    <Upload size={14} />
                                  </button>
                                  <button
                                    onClick={() => onDeleteLocalVideo(e.idx)}
                                    className="p-1 text-warn hover:text-white transition-colors cursor-pointer"
                                    title="Apagar arquivo local"
                                  >
                                    <CloudOff size={14} />
                                  </button>
                                </>
                              )}
                              <button
                                onClick={() => window.open(v.url, '_blank')}
                                className="p-1 text-muted hover:text-accent transition-colors cursor-pointer"
                                title="Abrir no YouTube"
                              >
                                <ExternalLink size={14} />
                              </button>
                              <button
                                onClick={() => onDeleteVideo(e.idx)}
                                className="p-1 text-muted hover:text-danger transition-colors cursor-pointer"
                                title="Excluir vídeo"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          {showBar && (
                            <div className="h-1.5 bg-card2 rounded-full overflow-hidden border border-border/60">
                              <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                  e.status === 'processando'
                                    ? 'bg-warn shadow-[0_0_10px_rgba(255,170,0,0.65)] animate-pulse'
                                    : 'bg-cyan/60'
                                }`}
                                style={{ width: `${shownPct}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  }

                  const r = e.ranking
                  const isMontagem = r.tipo === 'montagem'
                  const TypeIcon = isMontagem ? Layers : Trophy
                  const typeCls = isMontagem
                    ? 'border-cyan/30 bg-cyan/10 text-cyan'
                    : 'border-accent/40 bg-accent/10 text-accent'
                  return (
                    <div
                      key={e.key}
                      className="flex items-start gap-3 px-3 py-2.5 rounded-lg bg-card2/40 hover:bg-card2/75 transition-colors"
                    >
                      <span className={`shrink-0 w-8 h-8 rounded-lg border flex items-center justify-center ${typeCls}`}>
                        <TypeIcon size={15} />
                      </span>

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 min-w-0">
                          <p className="text-white text-sm font-medium truncate flex-1 min-w-0 flex items-center gap-1.5">
                            <span className="truncate">{r.titulo_geral || (isMontagem ? 'Montagem sem título' : 'Ranking sem título')}</span>
                            {r.drive_url && <Cloud size={12} className="text-success shrink-0" />}
                          </p>
                          {timeTxt && (
                            <span className="shrink-0 text-[11px] font-mono text-muted">{timeTxt}</span>
                          )}
                          <span className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-semibold uppercase tracking-wide ${chip.cls}`}>
                            <ChipIcon size={10} />
                            {chip.label}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 min-w-0">
                          <p className="text-[11px] text-muted truncate min-w-0" title={e.detail}>{e.detail}</p>
                          <div className="flex items-center gap-0.5 shrink-0">
                            {r.drive_url && (
                              <button
                                onClick={() => window.open(r.drive_url, '_blank')}
                                className="p-1 text-success hover:text-white transition-colors cursor-pointer"
                                title="Abrir no Google Drive"
                              >
                                <Cloud size={14} />
                              </button>
                            )}
                            {e.status === 'editando' && !r.processado && (
                              <button
                                onClick={() => onQueueRanking(r.id)}
                                className="p-1 text-accent hover:text-white transition-colors cursor-pointer"
                                title="Enfileirar projeto"
                              >
                                <Play size={14} />
                              </button>
                            )}
                            {e.status === 'na_fila' && (
                              <button
                                onClick={() => onDequeueRanking(r.id)}
                                className="p-1 text-warn hover:text-white transition-colors cursor-pointer"
                                title="Tirar da fila"
                              >
                                <XCircle size={14} />
                              </button>
                            )}
                            {(e.status === 'concluido' || e.status === 'erro') && (
                              <button
                                onClick={() => onReprocessRanking(r.id)}
                                className="p-1 text-accent hover:text-white transition-colors cursor-pointer"
                                title="Reprocessar projeto"
                              >
                                <RefreshCw size={14} />
                              </button>
                            )}
                            <button
                              onClick={() => onDeleteRanking(r.id)}
                              className="p-1 text-muted hover:text-danger transition-colors cursor-pointer"
                              title="Excluir projeto"
                            >
                              <Trash2 size={14} />
                            </button>
                          </div>
                        </div>

                        {showBar && (
                          <div className="h-1.5 bg-card2 rounded-full overflow-hidden border border-border/60">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                e.status === 'processando'
                                  ? 'bg-warn shadow-[0_0_10px_rgba(255,170,0,0.65)] animate-pulse'
                                  : 'bg-cyan/60'
                              }`}
                              style={{ width: `${shownPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Modal de clips prontos */}
      {clipsOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setClipsOpen(false)}
        >
          <div
            className="w-full max-w-xl max-h-[80vh] overflow-y-auto relative"
            onClick={e => e.stopPropagation()}
          >
            <button
              onClick={() => setClipsOpen(false)}
              className="absolute top-2 right-2 z-10 p-1 rounded-md text-muted hover:text-white hover:bg-card2 transition-colors cursor-pointer"
              title="Fechar"
            >
              <X size={16} />
            </button>
            <ClipsPanel clips={clips} onRefresh={loadClips} />
          </div>
        </div>
      )}
    </div>
  )
}
