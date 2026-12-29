# Frontend — MoviePy Studio (React + Vite)

Interface web do MoviePy Studio: React 19, TypeScript, Vite 8 e Tailwind.
O app desktop é o build em `dist/` servido pelo FastAPI em
**http://127.0.0.1:8090/**; `INICIAR_APP.bat` sobe o backend e abre uma janela
Edge/Chrome em modo `--app` apontando para esse endereço. Em desenvolvimento, o
Vite roda em **http://localhost:5174/** e faz proxy apenas de `/api` e `/ws`
para o backend `localhost:8090` (`vite.config.ts`; `BACKEND_URL` sobrescreve o
host). Não existe proxy `/voz` no Vite nem no backend: o XTTS é acessado
diretamente pelo `narration.py` em `http://localhost:8095`.

O app tem duas abas: **Fila** e **Visual**.

## Arquivos

| Caminho | Responsabilidade |
| --- | --- |
| `index.html`, `src/main.tsx` | Bootstrap Vite/React |
| `src/App.tsx` | Estado global, abas `Fila`/`Visual`, conexão WebSocket, polling de rankings, toasts, ações da fila e modal de pastas |
| `src/api.ts` | Cliente HTTP tipado (`api.*`) e tipos de domínio (videos, ranking, pastas, clips) |
| `src/ws.ts` | Cliente `progressSocket`, reconexão automática e union `WsEvent` |
| `src/components/Header.tsx` | GPU ativa, pasta de destino do Drive, contagem da fila e botão global de processar |
| `src/components/FilaPanel.tsx` | Aba Fila: fila unificada de vídeos, rankings e montagens; agrupamento por status, progresso, tempo, filtros (`Todos`/`Vídeos`/`Rankings`/`Montagens`); `+ Vídeo por link` (URL ou busca viral), `+ Projeto` (ranking/montagem), `Processar fila`, enfileirar/remover, excluir, reprocessar e modal de clips |
| `src/components/ClipsPanel.tsx` | Lista e download dos clips prontos em `clips/` (`/api/clips`), exibido no modal da Fila |
| `src/components/DesignPanel.tsx` | Aba Visual: seletor "Aplicar em" (vídeos da fila, rankings, montagens ou nenhum), galerias de estilos de legenda, fontes, cores do título, máscaras/overlays, filtros de vídeo, configurações do projeto (`RankingGlobalConfigPanel`) e preview 9:16 ao vivo com frame real (`/api/frame`), título e itens do projeto; sincroniza por polling com a aba ativa (~1 s no detalhe, ~2,5 s nas listas) e segue automaticamente projeto novo criado pela extensão |
| `src/ranking/RankingGlobalConfigPanel.tsx` | Configuração global do projeto ranking/montagem usado pela aba Visual (título geral, quantidade, ordem, transição, layout, trilha, SFX, legenda, narração) |
| `src/components/StatusBar.tsx` | Mensagem de status na base do app |
| `src/components/FolderPanel.tsx` | Pastas de destino do Drive (`/api/pastas`) |
| `public/` | Ícones, logo e fontes de preview (`fonts/`) |
| `README.md` (este) | Documentação do domínio |

Componentes `AddVideoPanel.tsx`, `VideoQueue.tsx`, `ConfigPanel.tsx`,
`PreviewPanel.tsx`, `ProgressPanel.tsx` e, em `src/ranking/`, `RankingTab.tsx`,
`RankingCreatePanel.tsx`, `RankingList.tsx`, `RankingItemCard.tsx`,
`RankingProgressPanel.tsx` e `RankingPrefiewPanel.tsx` permanecem no diretório, mas não são montados pelo
`App.tsx` atual.

## Fluxo

1. **Casca do app (`App.tsx`)**: `Header` exibe GPU, pasta de destino, fila e
   `PROCESSAR`; em seguida ficam as abas `Fila` e `Visual`; na base,
   `StatusBar` e toasts. O WebSocket `/ws/progress` atualiza o estado dos vídeos
   (`batch_started`, `status`, `progress`, `done`, `error`, `uploaded`,
   `upload_error` etc.) e dispara refresh debounced de rankings/montagens;
   rankings também são consultados por polling a cada 3 s quando a aba está
   visível. `FolderPanel` abre o gerenciamento de pastas do Drive.
2. **Fila (`FilaPanel.tsx`)**: reúne `api.getVideos()` e
   `api.listRankingsByType('ranking'|'montagem')` numa lista única agrupada por
   status (`Em andamento`, `Na fila`, `Editando`, `Erro`, `Concluídos`), com
   barra de progresso e tempo. `+ Vídeo por link` adiciona URL
   (`POST /api/videos`) ou roda a busca viral (`POST /api/search`); `+ Projeto`
   cria ranking/montagem (`POST /api/ranking`); `Processar fila` enfileira
   vídeos e projetos em edição (`POST /api/process` + `POST /api/ranking/process`).
   Cada item oferece ações conforme o status: enfileirar/remover da fila,
   excluir, reenviar ao Drive/apagar local (erro de upload) e reprocessar
   projeto. O botão `Clipes` abre o modal com `ClipsPanel` (`GET /api/clips`).
