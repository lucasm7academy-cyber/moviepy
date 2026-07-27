"""
Teste comportamental do modo 'ducking': mede se a musica realmente recua
quando ha voz no clipe.

Monta clipes de 6s cujo audio simula voz em 0-2s e 4-6s, com silencio em
2-4s. A musica e um tom continuo numa frequencia distinta, para poder ser
medida isolada por bandpass.

  voz    = 1000 Hz  (dentro da banda 200-4000 Hz que o gatilho escuta)
  musica = 6000 Hz  (fora da banda do gatilho, medivel separadamente)

IMPORTANTE - por que os niveis de voz importam:
A primeira versao deste teste usava um tom em ESCALA CHEIA como voz. Isso
mede um cenario que nao existe: fala real vive entre -12 e -20 dB. O ajuste
que parecia certo naquela medicao dava duck praticamente zero na faixa real,
e a musica nao abaixava nos videos. Por isso agora medimos na faixa realista
e travamos tambem o caso da fala baixa.

Rodar:  backend/venv/Scripts/python.exe backend/test_trilha_ducking_audio.py
"""
import os
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from video_processor import _filtro_trilha

FFMPEG = r"C:/Users/78787/Documents/ffmpeg/bin/ffmpeg"

# Fala normal (~-16 dB): tem que abaixar de forma audivel, sem sumir.
NIVEL_FALA_NORMAL = 0.15
DUCK_NORMAL_MIN_DB = 8.0
DUCK_NORMAL_MAX_DB = 16.0

# Fala baixa (~-20 dB): primeira queixa do Lucas - o duck media 0.00 dB e a
# musica simplesmente nao abaixava. Guarda de regressao da sensibilidade.
NIVEL_FALA_BAIXA = 0.1
DUCK_BAIXA_MIN_DB = 6.0

# Segunda queixa: com ratio=4 a musica sumia durante a fala, ficando MAIS
# baixa do que no modo 50_50 fixo. Nao faz sentido o modo "dinamico" deixar a
# musica menos audivel que o modo simples, entao isso vira criterio.
# Tolerancia de 2 dB para ruido de medicao do AAC.
TOLERANCIA_VS_FIXO_DB = 2.0

# Terceira queixa ("muito pouca musica"): faltava medir o clipe com som de
# fundo CONTINUO e sem fala — gameplay, live, musica propria do clipe. Com o
# threshold no piso, qualquer som dispara o duck, entao a trilha ficava
# abaixada o tempo todo e o modo dinamico soava so como "musica baixa".
# O duck aqui tem que ser bem menor que o da fala, senao nao ha o que
# distinguir: se fundo e fala derrubam igual, o ducking perdeu a funcao.
NIVEL_FUNDO_CONTINUO = 0.03          # ~-30 dB, sem fala nenhuma
DUCK_FUNDO_MAX_DB = 4.0

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def run(cmd):
    r = subprocess.run(cmd, capture_output=True)
    if r.returncode != 0:
        print(r.stderr.decode("utf-8", errors="replace")[-800:])
        raise SystemExit(f"ffmpeg falhou: {' '.join(cmd[:6])}...")


def medir(path, freq, inicio, dur):
    """mean_volume em dB da banda `freq`, na janela [inicio, inicio+dur]."""
    r = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-ss", str(inicio), "-t", str(dur),
         "-i", path, "-af", f"bandpass=f={freq}:w=200,volumedetect", "-f", "null", "-"],
        capture_output=True,
    )
    saida = r.stderr.decode("utf-8", errors="replace")
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", saida)
    if not m:
        raise SystemExit(f"nao consegui medir {path} @ {freq}Hz:\n{saida[-500:]}")
    return float(m.group(1))


tmp = tempfile.mkdtemp(prefix="duck_test_")
musica = os.path.join(tmp, "musica.mp3")

run([FFMPEG, "-y", "-loglevel", "error",
     "-f", "lavfi", "-i", "sine=frequency=6000:sample_rate=44100:duration=6",
     "-c:a", "libmp3lame", "-b:a", "192k", musica])


