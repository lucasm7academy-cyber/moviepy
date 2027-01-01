# Backend — API, filas e pipelines

Servidor FastAPI (`backend/main.py`, porta **8090**) que concentra o estado em
memória, as rotas HTTP/WebSocket e os pipelines de renderização. Chamado pelo
[frontend](../frontend/README.md), pelas extensões
[Montage](../montage_companion_live/README.md) e
[Ranking](../ranking_companion_live/README.md); também serve o build do
frontend em `frontend/dist` (app desktop em `http://localhost:8090/`). A
narração pode usar o serviço externo de voz XTTS (porta 8095) via
`narration.py`.

## Arquivos

| Arquivo | Responsabilidade |
| --- | --- |
| `main.py` | App FastAPI, modelos Pydantic, rotas `/api/*`, WebSocket `/ws/progress`, workers contínuos de vídeos e rankings, upload/limpeza pós-render e SPA de `frontend/dist` |
| `config.py` | Constantes e caminhos (`ROOT`, `assets/`, `clips/`, `downloads/`, `frames/`, `music/`, `sfx/`, `usados`), fontes, cores, filtros, parâmetros de narração/legenda/hook/ranking, `DRIVE_UPLOAD_ENABLED`, `YT_PLAYER_CLIENTS` (`visionos`/`android_vr`/`tv_samsung`) |
| `video_processor.py` | Pipeline de vídeo avulso: download yt-dlp, detecção de encoder GPU/CPU, título, tarja, overlay, hook, intro viral, narração, legenda, trilha, CTA |
| `ranking_processor.py` | Pipeline de ranking/montagem: download do trecho, composição do item, lista lateral, título geral, transições, concatenação, hook/outro/trilha/legenda |
| `subtitles.py` | Transcrição faster-whisper e geração/queima de legendas ASS (estilos TikTok) |
| `narration.py` | TTS: Piper local e cliente HTTP do XTTS (`http://localhost:8095`) |
| `drive_uploader.py` | OAuth e upload resumable para o Google Drive (`drive.file`), desligável por `config.DRIVE_UPLOAD_ENABLED` |
| `pastas.py` | Pastas de destino do Drive persistidas em `backend/pastas.json` |
| `marcas.py` | Presets de marca (overlay/fonte/trilhas/locução), modelos Pydantic do contrato `/api/marcas`, catálogo local em `backend/marcas.json` (ignorado pelo Git) e destino seguro dos clips em `clips/<pasta>/` |
| `viral_fetcher.py` | Busca de Shorts do YouTube e blacklist `usados.txt` |
| `download_musicas.py` | Baixa as 14 trilhas instrumentais royalty-free do Mixkit (Mixkit Stock Music Free License) para `music/`: 4 Gameplay e 10 Infantil |
| `assets/preset_audios/` | Áudios pré-gerados e `mapa_audios.json` reutilizados por `narration.py` |
| `test_*.py` | Verificações independentes (sem pytest) dos fluxos do backend |
| `Dockerfile` | Imagem do backend (bloco completo do compose está comentado) |

## Estado e entrypoint

- `backend/main.py` roda `uvicorn` em `0.0.0.0:8090`; no startup inicia
  `_background_queue_worker` (vídeos) e `_background_ranking_worker` (rankings).
- `lista_videos` e `lista_rankings` são persistidas em `backend/estado.json`
  (gravação automática atômica a cada ~1,5s e no shutdown; carregadas no boot,
  com status presos de execução normalizados para `editando`). `pastas.json`,
  `marcas.json` (catálogo de presets de marca, separado das filas) e
  `usados.txt` também persistem em disco; `marcas.json` é gravado de forma
  atômica e ignorado pelo Git.
- Diretórios de trabalho: `clips/` (saída final), `downloads/` (brutos) e
  `frames/` (preview) são criados no boot;
  `ranking_tmp/` (temporários de ranking) é criado sob demanda pelo pipeline e
  removido ao fim do render.
- `config._root()` resolve a raiz do projeto um nível acima de `backend/`
  (ou `/app` no Docker). `COOKIES_FILE` fica em `<raiz>/cookies.txt`.
