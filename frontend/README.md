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
| `src/api.ts` | Cliente HTTP tipado (`api.*`) e tipos de domínio (videos, ranking, pastas, clips, marcas, SFX) |
| `src/marcas.ts` | Estado/rascunho do preset de marca (`MarcaDraft`), conversão para payload, detecção de alterações e rótulos auxiliares (trilha, pasta, marca inativa) |
| `src/ws.ts` | Cliente `progressSocket`, reconexão automática e union `WsEvent` |
| `src/components/Header.tsx` | GPU ativa, pasta de destino do Drive, contagem da fila e botão global de processar |
| `src/components/FilaPanel.tsx` | Aba Fila: fila unificada de vídeos, rankings e montagens; agrupamento por status, progresso, tempo, filtros (`Todos`/`Vídeos`/`Rankings`/`Montagens`); `+ Vídeo por link` (URL ou busca viral), `+ Projeto` (ranking/montagem), `Processar fila`, enfileirar/remover, excluir, reprocessar e modal de clips |
| `src/components/ClipsPanel.tsx` | Lista e download dos clips prontos em `clips/` (`/api/clips`), exibido no modal da Fila |
| `src/components/DesignPanel.tsx` | Aba Visual: seletor "Aplicar em" (vídeos da fila, rankings, montagens ou nenhum), barra e modo de edição de **Marcas** (presets), galerias de estilos de legenda, fontes, cores do título, máscaras/overlays, filtros de vídeo, trilha do projeto marcado com marca (limitada ao snapshot) e preview 9:16 ao vivo com frame real (`/api/frame`), título e itens do projeto; sincroniza por polling com a aba ativa (~1 s no detalhe, ~2,5 s nas listas) e segue automaticamente projeto novo criado pela extensão |
| `src/components/MarcaPanel.tsx` | Barra compacta de marcas (`MarcaBar`: seletor, Nova marca, Editar preset, atualizar) e editor do preset (`MarcaEditor`: nome, pasta de clipes somente leitura, fonte, overlay padrão/alternativos, trilhas múltiplas, locução final, ativar/desativar e salvar/descartar) |
| `src/ranking/RankingGlobalConfigPanel.tsx` | Configuração global do projeto ranking/montagem (título geral, quantidade, ordem, transição, layout, trilha, SFX, legenda, narração); permanece no diretório, mas não é montado pelo `App.tsx` atual |
| `src/components/StatusBar.tsx` | Mensagem de status na base do app |
| `src/components/FolderPanel.tsx` | Pastas de destino do Drive (`/api/pastas`) |
| `public/` | Ícones, logo e fontes de preview (`fonts/`) |
| `README.md` (este) | Documentação do domínio |

