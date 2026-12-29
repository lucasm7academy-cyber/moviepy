# Montage Companion — extensão Chrome

Extensão Manifest V3 (painel lateral) irmã da
[Ranking Companion](../ranking_companion_live/README.md): captura cortes do
YouTube e monta vídeos de **melhores momentos** no
[MoviePy Studio](../README.md), sem ranking nem limite fixo de cortes.

## Arquivos

| Caminho | Responsabilidade |
| --- | --- |
| `manifest.json` | Manifest V3 (`MoviePy Montage Companion (Live)`): permissões `storage`, `sidePanel`, `scripting`, `activeTab`, `tabs`; hosts `localhost`, `youtube.com`, `youtu.be` |
| `background/service-worker.js` | Abre o side panel ao clicar no ícone |
| `content/content.js` + `content.css` + `inline.js` | Detecta vídeo, título e tempo do player na aba do YouTube para os atalhos Z/X/Enter |
| `sidepanel/sidepanel.html` / `sidepanel.css` / `sidepanel.js` | Lista de montagens, configuração global, cards de cortes, preview e fila |
| `sidepanel/preview.html` + `preview.js` | Preview 9:16 no iframe do painel |
| `fonts/` e `icons/` | Fontes do preview e ícones |

## Diferenças em relação ao Ranking Companion

- Escopo das rotas: marca os projetos com `tipo: "montagem"` e lista com
  `GET /api/ranking?tipo=montagem`; o backend separa os tipos e cria o projeto
  sem itens.
- Cortes ilimitados: cada Enter/POST `/api/ranking/{rid}/items` cria mais um
  corte vazio no fim; `DELETE /api/ranking/{rid}/items/{posicao}` remove e
  renumera.
- Ordem: o backend ignora `ordem` (crescente/decrescente) para montagem e segue
  a ordem da lista.
- Sem lista lateral por corte: em montagem `_render_lista_png` retorna `None`;
  `titulo_item` serve para organizar a curadoria e para narração, não é
  desenhado no vídeo. O título geral no topo continua sendo renderizado.
- Cortes vazios no meio são ignorados pelo backend na montagem; vazios no fim
  são descartados.

## Fluxo e contratos

- Endereço da API: `http://localhost:8090` (configurável no painel).
- Projetos e itens usam `/api/ranking*`: `POST /api/ranking` com
  `tipo: "montagem"`, `GET/PATCH/DELETE /api/ranking/{rid}`, `POST
  /api/ranking/{rid}/items/{posicao}`, `POST /api/ranking/items/duracao`,
  `POST /api/ranking/{rid}/queue`, `POST /api/ranking/process`.
- Preview e opções: `/api/frame?url=`, `/api/ranking/{rid}/frame?posicao=`,
  `/api/gpu`, `/api/music`, `/api/overlays`, `/api/pastas`.
- O backend recusa edição (409) enquanto o projeto está em `na_fila`,
  `processando` ou `enviando_drive`.
- O pipeline de render é o mesmo de ranking (`ranking_processor.py`): título
  geral, overlay, filtro, `layout_modo`, tarja, narração, transições com SFX,
  trilha com ducking, legenda automática e CTA final. A limpeza de áudio
  (Demucs) foi removida do projeto; a trilha e o ducking continuam.

## Instalação e uso

1. Suba o app (`INICIAR_APP.bat` ou backend + frontend manualmente).
2. Em `chrome://extensions/`, ative **Modo do desenvolvedor**, clique em
   **Carregar sem compactação** e selecione a pasta `montage_companion_live`
   deste repositório (pode conviver com a extensão de ranking; cada uma tem ID e
   armazenamento próprios).
3. Abra o painel lateral pelo ícone 🧩 → **MoviePy Montage Companion**; confira
   **Online**.
4. Clique em **"+ Nova"**, dê o título geral e crie a montagem (nasce vazia).
   No YouTube, pressione Enter para nomear o corte atual; use ⏱️ para marcar
   início/fim e o botão **"+ Novo corte"** se preferir montar pelo painel.
5. Ajuste configurações globais/por corte e clique em **Gerar Vídeo da
   Montagem 🚀**. O link **Acessar Web App** abre `http://localhost:5174`.

## Dependências, consumidores e limites

- Depende do backend em `localhost:8090` e do Chrome com Side Panel; não importa
  código do frontend nem do backend.
- Sem build e sem testes automatizados; verificação manual no Chrome contra o
  backend, incluindo o render de um projeto com `tipo: "montagem"`.
- Projetos ficam em memória no backend; atua somente em páginas do YouTube.
