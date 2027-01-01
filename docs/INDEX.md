# Índice de documentação e domínios

Documentação vigente: este índice, os READMEs de domínio e o
[AGENTS.md](../AGENTS.md). O código atual confirma a implementação.

## Domínios

| Domínio | README | Responsabilidade |
| --- | --- | --- |
| Backend / API | [backend/README.md](../backend/README.md) | FastAPI na porta 8090, estado persistido em `backend/estado.json`, filas, WebSocket, rotas `/api/*`, pipelines de vídeo avulso, ranking/montagem, busca viral, narração, legendas, trilha/ducking, Drive e pastas; serve o build do frontend (app desktop); limpeza de áudio (Demucs) removida |
| Frontend | [frontend/README.md](../frontend/README.md) | Interface React/Vite (dev na porta 5174; build servido pelo FastAPI na 8090) com abas Fila e Visual, fila unificada, configuração visual e preview 9:16 ao vivo |
| Assets e mídia | [assets/README.md](../assets/README.md) | Overlays PNG, fontes, trilhas em `music/` e efeitos em `sfx/` |
| Montagem (extensão Chrome) | [montage_companion_live/README.md](../montage_companion_live/README.md) | Captura cortes do YouTube no painel lateral e cria projetos `tipo: "montagem"` no backend |
| Ranking (extensão Chrome) | [ranking_companion_live/README.md](../ranking_companion_live/README.md) | Curadoria de Itens no YouTube e cria/edita projetos `tipo: "ranking"` no backend (original preservada; botão Teste removido) |
| MoviePy Ranking/Vídeo (extensão Chrome) | [MoviePy-Ranking-Video/README.md](../MoviePy-Ranking-Video/README.md) | Cópia evoluída da Ranking: cria/edita **Novo Ranking** (`tipo: "ranking"`) e **Novo Vídeo** (`tipo: "montagem"`), lista projetos agrupados, sem botão Teste/card de topo (Online no hero, "Selecionar Projeto") |

## Funcionalidades → dono

| Funcionalidade | Dono / seção |
| --- | --- |
| Pipeline de vídeo avulso (download, trim, overlay, título, tarja, filtro, hook, intro viral, narração, legenda, trilha, CTA) | [backend/README.md](../backend/README.md#pipeline-de-vídeo-avulso) |
| Busca viral de Shorts e blacklist `usados.txt` | [backend/README.md](../backend/README.md#busca-viral) |
| Pipeline de ranking/montagem (itens, transições, lista lateral, número, trilha, legenda) | [backend/README.md](../backend/README.md#pipeline-de-ranking-e-montagem) |
| Limpeza de áudio (Demucs: voz/sons) removida; trilha de fundo e ducking continuam | [backend/README.md](../backend/README.md#limpeza-de-áudio) |
| Narração (Piper local + XTTS externo) | [backend/README.md](../backend/README.md#narração-e-legendas) |
| Upload Google Drive e pastas de destino | [backend/README.md](../backend/README.md#google-drive-e-pastas) |
| Rotas HTTP e eventos WebSocket | [backend/README.md](../backend/README.md#rotas-http) |
| Interface: abas Fila e Visual (fila unificada, configuração visual e preview 9:16) | [frontend/README.md](../frontend/README.md) |
| Overlays, fontes, músicas e SFX | [assets/README.md](../assets/README.md) |
| Presets por marca, locução final e pasta local de clipes | [frontend/README.md](../frontend/README.md), [backend/README.md](../backend/README.md) e [extensão MoviePy Ranking/Vídeo](../MoviePy-Ranking-Video/README.md) |
| Captura de cortes no YouTube e montagem sem limite / sem ranking | [montage_companion_live/README.md](../montage_companion_live/README.md) |
| Curadoria de ranking pela extensão | [ranking_companion_live/README.md](../ranking_companion_live/README.md) |

## Arquivos de conteúdo e operação (não são documentação)

- `titulos_e_ganchos.md` — lista de títulos/ganchos de referência.
- `textos_para_gerar_audio.txt` — textos de narração de referência.
- `Como buscar vídeos.txt` — orientação de busca de vídeos virais.
- `usados.txt` — blacklist persistente de `video_id` usados pela busca viral.
- `cookies.txt` — cookies locais (segredo, ignorado pelo Git).
