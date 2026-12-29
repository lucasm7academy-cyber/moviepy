import { Download, Film } from 'lucide-react'
import type { ClipFile } from '../api'

interface Props {
  clips:     ClipFile[]
  onRefresh: () => void
}

export default function ClipsPanel({ clips, onRefresh }: Props) {
  return (
    <div className="card p-3.5 space-y-2.5">
      <div className="flex items-center justify-between pr-8">
        <h2 className="section-title">
          <span className="section-bar" />
          <Film size={13} className="text-[#a78bfa]" />
          Clips prontos
          {clips.length > 0 && (
            <span className="px-1.5 py-0.5 bg-success/10 text-success border border-success/30 text-[10px] font-mono rounded-md tracking-normal">
              {clips.length}
            </span>
          )}
        </h2>
        <button
          onClick={onRefresh}
          className="text-xs text-cyan hover:text-white transition-colors cursor-pointer"
        >
          Atualizar
        </button>
      </div>

      {clips.length === 0 ? (
        <p className="text-muted text-xs text-center py-6">
          Os vídeos processados aparecerão aqui
        </p>
      ) : (
        <div className="space-y-1.5 max-h-52 overflow-y-auto">
          {clips.map(clip => (
            <div
              key={clip.filename}
              className="flex items-center justify-between rounded-lg bg-card2/40 hover:bg-card2/75 px-3 py-2 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-white text-xs font-medium truncate">{clip.filename}</p>
                <p className="text-muted text-[11px] font-mono">{clip.size_mb} MB</p>
              </div>
              <a
                href={clip.url}
                download={clip.filename}
                className="flex items-center gap-1 h-7 px-2.5 bg-success/10 hover:bg-success/20 border border-success/30 text-success text-[11px] font-semibold rounded-lg transition-colors ml-3 shrink-0"
              >
                <Download size={11} />
                Baixar
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
