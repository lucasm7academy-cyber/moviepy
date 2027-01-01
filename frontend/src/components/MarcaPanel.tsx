import { useRef, useState } from 'react'
import {
  AlertCircle, Check, FolderOpen, Loader2, Music, Pencil, Plus, Power,
  RefreshCw, RotateCcw, Save, Tag, Upload, X,
} from 'lucide-react'
import type { Marca, MusicItem, OverlayInfo, SfxItem } from '../api'
import { marcaOptionLabel, pastaLabel, trilhaLabel, type MarcaDraft } from '../marcas'

interface FontOption {
  label:  string
  family: string
}

const FIELD = 'w-full h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs text-white outline-none focus:border-accent transition-colors'
const TILE_ACTIVE = 'border-accent bg-accent/[0.07] shadow-[0_0_0_1px_rgba(139,92,246,0.35)]'
const TILE_IDLE   = 'border-border bg-card2/40 hover:border-accent/60 hover:bg-card2/70'

// ── Barra compacta: seleção de marca + entrada do modo de edição ──────────────

export interface MarcaBarProps {
  marcas:      Marca[]
  value:       string
  editing:     boolean
  isNew:       boolean
  loading:     boolean
  busy:        boolean
  error:       string | null
  onSelect:    (id: string) => void
  onNew:       () => void
  onToggleEdit:() => void
  onRefresh:   () => void
}

export function MarcaBar({
  marcas, value, editing, isNew, loading, busy, error,
  onSelect, onNew, onToggleEdit, onRefresh,
}: MarcaBarProps) {
  const semMarcas = marcas.length === 0
  return (
    <div className="card shrink-0 flex items-center gap-2 px-3 min-h-11 py-1.5 flex-wrap">
      <span className="section-bar" />
      <Tag size={13} className="text-accent shrink-0" />
      <label htmlFor="design-marca" className="text-[11px] font-semibold text-muted whitespace-nowrap">
        Marca
      </label>
      <select
        id="design-marca"
        value={value}
        onChange={e => onSelect(e.target.value)}
        disabled={loading || busy || (semMarcas && !isNew)}
        title="Marca cujo preset será exibido ou editado"
        className="w-[210px] max-w-[34vw] h-8 bg-card2 border border-border rounded-lg px-2.5 text-xs font-medium text-white outline-none focus:border-accent transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isNew && <option value="__new__">Nova marca (não salva)</option>}
        {!isNew && (semMarcas || value === '') && (
          <option value="">
            {semMarcas ? (loading ? 'Carregando marcas…' : 'Nenhuma marca cadastrada') : 'Selecione uma marca'}
          </option>
        )}
        {(['ativas', 'inativas'] as const).map(kind => {
          const list = marcas.filter(m => kind === 'ativas' ? m.ativo : !m.ativo)
          if (list.length === 0) return null
          return (
            <optgroup key={kind} label={kind === 'ativas' ? 'Ativas' : 'Inativas'}>
              {list.map(m => (
                <option key={m.id} value={m.id}>{marcaOptionLabel(m)}</option>
              ))}
            </optgroup>
          )
        })}
      </select>

      <button
        type="button"
        onClick={onNew}
        disabled={loading || busy || isNew}
        title="Criar uma nova marca"
        className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border border-border bg-card2 text-[11px] font-semibold text-muted hover:text-white hover:border-accent transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
      >
        <Plus size={12} /> Nova marca
      </button>
      <button
        type="button"
        onClick={onToggleEdit}
        disabled={loading || busy || (!editing && !value)}
        title={editing ? 'Fechar a edição do preset' : 'Editar o preset da marca selecionada'}
        className={`inline-flex items-center gap-1 h-8 px-2.5 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
          editing
            ? 'border-accent/60 bg-accent/15 text-white'
            : 'border-border bg-card2 text-muted hover:text-white hover:border-accent'
        }`}
      >
        {editing ? <X size={12} /> : <Pencil size={12} />}
        {editing ? 'Fechar edição' : 'Editar preset'}
      </button>
      <button
        type="button"
        onClick={onRefresh}
        disabled={loading || busy}
        title="Atualizar marcas, overlays, trilhas e locuções"
        className="w-8 h-8 rounded-lg border border-border bg-card2 text-muted hover:text-white hover:border-accent transition-all grid place-items-center shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-wait"
      >
        <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
      </button>

      <div className="ml-auto min-w-0">
        {error ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] text-danger max-w-[380px]" title={error}>
            <AlertCircle size={13} className="shrink-0" />
            <span className="truncate">Não foi possível carregar as marcas: {error}</span>
          </span>
        ) : editing ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-warn">
            <AlertCircle size={14} className="shrink-0" />
            <span>Modo marca: o preset vale para novos projetos; o projeto em Aplicar em não é alterado</span>
          </span>
        ) : (
          <span className="text-[11px] text-muted">
            O preset define overlay, fonte, trilhas e locução dos novos projetos
          </span>
        )}
      </div>
    </div>
  )
}

