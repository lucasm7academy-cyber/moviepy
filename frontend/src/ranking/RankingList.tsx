import { Trash2, Play, XCircle, BarChart3, Cloud, RefreshCw, PencilLine, Hourglass, Settings, CheckCircle2, Trophy } from 'lucide-react'
import type { Ranking } from '../api'
import { api } from '../api'

const STATUS_ICON: Record<string, typeof PencilLine> = {
  editando: PencilLine,
  na_fila: Hourglass,
  processando: Settings,
  enviando_drive: Cloud,
  concluido: CheckCircle2,
  erro: XCircle,
}

const STATUS_COLOR: Record<string, string> = {
  editando: 'text-muted',
  na_fila: 'text-muted',
  processando: 'text-warn',
  enviando_drive: 'text-cyan',
  concluido: 'text-success',
  erro: 'text-danger',
}

interface Props {
  rankings: Ranking[]
  selectedId: string | null
  onSelect: (id: string) => void
  onDelete: (id: string) => void
  onRefresh: () => void
}

export default function RankingList({ rankings, selectedId, onSelect, onDelete, onRefresh }: Props) {
  const handleQueue = async (id: string) => {
    try { await api.queueRanking(id); onRefresh() }
    catch (e) { alert(`Erro: ${e}`) }
  }
  const handleDequeue = async (id: string) => {
    try { await api.dequeueRanking(id); onRefresh() }
    catch (e) { alert(`Erro: ${e}`) }
  }
  const handleReprocess = async (id: string) => {
    try { await api.reprocessRanking(id); onRefresh() }
    catch (e) { alert(`Erro: ${e}`) }
  }

  // Recria o "RANKING MELHORES JOGADAS DA SEMANA" exatamente como foi
  // processado em 28/07/2026 — mesmo link, mesmos cortes, mesma trilha em
  // 100_musica. Era essa combinação que estourava a duração (cada item ia a
  // 300s e o vídeo saía com 29:56), então o preset serve de teste de
  // regressão: se voltar a render em ~1min30, a correção segue de pé.
  const TESTE_ITENS = [
    { titulo_item: 'Nível Deus', trim_inicio_s: 197.7, trim_fim_s: 232.0, transicao_sfx: 'camera' },
    { titulo_item: 'Fake',       trim_inicio_s: 188.0, trim_fim_s: 197.1, transicao_sfx: 'whoosh' },
    { titulo_item: 'Combo',      trim_inicio_s: 406.9, trim_fim_s: 418.4, transicao_sfx: 'click'  },
    { titulo_item: 'Legend',     trim_inicio_s: 424.8, trim_fim_s: 439.6, transicao_sfx: 'click'  },
    { titulo_item: 'Danger',     trim_inicio_s: 458.0, trim_fim_s: 468.2, transicao_sfx: 'click'  },
    { titulo_item: 'No Way',     trim_inicio_s: 309.4, trim_fim_s: 317.8, transicao_sfx: 'camera' },
  ]
  const TESTE_LINK = 'https://www.youtube.com/watch?v=0m3O1TYzJE0&t=199s'

  const handleTestPreset = async () => {
    try {
      const rk = await api.createRanking()

      await api.updateRanking(rk.id, {
        titulo_geral: 'RANKING MELHORES\nJOGADAS DA SEMANA',
        quantidade: TESTE_ITENS.length,
        ordem: 'decrescente',
        overlay: '3',
        transicao_tipo: 'fade_preto',
        transicao_sfx: 'camera',
        trilha_fundo: 'Gameplay_Need_for_Speed_Trap.mp3',
        trilha_modo: '100_musica',
        title_y: 220,
        font: 'Padrão',
        cor_titulo: 'Amarelo',
        titulo_borda: true,
        itens_y: 670,
        esquema_cores: 'colorido',
        layout_modo: 'horizontal',
      })

      // Sequencial de propósito: definir_item consulta a duração do link no
      // YouTube, e disparar as seis em paralelo derruba a resposta.
      for (let i = 0; i < TESTE_ITENS.length; i++) {
        await api.setRankingItem(rk.id, i + 1, {
          link: TESTE_LINK,
          video_y: 150,
          filtro: 'Nenhum',
          transicao_tipo: 'fade_preto',
          ...TESTE_ITENS[i],
        })
      }

      await api.queueRanking(rk.id)
      onRefresh()
      onSelect(rk.id)
    } catch (e) {
      alert(`Erro ao criar preset: ${e}`)
    }
  }

  return (
    <div className="flex-1 card flex flex-col min-h-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-border shrink-0">
      <span className="text-white font-semibold text-sm flex items-center gap-2">
        <span className="w-1 h-3.5 rounded-full bg-gradient-to-b from-[#8b5cf6] to-[#00bbff] shadow-glow-sm" />
        Rankings {rankings.length > 0 && (
          <span className="px-2 py-0.5 bg-accent/15 text-accent border border-accent/30 text-[11px] font-mono rounded-md">{rankings.length}</span>
        )}
      </span>
      <div className="flex items-center gap-2">
        <button onClick={handleTestPreset} className="text-accent hover:text-white transition-colors cursor-pointer text-[11px] font-bold tracking-wide bg-accent/10 border border-accent/30 hover:border-accent px-2 py-1 rounded-md" title="Recria 'MELHORES JOGADAS DA SEMANA' (6 itens, trilha 100% música) e já enfileira — teste de regressão da duração">
          TESTE
        </button>
        <button onClick={onRefresh} className="p-1 rounded-md text-muted hover:text-white hover:bg-card2 transition-colors cursor-pointer" title="Atualizar">
          <BarChart3 size={14} />
        </button>
      </div>
    </div>

    <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
      {rankings.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-full py-16 text-center">
          <Trophy size={36} className="mb-3 text-accent/60" />
          <p className="text-muted text-sm">Nenhum ranking.</p>
          <p className="text-muted text-xs mt-1">Crie um ranking Top N para começar.</p>
        </div>
      ) : (
        rankings.map(r => {
          const selected = r.id === selectedId
          const statusKey = r.status || 'editando'
          const StatusIcon = STATUS_ICON[statusKey] ?? PencilLine
          return (
            <div
              key={r.id}
              onClick={() => onSelect(r.id)}
              className={`group flex items-center gap-3 px-3 py-2.5 rounded-lg border cursor-pointer transition-all ${
                selected ? 'bg-accent/10 border-accent shadow-glow-sm' : 'bg-transparent border-transparent hover:bg-card2 hover:border-border'
              }`}
            >
              <StatusIcon size={15} className={`shrink-0 ${STATUS_COLOR[statusKey] ?? 'text-muted'}`} />
              <div className="flex-1 min-w-0">
                <p className="text-white text-sm font-medium truncate flex items-center gap-1.5">
                  {r.titulo_geral || 'Ranking sem título'}
                  {r.drive_url && <Cloud size={12} className="text-success shrink-0" />}
                </p>
                <p className={`text-xs truncate ${STATUS_COLOR[statusKey] ?? 'text-muted'}`}>
                  {r.ordem === 'decrescente' ? 'Topo para baixo' : 'Baixo para cima'} · {r.itens.length}/{r.quantidade} itens
                </p>
              </div>
              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                {r.drive_url && (
                  <button onClick={e => { e.stopPropagation(); window.open(r.drive_url, '_blank') }}
                    className="p-1 text-success hover:text-white transition-colors" title="Abrir no Google Drive">
                    <Cloud size={13} />
                  </button>
                )}
                {statusKey === 'editando' && !r.processado && (
                  <button onClick={e => { e.stopPropagation(); handleQueue(r.id) }}
                    className="p-1 text-accent hover:text-white transition-colors" title="Adicionar à fila">
                    <Play size={13} />
                  </button>
                )}
                {statusKey === 'na_fila' && !r.processado && (
                  <button onClick={e => { e.stopPropagation(); handleDequeue(r.id) }}
                    className="p-1 text-warn hover:text-white transition-colors" title="Remover da fila">
                    <XCircle size={13} />
                  </button>
                )}
                {(statusKey === 'concluido' || statusKey === 'erro' || statusKey === 'erro_upload') && (
                  <button onClick={e => { e.stopPropagation(); handleReprocess(r.id) }}
                    className="p-1 text-accent hover:text-white transition-colors" title="Reprocessar">
                    <RefreshCw size={13} />
                  </button>
                )}
                <button onClick={e => { e.stopPropagation(); onDelete(r.id) }}
                  className="p-1 text-muted hover:text-danger transition-colors" title="Excluir ranking">
                  <Trash2 size={13} />
                </button>
              </div>
            </div>
          )
        })
      )}
    </div>
  </div>
  )
}