- Com `frontend/dist` buildado, `main.py` serve o app em `/` e faz fallback SPA
  para rotas fora de `/api` e `/ws`; o prefixo `voz` fica reservado e responde
  404. Não existe proxy HTTP `/voz`: o XTTS é acessado direto por
  `narration.py`/`/api/narration-voices`.

## Rotas HTTP

Todas em `backend/main.py`.

**Vídeos e processamento**

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/api/gpu` | Encoder/GPU ativo |
| GET | `/api/options` | Opções de fonte, filtro, sliders e hook para a UI |
| GET | `/api/videos` | Lista `lista_videos` |
| POST | `/api/videos` | Adiciona URL manual (`AddVideoRequest`) |
| PATCH | `/api/videos/{idx}` | Edita campos de `UpdateVideoRequest` |
| DELETE | `/api/videos/{idx}` | Remove item da lista |
| POST/DELETE | `/api/videos/{idx}/queue` | Enfileira/desenfileira individual |
| POST | `/api/process` | Enfileira todos com status `editando` |
| POST | `/api/processing/reset` | Cancela/religa o worker e reabre travados em `processando` |
| POST | `/api/videos/{idx}/retry-upload` | Reenvia clip local ao Drive |
| DELETE | `/api/videos/{idx}/local` | Apaga o arquivo local do clip |
| POST | `/api/search` | Busca Shorts por tema (`SearchRequest`) e adiciona à lista |
| GET | `/api/clips` · `/api/clips/{filename:path}` | Lista/serve exclusivamente `.mp4` em `clips/` (raiz e subpastas, ex.: `clips/<pasta>/`); URLs preservam links legados e bloqueiam traversal/links para fora de `clips/` e outros arquivos |
| GET | `/api/frame?url=&t=` | Frame real cacheado em `frames/{vid}_t{t}.jpg`; se o stream falhar, thumbnail pública (inclui `oar2` vertical de Shorts) em `frames/{vid}_thumb.jpg` |
| GET | `/api/sfx` · `/api/music` | Catálogos de `sfx/` e `music/` |
| GET | `/api/narration-voices` | Piper + vozes XTTS (se online) |

**Overlays, pastas e Drive**

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/api/overlays` · `/api/overlay/{key}` | Lista/serve `assets/overlays/overlay<N>.png` |
| POST | `/api/overlays` | Upload PNG (≤ 10 MB), salva como próximo `overlayN.png` |
| DELETE | `/api/overlays/{key}` | Remove overlay e realoca itens que o usavam |
| GET | `/api/drive/status` | Presença de credenciais/token |
| GET/POST | `/api/pastas` · DELETE `/api/pastas/{id}` · PUT `/api/pastas/selecionada` | Gerencia pastas de destino (`backend/pastas.json` via `pastas.py`) |

Antes de compor, `preparar_overlay_render` (em `video_processor.py`) normaliza o
PNG do overlay para 1080×1920 com Lanczos (cache único em temporários por
caminho/mtime/tamanho). Os filtros ffmpeg desenham o overlay em `0:0` sem
escalar, então um overlay fora de 1080×1920 (ex.: `overlay1`/`overlay2` em
941×1672) cobria só um canto do quadro; agora a máscara preenche o quadro todo
igual ao preview da extensão (que usa `object-fit: cover`).

**Marcas (preset local de visual/trilhas/locução)**

O contrato é o schema Pydantic/OpenAPI gerado por `main.py` (`MarcaEntrada` e
`MarcaSaida` em `marcas.py`), sem especificação versionada paralela. Shape de
resposta (e do snapshot no projeto): `{id, nome, ativo, pasta, overlay,
overlays, fonte, musicas, locucao_final, mostrar_titulo}`. `mostrar_titulo`
controla se o `titulo_geral` é desenhado no vídeo; falso mantém o título apenas
como nome do arquivo salvo (projetos legados/sem marca = visível).
Snapshots antigos sem o campo são completados no boot pelo preset
atual (`marcas.normalizar_snapshot_projeto`). `pasta` é o slug normalizado do nome
(ex.: `Marca Exemplo` → `marca-exemplo`), estável após a criação; `overlay` é o padrão
e, com `overlays` não vazio, é sempre um item permitido (se vier `null`, o
primeiro de `overlays` vira padrão; presets antigos nesse estado são
normalizados no boot); `musicas` são `file` de `/api/music`;
`locucao_final` é `file` de `/api/sfx` ou `null`. Referências inválidas
(overlay/fonte/música/locução) devolvem 422; nome/pasta duplicado devolve 409;
marca inexistente no PUT devolve 404. Não há DELETE: desativa-se via PUT
(`ativo: false`) e nenhum clip é apagado. Sem `marcas.json` local, o catálogo
começa vazio (nenhuma marca é criada/gravada no boot); o arquivo nasce no
primeiro POST/PUT e não cria pastas/clips. Marca desativada não é ressuscitada
no reload; com `overlays` não vazio, o primeiro permitido vira padrão se o
preset vier com `overlay: null`.