def renderiza(modo, nivel_voz, continuo=False):
    """
    Aplica `modo` no clipe e devolve (musica com voz, musica na pausa) em dB.

    continuo=True gera som o tempo todo, sem pausa nenhuma — o cenario do clipe
    de gameplay/live. Nesse caso a "pausa" de 2-4s tambem tem som, entao a
    diferenca entre as duas janelas nao serve; compare com o clipe mudo.
    """
    tag_clipe = f"{nivel_voz}_{int(continuo)}"
    clipe = os.path.join(tmp, f"clipe_{tag_clipe}.mp4")
    if not os.path.exists(clipe):
        vol = str(nivel_voz) if continuo else \
            f"'if(between(t,2,4),0,{nivel_voz})':eval=frame"
        run([FFMPEG, "-y", "-loglevel", "error",
             "-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=6",
             "-f", "lavfi", "-i",
             f"sine=frequency=1000:sample_rate=44100:duration=6,volume={vol}",
             "-c:v", "libx264", "-pix_fmt", "yuv420p",
             "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100", "-shortest", clipe])

    saida = os.path.join(tmp, f"saida_{modo}_{tag_clipe}.mp4")
    run([FFMPEG, "-y", "-loglevel", "error",
         "-i", clipe, "-stream_loop", "-1", "-i", musica,
         "-filter_complex", _filtro_trilha(modo),
         "-map", "0:v:0", "-map", "[final_a]",
         "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
         "-t", "6.000", saida])

    return medir(saida, 6000, 0.5, 1.0), medir(saida, 6000, 2.5, 1.0)


mus_normal_voz, mus_normal_pausa = renderiza("ducking", NIVEL_FALA_NORMAL)
mus_baixa_voz, mus_baixa_pausa = renderiza("ducking", NIVEL_FALA_BAIXA)
mus_fixo_voz, _ = renderiza("50_50", NIVEL_FALA_NORMAL)

# Fundo continuo x clipe mudo: quanto o duck derruba a trilha sem fala nenhuma.
mus_fundo, _ = renderiza("ducking", NIVEL_FUNDO_CONTINUO, continuo=True)
mus_mudo, _ = renderiza("ducking", 0.0, continuo=True)

d_normal = mus_normal_pausa - mus_normal_voz
d_baixa = mus_baixa_pausa - mus_baixa_voz
d_fundo = mus_mudo - mus_fundo

print("=" * 68)
print(f"  duck com fala normal (~-16 dB):        {d_normal:7.2f} dB")
print(f"  duck com fala baixa   (~-20 dB):       {d_baixa:7.2f} dB")
print(f"  duck com fundo continuo (~-30 dB):     {d_fundo:7.2f} dB")
print(f"  musica durante a fala, modo ducking:   {mus_normal_voz:7.2f} dB")
print(f"  musica durante a fala, modo 50_50:     {mus_fixo_voz:7.2f} dB")
print(f"  musica nas pausas:                     {mus_normal_pausa:7.2f} dB")
print("=" * 68)

print("fala normal:")
checa(f"abaixa o suficiente (>= {DUCK_NORMAL_MIN_DB} dB)", d_normal >= DUCK_NORMAL_MIN_DB,
      f"(mediu {d_normal:.2f} dB — suba a sensibilidade baixando TRILHA_DUCK_THRESHOLD)")
checa(f"nao some por completo (<= {DUCK_NORMAL_MAX_DB} dB)", d_normal <= DUCK_NORMAL_MAX_DB,
      f"(mediu {d_normal:.2f} dB — suba TRILHA_DUCK_THRESHOLD para suavizar)")

print("fala baixa (regressao: sensibilidade):")
checa(f"ainda abaixa de forma audivel (>= {DUCK_BAIXA_MIN_DB} dB)", d_baixa >= DUCK_BAIXA_MIN_DB,
      f"(mediu {d_baixa:.2f} dB — bug antigo: em item com fala baixa a musica nao abaixava)")

print("fundo continuo (regressao: 'muito pouca musica'):")
checa(f"quase nao abaixa sem fala (<= {DUCK_FUNDO_MAX_DB} dB)", d_fundo <= DUCK_FUNDO_MAX_DB,
      f"(mediu {d_fundo:.2f} dB — em clipe de gameplay/live a trilha fica "
      f"abaixada o tempo todo; baixe TRILHA_DUCK_RATIO)")
checa("fundo abaixa bem menos que a fala", d_fundo < d_normal - 3.0,
      f"(fundo {d_fundo:.2f} dB vs fala {d_normal:.2f} dB — se derrubam parecido, "
      f"o ducking nao esta distinguindo fala de barulho)")

print("regressao: nao pode sumir mais que o modo fixo:")
checa("musica durante a fala >= a do modo 50_50",
      mus_normal_voz >= mus_fixo_voz - TOLERANCIA_VS_FIXO_DB,
      f"(ducking {mus_normal_voz:.2f} dB vs fixo {mus_fixo_voz:.2f} dB — "
      f"baixe TRILHA_DUCK_RATIO para a musica sumir menos)")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
