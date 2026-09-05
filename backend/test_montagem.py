"""
Montagem = mesmo pipeline do ranking, sem a lista numerada e sem quantidade fixa.

Cobre as tres coisas que a flag `tipo` decide:
  1. rotas   — montagem nasce vazia, cortes entram/saem por rota propria,
               e os dois tipos nao se enxergam na listagem
  2. desenho — faixa de texto vira "so o titulo do corte atual", 1 linha em vez
               de N linhas numeradas
  3. ordem   — montagem ignora crescente/decrescente e segue a ordem da lista

Rodar:  backend/venv/Scripts/python.exe backend/test_montagem.py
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
    """Quantos blocos horizontais de pixel visivel o PNG tem (1 por linha de texto)."""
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


# ── 1. Rotas ──────────────────────────────────────────────────────────────────

main.lista_rankings.clear()

rk = main.criar_ranking(CreateRankingRequest(titulo_geral="ranking", quantidade=3))
mt = main.criar_ranking(CreateRankingRequest(titulo_geral="montagem", tipo="montagem"))

print("criacao:")
checa("quantidade explicita ainda e honrada no ranking", len(rk["itens"]) == 3,
      f"\n    nasceu com {len(rk['itens'])}")
checa("ranking marcado como tipo=ranking", rk.get("tipo") == "ranking",
      f"\n    tipo={rk.get('tipo')!r}")
checa("montagem nasce sem nenhum corte", mt["itens"] == [],
      f"\n    nasceu com {len(mt['itens'])}")
checa("montagem marcada como tipo=montagem", mt.get("tipo") == "montagem",
      f"\n    tipo={mt.get('tipo')!r}")

print("\npresets de projeto novo:")
for nome, projeto in (("ranking", rk), ("montagem", mt)):
    checa(f"{nome} nasce com titulo Amarelo", projeto["cor_titulo"] == "Amarelo",
          f"\n    nasceu {projeto['cor_titulo']!r}")
    checa(f"{nome} nasce em Musica Dinamica", projeto["trilha_modo"] == "ducking",
          f"\n    nasceu {projeto['trilha_modo']!r}")

# Preset e so ponto de partida: quem manda outro valor na criacao tem o dele.
escolhido = main.criar_ranking(CreateRankingRequest(titulo_geral="x", trilha_modo="100_musica"))
checa("preset nao atropela escolha explicita na criacao",
      escolhido["trilha_modo"] == "100_musica",
      f"\n    virou {escolhido['trilha_modo']!r}")
main.lista_rankings.remove(escolhido)

print("\nlistagem isolada:")
so_rankings = main.listar_rankings()
so_montagens = main.listar_rankings(tipo="montagem")
checa("GET sem parametro nao vaza montagem",
      [r["id"] for r in so_rankings] == [rk["id"]],
      f"\n    devolveu {[r['titulo_geral'] for r in so_rankings]}")
checa("GET tipo=montagem devolve so montagem",
      [r["id"] for r in so_montagens] == [mt["id"]],
      f"\n    devolveu {[r['titulo_geral'] for r in so_montagens]}")

print("\ncortes dinamicos:")
criados = [main.adicionar_item(mt["id"]) for _ in range(3)]
checa("tres Enters criam posicoes 1, 2, 3",
      [it["posicao"] for it in criados] == [1, 2, 3],
      f"\n    criou {[it['posicao'] for it in criados]}")
checa("quantidade acompanha o tamanho da lista", mt["quantidade"] == 3,
      f"\n    quantidade={mt['quantidade']}")

# Enquadramento se propaga: ajustar a altura uma vez vale para os cortes
# seguintes, em vez de voltar ao centro a cada corte novo.
print("\nheranca de enquadramento:")
mt["itens"][2]["video_y"] = 150
mt["itens"][2]["filtro"] = "Suave"
herdeiro = main.adicionar_item(mt["id"])
checa("corte novo herda a altura do anterior", herdeiro["video_y"] == 150,
      f"\n    nasceu com video_y={herdeiro['video_y']}")
checa("corte novo herda o filtro do anterior", herdeiro["filtro"] == "Suave",
      f"\n    nasceu com filtro={herdeiro['filtro']!r}")
checa("herdar nao trava: o corte novo segue editavel",
      main.definir_item(mt["id"], herdeiro["posicao"], {"video_y": -80})["video_y"] == -80)
main.remover_item(mt["id"], herdeiro["posicao"])
mt["itens"][2]["video_y"] = 0
mt["itens"][2]["filtro"] = "Nenhum"

primeiro = main.criar_ranking(CreateRankingRequest(titulo_geral="z", tipo="montagem"))
checa("primeiro corte de uma montagem vazia nasce no default do preview (150)",
      main.adicionar_item(primeiro["id"])["video_y"] == 150)
main.lista_rankings.remove(primeiro)

for it, titulo in zip(mt["itens"], ["primeiro", "segundo", "terceiro"]):
    it["titulo_item"] = titulo

main.remover_item(mt["id"], 2)
checa("apagar o corte do meio renumera para 1..N",
      [it["posicao"] for it in mt["itens"]] == [1, 2],
      f"\n    ficou {[it['posicao'] for it in mt['itens']]}")
checa("renumerar nao embaralha o conteudo dos cortes",
      [it["titulo_item"] for it in mt["itens"]] == ["primeiro", "terceiro"],
      f"\n    ficou {[it['titulo_item'] for it in mt['itens']]}")
checa("quantidade cai junto", mt["quantidade"] == 2,
      f"\n    quantidade={mt['quantidade']}")

erro_404 = None
try:
    main.remover_item(mt["id"], 99)
except Exception as e:
    erro_404 = e
checa("apagar posicao inexistente da 404",
      erro_404 is not None and getattr(erro_404, "status_code", None) == 404,
      f"\n    levantou: {erro_404!r}")

# Sequencia exata que a extensao dispara a cada Enter no YouTube:
# cria o corte, grava titulo/link/trim nele, cria o proximo.
print("\nfluxo do Enter (ponta a ponta):")
main.lista_rankings.clear()
fluxo = main.criar_ranking(CreateRankingRequest(titulo_geral="melhores momentos", tipo="montagem"))
main.obter_duracao = lambda link: 120.0        # nao bate no yt-dlp durante o teste

erro_fluxo = None
try:
    for n, titulo in enumerate(["golaco", "defesaca", "frango"], start=1):
        corte = main.adicionar_item(fluxo["id"])
        main.definir_item(fluxo["id"], corte["posicao"], {
            "link": f"https://www.youtube.com/watch?v=video{n}",
            "titulo_item": titulo,
            "trim_inicio_s": 10.0 * n,
            "trim_fim_s": 10.0 * n + 8.0,
        })
except Exception as e:
    erro_fluxo = e

checa("tres Enters nao levantam excecao", erro_fluxo is None,
      f"\n    levantou: {type(erro_fluxo).__name__}: {erro_fluxo}")
checa("os tres cortes ficaram gravados na ordem",
      [it["titulo_item"] for it in fluxo["itens"]] == ["golaco", "defesaca", "frango"],
      f"\n    ficou {[it['titulo_item'] for it in fluxo['itens']]}")
checa("cada corte guardou seu proprio recorte",
      [(it["trim_inicio_s"], it["trim_fim_s"]) for it in fluxo["itens"]]
      == [(10.0, 18.0), (20.0, 28.0), (30.0, 38.0)],
      f"\n    ficou {[(it['trim_inicio_s'], it['trim_fim_s']) for it in fluxo['itens']]}")
checa("montagem sem limite de 3/4/5 (RANKING_QUANTIDADES)",
      len(fluxo["itens"]) == 3 and main.adicionar_item(fluxo["id"])["posicao"] == 4,
      f"\n    ficou com {len(fluxo['itens'])}")


# ── 2. Desenho da faixa de texto ──────────────────────────────────────────────

print("\ndesenho da faixa:")
base = {"font": "Padrão", "itens_y": 820, "esquema_cores": "colorido",
        "ordem": "decrescente",
        "itens": [{"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
                  {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
                  {"posicao": 3, "titulo_item": "terceiro", "link": "http://y/3"}]}
como_ranking = dict(base, tipo="ranking")
como_montagem = dict(base, tipo="montagem")
item_3 = base["itens"][2]

checa("montagem nao desenha texto por corte",
      rp._render_lista_png(como_montagem, item_3, 3) is None,
      f"\n    devolveu {rp._render_lista_png(como_montagem, item_3, 3)!r}")
checa("titulo_item preenchido tambem nao vai a tela na montagem",
      rp._render_lista_png(dict(como_montagem), {"posicao": 1, "titulo_item": "Perfeito"}, 1) is None)

png_ranking = rp._render_lista_png(como_ranking, item_3, 3)
checa("ranking mantem a lista numerada (3 itens = 3 bandas)",
      png_ranking is not None and bandas_de_tinta(png_ranking) == 3,
      f"\n    bandas={bandas_de_tinta(png_ranking) if png_ranking else 'sem png'}")


# ── Titulo geral: quebra de linha ─────────────────────────────────────────────
#
# O titulo do ranking/montagem e desenhado em 85px, mas gerar_titulo_clip
# quebrava em TITLE_WIDTH_RATIO (0.85 = 918px), calibrado para os 56px do
# pipeline de video. Sobravam 898px uteis e frases comuns nao cabiam:
# "MELHORES MOMENTOS" mede 946px e virava duas linhas sozinha.

print("\nquebra de linha do titulo geral:")


def linhas_do_titulo(texto):
    rk = {"tipo": "montagem", "font": "Padrão", "titulo_geral": texto,
          "cor_titulo": "Branco", "titulo_borda": True}
    png = rp._render_title_png(rk, {})
    return bandas_de_tinta(png) if png else 0


for texto, esperado in [("MELHORES MOMENTOS", 1),
                        ("EU NÃO ACREDITO QUE\nELE FEZ ISSO...", 2),
                        # Nao cabia com 85px/0.94; passou a caber com 78px/0.96.
                        ("OS MELHORES MOMENTOS", 1),
                        ("MELHORES MOMENTOS DO ANO", 2)]:
    obtido = linhas_do_titulo(texto)
    checa(f"{texto.splitlines()[0][:28]!r} -> {esperado} linha(s)", obtido == esperado,
          f"\n    saiu com {obtido}")

checa("titulo vazio nao desenha nada", linhas_do_titulo("   ") == 0)


# ── Escala do modo "Vertical (Shorts)" ────────────────────────────────────────
#
# Era 0.937 (herdado de VIDEO_SCALE_RATIO_VERTICAL), deixando ~34px de sobra de
# cada lado para aparecer a borda que a mascara antiga desenhava. A mascara
# atual nao tem borda, entao o clipe vai de parede a parede.
#
# A escala tambem tinha que passar a ser travada pela LARGURA: quando era pela
# altura, um clipe mais alto que 9:16 encolhia e sobrava borda lateral mesmo
# com ratio 1.0.

print("\nescala do modo shorts (parede a parede):")

from config import WIDTH, HEIGHT, RANKING_SHORTS_SCALE_RATIO


def largura_do_clipe(iw, ih):
    """Reproduz o scale={scale_w}:-2 que o filtro do modo shorts aplica."""
    return int(WIDTH * RANKING_SHORTS_SCALE_RATIO)


checa("ratio do modo shorts e 1.0 (sem moldura)", RANKING_SHORTS_SCALE_RATIO == 1.0,
      f"\n    esta em {RANKING_SHORTS_SCALE_RATIO}")

for nome, (iw, ih) in {"Short 9:16": (1080, 1920),
                       "Reel mais alto que 9:16": (1080, 2340),
                       "Quadrado 1:1": (1080, 1080),
                       "Paisagem 16:9": (1920, 1080)}.items():
    checa(f"{nome}: sem sobra lateral", largura_do_clipe(iw, ih) == WIDTH,
          f"\n    clipe com {largura_do_clipe(iw, ih)}px num quadro de {WIDTH}px")

alt_9_16 = round(WIDTH * 1920 / 1080 / 2) * 2
checa("Short 9:16 encaixa exato, sem corte nem faixa preta", alt_9_16 == HEIGHT,
      f"\n    altura resultante {alt_9_16} para um quadro de {HEIGHT}")

# Roda o filtro de verdade no ffmpeg e mede se sobrou coluna preta na lateral.
# E o unico jeito de provar que a escala trava pela largura: um clipe mais alto
# que 9:16 passava no teste aritmetico acima e ainda assim saia com borda,
# porque a escala antiga era feita pela altura.

def colunas_pretas_na_lateral(iw, ih):
    """Monta um clipe iw x ih, aplica o filtro do modo shorts, mede as bordas."""
    import subprocess, tempfile as _tf
    from config import RANKING_FPS
    scale_w = int(WIDTH * RANKING_SHORTS_SCALE_RATIO)
    quadro = os.path.join(_tf.mkdtemp(prefix="mt_shorts_"), "f.png")
    filtro = (
        f"color=c=black:s={WIDTH}x{HEIGHT}:r={RANKING_FPS}[bg_black];"
        f"[0:v]scale={scale_w}:-2:flags=lanczos[vid];"
        f"[bg_black][vid]overlay=(W-w)/2:(H-h)/2+0:shortest=1[cur]"
    )
    # Fonte vermelha solida de proposito: com testsrc o proprio padrao tem
    # regioes pretas e nao daria para separar borda de conteudo.
    r = subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", f"color=c=red:size={iw}x{ih}:rate=1:duration=1",
         "-filter_complex", filtro, "-map", "[cur]", "-frames:v", "1", quadro],
        capture_output=True, timeout=120)
    if r.returncode != 0 or not os.path.exists(quadro):
        return f"ffmpeg falhou: {r.stderr.decode('utf-8', 'replace')[-200:]}"

    from PIL import Image
    img = Image.open(quadro).convert("RGB")
    meio = img.height // 2
    esq = next(x for x in range(img.width) if img.getpixel((x, meio)) != (0, 0, 0))
    dir_ = next(x for x in range(img.width - 1, -1, -1) if img.getpixel((x, meio)) != (0, 0, 0))
    return (esq, img.width - 1 - dir_)


for nome, (iw, ih) in {"Short 9:16": (1080, 1920),
                       "Reel mais alto que 9:16": (1080, 2340),
                       "Paisagem 16:9": (1920, 1080)}.items():
    bordas = colunas_pretas_na_lateral(iw, ih)
    checa(f"{nome}: render real sem coluna preta na lateral", bordas == (0, 0),
          f"\n    sobrou {bordas} (esquerda, direita) em pixels")


# ── 3. Ordem dos cortes ───────────────────────────────────────────────────────

print("\nordem no video:")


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


ordem_rk = ordem_processada(dict(como_ranking))
ordem_mt = ordem_processada(dict(como_montagem))
checa("ranking decrescente continua saindo 3, 2, 1", ordem_rk == [3, 2, 1],
      f"\n    saiu {ordem_rk}")
checa("montagem ignora 'decrescente' e sai 1, 2, 3", ordem_mt == [1, 2, 3],
      f"\n    saiu {ordem_mt}")


# ── 4. Corte vazio no fim ─────────────────────────────────────────────────────
#
# O fluxo do Enter SEMPRE deixa um corte vazio sobrando no fim: ao nomear o
# ultimo corte real, a extensao ja cria o proximo, que fica esperando link.
# Como montar_item devolve None para item sem link e montar_ranking trata
# qualquer item que falhou como fatal, toda montagem morria com
# "falha ao montar item (link inválido?)" na posicao do corte vazio.

print("\ncorte vazio sobrando (fluxo normal do Enter):")

com_vazio = dict(base, tipo="montagem", itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
    {"posicao": 3, "titulo_item": "", "link": ""},     # criado pelo ultimo Enter
])
ordem_vazio = ordem_processada(com_vazio)
checa("montagem renderiza os cortes reais e ignora o vazio do fim",
      ordem_vazio == [1, 2],
      f"\n    chegou na emenda: {ordem_vazio} (vazio = abortou tudo)")

vazio_no_meio = dict(base, tipo="montagem", itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "nunca preenchi", "link": ""},
    {"posicao": 3, "titulo_item": "terceiro", "link": "http://y/3"},
])
checa("corte vazio no meio tambem e so pulado",
      ordem_processada(vazio_no_meio) == [1, 3],
      f"\n    chegou na emenda: {ordem_processada(vazio_no_meio)}")

so_vazios = dict(base, tipo="montagem", itens=[{"posicao": 1, "titulo_item": "", "link": ""}])
checa("montagem sem nenhum corte com link desiste (nao ha o que emendar)",
      rp.montar_ranking(so_vazios, lambda ev: None) is None)

# O ranking tambem cresce a cada Enter, entao tambem herda a sobra vazia do
# fim. So que ali os dois casos se separam: sobra no fim e artefato do atalho,
# buraco no meio furaria a numeracao da lista lateral.
rk_sobra_no_fim = dict(base, tipo="ranking", itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "segundo", "link": "http://y/2"},
    {"posicao": 3, "titulo_item": "", "link": ""},     # criada pelo ultimo Enter
])
checa("ranking descarta a posicao vazia do fim",
      ordem_processada(rk_sobra_no_fim) == [2, 1],
      f"\n    chegou na emenda: {ordem_processada(rk_sobra_no_fim)}")

rk_vazio_no_meio = dict(base, tipo="ranking", itens=[
    {"posicao": 1, "titulo_item": "primeiro", "link": "http://y/1"},
    {"posicao": 2, "titulo_item": "", "link": ""},
    {"posicao": 3, "titulo_item": "terceiro", "link": "http://y/3"},
])
checa("ranking com posicao vazia no meio continua falhando alto",
      ordem_processada(rk_vazio_no_meio) == [],
      f"\n    chegou na emenda: {ordem_processada(rk_vazio_no_meio)}")


print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