| Método | Rota | Uso |
| --- | --- | --- |
| GET | `/api/marcas` | Lista o array direto de marcas locais, inclusive inativas |
| POST | `/api/marcas` | Cria marca (`MarcaEntrada`); servidor calcula `id` e `pasta` (slug) |
| PUT | `/api/marcas/{id}` | Atualiza marca (`MarcaEntrada`), mantendo `id`/`pasta` estáveis |

**Ranking e montagem**

| Método | Rota | Uso |
| --- | --- | --- |
| POST | `/api/ranking` | Cria projeto (`CreateRankingRequest`; `tipo` `"ranking"`/`"montagem"`, `quantidade` default 0, `marca_id` opcional). Com `marca_id` o servidor toma o snapshot da marca de forma atômica sob o lock do catálogo: marca inexistente ou **inativa** devolve 422 (inativa explica escolher outra), valida overlay/fonte do preset, aplica-os ao projeto e guarda o snapshot em `marca` (mesma shape de `MarcaSaida`); sem `marca_id`/legado, `marca` é `null` e valem overlay `"3"`/fonte `"Padrão"`. `trilha_fundo` de projeto com marca precisa ser `"none"` ou uma trilha de `marca.musicas` (422 caso contrário). O preset é congelado no snapshot: PUT na marca só afeta projetos novos. |
| PATCH | `/api/ranking/{rid}` | Em projeto com snapshot de marca, `trilha_fundo` aceita apenas `"none"` ou trilhas permitidas no snapshot; `overlay` aceita `""` (nenhum), `null` no-op ou itens de `marca.overlays` existentes; `font` é o default vindo da marca e aceita override por qualquer fonte válida do catálogo (`FONTS`); valores fora disso devolvem 422 sem aplicar parcialmente. Projeto legado (sem `marca`) segue aceitando os valores de antes. |
| GET | `/api/ranking?tipo=` | Lista projetos do tipo (default `ranking`) |
| GET/DELETE | `/api/ranking/{rid}` | Detalhe/remove (bloqueado com 409 nos status travados) |
| POST | `/api/ranking/items/duracao` | Duração de um link via yt-dlp |
| POST | `/api/ranking/{rid}/items/{posicao}` | Define campos e valida link/trim do item; aceita `duracao_original_s` válido no payload e não refaz yt-dlp se o link não mudou e a duração já existe |
| POST | `/api/ranking/{rid}/items` | Adiciona corte vazio no fim (usado pela montagem) |
| DELETE | `/api/ranking/{rid}/items/{posicao}` | Remove e renumera posições |
| PATCH | `/api/ranking/{rid}/reorder` | Reordena posições (`{order:[...]}`) |
| POST/DELETE | `/api/ranking/{rid}/queue` | Enfileira/desenfileira; 409 se já está na fila/processando/concluído e 400 se não há item com link (ranking: lista posições vazias do meio) |
| POST | `/api/ranking/{rid}/reprocess` | Volta para `editando` e limpa resultado |
| POST | `/api/ranking/process` | Enfileira todos os rankings `editando` |
| GET | `/api/ranking/{rid}/frame?posicao=&t=` | Frame de preview do item |

**WebSocket**

| Rota | Uso |
| --- | --- |
| `/ws/progress` | Broadcast de eventos de vídeo e ranking (`WSManager`) |

Status travados (409 em edição): `na_fila`, `processando`, `enviando_drive`.

