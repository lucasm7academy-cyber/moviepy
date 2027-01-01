# MoviePy Ranking/Vídeo — extensão Chrome

Extensão Manifest V3 (painel lateral) para montar projetos de **ranking** e de
**vídeo/montagem** do [MoviePy Studio](../README.md) enquanto o usuário navega
no YouTube: captura título/link/tempo do vídeo ativo e mantém os projetos no
[backend](../backend/README.md). Os botões **Novo Ranking** (`tipo: "ranking"`)
e **Novo Vídeo** (`tipo: "montagem"`) criam o projeto na hora (sem formulário
intermediário): sempre `ordem: "decrescente"` no ranking, música aleatória
quando há música cadastrada e `trilha_modo: "100_musica"` (música nossa em 100%,
áudio original mudo); o projeto novo é
selecionado e o foco vai para o campo **Título Geral** com o texto
selecionado. A lista agrupa os dois tipos e a UI se adapta ao projeto
selecionado. O status da API (Online/Offline) aparece no hero, ao lado do
título. No cabeçalho, a linha **Marca · novos** escolhe a marca aplicada aos
**novos** projetos (nunca altera o projeto ativo).

## Arquivos

| Caminho | Responsabilidade |
| --- | --- |
| `manifest.json` | Manifest V3: permissões `storage`, `sidePanel`, `scripting`, `activeTab`, `tabs`; hosts `localhost`, `youtube.com`, `youtu.be` |
| `background/service-worker.js` | Abre o side panel ao clicar no ícone; salva cortes Z/X/Enter e executa as ações do HUD (criar ranking/vídeo, cor, esquema, música, overlay, marca dos novos projetos, itens, título, fila) direto no backend |
| `content/content.js` + `content.css` + `inline.js` | Desenha o HUD de cards na página do YouTube e a caixinha central de título; atalhos N/V/T/C/E/M/I/G/Z/X/\/A/O/B/Ç; `\` captura o vídeo inteiro (0.0 → duração) e abre o título; Ç abre/fecha o painel embutido e o preview flutuante à esquerda (`#__mp_rank_preview`) |
| `sidepanel/sidepanel.html` / `sidepanel.css` / `sidepanel.js` / `mode-init.js` | Painel enxuto: cabeçalho com status e seletor **Marca · novos**, Projeto (select + Novo Ranking/Novo Vídeo), Título (autosave), Música, Layout/Cor/Esquema, Itens, editor do item (Título do item + Recorte + Altura do vídeo) e preview 9:16; com `?preview=1` (classe `mpp-preview-only`) mostra só o preview, sem controles, para o iframe flutuante da página (`mode-init.js` aplica a classe antes do CSS, sem script inline bloqueado pela CSP) |
| `sidepanel/preview.html` + `preview.js` | Preview 9:16 legado em página isolada (sem uso no fluxo atual; o preview flutuante usa `sidepanel.html?preview=1`) |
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
- **Marca dos novos projetos:** `GET /api/marcas` devolve um array direto de
  `{id, nome, ativo, pasta, overlay, overlays, fonte, musicas, locucao_final}`
  (inclui inativas). A escolha fica em `chrome.storage.local.selectedMarcaId`
  (`""` = Sem marca/legado), é feita no seletor **Marca · novos** do cabeçalho
  ou no card **Marca** do HUD / atalho **B** (cicla Sem marca → marcas ativas →
  Sem marca, sem alterar o projeto atual) e não muda o projeto selecionado.
  **N**/**V**, os botões Novo Ranking/Novo Vídeo e as auto-criações (Enter e
  + Item no HUD, `criarProjeto`/`criarProjetoImediato`) enviam `marca_id`
  somente quando há marca ativa selecionada; sem seleção mantêm o comportamento
  legado. Seleção inativa/inexistente aparece marcada (`(inativa)` /
  `(indisponível)`) e bloqueia a criação com aviso pedindo reseleção — nunca cai
  em Sem marca em silêncio. O backend aplica o preset (overlay/fonte) e
  devolve o snapshot `marca` no projeto; a marca futura selecionada nunca é
  usada para inferir configuração de um projeto já criado.
- **Snapshot da marca no projeto:** quando o projeto tem `marca`, **M**/**O**
  (sorteio), o seletor de música do HUD, o select de Música do painel, o preset
  aleatório e o fallback de música usam somente `projeto.marca.musicas` (lista
  vazia = só **Sem música**); **A** e o select de Overlay do painel alternam
  somente entre **Nenhum** e `projeto.marca.overlays`. Sem `marca` (projeto
  legado) valem a pasta `music/` inteira e todos os `/api/overlays`.
- Atalhos do painel (também com Alt): **N** cria novo ranking, **V** cria novo
  vídeo (ambos focam o Título Geral), **T** rola até o Título Geral, **C** cicla
  as 7 cores (PATCH `cor_titulo`), **G** gera o vídeo e volta ao topo com foco
  em **Novo Ranking**, sem criar projeto; **Z/X/\/E/M/I/B** também são
  encaminhados. Com foco no painel e aba do YouTube ativa, os atalhos são
  encaminhados para a página (ver abaixo). A tecla **B** não conflita com
  atalhos oficiais do YouTube nem com os do repo; Ctrl/Alt/Meta/repeat são
  ignorados e o foco em campos/modais é preservado.
