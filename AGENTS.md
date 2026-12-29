# AGENTS.md — Como trabalhar no MoviePy Studio

As instruções do proprietário definem o trabalho autorizado. Este guia vale para
qualquer agente que altere este repositório (`D:\Aplicativos\moviepy`, Windows).

## 1. Encontrar a responsabilidade antes de editar

1. Confirme a raiz com `git rev-parse --show-toplevel` e o estado com
   `git status --short`. Preserve alterações, arquivos não rastreados e a mídia
   local do projeto (`clips/`, `downloads/`, `frames/`, `music/`, `sfx/`,
   `assets/`).
2. Localize o domínio em [docs/INDEX.md](docs/INDEX.md).
3. **Leia o README do domínio antes de alterar aquela área:**
   [backend](backend/README.md), [frontend](frontend/README.md),
   [assets e mídia](assets/README.md),
   [montagem](montage_companion_live/README.md),
   [ranking](ranking_companion_live/README.md).
4. Abra os trechos necessários do código e confira consumidores antes de mudar
   uma interface. Os contratos HTTP/WebSocket são compartilhados entre backend,
   frontend e extensões; mudou de um lado, verifique os outros.
5. Na conclusão, se a mudança alterou responsabilidade, regra, contrato, caminho
   ou fluxo documentado, substitua o texto afetado no README/índice.

## 2. Padrão documental

- A documentação Markdown própria usa somente **AGENTS.md, INDEX.md e README.md**.
  Não crie relatórios de execução, planos históricos, changelogs ou cópias de
  arquitetura em outros Markdown. Relate resultados de trabalho no chat.
- **AGENTS** orienta o agente; **INDEX** localiza domínios e entradas; **README**
  recupera o contexto da responsabilidade. O código atual confirma a
  implementação.
- Descrição que mudou é substituída no lugar: o texto antigo sai e não entra
  "antes era/agora é". O histórico fica no Git.
- README explica responsabilidade, entradas/arquivos, fluxo, contratos,
  dependências compartilhadas, consumidores e verificações/limites.
- Um README por domínio coeso, não por função pequena.
- Arquivos de conteúdo do projeto não são documentação e não devem ser
  removidos: `titulos_e_ganchos.md`, `textos_para_gerar_audio.txt`,
  `Como buscar vídeos.txt`, `usados.txt`.

## 3. Arquitetura e regras de implementação

- **Backend** (`backend/`): FastAPI/Uvicorn em `main.py` (porta 8090). Rotas,
  WebSocket e estado (persistido em `backend/estado.json`) ficam em `main.py`; os módulos de pipeline
  (`video_processor.py`, `ranking_processor.py`, `subtitles.py`, `narration.py`)
  não conhecem HTTP. `config.py` centraliza constantes, caminhos e parâmetros
  dos dois pipelines. A limpeza de áudio (Demucs/torch) foi removida do
  backend, das extensões e do venv; a trilha de fundo e o ducking continuam.
- **Dois pipelines compartilham o mesmo backend:** vídeos avulsos
  (`video_processor.py`, fila `lista_videos`) e ranking/montagem
  (`ranking_processor.py`, fila `lista_rankings`, diferenciados por `tipo`:
  `"ranking"` ou `"montagem"`). Não crie um segundo servidor nem duplique um
  pipeline em outro lugar; ajustes compartilhados valem para os dois.
- **Frontend** (`frontend/`): React 19 + Vite + TypeScript + Tailwind na porta
  5174, com proxy `/api` e `/ws` (sem proxy `/voz`). O build em `frontend/dist`
  é servido pelo FastAPI (app desktop em `http://localhost:8090/`). O app tem
  as abas **Fila** (fila unificada de vídeos, rankings e montagens) e
  **Visual** (estilos de legenda, fontes, cores, máscaras, filtros e
  configurações do projeto com preview ao vivo). O cliente apenas apresenta;
  validação, processamento e chaves ficam no backend.
- **Extensões Chrome** (`montage_companion_live/`, `ranking_companion_live/`,
  `MoviePy-Ranking-Video/`): apps próprios em JS/HTML/CSS, sem build, usados
  para capturar cortes no YouTube. Falam com as rotas `/api/ranking/*` em
  `http://localhost:8090`; não importam código do frontend. A configuração
  visual dos alvos fica na aba Visual do app.
- **Assets e mídia:** overlays PNG ficam em `assets/overlays/overlay<N>.png`
  (descobertos em runtime por `config.OVERLAYS`), fontes em `assets/fonts/`,
  trilhas em `music/` e efeitos em `sfx/`. Scripts de áudio/vídeo usam ffmpeg
  por linha de comando; `video_processor.py` escolhe o encoder (NVENC → AMF →
  libx264).
- Persistência intencional em arquivo: `backend/pastas.json` (pastas do Drive) e
  `usados.txt` (blacklist de Shorts). Estado de filas é salvo automaticamente em
  `backend/estado.json` (carregado no boot; status presos voltam para `editando`).
- `DRIVE_UPLOAD_ENABLED = False` em `config.py` mantém o upload congelado/ só
  local; não altere esse tipo de chave de comportamento sem pedido explícito.
- Preserve UI, classes, fontes, animações e navegação sem pedido de mudança.
- Reutilize helpers e padrões existentes. Siga o estilo do vizinho; não invente
  um segundo padrão para a mesma responsabilidade.

## 4. Validação proporcional e integridade

- **Documentação:** confira conteúdo no código, caminhos, links e rotas. Não rode
  testes funcionais só por editar Markdown.
- **Backend:** não há pytest nem suíte central. Os `backend/test_*.py` são
  verificações independentes (print/checa), executadas uma a uma com
  `backend\venv\Scripts\python.exe backend\test_<nome>.py`. Selecione os testes
  do fluxo afetado; vários exigem ffmpeg, GPU, Piper ou arquivos de mídia.
  Compare imports/rotas e rode `python -m py_compile` nos arquivos alterados.
- **Frontend:** `cd frontend && npm run build` (tsc + vite) e `npm run lint`
  quando o código mudar. Build não homologa UI: a conferência visual é manual no
  navegador.
- **Extensões:** não há testes automatizados; carregue sem compactação no Chrome
  e teste manualmente contra o backend em `localhost:8090`.
- **Mudança de comportamento de vídeo/ranking:** smoke test real do fluxo
  afetado e registre o que não foi possível verificar (render, GPU, Drive, XTTS).
- Não exponha segredos nem dados pessoais: `cookies.txt`, `backend/pastas.json`,
  `C:\Users\78787\.gdrive\credentials.json` e `token.json`. Nunca imprima,
  copie para documentação ou versione esses arquivos.
- Não apague mídia, conteúdo ou dados do usuário sem escopo próprio. Não faça
  commit/push, instalação de dependências ou deploy sem autorização.

## 5. Encerramento

- Confira `git diff --check`, `git status --short` e os caminhos citados.
- Remova apenas temporários/artefatos que você mesmo criou.
- Relate no chat o que mudou, como foi verificado e o que ficou pendente.
