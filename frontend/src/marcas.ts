// Estado de edição do preset de marca (fora dos componentes, sem efeitos).
import type { Marca, MarcaPayload } from './api'

export interface MarcaDraft {
  nome:          string
  ativo:         boolean
  overlay:       string | null
  overlays:      string[]
  fonte:         string
  musicas:       string[]
  locucao_final: string | null
  mostrar_titulo: boolean
}

export const MARCA_DRAFT_VAZIA: MarcaDraft = {
  nome:          '',
  ativo:         true,
  overlay:       null,
  overlays:      [],
  fonte:         'Padrão',
  musicas:       [],
  locucao_final: null,
  mostrar_titulo: true,
}

export function draftFromMarca(m: Marca): MarcaDraft {
  const overlays = [...(m.overlays ?? [])]
  const overlay = m.overlay ?? (overlays.length > 0 ? overlays[0] : null)
  return {
    nome:          m.nome,
    ativo:         m.ativo,
    overlay,
    overlays,
    fonte:         m.fonte ?? 'Padrão',
    musicas:       [...(m.musicas ?? [])],
    locucao_final: m.locucao_final ?? null,
    mostrar_titulo: m.mostrar_titulo ?? true,
  }
}

export function draftToPayload(d: MarcaDraft): MarcaPayload {
  const overlays = [...new Set(d.overlays)]
  if (d.overlay && !overlays.includes(d.overlay)) overlays.push(d.overlay)
  return {
    nome:          d.nome.trim(),
    ativo:         d.ativo,
    overlay:       d.overlay,
    overlays,
    fonte:         d.fonte,
    musicas:       [...new Set(d.musicas)],
    locucao_final: d.locucao_final,
    mostrar_titulo: d.mostrar_titulo,
  }
}

/** Compara o rascunho com o registro salvo (ou com o formulário vazio de nova marca). */
export function draftIsDirty(d: MarcaDraft, original: Marca | null): boolean {
  const base = original ? draftFromMarca(original) : MARCA_DRAFT_VAZIA
  return JSON.stringify(d) !== JSON.stringify(base)
}

/** Nome amigável de um arquivo local (sem pasta e sem extensão). */
export function trilhaLabel(file: string | null | undefined): string {
  const raw = (file ?? '').trim()
  if (!raw || raw === 'none') return ''
  const base = raw.split(/[\\/]/).pop() ?? raw
  return base.replace(/\.[^.]+$/, '')
}

/** Caminho exibido (somente leitura) da pasta de clipes da marca. */
export function pastaLabel(pasta: string | null | undefined): string {
  return `clips/${(pasta ?? '').trim() || '…'}/`
}

/** Rótulo da marca no seletor, deixando claro quando está inativa. */
export function marcaOptionLabel(m: Marca): string {
  return m.ativo ? m.nome : `${m.nome} (inativa)`
}
