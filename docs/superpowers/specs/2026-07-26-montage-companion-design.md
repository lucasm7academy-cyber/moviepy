# Montage Companion: extensão de cortes sem ranking

**Data:** 2026-07-26
**Escopo:** `backend/main.py` + `backend/ranking_processor.py` + nova extensão `montage_companion_live/`

## Problema

A extensão `ranking_companion_live` resolve muito bem o fluxo de curadoria: você
assiste no YouTube, aperta Enter, nomeia o trecho, sincroniza início/fim com o
tempo real da aba, e o backend monta o vídeo vertical com transições, trilha,
narração e legenda.

Mas ela é rígida em dois pontos que não têm nada a ver com curadoria:

1. **Desenha uma lista lateral numerada** (`1.` `2.` `3.` coloridos, revelados
   progressivamente) — é a materialização visual do "ranking".
2. **Trava a quantidade de itens em 3, 4 ou 5** (`RANKING_QUANTIDADES`),
   escolhida na criação e imutável na prática.

Para um vídeo de "melhores momentos" — só cortes emendados, sem ranquear nada —
essas duas coisas atrapalham. A quantidade de cortes não é conhecida de antemão:
ela emerge enquanto você navega e encontra bons trechos.

## Objetivo

Uma segunda extensão, **Montage Companion**, com o mesmo fluxo e as mesmas
configurações da de ranking, mas:

- sem a lista numerada
- sem limite de quantidade: cada Enter no YouTube cria mais um corte

## Decisões tomadas com o usuário

| Pergunta | Decisão |
|---|---|
| O que some da tela? | **Só a lista numerada.** Título geral no topo permanece; cada corte pode ter rótulo próprio. |
| Como o rótulo do corte aparece? | **Mesma posição da lista lateral, sem numeração** — usa o slider "Altura dos itens" que já existe. Só o corte atual. Campo vazio → não desenha nada. |
| Backend duplicado ou compartilhado? | **Compartilhado**, com flag `tipo: "ranking" \| "montagem"`. |
| Como os cortes entram? | Montagem **nasce vazia**. Enter salva o corte atual e cria um novo vazio no fim, que vira o ativo. |

Assumido e confirmado: os ícones são os mesmos da extensão de ranking, e o botão
"⚡ Teste" (preset de ranking de teste) não é portado.

## Arquitetura

### Por que compartilhar o pipeline

`ranking_processor.py` tem ~1.400 linhas e concentra download de trecho,
composição vertical com fundo desfocado, filtros, overlay, tarja, narração,
transições com SFX, concatenação, trilha com ducking, legenda por whisper, outro
e normalização de loudness. Desse conjunto, **exatamente uma função** é
específica de ranking: `_render_side_list_png`.

Duplicar o módulo significaria aplicar cada correção futura duas vezes. Os
commits recentes (`perf: desfoca o fundo em 1/4 da resolucao`, `fix: recalibra o
ducking`, `feat: sorteia o som de transicao por item`) são exatamente o tipo de
melhoria que se perderia numa cópia. A bifurcação fica num único `if`.

### Modelo de dados

O objeto ranking ganha um campo:

```python
"tipo": "ranking" | "montagem"    # default "ranking"
```

Leitura sempre via `rk.get("tipo", "ranking")`, para que objetos antigos (o
estado é em memória, mas o worker pode estar segurando referência) sigam válidos.

Para `tipo == "montagem"`:
- `quantidade` deixa de ser entrada e passa a ser derivada de `len(itens)`
- `ordem` é ignorada: os cortes sempre saem na ordem da lista
- `esquema_cores` é ignorado (só colore números)

### Rotas

`backend/main.py`:

| Mudança | Detalhe |
|---|---|
| `CreateRankingRequest` | ganha `tipo: str = "ranking"` |
| `POST /api/ranking` | se `tipo == "montagem"`: cria com `itens: []`, sem passar por `RANKING_QUANTIDADES` |
| `GET /api/ranking` | ganha query param `tipo`, **default `"ranking"`** |
| `POST /api/ranking/{rid}/items` | **novo** — cria corte vazio no fim (`posicao = len(itens)+1`), devolve o item |
| `DELETE /api/ranking/{rid}/items/{posicao}` | **novo** — remove e renumera as posições restantes para 1..N |

O default `"ranking"` no `GET` é o que garante isolamento sem tocar na extensão
que já funciona: ela chama `GET /api/ranking` sem parâmetro e continua vendo
apenas rankings. A de montagem chama `GET /api/ranking?tipo=montagem`.

`POST /api/ranking/{rid}/items` e o `DELETE` funcionam para os dois tipos — não
há razão para bloqueá-los em ranking — mas só a extensão de montagem os usa.

Sem mudança: worker `_background_ranking_worker`, fila, WebSocket `/ws/progress`,
upload para o Drive, `PATCH /api/ranking/{rid}`, `POST .../queue`, `.../frame`.

### Pipeline

`backend/ranking_processor.py`, em `montar_item` (hoje na linha 331):

```python
if ranking.get("tipo") == "montagem":
    sidelist_png = _render_rotulo_png(ranking, item)
else:
    sidelist_png = _render_side_list_png(ranking, posicao)
```

