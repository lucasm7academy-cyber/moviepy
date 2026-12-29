# MoviePy Ranking/Vídeo — extensão Chrome

Extensão Manifest V3 (painel lateral) para montar projetos de **ranking** e de
**vídeo/montagem** do [MoviePy Studio](../README.md) enquanto o usuário navega
no YouTube: captura título/link/tempo do vídeo ativo e mantém os projetos no
[backend](../backend/README.md). Os botões **Novo Ranking** (`tipo: "ranking"`)
e **Novo Vídeo** (`tipo: "montagem"`) criam o projeto na hora (sem formulário
intermediário): sempre `ordem: "decrescente"` no ranking, música aleatória
quando há música cadastrada e `trilha_modo: "50_50"`; o projeto novo é
selecionado e o foco vai para o campo **Título Geral** com o texto
selecionado. A lista agrupa os dois tipos e a UI se adapta ao projeto
selecionado. O status da API (Online/Offline) aparece no hero, ao lado do
título.

## Arquivos

| Caminho | Responsabilidade |
| --- | --- |
| `manifest.json` | Manifest V3: permissões `storage`, `sidePanel`, `scripting`, `activeTab`, `tabs`; hosts `localhost`, `youtube.com`, `youtu.be` |
| `background/service-worker.js` | Abre o side panel ao clicar no ícone; salva cortes Z/X/Enter e executa as ações do HUD (criar ranking/vídeo, cor, esquema, música, itens, título, fila) direto no backend |
| `content/content.js` + `content.css` + `inline.js` | Desenha o HUD de cards na página do YouTube e a caixinha central de título; atalhos N/V/T/C/E/M/I/G/Z/X |
| `sidepanel/sidepanel.html` / `sidepanel.css` / `sidepanel.js` | Painel enxuto: Projeto (select + Novo Ranking/Novo Vídeo), Título (autosave), Música, Layout/Cor/Esquema, Itens, editor do item (Título do item + Recorte) e preview 9:16 |
| `sidepanel/preview.html` + `preview.js` | Preview 9:16 no iframe do painel |
| `fonts/` e `icons/` | Fontes do preview e ícones da extensão |

## Fluxo e contratos

- Endereço da API: `http://localhost:8090` (configurável no painel quando
  offline).
- Projetos usam as rotas `/api/ranking*` compartilhadas pelos dois tipos
  (`POST /api/ranking` com `tipo: "ranking" | "montagem"`; lista por
  `GET /api/ranking?tipo=ranking` e `GET /api/ranking?tipo=montagem`;
  `GET/PATCH/DELETE /api/ranking/{rid}` servem os dois). No painel, o tipo da
  criação fica em `chrome.storage.local.lastCompanionType` e a lista agrupa
  Rankings e Vídeos em `<optgroup>`. Não há campo de Ordem na UI: todo projeto
  novo nasce `decrescente`. Para `tipo === "montagem"` o painel esconde
  Esquema e a lista lateral do preview.
- Atalhos do painel (também com Alt): **N** cria novo ranking, **V** cria novo
  vídeo (ambos focam o Título Geral), **T** rola até o Título Geral, **C** cicla
  as 7 cores (PATCH `cor_titulo`), **G** gera o vídeo e volta ao topo com foco
  em **Novo Ranking**, sem criar projeto; **Z/X/E/M/I** também são
  encaminhados. Com foco no painel e aba do YouTube ativa, os atalhos são
  encaminhados para a página (ver abaixo).
- HUD na página do YouTube (`content/content.js` + `content.css`): pilha de
  cards fixos na borda direita, no estilo do botão **MP** (`#__mp_rank_hud`),
  recriada sozinha a cada 3 s se o YouTube limpar o body. De cima para baixo:
  cards dos itens do projeto (`#posicao título`, clicar abre o painel embutido
  no editor do item), **+ Item**, **Novo Ranking**, **Novo Vídeo**, **Música**
  (mostra as primeiras palavras da trilha), **Gerar Vídeo**, uma linha curta
  `Z início · X fim · Enter título` e **MP** (abre/fecha o painel embutido).
  Cada card mostra a tecla correspondente; **Esquema** e **Cor** saíram dos
  cards fixos (ficam nos atalhos E/C e no painel). Tudo salva direto no backend
  pelo service worker (`HUD_STATE` com `musicas`, `HUD_CREATE_PROJECT`,
  `HUD_MUSIC_LIST`, `HUD_SET_MUSIC`, `HUD_CYCLE_SCHEME`, `HUD_ADD_ITEM`,
  `HUD_SET_TITLE`, `HUD_QUEUE`, `SHORTCUT_CYCLE_COLOR`); o painel é
  sincronizado por `COMPANION_*` (`PROJECT_CHANGED`, `FIELD_CHANGED`,
  `ITEM_ADDED`, `COLOR_CHANGED`, `QUEUED`) e o HUD por
  `tabs.sendMessage({type:"HUD_REFRESH"})` (também em
  `chrome.storage.onChanged` de `lastRankingId`) e polling de 5 s.
