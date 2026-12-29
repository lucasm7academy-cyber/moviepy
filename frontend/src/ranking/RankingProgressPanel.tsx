import { useEffect, useState } from 'react'
import { CheckCircle2, Clock, XCircle } from 'lucide-react'
import type { Ranking } from '../api'

interface Props {
  ranking: Ranking | null
  processing: boolean
}

export default function RankingProgressPanel({ ranking, processing }: Props) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!processing || !ranking?.started_at) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [processing, ranking?.started_at])

  if (!ranking || (ranking.status === 'editando' || ranking.status === 'concluido')) return null

  const isActive = processing && ranking.started_at && !ranking.finished_at
  const elapsedMs = isActive ? now - (ranking.started_at ?? 0) : (ranking.elapsed_ms ?? null)

  return (
    <div className="card p-4 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-white font-semibold text-sm flex items-center gap-2">
          <span className="w-1 h-3.5 rounded-full bg-gradient-to-b from-[#8b5cf6] to-[#00bbff] shadow-glow-sm" />
          Progresso do Ranking
        </h2>
        {elapsedMs !== null && (
          <span className={`flex items-center gap-1 text-xs font-mono ${isActive ? 'text-warn' : 'text-success'}`}>
            <Clock size={12} />
            {fmtElapsed(elapsedMs)}
          </span>
        )}
        {processing && (
          <span className="flex items-center gap-1.5 text-warn text-xs">
            <span className="w-2 h-2 rounded-full bg-warn animate-pulse-dot shadow-[0_0_8px_rgba(255,170,0,0.8)]" />
            Processando
          </span>
        )}
      </div>

      <div className="h-2 bg-card2 rounded-full overflow-hidden border border-border/60">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            ranking.status === 'erro' ? 'bg-danger shadow-[0_0_12px_rgba(255,51,85,0.7)]' :
            ranking.status === 'concluido' ? 'bg-success shadow-[0_0_12px_rgba(0,255,136,0.7)]' :
            'bg-warn shadow-[0_0_12px_rgba(255,170,0,0.7)]'
          } ${isActive ? 'animate-pulse' : ''}`}
          style={{ width: `${ranking.progress != null ? ranking.progress * 100 : 0}%` }}
        />
      </div>

      <p className="text-xs text-muted">
        {ranking.status === 'na_fila' && 'Aguardando processamento…'}
        {isActive && (ranking.atual != null
          ? `Processando item ${ranking.atual} de ${ranking.total ?? ranking.quantidade}`
          : 'Processando…')}
        {ranking.status === 'concluido' && (
          <span className="inline-flex items-center gap-1 text-success">
            <CheckCircle2 size={12} /> Ranking concluído!
          </span>
        )}
        {ranking.status === 'erro' && (
          <span className="inline-flex items-center gap-1 text-danger">
            <XCircle size={12} /> Erro: {ranking.upload_error || 'Erro desconhecido'}
          </span>
        )}
      </p>
    </div>
  )
}

function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000)
  if (s < 3600) {
    const m = Math.floor(s / 60)
    const sec = s % 60
    return `${m}:${sec.toString().padStart(2, '0')}`
  }
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${h}h${m.toString().padStart(2, '0')}m`
}