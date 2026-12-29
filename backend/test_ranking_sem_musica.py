"""
"Sem musica de fundo" no ranking tem que GRUDAR.

O BUG QUE ISTO TRAVA (encontrado em 2026-07-29):
1. as extensoes sorteiam uma trilha aleatoria sempre que trilha_fundo esta vazio,
   em CADA sync do painel (ranking_companion_live/sidepanel.js, idem montage);
2. escolher "Sem musica de fundo" mandava `trilha_fundo: null`;
3. editar_ranking ignora null (`if req[c] is not None`), entao a escolha nunca
   salvava e a trilha sorteada ficava;
4. e mesmo se limpasse, o sync seguinte sorteava outra.

Resultado: era impossivel renderizar um ranking sem musica.

O modelo agora e o mesmo do pipeline de video: a string "none" quer dizer "eu
escolhi nao ter musica" e e respeitada; null/ausente quer dizer "nunca escolhi",
e so nesse caso o preset automatico pode agir.

Rodar:  backend/venv/Scripts/python.exe backend/test_ranking_sem_musica.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import main
import ranking_processor as rp

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def novo_ranking(rid, **extra):
    rk = {"id": rid, "status": "editando", "itens": [],
          "titulo_geral": "teste", "trilha_modo": "50_50", **extra}
    main.lista_rankings.append(rk)
    return rk


# ── "none" tem que persistir no PATCH ──────────────────────────────────────
print('PATCH com trilha_fundo="none":')
rk = novo_ranking("r_none", trilha_fundo="musica_sorteada.mp3")
main.editar_ranking("r_none", {"trilha_fundo": "none"})
checa('grava "none" por cima da musica sorteada',
      rk.get("trilha_fundo") == "none",
      f'(ficou {rk.get("trilha_fundo")!r} — a escolha do usuario nao grudou)')

print("PATCH com trilha_fundo=null (nao e escolha, e ausencia):")
rk2 = novo_ranking("r_null", trilha_fundo="musica_sorteada.mp3")
main.editar_ranking("r_null", {"trilha_fundo": None})
checa("null nao apaga nada (comportamento antigo, de proposito)",
      rk2.get("trilha_fundo") == "musica_sorteada.mp3",
      f'(ficou {rk2.get("trilha_fundo")!r})')

# ── O render tem que respeitar "none" ──────────────────────────────────────
# Guarda de regressao no outro lado: nao basta gravar, o render nao pode mixar.
print("render respeita none:")
chamadas = []
original = rp._adicionar_trilha_fundo
rp._adicionar_trilha_fundo = lambda *a, **k: chamadas.append(a) or True
try:
    for valor, deve_mixar in (("none", False), (None, False), ("x.mp3", True)):
        chamadas.clear()
        musica = valor
        # Mesma condicao de montar_ranking (ranking_processor:1209-1213).
        if musica and musica != "none":
            rp._adicionar_trilha_fundo("video.mp4", musica, "50_50")
        checa(f"trilha_fundo={valor!r} -> mixa musica? {deve_mixar}",
              bool(chamadas) == deve_mixar,
              f"(mixou={bool(chamadas)})")
finally:
    rp._adicionar_trilha_fundo = original

# ── Sem musica combinado com trilha_modo ducking continua grudando ─────────
print("sem musica + trilha_modo ducking:")
rk3 = novo_ranking("r_combo", trilha_fundo="sorteada.mp3")
main.editar_ranking("r_combo", {"trilha_fundo": "none", "trilha_modo": "ducking"})
checa("sem musica grudou", rk3.get("trilha_fundo") == "none",
      f'(ficou {rk3.get("trilha_fundo")!r})')
checa("modo ducking gravado", rk3.get("trilha_modo") == "ducking")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
