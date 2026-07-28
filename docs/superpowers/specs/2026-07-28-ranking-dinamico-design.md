# Ranking com quantidade dinâmica

**Data:** 2026-07-28
**Escopo:** `backend/main.py` + `backend/ranking_processor.py` + `ranking_companion_live/`

## Problema

A extensão de ranking pede a quantidade de posições **antes** de você começar a
curar (`Qtd. Itens`: 3, 4 ou 5) e pré-cria essas posições vazias. O Enter no
YouTube apenas circula entre elas:

```js
let next = (activePositionEditing || 1) + 1;
if (next > total) next = 1;      // volta pro #1 e sobrescreve
```

Na prática isso quebra o fluxo. Ao chegar na última posição, o Enter volta para
o #1 em vez de abrir uma posição nova — e o item que você acabou de achar não
tem para onde ir. A quantidade de itens não é conhecida de antemão: ela emerge
enquanto você navega.

A extensão de montagem já resolveu isso: nasce vazia e cada Enter cria o próximo
corte. O ranking deve ganhar o mesmo mecanismo.

## Objetivo

Ranking com o mesmo fluxo da montagem — nasce com zero posições, cada Enter cria
a próxima, sem teto — **mantendo intacto** tudo que é identidade do ranking: a
lista lateral numerada, as cores, a revelação progressiva e a ordem
crescente/decrescente.

Isso é possível porque o desenho da lista só acontece quando você clica em
"Gerar Vídeo", quando o N final já é conhecido.

## Decisões tomadas com o usuário

| Pergunta | Decisão |
|---|---|
| Onde entra a posição criada pelo Enter? | **No fim** — 1º Enter = #1, 2º = #2. Igual à montagem, e é o mesmo comportamento de hoje, só sem o teto. |
| A lista lateral estoura a tela depois de ~5 itens (`itens_y` 820 + 210/linha em 1920px). Encolher? | **Não mexer.** Quem passar disso ajusta o slider "Altura do Ranking" na mão. Evita risco no visual dos rankings de 3/4/5 que já funcionam. |
| O select "Qtd. Itens" continua? | **Sai.** Contradiz o fluxo de adicionar um por um. |
| E o select "Ordem"? | **Fica.** Não tem relação com quantidade: decide se o vídeo toca em contagem regressiva ou crescente. O rótulo vira dinâmico ("último → 1º"). |

## O problema escondido: a posição vazia do fim

O fluxo do Enter **sempre deixa uma posição vazia sobrando no fim**: ao nomear a
posição #3, o Enter já cria a #4, que fica esperando link.

Hoje `montar_ranking` (`ranking_processor.py:964`) só pula itens sem link quando
o tipo é montagem; no ranking a posição vazia é fatal. Sem tratar isso, **todo
ranking passaria a falhar** com "falha ao montar item (link inválido?)".

A montagem resolveu pulando **qualquer** item sem link. Copiar isso no ranking
seria errado: um buraco no meio furaria a numeração e o vídeo iria de "4." para
"2." sem avisar. Então os dois casos se separam:

- **Vazio no fim** → descartado em silêncio, nos dois tipos. É artefato mecânico
  do atalho, não erro de curadoria.
- **Vazio no meio** → montagem pula (a curadoria é livre); ranking continua
  falhando alto, porque ali é erro real do usuário.

A lista lateral lê `ranking["itens"]`. Sem repassar a lista já filtrada,
`_render_side_list_png` desenharia a posição descartada como uma linha fantasma
numerada sem clipe correspondente.

## Backend

### `main.py`

`CreateRankingRequest.quantidade` passa de `3` para `0`, e a criação honra o
valor pedido em vez de forçá-lo dentro de `RANKING_QUANTIDADES`:

```python
qtd = 0 if tipo == "montagem" else max(0, req.quantidade)
```

Isso mata as duas rigidezes de uma vez: o default vira "nasce vazio" e o teto de
3/4/5 desaparece. Quem mandar `quantidade` explícita (o preset "⚡ Teste", os
testes) continua recebendo as posições pré-criadas — é a mesma rota servindo os
dois usos sem um flag a mais.

`RANKING_QUANTIDADES` sai do import de `main.py`. A constante fica em
`config.py`, sem uso.

`POST /api/ranking/{rid}/items` e `DELETE /api/ranking/{rid}/items/{posicao}` já
funcionam para os dois tipos desde a extensão de montagem — **nenhuma mudança**.
O `PATCH quantidade` fica como está; nenhuma extensão o usa.

### `ranking_processor.py`

Em `montar_ranking`, antes da ordenação:

1. ordena por posição crescente
2. remove do fim, em laço, todo item sem link
3. só então aplica o filtro de buracos no meio da montagem
4. `ranking = dict(ranking, itens=itens)` — cópia rasa, para a lista lateral ver
   a lista filtrada. `montar_ranking` só lê `ranking`, nunca escreve, então a
   cópia é segura.

`rotulo_tipo` sobe para antes dos logs de descarte.

## Extensão `ranking_companion_live`

Porte do que já está em produção na montagem, com o vocabulário de ranking
(*corte* → *posição*).

| Mudança | Detalhe |
|---|---|
| `saveAndAdvanceToNextPosition` | na última posição → cria a próxima; no meio → avança para a que já existe. Some o `if (next > total) next = 1` |
| Primeiro Enter | cria a posição #1 e **não** avança. Sem isso o #1 fecharia com o formulário recém-zerado e sairia centralizado — é o mesmo bug do commit `2b76460` |
| `criarNovaPosicao()` / `apagarPosicao()` | novas, chamando as rotas `/items` |
| `renderRankingItems` | 🗑️ por card; card sem vídeo marcado como "sem vídeo" |
| `handleShortcutMessage` | cria a #1 quando o ranking está vazio, antes de gravar tempo/título |
| HTML | sai `newRankingQty`; entra `btnAddPosition` ("+ Nova posição"); "Ordem" fica com rótulo dinâmico |
| `createTestPresetRanking` | passa a mandar `quantidade: 3` explícito na criação (hoje conta com o default) |

`updateLivePreviewItems` já itera `activeRankingData.itens` e ordena por posição
— funciona com qualquer N sem alteração.

## Testes

`backend/test_ranking_dinamico.py`, no estilo dos `test_*.py` existentes:

1. ranking sem `quantidade` nasce com `itens == []`
2. `quantidade` explícita continua honrada (preset de teste e testes antigos)
3. `quantidade` acima de 5 é aceita — o teto de `RANKING_QUANTIDADES` sumiu
4. três `adicionar_item` → posições 1, 2, 3; `DELETE` renumera
5. posição vazia **no fim** é descartada e o ranking renderiza o resto
6. posição vazia **no meio** continua derrubando o ranking
7. a lista lateral desenhada não inclui a posição descartada do fim
8. regressão: montagem segue pulando vazio no meio

`backend/test_montagem.py`: o check "ranking continua nascendo com 3 itens" passa
a valer como "quantidade explícita ainda é honrada"; o check "ranking com posicao
vazia continua falhando alto" ganha um irmão para o vazio do fim.

## Fora de escopo

- Encolher a lista lateral quando passar do que cabe na tela.
- `montage_companion_live/` — não é tocada.
- Reordenar posições por arrastar: `PATCH /api/ranking/{rid}/reorder` já existe e
  a lista já tem drag and drop.
