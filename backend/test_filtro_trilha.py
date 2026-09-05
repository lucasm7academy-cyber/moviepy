"""
Testes do montador de filtro da trilha de fundo (_filtro_trilha).

Sem pytest de propósito: o projeto não tem infra de teste e não vale
adicionar dependência só por isso.

Rodar:  backend/venv/Scripts/python.exe backend/test_filtro_trilha.py
Sai com código 0 se tudo passar, 1 se algo falhar.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from video_processor import _audio_do_clipe_e_usado, _filtro_trilha
from config import TRILHA_VOL_DUCK, TRILHA_VOL_FIXO

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


# As duas strings abaixo sao EXATAMENTE o que o codigo produzia antes da
# refatoracao. Se mudarem, o comportamento dos modos existentes mudou.
ESPERADO_100 = (
    "[1:a]volume=1.0[mus];"
    "[0:a][mus]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[final_a]"
)
ESPERADO_FIXO = (
    f"[1:a]volume={TRILHA_VOL_FIXO}[mus];"
    "[0:a][mus]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[final_a]"
)

print("modo 100_musica:")
checa("grafo identico ao original", _filtro_trilha("100_musica") == ESPERADO_100,
      f"\n    veio: {_filtro_trilha('100_musica')}")

print("modo 50_50:")
checa("grafo identico ao original", _filtro_trilha("50_50") == ESPERADO_FIXO,
      f"\n    veio: {_filtro_trilha('50_50')}")

print("modo desconhecido:")
checa("cai no comportamento do 50_50", _filtro_trilha("modo_que_nao_existe") == ESPERADO_FIXO,
      f"\n    veio: {_filtro_trilha('modo_que_nao_existe')}")
checa("string vazia cai no 50_50", _filtro_trilha("") == ESPERADO_FIXO)

print("modo ducking:")
g = _filtro_trilha("ducking")
checa("duplica o audio do clipe com asplit", "asplit=2" in g, f"\n    veio: {g}")
checa("filtra o gatilho na banda vocal grave", "highpass=f=200" in g)
checa("filtra o gatilho na banda vocal aguda", "lowpass=f=4000" in g)
checa("usa sidechaincompress", "sidechaincompress=" in g)
# Le a constante em vez de fixar o numero: o nivel base e calibrado por ouvido
# em test_trilha_ducking_audio.py e ja mudou tres vezes. O que este teste tem
# que garantir e que o filtro USA a constante, nao qual valor ela tem hoje.
checa("musica entra no nivel base de ducking", f"volume={TRILHA_VOL_DUCK}[mus]" in g,
      f"\n    veio: {g}")
checa("saida continua sendo [final_a]", g.endswith("[final_a]"))
checa("voz entra na mistura sem atenuacao", "[voz][mus_duck]amix" in g)
checa("nao vaza rotulo intermediario", g.count("[final_a]") == 1)

print("modos existentes seguem sem sidechain:")
checa("100_musica sem sidechain", "sidechaincompress" not in _filtro_trilha("100_musica"))
checa("50_50 sem sidechain", "sidechaincompress" not in _filtro_trilha("50_50"))

# ── _audio_do_clipe_e_usado: quem decide se vale gastar GPU limpando ────────
#
# Espelha a regra da composicao (`vol_orig = 0.0` so quando ha trilha E o modo
# e 100_musica). Se esta funcao errar para o lado do False, o item passa sem
# limpeza e a musica com copyright vai para o video calada — o pior dos dois
# erros, porque o usuario confia no botao. Por isso o caso "sem trilha" esta
# travado aqui: o default de musica_modo e 100_musica, o que faz "sem musica"
# parecer que muta o clipe quando na verdade ele entra a 100%.
print("_audio_do_clipe_e_usado — descarta o audio do clipe:")
checa("trilha + 100_musica: nao usa o audio",
      _audio_do_clipe_e_usado({"musica_fundo": "x.mp3", "musica_modo": "100_musica"}) is False)

print("_audio_do_clipe_e_usado — usa o audio do clipe:")
checa("trilha + ducking",
      _audio_do_clipe_e_usado({"musica_fundo": "x.mp3", "musica_modo": "ducking"}) is True)
checa("trilha + 50_50",
      _audio_do_clipe_e_usado({"musica_fundo": "x.mp3", "musica_modo": "50_50"}) is True)
checa("sem trilha (musica_fundo='none') apesar do modo 100_musica",
      _audio_do_clipe_e_usado({"musica_fundo": "none", "musica_modo": "100_musica"}) is True,
      "(sem trilha o clipe entra a 100% — o modo nao e nem consultado na composicao)")
checa("item sem as chaves nenhuma", _audio_do_clipe_e_usado({}) is True)
checa("musica_fundo vazia conta como sem trilha",
      _audio_do_clipe_e_usado({"musica_fundo": "", "musica_modo": "100_musica"}) is True)
checa("musica_modo None conta como audio usado",
      _audio_do_clipe_e_usado({"musica_fundo": "x.mp3", "musica_modo": None}) is True,
      "(a composicao faz .get('musica_modo','100_musica'): com a chave presente "
      "valendo None o .get devolve None, NAO o default, entao vol_orig=1.0 e o "
      "clipe entra a 100%. Tratar None como 100_musica aqui pularia a limpeza "
      "de um item que usa o audio — musica com copyright passando calada.)")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