## Pipeline de vídeo avulso

`processar_video` em `video_processor.py`, chamado pelo worker de `main.py`:

1. **Download** (`baixar_video`, yt-dlp com `cookies.txt` se válido; clientes
   `YT_PLAYER_CLIENTS = ["visionos", "android_vr", "tv_samsung"]`, formato `YT_FORMAT`).
   `tv_samsung` cobre Shorts made-for-kids; erros de vídeos restritos/indisponíveis viram mensagem clara.
   `YT_FORMAT` aceita até 1080p nos dois sentidos (`width<=1920` e `height<=1920`), cobrindo Shorts verticais
   1080x1920 sem cair no 480x854 (evita upscale borrado). Eventos `status`/`progress`.
2. **Trim local** por `trim_inicio_s`/`trim_fim_s` (ffmpeg).
3. **Título e tarja** renderizados como PNG único via MoviePy.
4. **Composição ffmpeg** em um passo: fundo desfocado + vídeo escalado por
   `VIDEO_SCALE_RATIO_VERTICAL`/`VIDEO_SCALE_RATIO_HORIZONTAL` e `video_y`, filtro (`Nenhum`, `Suave`, `Preto e Branco`),
   tarja, overlay PNG, título, música de fundo (`musica_modo`: `100_musica`
   muta o original; `50_50` mantém) e áudio AAC.
5. **Intro viral** (`travar_inicio` + `narrar_titulo`) e **Hook** de 3s
   (`hook_ativo`, tipos `textao`/`corte_seco`, SFX de `sfx/`) são prepends via
   concat; o hook roda por último e fica na posição 0.
6. **Eventos cronológicos**: `narrations` (texto, `start_sec`, `freeze`,
   `legenda`) e narração do título; freezes inserem frame congelado com voz.
7. **Legenda**: `gerar_legenda`/timings de narração; estilos
   `AMARELO_CLASSICO`, `POP_BRANCO`, `BOX_HORMOZI`, `NEON_VERDE`.
8. **Trilha de fundo** (`_adicionar_trilha_fundo`) e **CTA final**
   (`adicionar_cta_final_audio`, usa `sfx/cta_segue_nois.mp3`).
9. Saída em `clips/<título limpo>.mp4`. O worker marca `processado`, tenta
   upload (Drive congelado → retorna link vazio e status `concluido`) e chama
   `_cleanup_download`, que apaga o cru em `downloads/`; **o clip final em
   `clips/` é preservado**.

Encoder: `_detectar_encoder` testa `h264_nvenc`, `h264_amf` e `libx264` com
probe de 1s; `VIDEO_ENCODER` força um deles. `gpu_info()` alimenta `/api/gpu`.

## Busca viral

`viral_fetcher.buscar_videos_virais(tema, quantidade)` descobre candidatos com
yt-dlp (hashtag/shorts, busca filtrada, `ytsearch50`) e exige: `video_id` fora
de `usados.txt`, título com token relevante do tema, URL real
`/shorts/<id>` (HTTP sem redirect), duração ≤ 60s. Cada aprovado é gravado em
`usados.txt` antes do download. Retorna itens `{url, duration, ...}` para
`/api/search`.

## Pipeline de ranking e montagem

`ranking_processor.py` + worker de `main.py`:

- **Projeto**: `ranking` (ordenável crescente/decrescente, lista lateral
  numerada) ou `montagem` (`tipo: "montagem"`, ordem da lista, sem lista
  lateral). Itens podem ser criados vazios (`POST .../items`) e renumerados.
- **Itens**: `montar_item` baixa só o trecho (`baixar_trecho`, com fallback
  ffmpeg e cache `rk_{vid}_{inicio*10}_{fim*10}.mp4` em décimos, sem colisão
  entre ranges; clientes de download `YT_PLAYER_CLIENTS`), usa o motivo real do
  erro por item quando o download falha, escala no layout global (`layout_modo`:
  `"auto"`, `"horizontal"`
  ou `"shorts"`; `shorts` automático para links `/shorts/` e `/reel/`; em
  `"auto"` a orientação real do trecho é lida por `ffprobe` — vertical vira
  `shorts`, horizontal/erro de probe cai em `horizontal`; projetos novos nascem
  com `"auto"` e sem o campo o padrão é `horizontal`), aplica tarja/overlay/filtro, desenha lista
  lateral (`_render_side_list_png`, somente ranking), título geral PNG, narração
  do item, SFX de transição, trilha/áudio e exporta `rk_item_*.mp4`.