// ── Editor do preset (modo separado do projeto em "Aplicar em") ───────────────

export interface MarcaEditorProps {
  draft:        MarcaDraft
  original:     Marca | null
  dirty:        boolean
  busy:         boolean
  error:        string | null
  overlays:     OverlayInfo[]
  fontes:       ReadonlyArray<FontOption>
  musicas:      MusicItem[]
  sfx:          SfxItem[]
  onPatch:      (patch: Partial<MarcaDraft>) => void
  onUploadOverlay: (file: File) => Promise<OverlayInfo>
  onSave:       () => void
  onDiscard:    () => void
  onToggleAtivo:() => void
}

export function MarcaEditor({
  draft, original, dirty, busy, error, overlays, fontes, musicas, sfx,
  onPatch, onUploadOverlay, onSave, onDiscard, onToggleAtivo,
}: MarcaEditorProps) {
  const fonteConhecida = fontes.some(f => f.label === draft.fonte)
  const fonteInfo = fontes.find(f => f.label === draft.fonte) ?? fontes[0] ?? null
  const overlayFileRef = useRef<HTMLInputElement>(null)
  const [overlayUploading, setOverlayUploading] = useState(false)
  const [overlayUploadError, setOverlayUploadError] = useState<string | null>(null)

  const overlaysExtras = [...new Set([
    ...draft.overlays,
    ...(draft.overlay ? [draft.overlay] : []),
  ])].filter(id => !overlays.some(o => o.id === id))
  const totalOverlays = overlays.length + overlaysExtras.length

  const musicFiles = new Set(musicas.map(m => m.file))
  const musicasExtras = draft.musicas.filter(file => !musicFiles.has(file))

  const locucaoConhecida = draft.locucao_final === null || sfx.some(s => s.file === draft.locucao_final)

  function toggleOverlay(id: string) {
    if (draft.overlays.includes(id)) {
      const rest = draft.overlays.filter(x => x !== id)
      const patch: Partial<MarcaDraft> = { overlays: rest }
      if (draft.overlay === id) patch.overlay = rest[0] ?? null
      onPatch(patch)
    } else {
      const patch: Partial<MarcaDraft> = { overlays: [...draft.overlays, id] }
      // Primeiro overlay marcado vira o padrão automaticamente.
      if (!draft.overlay) patch.overlay = id
      onPatch(patch)
    }
  }

  function setOverlayPadrao(id: string) {
    if (!id) return
    onPatch({
      overlay: id,
      overlays: draft.overlays.includes(id) ? draft.overlays : [...draft.overlays, id],
    })
  }

  async function handleOverlayFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.png')) {
      setOverlayUploadError('Selecione um arquivo PNG.')
      return
    }
    setOverlayUploading(true)
    setOverlayUploadError(null)
    try {
      const novo = await onUploadOverlay(file)
      const overlaysAtuais = draft.overlays.includes(novo.id)
        ? draft.overlays
        : [...draft.overlays, novo.id]
      onPatch({
        overlays: overlaysAtuais,
        overlay: draft.overlay ?? novo.id,
      })
    } catch (err) {
      setOverlayUploadError(err instanceof Error ? err.message : String(err))
    } finally {
      setOverlayUploading(false)
    }
  }

  function toggleMusica(file: string) {
    if (draft.musicas.includes(file)) onPatch({ musicas: draft.musicas.filter(f => f !== file) })
    else onPatch({ musicas: [...draft.musicas, file] })
  }

  return (
    <section className="card p-3">
      <div className="flex items-center gap-2 mb-2.5">
        <span className="section-bar" />
        <Tag size={13} className="text-accent" />
        <h2 className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/90 leading-none shrink-0">
          {original ? 'Preset da marca' : 'Nova marca'}
        </h2>
        <span className="text-[11px] text-muted ml-1 truncate">
          {original ? original.nome : 'Defina os padrões dos novos projetos'}
        </span>
        {original && (
          <span className={`ml-auto inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[9px] font-bold uppercase tracking-wider shrink-0 ${
            original.ativo
              ? 'border-success/40 bg-success/10 text-success'
              : 'border-warn/40 bg-warn/10 text-warn'
          }`}>
            {original.ativo ? 'Ativa' : 'Inativa'}
          </span>
        )}
      </div>

      <p className="text-[10.5px] text-muted leading-snug mb-3">
        Este preset vale para <span className="text-white/90 font-semibold">novos projetos</span> criados com a marca.
        Projetos já criados, clipes e arquivos existentes não são alterados por estas escolhas.
      </p>

      <form
        className="space-y-4"
        onSubmit={e => { e.preventDefault(); onSave() }}
      >
        {/* Nome + pasta automática */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 gap-y-3">
          <div className="space-y-1.5">
            <label htmlFor="marca-nome" className="text-[11px] font-semibold text-white/90 block">
              Nome da marca <span className="text-danger" aria-hidden="true">*</span>
            </label>
            <input
              id="marca-nome"
              type="text"
              value={draft.nome}
              onChange={e => onPatch({ nome: e.target.value })}
              placeholder="Ex: Marca Exemplo"
              maxLength={120}
              autoComplete="off"
              disabled={busy}
              className={FIELD}
            />
            {draft.nome.trim() === '' && (
              <p className="text-[10px] text-danger">Informe o nome da marca.</p>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="marca-pasta" className="text-[11px] font-semibold text-white/90 flex items-center gap-1.5">
              <FolderOpen size={12} className="text-accent" /> Pasta dos clipes
            </label>
            <input
              id="marca-pasta"
              type="text"
              readOnly
              value={pastaLabel(original?.pasta)}
              title="Pasta definida pelo servidor a partir do nome da marca"
              className={`${FIELD} font-mono text-muted cursor-default`}
            />
            <p className="text-[10px] text-muted leading-snug">
              Somente leitura: a pasta é definida pelo servidor na criação a partir do nome e permanece a mesma ao editar a marca. Clipes já salvos não são movidos nem apagados.
            </p>
          </div>
        </div>

        {/* Fonte + overlay padrão */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-5 gap-y-3 border-t border-border/50 pt-3.5">
          <div className="space-y-1.5">
            <label htmlFor="marca-fonte" className="text-[11px] font-semibold text-white/90 block">
              Fonte do título
            </label>
            <select
              id="marca-fonte"
              value={fonteConhecida ? draft.fonte : '__outra'}
              onChange={e => { if (e.target.value !== '__outra') onPatch({ fonte: e.target.value }) }}
              disabled={busy}
              className={`${FIELD} cursor-pointer`}
            >
              {fontes.map(f => (
                <option key={f.label} value={f.label}>{f.label}</option>
              ))}
              {!fonteConhecida && (
                <option value="__outra">{draft.fonte || 'Padrão'} (fora da lista)</option>
              )}
            </select>
            {fonteInfo && (
              <span
                className="block text-white text-[18px] leading-tight whitespace-nowrap overflow-hidden text-ellipsis"
                style={{
                  fontFamily: `'${fonteInfo.family}', sans-serif`,
                  fontWeight: 700,
                  textShadow: '0 2px 0 rgba(0,0,0,0.7), 0 0 10px rgba(0,0,0,0.55)',
                }}
              >
                TÍTULO DO VÍDEO
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="marca-overlay-padrao" className="text-[11px] font-semibold text-white/90 block">
              Overlay padrão
            </label>
            <select
              id="marca-overlay-padrao"
              value={draft.overlay ?? ''}
              onChange={e => setOverlayPadrao(e.target.value)}
              disabled={busy || overlayUploading || totalOverlays === 0}
              className={`${FIELD} cursor-pointer`}
            >
              {draft.overlay === null && (
                <option value="" disabled>
                  {totalOverlays === 0 ? 'Nenhuma máscara na pasta' : 'Selecione uma máscara…'}
                </option>
              )}
              {overlays.map(ov => (
                <option key={ov.id} value={ov.id}>
                  Overlay {ov.id}{ov.exists ? '' : ' (sem arquivo)'}
                </option>
              ))}
              {overlaysExtras.map(id => (
                <option key={id} value={id}>Overlay {id} (não encontrado)</option>
              ))}
            </select>
            <p className="text-[10px] text-muted leading-snug">
              Aplicado automaticamente nos novos projetos da marca. A lista mostra todas as máscaras disponíveis; escolher aqui também inclui a máscara na lista de permitidas abaixo.
            </p>
          </div>
        </div>

        {/* Overlays alternativos */}
        <div className="border-t border-border/50 pt-3.5 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p id="marca-overlays-label" className="text-[11px] font-semibold text-white/90">
              Máscaras da marca
            </p>
            <span className="text-[10px] text-muted">
              {draft.overlays.length === 0
                ? 'Nenhuma selecionada'
                : `${draft.overlays.length} de ${totalOverlays} selecionada${draft.overlays.length === 1 ? '' : 's'}`}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <input
                ref={overlayFileRef}
                type="file"
                accept="image/png,.png"
                onChange={handleOverlayFile}
                disabled={busy || overlayUploading}
                className="hidden"
                aria-label="Enviar overlay PNG"
              />
              <button
                type="button"
                onClick={() => overlayFileRef.current?.click()}
                disabled={busy || overlayUploading}
                title="Enviar uma imagem PNG para assets/overlays e marcar para esta marca"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-border bg-card2 text-[11px] font-semibold text-muted hover:text-white hover:border-accent transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                {overlayUploading
                  ? <Loader2 size={12} className="animate-spin" />
                  : <Upload size={12} />}
                {overlayUploading ? 'Enviando…' : 'Enviar PNG'}
              </button>
            </div>
          </div>
          {overlayUploadError && (
            <p role="alert" className="text-[10.5px] text-danger">
              Não foi possível enviar o overlay: {overlayUploadError}
            </p>
          )}
          {overlays.length === 0 && overlaysExtras.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted">
              Nenhum overlay encontrado na pasta de máscaras. Envie um PNG pelo botão acima.
            </div>
          ) : (
            <div
              role="group"
              aria-labelledby="marca-overlays-label"
              className="grid grid-cols-3 sm:grid-cols-4 xl:grid-cols-6 gap-2"
            >
              {overlays.map(ov => {
                const selecionado = draft.overlays.includes(ov.id)
                const padrao = draft.overlay === ov.id
                return (
                  <button
                    key={ov.id}
                    type="button"
                    aria-pressed={selecionado}
                    aria-label={`Overlay ${ov.id}${padrao ? ' (padrão)' : ''}`}
                    title={`Overlay ${ov.id}${padrao ? ' — padrão' : ''}`}
                    disabled={busy}
                    onClick={() => toggleOverlay(ov.id)}
                    className={`group relative rounded-lg border p-1.5 text-left transition-all duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      selecionado ? TILE_ACTIVE : TILE_IDLE
                    }`}
                  >
                    <div className="relative mx-auto w-full max-w-[74px] aspect-[9/16] rounded-md overflow-hidden border border-white/10 bg-black">
                      <div
                        className="absolute inset-0"
                        style={{ background: 'linear-gradient(165deg, #1d1d3d 0%, #0c0c1d 52%, #050510 100%)' }}
                      />
                      {ov.exists ? (
                        <img
                          src={ov.url}
                          alt=""
                          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                          onError={e => { e.currentTarget.style.display = 'none' }}
                        />
                      ) : (
                        <div className="absolute inset-0 grid place-items-center text-[9px] text-muted">sem arquivo</div>
                      )}
                    </div>
                    <div className="mt-1 flex items-center justify-center gap-1">
                      <span className={`text-[10px] font-semibold ${selecionado ? 'text-white' : 'text-muted group-hover:text-white'}`}>
                        Overlay {ov.id}
                      </span>
                      {selecionado && <Check size={10} strokeWidth={3} className="text-accent shrink-0" />}
                    </div>
                    {padrao && (
                      <span className="block text-center text-[9px] font-bold uppercase tracking-wider text-accent leading-none pb-0.5">
                        padrão
                      </span>
                    )}
                  </button>
                )
              })}
              {overlaysExtras.map(id => {
                const selecionado = draft.overlays.includes(id)
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selecionado}
                    aria-label={`Overlay ${id} não encontrado na pasta de máscaras`}
                    title={`Overlay ${id} não encontrado na pasta de máscaras`}
                    disabled={busy}
                    onClick={() => toggleOverlay(id)}
                    className={`rounded-lg border border-dashed p-2 text-left transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      selecionado ? 'border-warn/50 bg-warn/[0.06]' : 'border-border bg-card2/40 hover:border-warn/40'
                    }`}
                  >
                    <span className="block text-[10px] font-semibold text-warn leading-tight">
                      Overlay {id}
                    </span>
                    <span className="block text-[9px] text-muted leading-snug mt-0.5">
                      não encontrado na pasta de máscaras
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          <p className="text-[10px] text-muted leading-snug">
            Todas as máscaras da pasta <code className="font-mono text-white/80">assets/overlays/</code> aparecem aqui. Clique nas miniaturas para marcar as que a marca pode usar (o padrão é aplicado nos novos projetos; o primeiro marcado vira o padrão). Um overlay fora desta lista não é oferecido nos projetos da marca.
          </p>
        </div>

        {/* Trilhas permitidas (seleção múltipla) */}
        <div className="border-t border-border/50 pt-3.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p id="marca-musicas-label" className="text-[11px] font-semibold text-white/90 flex items-center gap-1.5">
              <Music size={12} className="text-accent" /> Trilhas permitidas
            </p>
            <span className="text-[10px] text-muted">
              {draft.musicas.length === 0
                ? 'Nenhuma — só Sem música'
                : `${draft.musicas.length} selecionada${draft.musicas.length === 1 ? '' : 's'}`}
            </span>
          </div>
          {musicas.length === 0 && musicasExtras.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-[11px] text-muted">
              Nenhuma trilha encontrada na pasta music/.
            </div>
          ) : (
            <div
              role="group"
              aria-labelledby="marca-musicas-label"
              className="grid grid-cols-1 sm:grid-cols-2 gap-1.5"
            >
              {musicas.map(m => {
                const marcada = draft.musicas.includes(m.file)
                return (
                  <label
                    key={m.file}
                    className={`flex items-start gap-2 rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                      marcada ? 'border-accent/60 bg-accent/[0.07]' : 'border-border/70 bg-card2/30 hover:border-muted'
                    }`}
                    title={m.file}
                  >
                    <input
                      type="checkbox"
                      checked={marcada}
                      disabled={busy}
                      onChange={() => toggleMusica(m.file)}
                      className="mt-[2px] w-3.5 h-3.5 accent-accent cursor-pointer shrink-0"
                    />
                    <span className="min-w-0">
                      <span className={`block text-[11px] font-semibold leading-tight truncate ${marcada ? 'text-white' : 'text-muted'}`}>
                        {m.label}
                      </span>
                      <span className="block text-[9.5px] text-muted font-mono leading-tight truncate mt-0.5">
                        {m.file}
                      </span>
                    </span>
                  </label>
                )
              })}
              {musicasExtras.map(file => (
                <label
                  key={file}
                  className="flex items-start gap-2 rounded-lg border border-dashed border-warn/40 bg-warn/[0.05] px-2.5 py-1.5 cursor-pointer transition-colors"
                  title={file}
                >
                  <input
                    type="checkbox"
                    checked
                    disabled={busy}
                    onChange={() => toggleMusica(file)}
                    className="mt-[2px] w-3.5 h-3.5 accent-accent cursor-pointer shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block text-[11px] font-semibold leading-tight truncate text-warn">
                      {trilhaLabel(file) || file}
                    </span>
                    <span className="block text-[9.5px] text-muted leading-tight mt-0.5">
                      não encontrada em music/ — desmarque para remover
                    </span>
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="text-[10px] text-muted leading-snug">
            Os novos projetos nascem apenas com as trilhas marcadas; sem nenhuma marcada, só fica disponível Sem música. Trilhas fora do preset não aparecem no projeto.
          </p>
        </div>

        {/* Locução final */}
        <div className="border-t border-border/50 pt-3.5 space-y-2">
          <label htmlFor="marca-locucao" className="text-[11px] font-semibold text-white/90 block">
            Locução final
          </label>
          <select
            id="marca-locucao"
            value={draft.locucao_final ?? ''}
            onChange={e => onPatch({ locucao_final: e.target.value || null })}
            disabled={busy}
            className={`${FIELD} cursor-pointer`}
          >
            <option value="">Nenhuma — não inserir voz final</option>
            {sfx.map(s => (
              <option key={s.file} value={s.file}>{s.label}</option>
            ))}
            {!locucaoConhecida && draft.locucao_final && (
              <option value={draft.locucao_final}>
                {trilhaLabel(draft.locucao_final) || draft.locucao_final} (não encontrada em sfx/)
              </option>
            )}
          </select>
          <p className="text-[10px] text-muted leading-snug">
            Lista dos arquivos locais da pasta <code className="font-mono text-white/80">sfx/</code> do app. Para usar uma locução, coloque o arquivo lá; não há upload por aqui.
            Com <span className="text-white/80">Nenhuma</span>, o projeto não recebe voz final nem CTA genérico.
          </p>
        </div>

        {/* Título no vídeo */}
        <div className="border-t border-border/50 pt-3.5">
          <label className="flex items-start gap-2.5 rounded-lg border border-border/60 px-3 py-2 cursor-pointer hover:border-accent/50 transition-colors">
            <input
              type="checkbox"
              id="marca-mostrar-titulo"
              checked={draft.mostrar_titulo}
              disabled={busy}
              onChange={e => onPatch({ mostrar_titulo: e.target.checked })}
              className="mt-[2px] w-3.5 h-3.5 accent-accent cursor-pointer shrink-0"
            />
            <span className="min-w-0">
              <span className="block text-[11px] font-semibold text-white">Mostrar título no vídeo</span>
              <span className="block text-[10px] text-muted leading-snug mt-0.5">
                Ligado: o título do projeto aparece na imagem. Desligado: o título continua sendo usado como nome do arquivo salvo, mas não é desenhado sobre o overlay.
              </span>
            </span>
          </label>
        </div>

        {/* Estado ativo/inativo */}
        <div className="border-t border-border/50 pt-3.5">
          <div className="flex items-center justify-between gap-3 rounded-lg border border-border/60 px-3 py-2">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-white flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${original ? (original.ativo ? 'bg-success' : 'bg-warn') : 'bg-success'}`} />
                {original
                  ? (original.ativo ? 'Marca ativa' : 'Marca inativa')
                  : 'Nova marca — será criada ativa'}
              </p>
              <p className="text-[10px] text-muted leading-snug mt-0.5">
                {original
                  ? original.ativo
                    ? 'Disponível para novos projetos. Desativar não apaga arquivos nem clipes.'
                    : 'Não é oferecida para novos projetos; arquivos e clipes continuam preservados.'
                  : 'A marca é salva ativa; a pasta de clipes é definida pelo servidor a partir do nome.'}
              </p>
            </div>
            {original && (
              <button
                type="button"
                onClick={onToggleAtivo}
                disabled={busy}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
                  original.ativo
                    ? 'border-warn/40 bg-warn/[0.08] text-warn hover:bg-warn/15'
                    : 'border-success/40 bg-success/[0.08] text-success hover:bg-success/15'
                }`}
              >
                <Power size={12} /> {original.ativo ? 'Desativar' : 'Reativar'}
              </button>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-danger/40 bg-danger/[0.08] px-3 py-2 text-[10.5px] leading-snug text-danger">
            <AlertCircle size={13} className="shrink-0 mt-[1px]" />
            <span className="min-w-0 break-words">Não foi possível concluir a ação: {error}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border/50">
          <button
            type="submit"
            disabled={!dirty || busy || draft.nome.trim() === ''}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-brand-gradient text-white text-xs font-semibold shadow-glow transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
            {original ? 'Salvar alterações' : 'Salvar marca'}
          </button>
          <button
            type="button"
            onClick={onDiscard}
            disabled={!dirty || busy}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-border bg-card2 text-[11px] font-semibold text-muted hover:text-white hover:border-accent transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <RotateCcw size={12} /> Descartar
          </button>
          {dirty && (
            <span className="text-[10px] text-warn">Alterações não salvas</span>
          )}
        </div>
      </form>
    </section>
  )
}