O mesmo switch vale no caminho `LAYERED_TRANSITIONS` (linha ~1033). Esse caminho
está desligado (`LAYERED_TRANSITIONS = False`), mas fica coerente para não deixar
uma bomba armada se alguém religar a flag.

Nova função `_render_rotulo_png(ranking, item) -> str | None`, irmã de
`_render_side_list_png`:

- mesmo canvas `WIDTH × HEIGHT` RGBA transparente
- mesma fonte (`font_path(ranking["font"])`, tamanho 56)
- mesmo `x_offset = 65`, mesma origem vertical `itens_y`
- desenha **apenas** `item["titulo_item"]`, branco `#FFFFFF` com contorno preto
  `stroke_width=5`
- sem número, sem iterar a lista, sem revelação progressiva
- `titulo_item` vazio → retorna `None` (o `if sidelist_png` existente já pula o
  overlay)

Em `montar_ranking`, a ordenação passa a respeitar o tipo:

```python
ordem = ranking.get("ordem", "decrescente")
reverse = (ordem == "decrescente") and ranking.get("tipo") != "montagem"
itens_ordenados = sorted(itens, key=lambda x: x.get("posicao", 0), reverse=reverse)
```

Nada mais muda: título geral, overlay, filtro, `video_y`, tarja, narração,
transição visual + SFX sorteado por item, concatenação, trilha (`100_musica` /
`50_50` / ducking), legenda automática, outro, `loudnorm` e cascata de encoder
são o mesmo código.

### Extensão

Nova pasta `montage_companion_live/`, cópia de `ranking_companion_live/`.
A de ranking **não é modificada**.

`manifest.json`: `name: "MoviePy Montage Companion (Live)"`, description
própria, mesmos ícones, mesmas permissões e content scripts.

Vocabulário na UI: *Ranking* → *Montagem*, *Posição* → *Corte*.

**Controles removidos** (só fazem sentido com ranking):

| Controle | Motivo |
|---|---|
| `newRankingQty` (3/4/5) | quantidade agora é dinâmica |
| `newRankingOrder` (crescente/decrescente) | cortes saem na ordem da lista |
| `rankingColorSchemeSelect` | colore apenas os números da lista |
| `btnCreateTestPreset` ("⚡ Teste") | preset de ranking de teste |

**Controles mantidos, idênticos:** overlay geral, cor do título, altura do
título, modo do layout (horizontal/shorts), trilha de fundo + modo, transição
global (efeito + som), título e link do corte, duplo slider de recorte com os
botões ⏱️ de sincronia com o tempo da aba, `video_y`, transição por corte,
narração, tarja arrastável, pasta do Drive, preview ao vivo, botão de processar.

**Renomeado:** "Altura do Ranking" → "Altura do Rótulo" (mesmo `itens_y`).

**Adicionado:** botão "+ Novo corte" ao fim da lista, e 🗑️ em cada corte.

#### Comportamento do Enter

`saveAndAdvanceToNextPosition()` vira `saveAndCreateNextCut()`:

1. salva o corte em edição (`saveCurrentItemEditorData`)
2. se o corte em edição for **o último da lista** → `POST /items` cria um novo
   vazio no fim e ele vira o ativo
3. se for um corte do meio → avança para o próximo que já existe

O passo 3 evita furar a sequência quando você volta para corrigir um corte
antigo. No fluxo linear normal — que é o fluxo real de uso — todo Enter cai no
passo 2 e cria um corte novo, que é o comportamento pedido.

O ciclo do ranking (`if next > total: next = 1`) desaparece.

#### Preview ao vivo

`updateLivePreviewItems()` hoje desenha no painel a réplica da lista numerada.
Na montagem passa a desenhar só o `titulo_item` do corte ativo, na altura
`itens_y`, espelhando `_render_rotulo_png`.

#### Estado local

As duas extensões têm `chrome.storage.local` separado (extension IDs distintos),
então não há conflito. Ainda assim a chave `lastRankingId` vira `lastMontagemId`
por clareza.

## Testes

`backend/test_montagem.py`, no estilo dos `test_*.py` existentes:

1. `POST /api/ranking` com `tipo="montagem"` nasce com `itens == []`
2. `POST /api/ranking/{rid}/items` três vezes → posições 1, 2, 3
3. `DELETE .../items/2` → sobram duas, renumeradas 1 e 2
4. `GET /api/ranking` sem param **não** devolve montagens
5. `GET /api/ranking?tipo=montagem` devolve só montagens
6. `_render_rotulo_png` com título preenchido gera PNG; com título vazio devolve
   `None`
7. `montar_ranking` com `tipo="montagem"` e `ordem="decrescente"` processa na
   ordem crescente das posições
8. regressão: criar ranking `tipo` ausente continua com 3 itens e lista numerada

## Fora de escopo

- Alterar `ranking_companion_live/` — fica intacta.
- Expor montagem no frontend React (`frontend/src/`): ele tem as funções em
  `api.ts` mas nenhum componente de ranking; a UI é a extensão.
- Reordenar cortes por arrastar. `PATCH /api/ranking/{rid}/reorder` já existe e
  serve; a UI de arrastar não entra agora.
- Ícone próprio para a extensão de montagem.