- **Montagem final** (`montar_ranking`): remove itens vazios do fim; em
  montagem pula vazios do meio, em ranking buraco no meio falha; processa itens
  em `ThreadPoolExecutor(max_workers=2)`; concatena com transições
  (`flash`, `zoom_corte`, `glitch`, `fade_preto`/`none` e SFX sorteado de
  `RANKING_TRANSICAO_SFX_POOL`); aplica hook global, narração do título,
  outro/CTA, trilha de fundo, legenda automática (`legenda.ativa`), CTA final e
  normalização opcional (`RANKING_NORMALIZAR_AUDIO_FINAL`, hoje `False`); move o
  resultado para `clips/<título limpo>.mp4` (legado) ou, com snapshot de marca,
  para `clips/<pasta>/` e limpa `rk_*`, `ranking_tmp/` e arquivos temporários.
- **Projetos com marca**: o snapshot guarda overlay/fonte/trilhas/locução do
  preset e mantém recorte/encoding inalterados. Render só mixa `trilha_fundo`
  se for `"none"` ou estiver em `marca.musicas`. A pasta `clips/<pasta>/` só é
  criada no fim do primeiro render (caminho validado contra traversal/links
  para fora de `clips/`); outro projeto com o mesmo título gera `título (2).mp4`
  em vez de sobrescrever. O mesmo projeto substitui o próprio arquivo com
  `os.replace` atômico/fallback cópia+replace: falha na troca preserva o clip
  anterior. O CTA final de marca chama o mix local
  (`adicionar_cta_final_audio(voz=...)`) somente quando `locucao_final` está
  vinculada e existe em `sfx/`; `null` ou arquivo ausente não aplica CTA
  genérico nem ducking (ausente registra aviso no log). Com `voz`, o início da
  locução usa a duração real do arquivo (stream `a:0`, fallback `format`) para
  não cortar falas mais longas; chamada legada sem `voz` mantém 2,4s fixos.
  `locucao_final` não interfere em hook, narrações, outro ou transição.
- O worker faz upload (ou pula com Drive congelado) e emite eventos
  `ranking_*`. Timeout total: `600s × nº de itens`.

## Limpeza de áudio

A limpeza de áudio (separação voz/sons com Demucs/torch) foi **removida** do
backend, das extensões e do venv a pedido do Chefe; não existe mais
`audio_cleaner.py`, flag `AUDIO_CLEANER_ENABLED` nem os campos
`limpar_audio`/`limpar_audio_modo` nas rotas. A trilha de fundo e o ducking
continuam (`trilha_fundo`/`trilha_modo`: `100_musica` ? o padr?o de projeto novo
? m?sica nossa em 100%, original mudo ?, al?m de `50_50` e `ducking`) nos dois pipelines.

## Narração e legendas

- `narration.py`: `gerar_wav` escolhe Piper local (`padrao`, caminhos
  configuráveis por `PIPER_EXE`/`PIPER_MODEL`) ou XTTS via HTTP
  (`http://localhost:8095`, estilo `viral_tiktok`); usa presets em
  `backend/assets/preset_audios/mapa_audios.json` quando disponíveis.
- `subtitles.py`: `extrair_audio`, `transcrever` (faster-whisper, singleton,
  tenta CUDA e cai para CPU/int8), `gerar_ass`, `queimar_legenda`,
  `aplicar_legenda` e `aplicar_legenda_narracao`. Configuração por
  `WHISPER_*`/`LEGENDA_*` em `config.py`.

## Google Drive e pastas