Componentes `AddVideoPanel.tsx`, `VideoQueue.tsx`, `ConfigPanel.tsx`,
`PreviewPanel.tsx`, `ProgressPanel.tsx` e, em `src/ranking/`, `RankingTab.tsx`,
`RankingCreatePanel.tsx`, `RankingList.tsx`, `RankingItemCard.tsx`,
`RankingProgressPanel.tsx`, `RankingPrefiewPanel.tsx` e `RankingGlobalConfigPanel.tsx`
permanecem no diretório, mas não são montados pelo `App.tsx` atual.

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
   filtros `Nenhum`, `Suave`, `Preto e Branco` (somente vídeo). O preview usa o
   frame real do item de maior posição com link (ou do vídeo da fila) via
   `/api/frame?url=&t=` (fallback thumbnail do YouTube e depois `SampleStage`),
   mostra `titulo_geral`/título do vídeo, a lista de itens ordenada e o chip de
   música. Enquanto a aba Visual está ativa, `DesignPanel` faz polling leve
   (`GET /api/ranking/{id}` a cada ~1 s e listas a cada ~2,5 s, pausado com
   `document.hidden`) sem atropelar edições locais em voo; projeto novo criado
   pela extensão (ranking/montagem) é auto-selecionado.

   **Marcas (presets para novos projetos):** dentro da mesma aba Visual, abaixo
   de "Aplicar em", uma barra compacta (`MarcaBar`) seleciona a marca (carregada
   de `GET /api/marcas`, inclusive inativas; a seleção fica em localStorage),
   cria uma nova marca e abre/fecha o modo de edição do preset. O modo marca é
   separado do projeto em "Aplicar em": as galerias do projeto são substituídas
   pelo `MarcaEditor`, que só persiste ao clicar em `Salvar marca`/`Salvar
   alterações` (POST/PUT explícitos, sem autosave e sem `applyPatch` no projeto
   selecionado). Campos: nome (obrigatório), pasta de clipes somente leitura
   `clips/{pasta}/` (calculada pelo servidor), fonte entre as já aceitas no app,
   máscaras da marca (múltipla escolha, miniaturas de `/api/overlays` e campo
   `Enviar PNG` que faz POST em `/api/overlays`, atualiza a lista e já marca a
   nova máscara no rascunho) e overlay padrão (o select lista todas as máscaras
   da pasta, não só as permitidas; escolher uma aqui também a marca como
   permitida; o primeiro marcado vira padrão automaticamente e remover o padrão
   escolhe outro permitido), trilhas permitidas (seleção múltipla de arquivos `file` de
   `GET /api/music`, rótulos locais) e locução final (`Nenhuma` ou arquivo de
   `GET /api/sfx`, colocado manualmente na pasta `sfx/` do app; sem upload).
   Checkbox **Mostrar título no vídeo** (`mostrar_titulo`): desligado mantém o
   título do projeto como nome do arquivo salvo, sem desenhá-lo sobre o overlay;
   o preview do preset e o preview de projeto com marca oculta escondem o
   título nesse caso.
   `Desativar`/`Reativar` envia PUT do registro salvo (com confirmação ao
   desativar e aviso quando há rascunho não salvo) e nunca apaga arquivos ou
   clipes; a pasta é preservada. Erros de validação/referência (409/422) e de
   carregamento aparecem na barra/editor. Enquanto o modo marca está ativo, o
   preview 9:16 mostra o preset com a composição existente (fonte e overlay do
   rascunho sobre o `SampleStage`, chips e resumo de trilhas, locução e pasta),
   sem ler o projeto em "Aplicar em". Fora do modo marca, um projeto
   ranking/montagem que tenha `marca` (snapshot) ganha a seção "Trilha do
   projeto" com apenas `Sem música` + as trilhas do snapshot; a seção "Máscaras
   e overlays" também filtra pelas máscaras do snapshot e explica que editar o
   preset só vale para novos projetos. Projeto sem marca mantém o comportamento
   legado. A prévia do projeto marcado mostra o chip
   `Marca`. Novos projetos herdam o preset no backend ao serem criados com
   `marca_id` (a extensão usa um seletor local de marca); editar o preset nunca
   altera projetos já criados.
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
- Marcas: `GET /api/marcas` devolve um array direto de
  `{ id, nome, ativo, pasta, overlay, overlays, fonte, musicas, locucao_final }`
  (inclui inativas); `POST /api/marcas` e `PUT /api/marcas/{id}` recebem
  `{ nome, ativo, overlay, overlays, fonte, musicas, locucao_final }` e
  devolvem a mesma forma com `id`/`pasta` calculados pelo servidor. `overlay` é
  um id de `GET /api/overlays` (ou null), `overlays` são alternativos, `fonte` é
  um rótulo aceito no app, `musicas` são arquivos `file` de `GET /api/music`,
  `locucao_final` é um `file` de `GET /api/sfx` (ou null). Referência inválida
  responde 422 e nome/pasta duplicado responde 409; não há exclusão de marca
  (desativa-se via PUT). `POST /api/ranking` aceita `marca_id` opcional; quando
  o projeto criado tem `marca`, o snapshot é devolvido em `GET`/listas e
  `marca` ausente/null indica projeto legado. Com `marca`, `musicas` vazio
  significa só `Sem música` e `locucao_final` null significa não inserir voz
  final nem CTA genérico. A fonte do contrato é o schema Pydantic/OpenAPI do
  backend, sem segunda especificação versionada.
- As extensões Chrome (`montage_companion_live/`, `ranking_companion_live/`,
  `MoviePy-Ranking-Video/`) capturam cortes no YouTube; a configuração visual
  dos alvos fica no app (aba Visual). O seletor de marca da extensão é local
  (storage), sem rota própria de seleção.

## Verificações e limites

- `npm run build` (`tsc -b && vite build`) e `npm run lint` (ESLint).
- Sem testes de UI automatizados: a conferência visual das abas Fila e
  Visual, o preview 9:16, WebSocket e interações são manuais no navegador.
- `node_modules/`, `dist/` e `src/assets/hero.png`/`react.svg` são ignorados
  pelo Git. O app `Dockerfile` roda `npm run dev` na porta 5174.
- Não contém lógica de processamento nem segredos: apenas apresenta e chama a
  API; o backend acessa o serviço externo XTTS para as vozes XTTS da narração.
