"""
Ranking com quantidade dinamica: nasce vazio e cresce a cada Enter no YouTube,
como a montagem, mas mantendo a lista lateral numerada.

Antes o ranking pedia 3, 4 ou 5 posicoes na criacao e o Enter so circulava
entre elas (`if next > total: next = 1`), sobrescrevendo a #1 ao chegar no fim.

Cobre:
  1. criacao   — nasce vazio; `quantidade` explicita ainda vale; sem teto 3/4/5
  2. posicoes  — criar/apagar pela rota /items, com renumeracao
  3. vazio     — sobra do fim e descartada, buraco no meio derruba
  4. desenho   — a lista lateral nao desenha a posicao descartada

Rodar:  backend/venv/Scripts/python.exe backend/test_ranking_dinamico.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
import ranking_processor as rp
from main import CreateRankingRequest

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def bandas_de_tinta(png_path):
    """Quantos blocos horizontais de pixel visivel o PNG tem (1 por linha da lista)."""
    from PIL import Image
    alpha = Image.open(png_path).convert("RGBA").getchannel("A")
    linhas_com_tinta = [
        y for y in range(alpha.height)
        if alpha.crop((0, y, alpha.width, y + 1)).getbbox() is not None
    ]
    if not linhas_com_tinta:
        return 0
    bandas = 1
    for anterior, atual in zip(linhas_com_tinta, linhas_com_tinta[1:]):
        if atual - anterior > 1:
            bandas += 1
    return bandas


def ordem_processada(ranking):
    """
    Roda montar_ranking com o pesado mockado e devolve as posicoes que chegaram
    na emenda. Lista vazia = o pipeline abortou antes de concatenar.
    """
    capturado = []
    montar_item_original = rp.montar_item
    concatenar_original = rp.concatenar_ranking

    # Espelha o guard real de montar_item: sem link, devolve None.
    rp.montar_item = lambda rk_, item, pos, idx, emit: (
        f"/fake/{pos}.mp4" if (item.get("link") or "").strip() else None
    )

    def concatenar_espiao(paths, itens_ordenados, *a, **k):
        capturado.extend(it["posicao"] for it in itens_ordenados)
        return None            # aborta o pipeline logo apos a ordenacao

    rp.concatenar_ranking = concatenar_espiao
    try:
        rp.montar_ranking(ranking, lambda ev: None)
    finally:
        rp.montar_item = montar_item_original
        rp.concatenar_ranking = concatenar_original
    return capturado


# ── 1. Criacao ────────────────────────────────────────────────────────────────

main.lista_rankings.clear()

print("criacao:")

vazio = main.criar_ranking(CreateRankingRequest(titulo_geral="TOP GOLS"))
checa("ranking sem 'quantidade' nasce sem nenhuma posicao", vazio["itens"] == [],
      f"\n    nasceu com {len(vazio['itens'])}")
checa("quantidade acompanha a lista vazia", vazio["quantidade"] == 0,
      f"\n    quantidade={vazio['quantidade']}")
checa("segue marcado como tipo=ranking", vazio.get("tipo") == "ranking",
      f"\n    tipo={vazio.get('tipo')!r}")

# O preset "⚡ Teste" da extensao manda quantidade explicita e conta com as
# posicoes ja existindo para preenche-las de uma vez.
preset = main.criar_ranking(CreateRankingRequest(titulo_geral="x", quantidade=3))
checa("quantidade explicita continua pre-criando as posicoes",
      [it["posicao"] for it in preset["itens"]] == [1, 2, 3],
      f"\n    nasceu com {[it['posicao'] for it in preset['itens']]}")

# O teto de RANKING_QUANTIDADES ([3, 4, 5]) era a rigidez principal: pedir 8
# devolvia 3 calado.
grande = main.criar_ranking(CreateRankingRequest(titulo_geral="y", quantidade=8))
checa("quantidade acima de 5 nao e mais rebaixada para 3",
      len(grande["itens"]) == 8,
      f"\n    nasceu com {len(grande['itens'])}")

main.lista_rankings.remove(preset)
main.lista_rankings.remove(grande)


# ── 2. Posicoes dinamicas ─────────────────────────────────────────────────────

print("\nposicoes dinamicas (o fluxo do Enter):")

criadas = [main.adicionar_item(vazio["id"]) for _ in range(3)]
checa("tres Enters criam as posicoes 1, 2, 3",
      [it["posicao"] for it in criadas] == [1, 2, 3],
      f"\n    criou {[it['posicao'] for it in criadas]}")
checa("quantidade acompanha o tamanho da lista", vazio["quantidade"] == 3,
      f"\n    quantidade={vazio['quantidade']}")

# Passar de 5 e justamente o que o teto antigo impedia.
for _ in range(3):
    main.adicionar_item(vazio["id"])
checa("nada trava ao passar de 5 posicoes", len(vazio["itens"]) == 6,
      f"\n    ficou com {len(vazio['itens'])}")

for n, it in enumerate(vazio["itens"], start=1):
    it["titulo_item"] = f"item{n}"

main.remover_item(vazio["id"], 2)
checa("apagar renumera as restantes para 1..N",
      [it["posicao"] for it in vazio["itens"]] == [1, 2, 3, 4, 5],
      f"\n    ficou {[it['posicao'] for it in vazio['itens']]}")
checa("renumerar nao embaralha o conteudo",
      [it["titulo_item"] for it in vazio["itens"]]
      == ["item1", "item3", "item4", "item5", "item6"],
      f"\n    ficou {[it['titulo_item'] for it in vazio['itens']]}")


# ── 3. Posicao vazia ──────────────────────────────────────────────────────────
#
# O fluxo do Enter SEMPRE deixa uma posicao vazia sobrando no fim: ao nomear a
# ultima posicao real, a extensao ja cria a proxima, que fica esperando link.
# Sem descartar isso, todo ranking morreria com "falha ao montar item".
#
# Mas buraco no MEIO nao pode ser pulado igual na montagem: furaria a numeracao
# e o video iria de "4." para "2." sem avisar ninguem.

print("\nposicao vazia:")

base = {"font": "Padrão", "itens_y": 820, "esquema_cores": "colorido",
        "ordem": "decrescente", "tipo": "ranking"}

sobra_no_fim = dict(base, itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
    {"posicao": 3, "titulo_item": "", "link": ""},     # criada pelo ultimo Enter
])
checa("sobra vazia do fim e descartada e o resto renderiza",
      ordem_processada(sobra_no_fim) == [2, 1],
      f"\n    chegou na emenda: {ordem_processada(sobra_no_fim)}")

duas_sobras = dict(base, itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "", "link": ""},
    {"posicao": 3, "titulo_item": "", "link": ""},
])
checa("mais de uma sobra no fim tambem sai",
      ordem_processada(duas_sobras) == [1],
      f"\n    chegou na emenda: {ordem_processada(duas_sobras)}")

vazio_no_meio = dict(base, itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "", "link": ""},
    {"posicao": 3, "titulo_item": "terceiro", "link": "http://y/3"},
])
checa("buraco no meio continua derrubando o ranking",
      ordem_processada(vazio_no_meio) == [],
      f"\n    chegou na emenda: {ordem_processada(vazio_no_meio)}")

so_vazias = dict(base, itens=[{"posicao": 1, "titulo_item": "", "link": ""}])
checa("ranking so com posicao vazia desiste (nao ha o que emendar)",
      rp.montar_ranking(so_vazias, lambda ev: None) is None)

crescente = dict(base, ordem="crescente", itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
    {"posicao": 3, "titulo_item": "", "link": ""},
])
checa("na ordem crescente a sobra do fim tambem e a de maior posicao",
      ordem_processada(crescente) == [1, 2],
      f"\n    chegou na emenda: {ordem_processada(crescente)}")


# ── 4. Lista lateral ──────────────────────────────────────────────────────────
#
# _render_side_list_png le ranking["itens"]. Se montar_ranking nao repassasse a
# lista ja filtrada, a posicao descartada viraria uma linha numerada sem clipe.

print("\nlista lateral:")

cheio = dict(base, itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
])
png_cheio = rp._render_lista_png(cheio, cheio["itens"][1], 2)
checa("lista numerada continua desenhando 1 linha por posicao",
      png_cheio is not None and bandas_de_tinta(png_cheio) == 2,
      f"\n    bandas={bandas_de_tinta(png_cheio) if png_cheio else 'sem png'}")

# Espelha o que montar_ranking repassa a montar_item depois de descartar.
filtrado = dict(sobra_no_fim, itens=sobra_no_fim["itens"][:2])
png_filtrado = rp._render_lista_png(filtrado, filtrado["itens"][1], 2)
checa("a posicao descartada nao vira linha fantasma na lista",
      png_filtrado is not None and bandas_de_tinta(png_filtrado) == 2,
      f"\n    bandas={bandas_de_tinta(png_filtrado) if png_filtrado else 'sem png'}")

# Sem o filtro seriam 3 bandas: a #3 vazia ainda desenharia o numero "3.".
png_sem_filtro = rp._render_lista_png(sobra_no_fim, sobra_no_fim["itens"][1], 2)
checa("controle: sem filtrar, a posicao vazia desenharia mesmo o numero",
      png_sem_filtro is not None and bandas_de_tinta(png_sem_filtro) == 3,
      f"\n    bandas={bandas_de_tinta(png_sem_filtro) if png_sem_filtro else 'sem png'}")


print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