- HUD na página do YouTube (`content/content.js` + `content.css`): pilha de
  cards fixos na borda direita, no estilo do botão **MP** (`#__mp_rank_hud`),
  recriada sozinha a cada 3 s se o YouTube limpar o body. De cima para baixo:
  cards dos itens do projeto (`#posicao título`, clicar abre o painel embutido
  no editor do item), **+ Item**, **Novo Ranking**, **Novo Vídeo**, **Marca**
  (marca dos NOVOS projetos; clique ou **B** cicla, badge B, fica acionável
  com o painel fechado), **Música**
  (mostra as primeiras palavras da trilha + modo `100%`/`baixa`/`sem`,
  badges M/O), **Gerar Vídeo**, uma linha curta
  `Z início · X fim · \ vídeo inteiro · Enter título · A overlay · O modo · B marca · Ç painel` e **MP**
  (abre/fecha o painel embutido, atalho **Ç**). Junto com o painel embutido
  (lateral direita), **Ç** abre do outro lado da tela — à esquerda, fixo,
  `pointer-events:none` — um iframe só de preview 9:16
  (`#__mp_rank_preview`, `sidepanel.html?preview=1`); fechar o painel no
  **Ç** remove o preview junto. O preview flutuante acompanha **Z**/**X** e
**\\** na hora: mostra o frame do ponto capturado (ou o início no vídeo
inteiro), mesmo antes do Enter salvar o item.
Com marca cujo snapshot tem `mostrar_titulo: false`, o título do projeto não
aparece no preview (nem no vídeo renderizado), mas continua sendo usado como
nome do arquivo salvo.
O iframe do painel embutido usa
  `sidepanel.html?embed=1` (classe `mpp-embed`), que esconde o bloco de
  preview dentro do painel — o preview fica só no flutuante; o side panel
  standalone (ícone da extensão) continua mostrando o preview.
  Cada card mostra a tecla correspondente; **Esquema**, **Cor** e **Overlay**
  saíram dos cards fixos (ficam nos atalhos E/C/A e no painel). Tudo salva direto no backend
  pelo service worker (`HUD_STATE` com `musicas` e `marcaNova`,
  `HUD_CREATE_PROJECT`, `HUD_MUSIC_LIST`, `HUD_SET_MUSIC`,
  `HUD_CYCLE_SCHEME`, `HUD_CYCLE_OVERLAY`, `HUD_CYCLE_MUSIC_MODE`,
  `HUD_CYCLE_MARCA`, `HUD_ADD_ITEM`, `HUD_SET_TITLE`, `HUD_QUEUE`,
  `SHORTCUT_CYCLE_COLOR`); o painel é
  sincronizado por `COMPANION_*` (`PROJECT_CHANGED`, `FIELD_CHANGED`,
  `ITEM_ADDED`, `COLOR_CHANGED`, `QUEUED`) e o HUD por
  `tabs.sendMessage({type:"HUD_REFRESH"})` (também em
  `chrome.storage.onChanged` de `lastRankingId` e `selectedMarcaId`) e
  polling de 5 s.
- Fluxo sequencial na página: **N**/**V** (ou clicar nos cards **Novo
  Ranking**/**Novo Vídeo**) abrem a caixinha central de título — digite e
  **Enter** (vazio: `RANKING` no ranking; no vídeo fica sem título/opcional; **Esc** cancela) — e o projeto já
  fica pronto para cortar (foco volta para o player; sem modal no caminho). A
  música é opcional pelo card **Música** / tecla **M**, que abre o seletor
  central: lista de `/api/music` com **Sem música**, navegação ↑/↓ + **Enter**
  ou clique, **Esc**/**Pular**; salva `trilha_fundo` e fixa
  `trilha_modo: "100_musica"`. Depois disso é só cortar:
  **Z** início, **X** fim, **Enter** título do item (o SW cria/atualiza a
  posição e limpa o pending) e repetir para o próximo corte. **\\** (barra
  invertida, tecla ao lado do Z no ABNT2) captura o **vídeo inteiro** de uma vez
  (0.0 → duração do player) e já abre a caixinha de título — equivale a Z no
  início + X no fim sem precisar marcar os dois; envia `SHORTCUT_FULL_VIDEO` e
  o backend sanitiza o fim contra a duração real do link. **G** (**Gerar
  Vídeo**) enfileira o projeto (`POST /api/ranking/{rid}/queue`) e libera o
  próximo N/V. **T** renomeia o título do projeto ativo (`PATCH titulo_geral`),
  **C** cicla a cor, **E** o esquema, **M** abre o seletor de música, **A**
  cicla o overlay/máscara (Nenhum → Overlay 1 → ... → Nenhum; PATCH
  `overlay`, string vazia = nenhum; `HUD_CYCLE_OVERLAY`), **O**
  alterna o modo da música em ciclo (**100%** música nossa sem áudio original,
  padrão → **baixa** `50_50` → **sem música** → **100%** com uma trilha sorteada; envia
  `HUD_CYCLE_MUSIC_MODE` e atualiza o card/preview), **B** cicla a marca dos
  NOVOS projetos (`HUD_CYCLE_MARCA`; o card **Marca** reflete a escolha), **I**
  adiciona um item e **Ç** abre/fecha o painel embutido (MP) e o preview
  flutuante do lado esquerdo sem interferir nos atalhos do YouTube. O iframe `?preview=1` é só
  leitura: não responde `PANEL_PING`, não salva nada e atualiza o preview a
  cada mensagem `COMPANION_*` e por polling de 600 ms do projeto ativo. O seletor de música bloqueia atalhos da página enquanto
  aberto. Com o foco dentro do painel
  embutido ou do side panel standalone, **N**, **V**, **T**, **C**, **E**, **M**,
  **I**, **G**, **Z** e **X** são encaminhados para a aba do YouTube (iframe:
  `window.postMessage` `MOVIEPY_EMBED`/`PAGE_KEY`; standalone:
  `SIDEPANEL_PAGE_KEY` → `PAGE_KEY_FROM_PANEL` pelo service worker, que só
  confirma se o content script respondeu; **O**, **A**, **B** e **Ç** também são
  encaminhados) e o content script executa o mesmo fluxo da página (caixa
  central de título para N/V/T, modo da música, marca e abrir/fechar painel).
  Sem aba do YouTube, o
  painel standalone cai no comportamento local de N/V/T/C/G/B. O `Título Geral`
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
  painel mostra o cabeçalho com o seletor **Marca · novos** (marca dos novos
  projetos, `selectedMarcaId`), Projeto, Título, Música, a grade 2x2 **Layout /
  Cor / Esquema / Overlay** (select do overlay/máscara via `/api/overlays`,
  `PATCH overlay`, "Nenhum" = `""`; com snapshot `marca`, só
  `marca.overlays`), os sliders compactos de **Altura do
  título** (`title_y` 50–700) e **Altura da lista**
  (`itens_y` 200–1500, só em ranking), Itens, editor (Título do item +
  Recorte + **Altura do vídeo**: slider `video_y` de -800 a 800, default 150,
  logo abaixo de **Início da aba**/**Fim da aba** — muda o enquadramento no
  preview do painel e no flutuante ao vivo e salva no item via `POST
  /api/ranking/{rid}/items/{posicao}` com debounce de 250 ms) e **Gerar
  Vídeo**; o preview 9:16 continua. A
  trilha usa `trilha_modo: "100_musica"` por padrão (música nossa em 100%,
  original mudo); `O` alterna no HUD e `50_50`/`ducking` continuam no
  backend/aba Visual.
- Itens: `POST /api/ranking/{rid}/items/{posicao}` salva link/trim/título/
  ajustes; `POST /api/ranking/{rid}/items` ou Enter no painel cria a próxima
  posição; `DELETE /api/ranking/{rid}/items/{posicao}` remove e renumera;
  `PATCH /api/ranking/{rid}/reorder` reordena. **Enter no YouTube**: o painel
  grava `chrome.storage.local.panelEditing = {rid, pos}` ao clicar num card ou
  em `+ Nova posição`; o SW atualiza essa posição em vez de criar outra e
  limpa `panelEditing`. Sem `panelEditing`, o SW reaproveita a última posição
  se estiver vazia (sem link/título) ou cria uma nova. O pending de Z/X/`\`
  guarda `rid`/`videoId` e é zerado ao trocar de projeto ou vídeo. Quando o
  painel está no modo sequencial (`planejandoNovo`), Z/X/`\` só espelham o
  tempo no preview e não gravam sobre o item anterior.
- Duração do link: `POST /api/ranking/items/duracao`; frames de preview:
  `GET /api/frame?url=` e `GET /api/ranking/{rid}/frame?posicao=`.
- Renderização: `POST /api/ranking/{rid}/queue` e `POST /api/ranking/process`;
  status e eventos chegam pelas rotas de polling `/api/ranking`.
- Projetos nascem vazios e crescem conforme a curadoria; a última posição vazia
  é descartada ao gerar, mas posição vazia no **meio** de um ranking faz o render
  falhar (o card alerta ⚠️). O backend bloqueia edição (409) enquanto o projeto
  está em `na_fila`/`processando`/`enviando_drive`.
- A extensão também lista `/api/gpu`, `/api/music`, `/api/overlays` e
  `/api/marcas` para opções de configuração (o schema/contrato é o OpenAPI do
  backend; a extensão não mantém segunda especificação).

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
  backend; a escolha de trilha continua no painel (padr?o `100_musica`).
- Projetos ficam em memória no backend (reiniciar o servidor perde os rankings).
- A extensão atua somente em páginas do YouTube (hosts do manifest).
