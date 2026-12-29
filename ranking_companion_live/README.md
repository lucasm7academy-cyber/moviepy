# Ranking Companion — extensão Chrome

Extensão Manifest V3 (painel lateral) para montar vídeos de **ranking** do
[MoviePy Studio](../README.md) enquanto o usuário navega no YouTube: captura
título/link/tempo do vídeo ativo e mantém os projetos no
[backend](../backend/README.md).

## Arquivos

| Caminho | Responsabilidade |
| --- | --- |
| `manifest.json` | Manifest V3: permissões `storage`, `sidePanel`, `scripting`, `activeTab`, `tabs`; hosts `localhost`, `youtube.com`, `youtu.be` |
| `background/service-worker.js` | Abre o side panel ao clicar no ícone |
| `content/content.js` + `content.css` + `inline.js` | Detecta o vídeo do YouTube e o tempo do player na aba ativa para os atalhos Z/X/Enter |
| `sidepanel/sidepanel.html` / `sidepanel.css` / `sidepanel.js` | Interface principal: lista de rankings, configuração global, cards de itens, preview, fila |
| `sidepanel/preview.html` + `preview.js` | Preview 9:16 no iframe do painel |
| `fonts/` e `icons/` | Fontes do preview e ícones da extensão |

## Fluxo e contratos

- Endereço da API: `http://localhost:8090` (configurável no painel quando
  offline).
- Projetos usam as rotas `/api/ranking*` com o tipo default `ranking`
  (`POST /api/ranking`, `GET /api/ranking`, `GET/PATCH/DELETE /api/ranking/{rid}`).
- Itens: `POST /api/ranking/{rid}/items/{posicao}` salva link/trim/título/
  ajustes; `POST /api/ranking/{rid}/items` ou Enter no painel cria a próxima
  posição; `DELETE /api/ranking/{rid}/items/{posicao}` remove e renumera;
  `PATCH /api/ranking/{rid}/reorder` reordena.
- Duração do link: `POST /api/ranking/items/duracao`; frames de preview:
  `GET /api/frame?url=` e `GET /api/ranking/{rid}/frame?posicao=`.
- Renderização: `POST /api/ranking/{rid}/queue` e `POST /api/ranking/process`;
  status e eventos chegam pelas rotas de polling `/api/ranking`.
- Projetos nascem vazios e crescem conforme a curadoria; a última posição vazia
  é descartada ao gerar, mas posição vazia no **meio** de um ranking faz o render
  falhar (o card alerta ⚠️). O backend bloqueia edição (409) enquanto o projeto
  está em `na_fila`/`processando`/`enviando_drive`.
- A extensão também lista `/api/gpu`, `/api/music`, `/api/overlays`,
  `/api/pastas` para opções de configuração.

## Instalação e uso

1. Suba o app (`INICIAR_APP.bat` ou backend + frontend manualmente).
2. Em `chrome://extensions/`, ative **Modo do desenvolvedor** e use
   **Carregar sem compactação** na pasta `ranking_companion_live` deste
   repositório.
3. Abra o painel pelo ícone do quebra-cabeça → **MoviePy Companion**; o status
   deve mostrar **Online**.
4. Crie ou selecione um ranking, navegue no YouTube, use ⏱️ em Início/Fim para
   capturar o tempo, pressione Enter para nomear e salvar a posição atual (uma
   nova posição é criada no fim). Ajuste overlay, filtro, `video_y`, transição,
   tarja, trilha e legenda no painel.
5. Clique em **Gerar Vídeo do Ranking 🚀**. O link **Acessar Web App** abre
   `http://localhost:5174`.

## Dependências, consumidores e limites

- Depende do backend em `localhost:8090` e do Chrome com Side Panel; não importa
  código do frontend nem do backend.
- Consumidor: backend (`/api/ranking/*`), sem integração direta com o frontend.
- Sem build e sem testes automatizados; verificação é manual: carregar sem
  compactação, conferir Online, criar ranking, salvar item e enfileirar.
- A limpeza de áudio (Demucs: separar voz/sons) foi removida da extensão e do
  backend; a escolha de trilha e o modo ducking continuam no painel.
- Projetos ficam em memória no backend (reiniciar o servidor perde os rankings).
- A extensão atua somente em páginas do YouTube (hosts do manifest).
