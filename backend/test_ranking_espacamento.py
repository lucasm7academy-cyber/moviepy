"""
Espacamento da lista lateral: o preview da extensao e o video precisam mostrar
a mesma altura entre os itens.

O preview media os itens em px absolutos (`font-size: 13px`, `gap: 24px`), entao
o espaco relativo ao quadro mudava com a largura do painel: 10.42% da altura no
painel estreito (225x400) e 7.91% no largo (304x540). O `line_height = 210` do
video (10.94%) so batia com o estreito — no painel largo o video saia com os
itens bem mais afastados do que o preview prometia.

A correcao foi passar o preview para `cqw` (1cqw = 1% da largura do preview),
que independe do tamanho do painel, e derivar RANKING_ITEM_LINE_H do mesmo
numero. Este teste amarra os dois lados: se um mudar sem o outro, falha.

Rodar:  backend/venv/Scripts/python.exe backend/test_ranking_espacamento.py
"""
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import ranking_processor as rp
from config import RANKING_ITEM_LINE_H, WIDTH, HEIGHT

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CSS = os.path.join(RAIZ, "ranking_companion_live", "sidepanel", "sidepanel.css")

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def blocos(css, seletor):
    """Corpo de toda regra do seletor, inclusive dentro de media query."""
    return re.findall(re.escape(seletor) + r"\s*\{([^}]*)\}", css)


def valor(corpo, prop):
    m = re.search(rf"(?<![\w-]){prop}\s*:\s*([^;]+)", corpo)
    return m.group(1).strip() if m else None


def pitch_do_preview(css):
    """
    Passo vertical de uma linha do preview, em px de video.

    Cada .live-preview-item tem um numero de 1.2em com line-height 1.2, que
    manda na caixa de linha: altura = 1.2 * 1.2 * font-size = 1.44 * font-size.
    Somado ao gap da lista da o passo. Como tudo esta em cqw (% da largura do
    preview) e o preview tem a proporcao do quadro, o passo em px de video sai
    aplicando a mesma porcentagem sobre WIDTH.
    """
    fonte = next((valor(b, "font-size") for b in blocos(css, ".live-preview-item")
                  if valor(b, "font-size")), None)
    gap = next((valor(b, "gap") for b in blocos(css, ".live-preview-items-list")
                if valor(b, "gap")), None)
    if not fonte or not gap or not fonte.endswith("cqw") or not gap.endswith("cqw"):
        return None, fonte, gap
    f = float(fonte[:-3])
    g = float(gap[:-3])
    return (1.44 * f + g) / 100.0 * WIDTH, fonte, gap


def bandas_de_tinta(png_path):
    """Topo de cada bloco horizontal de pixel visivel (1 por linha da lista)."""
    from PIL import Image
    alpha = Image.open(png_path).convert("RGBA").getchannel("A")
    linhas = [y for y in range(alpha.height)
              if alpha.crop((0, y, alpha.width, y + 1)).getbbox() is not None]
    if not linhas:
        return []
    topos = [linhas[0]]
    for anterior, atual in zip(linhas, linhas[1:]):
        if atual - anterior > 1:
            topos.append(atual)
    return topos


with open(CSS, encoding="utf-8") as fh:
    css = fh.read()


# ── 1. O preview mede em unidade relativa ao quadro ───────────────────────────
#
# Com px o mesmo preview valia espacos diferentes em cada largura de painel, e
# so uma delas podia bater com o video.

print("preview em unidade relativa:")

fontes = [valor(b, "font-size") for b in blocos(css, ".live-preview-item")]
fontes = [f for f in fontes if f]
checa("font-size do item sempre em cqw",
      fontes and all(f.endswith("cqw") for f in fontes),
      f"\n    achou {fontes}")

gaps = [valor(b, "gap") for b in blocos(css, ".live-preview-items-list")]
gaps = [g for g in gaps if g]
checa("gap da lista sempre em cqw",
      gaps and all(g.endswith("cqw") for g in gaps),
      f"\n    achou {gaps}")

checa("nenhuma media query redefine o espacamento em px",
      len(set(fontes)) <= 1 and len(set(gaps)) <= 1,
      f"\n    font-size={set(fontes)} gap={set(gaps)}")

for html in ("sidepanel.html", "preview.html"):
    caminho = os.path.join(RAIZ, "ranking_companion_live", "sidepanel", html)
    with open(caminho, encoding="utf-8") as fh:
        marcacao = fh.read()
    linha = next((l for l in marcacao.splitlines() if 'id="livePreviewItemsList"' in l), "")
    # style inline ganha da folha de estilo e desfaz o cqw calado.
    checa(f"{html} nao fixa gap inline na lista", "gap" not in linha,
          f"\n    {linha.strip()}")


# ── 2. O video usa o mesmo passo ──────────────────────────────────────────────

print("\nvideo espelha o preview:")

esperado, fonte, gap = pitch_do_preview(css)
if esperado is None:
    print(f"  (sem cqw no css: font-size={fonte} gap={gap} — pulando a comparacao)")
    FALHAS.append("css sem cqw")
else:
    print(f"  (preview: font-size {fonte} + gap {gap} = {esperado:.1f}px de video)")
    checa("RANKING_ITEM_LINE_H bate com o preview",
          abs(RANKING_ITEM_LINE_H - esperado) <= 2,
          f"\n    config={RANKING_ITEM_LINE_H} preview={esperado:.1f}")

    ranking = {
        "font": "Padrão", "itens_y": 820, "esquema_cores": "colorido",
        "ordem": "decrescente", "tipo": "ranking",
        "itens": [{"posicao": n, "titulo_item": f"item {n}", "link": f"http://y/{n}"}
                  for n in range(1, 6)],
    }
    png = rp._render_side_list_png(ranking, 3)
    topos = bandas_de_tinta(png) if png else []
    passos = [b - a for a, b in zip(topos, topos[1:])]
    checa("a lista desenhada tem uma linha por posicao", len(topos) == 5,
          f"\n    bandas={len(topos)}")
    checa("o passo desenhado bate com o preview",
          passos and all(abs(p - esperado) <= 2 for p in passos),
          f"\n    passos={passos} esperado={esperado:.1f}")

    if topos:
        ultimo = topos[-1]
        checa("cinco posicoes ainda cabem no quadro", ultimo < HEIGHT,
              f"\n    ultima linha comeca em y={ultimo} de {HEIGHT}")


print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