3. **Visual (`DesignPanel.tsx`)**: carrega vídeos, rankings, montagens e
   overlays. Em "Aplicar em", um alvo pode ser um vídeo da fila, um ranking ou
   uma montagem (ou nenhum, apenas pré-visualizar). Cada escolha é aplicada na
   hora no alvo: vídeo via `PATCH /api/videos/{idx}` (fonte, cor do título,
   overlay, estilo de legenda, filtro) e projeto via `PATCH /api/ranking/{rid}`
   (fonte, cor do título, overlay, legenda e configuração completa). Galerias:
   estilos de legenda `AMARELO_CLASSICO`, `POP_BRANCO`, `BOX_HORMOZI`,
   `NEON_VERDE`; fontes `Padrão`, `Manuscrita`, `Estilo 1`, `Estilo 2`; sete
   cores de título; máscaras/overlays de `assets/overlays/` (`/api/overlays`);
   filtros `Nenhum`, `Suave`, `Preto e Branco` (somente vídeo). Para
   ranking/montagem, exibe também `RankingGlobalConfigPanel` (título geral,
   quantidade, ordem, transição, layout, cores dos itens, SFX, trilha, legenda,
   narração) e espelha o retorno do backend no preview 9:16 ao vivo. O preview
   usa o frame real do item de maior posição com link (ou do vídeo da fila) via
   `/api/frame?url=&t=` (fallback thumbnail do YouTube e depois `SampleStage`),
   mostra `titulo_geral`/título do vídeo, a lista de itens ordenada e o chip de
   música. Enquanto a aba Visual está ativa, `DesignPanel` faz polling leve
   (`GET /api/ranking/{id}` a cada ~1 s e listas a cada ~2,5 s, pausado com
   `document.hidden`) sem atropelar edições locais em voo; projeto novo criado
   pela extensão (ranking/montagem) é auto-selecionado.
4. **Edição de configuração**: não há painel de configuração na Fila; o ajuste
   fino de design/visual dos itens (legenda, fonte, cor, máscara, filtro e
   configurações globais do projeto) mora na aba **Visual**, e a captura de
   cortes fica nas extensões Chrome. A UI não exibe controle de separação de áudio: a
   limpeza de áudio está desligada no backend (`AUDIO_CLEANER_ENABLED = False`).

## Contratos com o backend

- Rotas e formatos estão em [backend/README.md](../backend/README.md#rotas-http).
- `req` em `src/api.ts` usa o campo `detail` da resposta de erro do backend como
  mensagem da `Error`; sem `detail`, cai em `MÉTODO rota → status`.
- O union `WsEvent` em `src/ws.ts` declara os eventos consumidos pelo frontend;
  o backend também emite eventos extras de ranking (`ranking_iniciado`,
  `ranking_uploading`, `ranking_progress`, `item_iniciado`, `item_concluido`,
  `item_erro`) que não estão no union. O `App.tsx` reage a
  `ranking_started`/`ranking_status`/`ranking_done`/`ranking_error` agendando
  refresh e usa polling de 3 s para rankings/montagens.
- `api.rankingItemDuration` resolve `id`/`pos` com `GET /api/ranking/{id}` e
  consulta a duração pela rota real `POST /api/ranking/items/duracao`.
- A narração é executada pelo backend com Piper local ou o XTTS externo em
  `8095`; `/api/narration-voices` lista "XTTS offline" quando o serviço não
  responde. Na aba Visual, os interruptores de narração/legenda do projeto
  ficam em `RankingGlobalConfigPanel`.
- As extensões Chrome (`montage_companion_live/`, `ranking_companion_live/`,
  `MoviePy-Ranking-Video/`) capturam cortes no YouTube; a configuração visual
  dos alvos fica no app (aba Visual).

## Verificações e limites

- `npm run build` (`tsc -b && vite build`) e `npm run lint` (ESLint).
- Sem testes de UI automatizados: a conferência visual das abas Fila e
  Visual, o preview 9:16, WebSocket e interações são manuais no navegador.
- `node_modules/`, `dist/` e `src/assets/hero.png`/`react.svg` são ignorados
  pelo Git. O app `Dockerfile` roda `npm run dev` na porta 5174.
- Não contém lógica de processamento nem segredos: apenas apresenta e chama a
  API; o backend acessa o serviço externo XTTS para as vozes XTTS da narração.