- `drive_uploader.py` usa OAuth com `credentials.json`/`token.json` em
  `C:\Users\78787\.gdrive\` e escopo `drive.file`; pasta padrão
  `clips-prontos`. Com `config.DRIVE_UPLOAD_ENABLED = False`, `upload`/
  `upload_para` apenas registram "upload CONGELADO" e devolvem `file_id=None`.
- `pastas.py` mantém a lista de pastas e a selecionada em
  `backend/pastas.json` (arquivo local ignorado pelo Git). Quando o upload está
  ativo, a pasta selecionada recebe o arquivo.

## Contratos e consumidores

- **Frontend** ([README](../frontend/README.md)): interface com abas `Fila` e
  `Visual`; consome as rotas `/api/*` e o WebSocket
  `/ws/progress`. Eventos de vídeo emitidos: `batch_started`, `started`,
  `status`, `progress`, `done`, `error`, `all_done`, `uploading`, `uploaded`,
  `cleaned`, `upload_error`. Eventos de ranking emitidos: `ranking_status`,
  `ranking_iniciado`, `ranking_progress`, `ranking_done`, `ranking_error`,
  `ranking_uploading`, `item_iniciado`, `item_concluido`, `item_erro` (além de
  `status` do pipeline). O union em `frontend/src/ws.ts` declara os
  tipos consumidos (`ranking_started`, `ranking_status`, `ranking_progress`,
  `ranking_done`, `ranking_error`, `ranking_thumb`); o app reage aos eventos
  `ranking_*` agendando refresh e faz polling de rankings/montagens a cada 3 s.
- **Extensões** ([Montage](../montage_companion_live/README.md) /
  [Ranking](../ranking_companion_live/README.md)): capturam cortes no YouTube
  pelo painel lateral e usam `/api/ranking*`, `/api/frame`, `/api/gpu`,
  `/api/music`, `/api/overlays`, `/api/pastas`. A montagem envia
  `tipo: "montagem"` e lista com `?tipo=montagem`; o ranking usa o default
  `tipo: "ranking"`. A configuração visual dos alvos fica no app (aba Visual).
  `api.rankingItemDuration` no frontend resolve `id`/`pos` com
  `GET /api/ranking/{id}` e chama a rota real `POST /api/ranking/items/duracao`.

## Verificações e limites

- Sintaxe: `backend\venv\Scripts\python.exe -m py_compile backend\main.py ...`.
- Testes independentes (rodar um a um com o Python do venv; não há pytest):
  `test_cta_sem_sino.py`,
  `test_edicao_travada.py`, `test_filtro_log.py`, `test_filtro_trilha.py`,
  `test_item_download_falho.py`, `test_montagem.py`, `test_ranking_dinamico.py`,
  `test_ranking_espacamento.py`,
  `test_ranking_sem_musica.py`, `test_marcas.py`, `test_transicao_sfx.py`,
  `test_trilha_ducking_audio.py`, `test_trilha_regressao.py`. Vários cobram
  ffmpeg, GPU, Piper ou arquivos de mídia reais e imprimem `ok`/`FALHA`.
  `test_marcas.py` roda offline/isolado (catálogo, clips, overlays, músicas e
  sfx temporários) e cobre contrato, validação, snapshot ativo/inativo e
  corrida, PATCH, paths, `/api/clips`, título oculto por marca e o render com stubs;
  quando `ffmpeg`/`ffprobe` estão no PATH, valida também o CTA de marca com
  locução sintética de 4s (duração real) e o legado de 2,4s.
- Limites: estado em `backend/estado.json` (queda abrupta pode perder até ~1,5s); Drive congelado por configuração; limpeza de áudio removida (trilha de fundo e ducking seguem ativos); XTTS/Piper/Whisper/GPU
  são externos/opcionais; Shorts **made-for-kids** são baixados com `yt-dlp >= 2026.12.12` usando o client `tv_samsung` (`YT_PLAYER_CLIENTS`), enquanto vídeos realmente indisponíveis/privados falham com erro claro por item (duração/frame ainda têm fallback pela página pública/thumbnail); `LAYERED_TRANSITIONS = False` mantém o caminho simples
  de sobreposição; normalização final de loudness desligada; nomes de arquivos
  finais legados usam o título limpo e podem sobrescrever homônimos (projetos
  com marca evitam sobrescrever o clip de outro projeto); `backend/marcas.json`
  é estado local ignorado pelo Git e o cadastro de presets não grava nada no
  Company Brain.
