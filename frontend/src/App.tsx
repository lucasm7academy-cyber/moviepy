import { useEffect, useState, useCallback, useRef } from 'react'
import { ListVideo, Palette } from 'lucide-react'
import { api, type VideoItem, type Ranking, type GpuStatus } from './api'
import { progressSocket, type WsEvent } from './ws'
import Header       from './components/Header'
import FolderPanel  from './components/FolderPanel'
import FilaPanel    from './components/FilaPanel'
import StatusBar    from './components/StatusBar'
import DesignPanel  from './components/DesignPanel'
import './index.css'

interface Toast { id: number; msg: string; color: 'green'|'yellow'|'red' }
let toastId = 0

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export default function App() {
  const [gpu,        setGpu]        = useState<GpuStatus | null>(null)
  const [videos,     setVideos]     = useState<VideoItem[]>([])
  const [rankings,   setRankings]   = useState<Ranking[]>([])
  const [processing, setProcessing] = useState(false)
  const [searching,  setSearching]  = useState(false)
  const [status,     setStatus]     = useState<{ msg: string; color: 'green' | 'red' | 'yellow' }>({ msg: 'Pronto para adicionar vídeos', color: 'green' })
  const [toasts,     setToasts]     = useState<Toast[]>([])
  /** aba ativa: fila unificada ou visual/design */
  const [tab, setTab] = useState<'fila' | 'design'>('fila')
  const [folderPanelOpen, setFolderPanelOpen] = useState(false)
  const [pastaVersion, setPastaVersion] = useState(0)

  const rankingRefreshTimer = useRef<number | null>(null)

  const toast = useCallback((msg: string, color: Toast['color'] = 'green') => {
    const id = ++toastId
    setToasts(t => [...t, { id, msg, color }])
    setTimeout(() => setToasts(t => t.filter(x => x.id !== id)), 3500)
  }, [])

  const refreshVideos = useCallback(async () => {
    const v = await api.getVideos().catch(() => null)
    if (v) setVideos(v)
  }, [])

  const refreshRankings = useCallback(async () => {
    const [rk, mt] = await Promise.allSettled([
      api.listRankingsByType('ranking'),
      api.listRankingsByType('montagem'),
    ])
    if (rk.status === 'fulfilled' && mt.status === 'fulfilled') {
      setRankings([...rk.value, ...mt.value])
    }
  }, [])

  const scheduleRankingRefresh = useCallback(() => {
    if (rankingRefreshTimer.current !== null) return
    rankingRefreshTimer.current = window.setTimeout(() => {
      rankingRefreshTimer.current = null
      refreshRankings()
    }, 600)
  }, [refreshRankings])

  useEffect(() => {
    api.gpu().then(setGpu).catch(() => {})
    refreshVideos()
    refreshRankings()

    const unsubscribe = progressSocket.connect((e: WsEvent) => {
      if (e.type === 'batch_started') {
        setStatus({ msg: `Processando ${e.total} vídeo${e.total === 1 ? '' : 's'}...`, color: 'yellow' })
      }
      if (e.type === 'started') {
        setVideos(prev => prev.map(v => v.id === e.id ? { ...v, started_at: e.at, finished_at: undefined, elapsed_ms: undefined } : v))
      }
      if (e.type === 'status') {
        setStatus({ msg: `Vídeo ${(e.idx ?? 0) + 1}: ${e.value}...`, color: 'yellow' })
        const baseByPhase: Record<string, number> = {
          baixando: 0, convertendo: 0.35, exportando: 0.40, concluido: 1, erro: 1,
        }
        setVideos(prev => prev.map(v =>
          v.id === e.id
            ? { ...v, status: e.value, progress: baseByPhase[e.value] ?? v.progress }
            : v))
      }
      if (e.type === 'progress') {
        const PHASE_WEIGHT: Record<string, [number, number]> = {
          baixando:   [0.00, 0.35],
          exportando: [0.40, 0.60],
        }
        const w = PHASE_WEIGHT[e.phase]
        if (w) {
          const global = w[0] + w[1] * Math.max(0, Math.min(1, e.fraction))
          setVideos(prev => prev.map(v =>
            v.id === e.id ? { ...v, progress: Math.max(v.progress ?? 0, global) } : v))
        }
      }
      if (e.type === 'done') {
        setVideos(prev => prev.map(v => v.id === e.id ? {
          ...v,
          status:      'concluido',
          processado:  true,
          started_at:  e.started_at,
          finished_at: e.finished_at,
          elapsed_ms:  e.elapsed_ms,
        } : v))
        toast(`Vídeo concluído ${(e.elapsed_ms/1000).toFixed(1)}s`, 'green')
      }
      if (e.type === 'error') {
        setVideos(prev => prev.map(v => v.id === e.id ? {
          ...v,
          status:      'erro',
          upload_error: e.message,
          started_at:  e.started_at,
          finished_at: e.finished_at,
          elapsed_ms:  e.elapsed_ms,
        } : v))
        toast(`Erro no vídeo`, 'red')
      }
      if (e.type === 'all_done') {
        setProcessing(false)
        setStatus({ msg: `Todos os ${e.total} vídeos processados em ${(e.elapsed_ms/1000).toFixed(1)}s`, color: 'green' })
        toast(`Concluído em ${(e.elapsed_ms/1000).toFixed(1)}s`, 'green')
      }
      if (e.type === 'uploading') {
        setVideos(prev => prev.map(v => v.id === e.id ? { ...v, status: 'enviando_drive' } : v))
      }
      if (e.type === 'uploaded') {
        setVideos(prev => prev.map(v => v.id === e.id ? {
          ...v,
          status: 'concluido',
          drive_id: e.drive_id,
          drive_url: e.drive_url,
        } : v))
      }
      if (e.type === 'cleaned') {
        setVideos(prev => prev.map(v => v.id === e.id ? { ...v, output_path: undefined } : v))
      }
      if (e.type === 'upload_error') {
        setVideos(prev => prev.map(v => v.id === e.id ? {
          ...v,
          status: 'erro_upload',
          upload_error: e.error,
        } : v))
        toast(`Upload falhou`, 'red')
      }
      if (
        e.type === 'ranking_started' ||
        e.type === 'ranking_status' ||
        e.type === 'ranking_done' ||
        e.type === 'ranking_error'
      ) {
        scheduleRankingRefresh()
      }
    })
    return unsubscribe
  }, [refreshVideos, refreshRankings, scheduleRankingRefresh, toast])

  // Polling leve só para rankings/montagens (status, progresso, drive)
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!document.hidden) refreshRankings()
    }, 3000)
    return () => window.clearInterval(id)
  }, [refreshRankings])

  useEffect(() => () => {
    if (rankingRefreshTimer.current !== null) {
      window.clearTimeout(rankingRefreshTimer.current)
      rankingRefreshTimer.current = null
    }
  }, [])

  async function handleAddUrl(url: string) {
    try {
      const res = await api.addVideo(url)
      setVideos(v => [...v, res.video])
      setStatus({ msg: `Vídeo adicionado (total: ${videos.length + 1})`, color: 'green' })
      toast('Vídeo adicionado à fila')
    } catch (e) {
      const msg = errMsg(e)
      setStatus({ msg: `Erro ao adicionar: ${msg}`, color: 'red' })
      toast(`Erro ao adicionar: ${msg}`, 'red')
      throw e
    }
  }

  async function handleSearch(tema: string, qtd: number) {
    setSearching(true)
    setStatus({ msg: `Buscando ${qtd} vídeos sobre "${tema}"...`, color: 'yellow' })
    try {
      const res = await api.search(tema, qtd)
      await refreshVideos()
      if (res.total === 0) { toast('Nenhum vídeo encontrado', 'red'); setStatus({ msg: 'Nenhum vídeo encontrado', color: 'red' }) }
      else { toast(`${res.total} vídeos adicionados`); setStatus({ msg: `${res.total} vídeos adicionados`, color: 'green' }) }
    } catch { toast('Erro na busca', 'red'); setStatus({ msg: 'Erro na busca', color: 'red' }) }
    finally  { setSearching(false) }
  }

  async function handleDelete(idx: number) {
    try {
      await api.deleteVideo(idx)
      setVideos(v => { const n = [...v]; n.splice(idx, 1); return n })
      toast('Vídeo removido', 'yellow')
    } catch (e) {
      toast(`Erro ao excluir: ${errMsg(e)}`, 'red')
    }
  }

  async function handleQueueVideo(idx: number) {
    try {
      await api.queueVideo(idx)
      setVideos(prev => prev.map((v, i) => i === idx ? { ...v, status: 'na_fila' } : v))
      toast('Vídeo adicionado à fila', 'yellow')
    } catch (e) {
      toast(`Erro ao enfileirar: ${errMsg(e)}`, 'red')
    }
  }

  async function handleDequeueVideo(idx: number) {
    try {
      await api.dequeueVideo(idx)
      setVideos(prev => prev.map((v, i) => i === idx ? { ...v, status: 'editando' } : v))
      toast('Vídeo removido da fila', 'yellow')
    } catch (e) {
      toast(`Erro ao tirar da fila: ${errMsg(e)}`, 'red')
    }
  }

  async function handleRetryUpload(idx: number) {
    try {
      await api.retryUpload(idx)
      await refreshVideos()
      toast('Reenviando para o Drive...', 'yellow')
    } catch (e) {
      toast(`Retry falhou: ${errMsg(e)}`, 'red')
    }
  }

  async function handleDeleteLocal(idx: number) {
    if (!confirm('Apagar arquivo local? O vídeo continua na fila.')) return
    try {
      await api.deleteLocal(idx)
      await refreshVideos()
      toast('Arquivo local apagado', 'yellow')
    } catch (e) {
      toast(`Erro: ${errMsg(e)}`, 'red')
    }
  }

  async function handleCreateProject(titulo: string, tipo: 'ranking' | 'montagem') {
    try {
      const nome = titulo.trim() || (tipo === 'montagem' ? 'Montagem sem título' : 'Ranking sem título')
      const r = await api.createRanking({ titulo_geral: nome, tipo })
      setRankings(prev => [...prev, r])
      setStatus({ msg: `${tipo === 'montagem' ? 'Montagem' : 'Ranking'} criado`, color: 'green' })
      toast('Projeto criado')
    } catch (e) {
      const msg = errMsg(e)
      setStatus({ msg: `Erro ao criar projeto: ${msg}`, color: 'red' })
      toast(`Erro ao criar projeto: ${msg}`, 'red')
      throw e
    }
  }

  async function handleQueueRanking(id: string) {
    try {
      await api.queueRanking(id)
      setRankings(prev => prev.map(r => r.id === id ? { ...r, status: 'na_fila', processado: false } : r))
      toast('Projeto adicionado à fila', 'yellow')
    } catch (e) {
      toast(`Erro ao enfileirar: ${errMsg(e)}`, 'red')
    }
  }

  async function handleDequeueRanking(id: string) {
    try {
      await api.dequeueRanking(id)
      setRankings(prev => prev.map(r => r.id === id ? { ...r, status: 'editando' } : r))
      toast('Projeto removido da fila', 'yellow')
    } catch (e) {
      toast(`Erro ao tirar da fila: ${errMsg(e)}`, 'red')
    }
  }

  async function handleReprocessRanking(id: string) {
    try {
      await api.reprocessRanking(id)
      setRankings(prev => prev.map(r => r.id === id ? {
        ...r,
        status: 'editando',
        processado: false,
        output_path: null,
        drive_id: null,
        drive_url: undefined,
        upload_error: undefined,
        elapsed_ms: undefined,
      } : r))
      toast('Projeto pronto para reprocessar', 'yellow')
    } catch (e) {
      toast(`Erro ao reprocessar: ${errMsg(e)}`, 'red')
    }
  }

  async function handleDeleteRanking(id: string) {
    if (!confirm('Excluir este projeto?')) return
    try {
      await api.deleteRanking(id)
      setRankings(prev => prev.filter(r => r.id !== id))
      toast('Projeto excluído', 'yellow')
    } catch (e) {
      toast(`Erro ao excluir: ${errMsg(e)}`, 'red')
    }
  }

  async function handleProcess() {
    setProcessing(true)
    setStatus({ msg: 'Colocando itens na fila...', color: 'yellow' })
    try {
      const [resV, resR] = await Promise.all([
        api.process(),
        api.processRanking().catch(() => ({ started: false, enfileirados: 0 })),
      ])
      const rankingEnfileirados = 'enfileirados' in resR ? resR.enfileirados : 0
      const total = resV.enfileirados + rankingEnfileirados
      if (total === 0) {
        if (!processing) setProcessing(false)
        setStatus({ msg: 'Nenhum item para processar', color: 'green' })
        return
      }
      if (!resV.started && !processing) setProcessing(false)
      setStatus({ msg: `${total} ${total === 1 ? 'item' : 'itens'} na fila`, color: 'yellow' })
      refreshVideos()
      refreshRankings()
    } catch (e) {
      const msg = errMsg(e)
      setProcessing(false)
      setStatus({ msg: `Erro: ${msg}`, color: 'red' })
      toast(`Erro: ${msg}`, 'red')
    }
  }

  const refreshAll = useCallback(() => {
    refreshVideos()
    refreshRankings()
  }, [refreshVideos, refreshRankings])

  const queueCount =
    videos.filter(v => !v.processado && (v.status === 'na_fila' || v.status === 'editando')).length +
    rankings.filter(r => !r.processado && (r.status === 'na_fila' || r.status === 'editando')).length

  const tabCls = (active: boolean) =>
    `flex items-center gap-1.5 h-7 px-3 rounded-md text-xs font-semibold transition-all cursor-pointer ${
      active ? 'bg-brand-gradient text-white shadow-glow' : 'text-muted hover:text-white hover:bg-card2'
    }`

  return (
    <div className="flex flex-col h-screen overflow-hidden">
      <Header
        gpu={gpu}
        processing={processing}
        queueCount={queueCount}
        onProcess={handleProcess}
        onOpenPastas={() => setFolderPanelOpen(true)}
        pastaVersion={pastaVersion}
      >
        {/* Abas na mesma barra superior: Fila · Visual */}
        <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-card/80 border border-border shrink-0">
          <button onClick={() => setTab('fila')} aria-pressed={tab === 'fila'} className={tabCls(tab === 'fila')}>
            <ListVideo size={13} /> Fila
          </button>
          <button onClick={() => setTab('design')} aria-pressed={tab === 'design'} className={tabCls(tab === 'design')}>
            <Palette size={13} /> Visual
          </button>
        </div>
      </Header>

      <div className="flex flex-col flex-1 min-h-0 overflow-hidden px-3 pt-2.5">
        {/* As abas ficam MONTADAS (só alterna visibilidade) para não perder o estado da Visual ao trocar de aba. */}
        <div className={tab === 'fila' ? 'flex flex-1 min-h-0 justify-center overflow-hidden' : 'hidden'}>
          <FilaPanel
            videos={videos}
            rankings={rankings}
            onAddUrl={handleAddUrl}
            onSearch={handleSearch}
            searching={searching}
            onCreateProject={handleCreateProject}
            onProcessAll={handleProcess}
            processing={processing}
            onQueueVideo={handleQueueVideo}
            onDequeueVideo={handleDequeueVideo}
            onDeleteVideo={handleDelete}
            onRetryUploadVideo={handleRetryUpload}
            onDeleteLocalVideo={handleDeleteLocal}
            onQueueRanking={handleQueueRanking}
            onDequeueRanking={handleDequeueRanking}
            onReprocessRanking={handleReprocessRanking}
            onDeleteRanking={handleDeleteRanking}
            onRefresh={refreshAll}
          />
        </div>
        <div className={tab === 'design' ? 'flex flex-1 min-h-0 overflow-hidden' : 'hidden'}>
          <DesignPanel active={tab === 'design'} onToast={toast} />
        </div>
      </div>

      <div className="px-4 pt-1 pb-1.5 shrink-0">
        <StatusBar message={status.msg} color={status.color} />
      </div>

      <FolderPanel
        open={folderPanelOpen}
        onClose={() => setFolderPanelOpen(false)}
        onChanged={() => { refreshVideos(); setPastaVersion(v => v + 1) }}
        onToast={toast}
      />

      {/* Toasts */}
      <div className="fixed bottom-12 right-4 space-y-2 z-50 pointer-events-none">
        {toasts.map(t => (
          <div key={t.id} className={`px-4 py-2.5 rounded-lg text-sm font-medium shadow-panel border backdrop-blur-md ${
            t.color === 'green' ? 'bg-success/10 border-success/40 text-success shadow-glow-green' :
            t.color === 'red'   ? 'bg-danger/10  border-danger/40  text-danger shadow-glow-red'  :
                                  'bg-warn/10    border-warn/40    text-warn'
          }`}>{t.msg}</div>
        ))}
      </div>
    </div>
  )
}
