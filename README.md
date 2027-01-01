# MoviePy Studio

Ferramenta local para produzir vídeos curtos para marcas. A partir de trechos
do YouTube/Instagram, cria clipes verticais 9:16, rankings e montagens para
TikTok, Reels e Shorts. O fluxo reúne recorte, identidade visual, legenda, trilha,
locução e efeitos; os vídeos são salvos localmente em `clips/`.

## Serviços e portas

| Serviço | Onde | Porta | Observação |
| --- | --- | --- | --- |
| Backend (FastAPI + workers + app buildado) | `backend/main.py` | 8090 | Serve `frontend/dist` e precisa de `ffmpeg` no PATH |
| Frontend (React + Vite, dev) | `frontend/` | 5174 | Proxy `/api` e `/ws`; o app desktop usa o build servido pelo FastAPI |

## Como rodar (Windows)

Atalho: execute `INICIAR_APP.bat` (usa `%~dp0`, sem caminhos fixos). Ele sobe o
backend (`backend\venv\Scripts\python.exe main.py`, janela minimizada) e abre o
app em uma janela própria do Edge/Chrome em modo `--app` apontando para
**http://127.0.0.1:8090/**. Para derrubar o servidor, execute `PARAR_APP.bat`.

Manual:

```powershell
# Backend (serve o build de frontend/dist)
cd backend
venv\Scripts\python.exe main.py

# Frontend em modo dev (opcional; recrie o dist com npm run build)
cd frontend
npm install
npm run dev
```

`docker-compose up` sobe só o frontend apontando para o backend nativo via
`host.docker.internal`; o bloco completo de backend/frontend em Docker está
comentado no `docker-compose.yml`.

Dependências externas: `ffmpeg`/`ffprobe` no PATH, Python do `backend/venv`
(veja `backend/requirements.txt`), Piper TTS local (`C:\Piper\...`, opcional) e
credenciais Google Drive em `C:\Users\78787\.gdrive\` (upload atualmente
congelado por `DRIVE_UPLOAD_ENABLED = False`; pacotes Google não são
obrigatórios). A limpeza de áudio com Demucs/torch CUDA foi removida do
projeto (módulo, UI das extensões e dependências); a trilha de fundo e o
ducking continuam.

## Estrutura

```
moviepy/
├── backend/                  # API FastAPI, workers, pipelines de vídeo/ranking
├── frontend/                 # App React (abas Fila e Visual)
├── montage_companion_live/   # Extensão Chrome de montagem de cortes
├── ranking_companion_live/   # Extensão Chrome de ranking (original)
├── MoviePy-Ranking-Video/    # Extensão Chrome Ranking/Vídeo (cópia evoluída: Novo Ranking / Novo Vídeo)
├── assets/
│   ├── overlays/             # overlay<N>.png usados nos pipelines
│   └── fonts/                # fontes dos títulos
├── music/                    # trilhas de fundo (.mp3)
├── sfx/                      # efeitos sonoros e locução do CTA
├── clips/                    # saída final (gerado)
├── downloads/                # vídeos/trechos baixados (gerado)
├── frames/                   # cache de frames de preview (gerado)
├── docs/INDEX.md             # índice dos domínios
├── titulos_e_ganchos.md      # conteúdo: lista de títulos/ganchos
├── textos_para_gerar_audio.txt
├── Como buscar vídeos.txt
├── usados.txt                # blacklist de Shorts já usados
├── cookies.txt               # segredo local (não versionado)
├── docker-compose.yml
├── INICIAR_APP.bat
└── PARAR_APP.bat
```

## Documentação

- [AGENTS.md](AGENTS.md) — guia para agentes.
- [docs/INDEX.md](docs/INDEX.md) — índice de domínios e funcionalidades.
- [backend/README.md](backend/README.md) — API, filas, pipelines e testes.
- [frontend/README.md](frontend/README.md) — interface e contratos com o backend.
- [assets/README.md](assets/README.md) — overlays, fontes, músicas e efeitos.
- [montage_companion_live/README.md](montage_companion_live/README.md) e
  [ranking_companion_live/README.md](ranking_companion_live/README.md) — extensões
  do Chrome.

## Verificação

Não há pytest nem suíte única. Testes do backend são scripts independentes:

```powershell
backend\venv\Scripts\python.exe backend\test_transicao_sfx.py
```

Frontend:

```powershell
cd frontend
npm run build
npm run lint
```

Testes reais de render exigem ffmpeg/GPU e podem depender de Piper e arquivos de
mídia; build/lint não substituem a conferência visual no navegador.

## Limites conhecidos

- As filas (`lista_videos`, `lista_rankings`) são salvas em `backend/estado.json`
  (autosave a cada ~1,5s e no shutdown); reiniciar o backend preserva projetos e
  vídeos (itens que estavam processando voltam como `editando`).
- Upload para o Google Drive está congelado (`config.DRIVE_UPLOAD_ENABLED =
  False`): os vídeos ficam apenas locais em `clips/`.
- Limpeza de áudio (Demucs/torch CUDA) removida; a trilha de fundo e o ducking
  continuam ativos no backend.
- Piper/Whisper/GPU podem estar indisponíveis; o pipeline degrada ou pula essas
  etapas conforme o módulo.