- Fluxo sequencial na página: **N**/**V** (ou clicar nos cards **Novo
  Ranking**/**Novo Vídeo**) abrem a caixinha central de título — digite e
  **Enter** (vazio usa `RANKING`/`VÍDEO`; **Esc** cancela) — e o projeto já
  fica pronto para cortar (foco volta para o player; sem modal no caminho). A
  música é opcional pelo card **Música** / tecla **M**, que abre o seletor
  central: lista de `/api/music` com **Sem música**, navegação ↑/↓ + **Enter**
  ou clique, **Esc**/**Pular**; salva `trilha_fundo` e fixa
  `trilha_modo: "50_50"`. Depois disso é só cortar:
  **Z** início, **X** fim, **Enter** título do item (o SW cria/atualiza a
  posição e limpa o pending) e repetir para o próximo corte; **G** (**Gerar
  Vídeo**) enfileira o projeto (`POST /api/ranking/{rid}/queue`) e libera o
  próximo N/V. **T** renomeia o título do projeto ativo (`PATCH titulo_geral`),
  **C** cicla a cor, **E** o esquema, **M** abre o seletor de música, **I**
  adiciona um item. O seletor de música bloqueia atalhos da página enquanto
  aberto. Com o foco dentro do painel
  embutido ou do side panel standalone, **N**, **V**, **T**, **C**, **E**, **M**,
  **I**, **G**, **Z** e **X** são encaminhados para a aba do YouTube (iframe:
  `window.postMessage` `MOVIEPY_EMBED`/`PAGE_KEY`; standalone:
  `SIDEPANEL_PAGE_KEY` → `PAGE_KEY_FROM_PANEL` pelo service worker, que só
  confirma se o content script respondeu) e o content script executa o mesmo
  fluxo da página (caixa central de título para N/V/T). Sem aba do YouTube, o
  painel standalone cai no comportamento local de N/V/T/C/G. O `Título Geral`
  do painel salva sozinho ~500 ms após digitar (debounce), sem precisar sair do
  campo. O HUD desloca 400 px para a esquerda quando o painel embutido está
  aberto.
- Mensagens do content script para o painel embutido (em
  `sidepanel/sidepanel.js`): `window.postMessage({source:"MOVIEPY_PARENT",
  type:"MP_EDIT_ITEM", posicao})` e `MP_FOCUS_TITLE`; o painel guarda a ação
  pendente até os dados carregarem (`editarItemDoHud`/
  `executarPendingParentAction`).
- Painel enxuto: o antigo modo dinâmico, overlay/alturas/transições/narração/
  tarja, modal de frame e a Pasta de Destino (Google Drive) saíram da UI. O
  painel mostra Projeto, Título, Música, Layout/Cor/Esquema, Itens, editor
  (Título do item + Recorte) e **Gerar Vídeo**; o preview 9:16 continua. A
  trilha usa `trilha_modo: "50_50"` por padrão; `100_musica` permanece no
  backend/aba Visual.
- Itens: `POST /api/ranking/{rid}/items/{posicao}` salva link/trim/título/
  ajustes; `POST /api/ranking/{rid}/items` ou Enter no painel cria a próxima
  posição; `DELETE /api/ranking/{rid}/items/{posicao}` remove e renumera;
  `PATCH /api/ranking/{rid}/reorder` reordena. **Enter no YouTube**: o painel
  grava `chrome.storage.local.panelEditing = {rid, pos}` ao clicar num card ou
  em `+ Nova posição`; o SW atualiza essa posição em vez de criar outra e
  limpa `panelEditing`. Sem `panelEditing`, o SW reaproveita a última posição
  se estiver vazia (sem link/título) ou cria uma nova. O pending de Z/X guarda
  `rid`/`videoId` e é zerado ao trocar de projeto ou vídeo. Quando o painel
  está no modo sequencial (`planejandoNovo`), Z/X só espelham o tempo no
  preview e não gravam sobre o item anterior.
- Duração do link: `POST /api/ranking/items/duracao`; frames de preview:
  `GET /api/frame?url=` e `GET /api/ranking/{rid}/frame?posicao=`.
- Renderização: `POST /api/ranking/{rid}/queue` e `POST /api/ranking/process`;
  status e eventos chegam pelas rotas de polling `/api/ranking`.
- Projetos nascem vazios e crescem conforme a curadoria; a última posição vazia
  é descartada ao gerar, mas posição vazia no **meio** de um ranking faz o render
  falhar (o card alerta ⚠️). O backend bloqueia edição (409) enquanto o projeto
  está em `na_fila`/`processando`/`enviando_drive`.
- A extensão também lista `/api/gpu`, `/api/music` e `/api/overlays` para
  opções de configuração.

## Instalação e uso

1. Suba o app (`INICIAR_APP.bat` ou backend + frontend manualmente).
2. Em `chrome://extensions/`, ative **Modo do desenvolvedor** e use
   **Carregar sem compactação** na pasta `MoviePy-Ranking-Video` deste
   repositório.
3. Abra o painel pelo ícone do quebra-cabeça → **MoviePy Ranking/Vídeo**; o
   status deve mostrar **Online**.
4. No YouTube use **N** (novo ranking) ou **V** (novo vídeo) — ou os cards do
   HUD — digite o título, escolha a música e faça os cortes: **Z** início,
   **X** fim, **Enter** título do item. No painel também dá para ajustar
   Título/Música/Layout/Cor/Esquema, editar cada posição (Título do item +
   Recorte) e usar **Início da aba**/**Fim da aba**.
5. Clique em **Gerar Vídeo** (ou tecle **G** / use o card no HUD): o projeto vai
   para a fila e o backend renderiza um por vez; depois **N**/**V** para o
   próximo.

## Dependências, consumidores e limites

- Depende do backend em `localhost:8090` e do Chrome com Side Panel; não importa
  código do frontend nem do backend.
- Consumidor: backend (`/api/ranking/*`), sem integração direta com o frontend.
- Sem build e sem testes automatizados; verificação é manual: carregar sem
  compactação, conferir Online, criar ranking, salvar item e enfileirar.
- A limpeza de áudio (Demucs: separar voz/sons) foi removida da extensão e do
  backend; a escolha de trilha continua no painel (modo `50_50`).
- Projetos ficam em memória no backend (reiniciar o servidor perde os rankings).
- A extensão atua somente em páginas do YouTube (hosts do manifest).
