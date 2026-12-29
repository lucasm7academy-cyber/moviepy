# Assets e mídia de entrada

Arquivos de entrada usados pelos pipelines do backend e pelos previews do
frontend/extensões. São conteúdo local (média/recursos), não documentação.

## Estrutura

| Caminho | Conteúdo | Consumidor |
| --- | --- | --- |
| `assets/overlays/overlay<N>.png` | Máscaras/overlays PNG descobertos em runtime por `config.OVERLAYS` | `video_processor.py`, `ranking_processor.py`, `/api/overlays`, previews do frontend e extensões |
| `assets/fonts/` | `DejaVuSans-Bold.ttf` (Padrão), `Caveat-Bold.ttf` (Manuscrita), `times.ttf` (Estilo 1), `arial.ttf` (Estilo 2) | `config.FONTS`/`font_path`, títulos renderizados em PNG |
| `music/*.mp3` (`.wav`, `.ogg`, `.m4a`, `.flac`) | Trilhas de fundo | `config.MUSIC_DIR`, rota `/api/music`, `_adicionar_trilha_fundo`, UI e extensões |
| `sfx/*` | Efeitos e locução: `whoosh`, `camera`, `click`, `notificacao`, `cta_segue_nois` | `config.SFX_DIR`, rota `/api/sfx`, hook/transições e CTA final |
| `frontend/public/fonts/` | Cópias das fontes para preview no navegador | `PreviewPanel`, `RankingPreviewPanel`, extensões carregam suas próprias cópias em `fonts/` |
| `backend/assets/preset_audios/` | `mapa_audios.json` + `preset_*.mp3` | `narration.py`, reuso de narração por texto |

## Contratos

- Novos overlays seguem o padrão `overlay<N>.png` (numeração inteira) em
  `assets/overlays/`; `_list_overlay_keys()` ordena numericamente e reflete em
  runtime sem reiniciar o backend. Upload via `POST /api/overlays` grava o
  próximo número livre (PNG, ≤ 10 MB); exclusão via `DELETE /api/overlays/{key}`
  não renumera e realoca vídeos para o primeiro overlay disponível.
- `overlay_path(key)` monta `assets/overlays/overlay<key>.png`; `OVERLAYS.get`
  devolve `None` quando o arquivo não existe.
- Fontes: o label enviado pela UI (`Padrao`, `Manuscrita`, `Estilo 1`,
  `Estilo 2`) é mapeado em `config.FONTS`; arquivo ausente cai em
  `DejaVuSans-Bold.ttf`.
- SFX do hook (`HOOK_SOM_OPCOES`): `whoosh`, `camera`, `click`, `notificacao`,
  `none` (busca por extensão em `SFX_DIR`). Transições do ranking usam apenas o
  pool `RANKING_TRANSICAO_SFX_POOL = ["camera", "click", "whoosh"]`; o CTA final
  usa `cta_segue_nois.mp3`.
- `music/` e `sfx/` são listados por `/api/music` e `/api/sfx`; a UI/ extensões
  escolhem o `id` (nome sem extensão).

## Dependências e limites

- Depende de `config.py` para os caminhos e de `ffmpeg` para mixar trilhas/SFX.
- Mídia gerada/baixada (`clips/`, `downloads/`, `frames/`, `ranking_tmp/`) não
  pertence a este domínio e é descrita no [backend](../backend/README.md).
- `music/`, `sfx/`, `*.mp4` e `*.jpg` são ignorados pelo Git (conteúdo local);
  o projeto não versiona as mídias, apenas a estrutura de pastas/documentação.
- Verificação: conferir existência dos arquivos citados e o retorno de
  `/api/overlays`, `/api/music` e `/api/sfx` com o backend rodando; não há teste
  automatizado para o conteúdo em si.
