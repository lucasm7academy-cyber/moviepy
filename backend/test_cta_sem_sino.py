"""
O CTA final leva SO a locucao — o sino de notificacao (Plinnn) saiu.

COMO O "SINO SUMIU" E MEDIDO SEM DEPENDER DO MP3 REAL:
notificacao.MP3 e um som real, sem assinatura de frequencia limpa para medir. Em
vez de tentar medir o arquivo de verdade, o teste aponta SFX_DIR para um temp e
planta ali um notificacao.MP3 sintetico: um tom puro de 7000 Hz. Se o CTA ainda
mixar o sino, aparece energia em 7000 Hz na saida; se nao mixar, aquela banda
fica no piso. Deterministico e independente do conteudo do arquivo real.

O arquivo notificacao.MP3 NAO foi apagado do projeto: ele segue sendo opcao de
som de hook e de transicao (config.HOOK_SOM_OPCOES, ranking_processor:828). O que
mudou e so o CTA nao usar mais.

Rodar:  backend/venv/Scripts/python.exe backend/test_cta_sem_sino.py
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import config
import video_processor as vp

FFMPEG = r"C:/Users/78787/Documents/ffmpeg/bin/ffmpeg"

FREQ_SINO = 7000        # tom plantado no lugar do notificacao.MP3
FREQ_ORIGINAL = 1000    # audio do video, para checar o ducking do CTA

DUR_VIDEO = 6.0
CTA_DUR = 2.4           # o CTA comeca em dur - 2.4 (video_processor)

# POR QUE A MEDICAO E DIFERENCIAL E NAO UM LIMIAR ABSOLUTO:
# a primeira versao deste teste exigia a banda de 7000 Hz abaixo de -70 dB,
# assumindo que sem o sino ela cairia no piso. Nao cai: a locucao cta_segue_nois
# tem sibilancia propria ali (-58.3 dB medidos no arquivo sozinho), e ela entra
# com volume=2.2. O teste falhava com o codigo JA correto.
#
# Entao a medicao compara dois renders identicos, um com notificacao.MP3
# presente no SFX_DIR e outro sem o arquivo. Se o sino nao e mais mixado, os dois
# medem igual — independente do que a locucao tenha naquela banda.
TOLERANCIA_DIFERENCA_DB = 1.0

# Guarda absoluta, com o historico medido: com o sino mixado dava -22.10 dB;
# sem ele, -57.60 dB (so a sibilancia da locucao). -45 separa os dois casos.
LIMITE_SINO_AUSENTE_DB = -45.0

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def run(cmd):
    r = subprocess.run(cmd, capture_output=True, timeout=120)
    if r.returncode != 0:
        print(r.stderr.decode("utf-8", errors="replace")[-600:])
        raise SystemExit(f"ffmpeg falhou: {' '.join(cmd[:6])}...")


def medir(path, freq, inicio, dur):
    r = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-ss", str(inicio), "-t", str(dur),
         "-i", path, "-af", f"bandpass=f={freq}:w=200,volumedetect",
         "-f", "null", "-"],
        capture_output=True,
    )
    saida = r.stderr.decode("utf-8", errors="replace")
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", saida)
    if not m:
        raise SystemExit(f"nao consegui medir {path} @ {freq}Hz:\n{saida[-400:]}")
    return float(m.group(1))


tmp = tempfile.mkdtemp(prefix="cta_test_")
sfx_falso = os.path.join(tmp, "sfx")
os.makedirs(sfx_falso)

# A locucao real, porque e ela que TEM que continuar entrando.
voz_real = os.path.join(config.SFX_DIR, "cta_segue_nois.mp3")
if not os.path.exists(voz_real):
    print("cta_segue_nois.mp3 nao existe neste ambiente. Pulando.")
    sys.exit(0)
shutil.copy2(voz_real, os.path.join(sfx_falso, "cta_segue_nois.mp3"))

# Sino sintetico: tom puro de 7000 Hz, para poder ser medido isolado.
sino_falso = os.path.join(sfx_falso, "notificacao.MP3")
run([FFMPEG, "-y", "-loglevel", "error", "-f", "lavfi", "-i",
     f"sine=frequency={FREQ_SINO}:sample_rate=44100:duration=2",
     "-c:a", "libmp3lame", "-b:a", "192k", sino_falso])


def monta_video(destino):
    run([FFMPEG, "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", f"color=c=navy:s=320x180:r=30:d={DUR_VIDEO}",
         "-f", "lavfi", "-i",
         f"sine=frequency={FREQ_ORIGINAL}:sample_rate=44100:duration={DUR_VIDEO}",
         "-c:v", "libx264", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
         "-shortest", destino])


inicio_cta = DUR_VIDEO - CTA_DUR

# ── Com o sino presente no SFX_DIR: nao pode ser mixado ────────────────────
print("sino presente no SFX_DIR mas nao usado:")
video = os.path.join(tmp, "clipe.mp4")
monta_video(video)
orig_sfx = config.SFX_DIR
config.SFX_DIR = sfx_falso
try:
    ok = vp.adicionar_cta_final_audio(video)
finally:
    config.SFX_DIR = orig_sfx

checa("CTA aplicado com sucesso", ok is True)

# ── Sem o arquivo do sino: nao pode mais ser dependencia ───────────────────
print("sino ausente do SFX_DIR:")
os.unlink(sino_falso)
video2 = os.path.join(tmp, "clipe2.mp4")
monta_video(video2)
config.SFX_DIR = sfx_falso
try:
    ok2 = vp.adicionar_cta_final_audio(video2)
finally:
    config.SFX_DIR = orig_sfx

checa("CTA funciona sem o notificacao.MP3", ok2 is True,
      "(o arquivo do sino ainda e exigido — antes um SFX_DIR sem ele fazia o "
      "CTA devolver False e o video sair sem locucao nenhuma)")

# ── Medicoes ───────────────────────────────────────────────────────────────
if ok and ok2:
    sino_com = medir(video, FREQ_SINO, inicio_cta, CTA_DUR)
    sino_sem = medir(video2, FREQ_SINO, inicio_cta, CTA_DUR)
    orig_antes = medir(video, FREQ_ORIGINAL, 0.5, 1.0)
    orig_no_cta = medir(video, FREQ_ORIGINAL, inicio_cta + 0.1, 1.0)
    diff = abs(sino_com - sino_sem)

    print(f"  banda 7000 Hz, arquivo do sino PRESENTE : {sino_com:7.2f} dB")
    print(f"  banda 7000 Hz, arquivo do sino AUSENTE  : {sino_sem:7.2f} dB")
    print(f"  diferenca entre os dois                 : {diff:7.2f} dB")
    print(f"  audio original (1000 Hz) antes do CTA   : {orig_antes:7.2f} dB")
    print(f"  audio original (1000 Hz) durante o CTA  : {orig_no_cta:7.2f} dB")

    checa(f"ter o arquivo do sino nao muda o mix (<= {TOLERANCIA_DIFERENCA_DB} dB)",
          diff <= TOLERANCIA_DIFERENCA_DB,
          f"(diferenca de {diff:.2f} dB — o notificacao.MP3 ainda esta entrando "
          f"no mix quando existe)")
    checa(f"banda do sino no nivel da locucao (<= {LIMITE_SINO_AUSENTE_DB} dB)",
          sino_com <= LIMITE_SINO_AUSENTE_DB,
          f"(mediu {sino_com:.2f} dB — com o sino mixado media -22 dB)")
    # Regressao: tirar o sino nao pode ter levado o ducking embora. O filtro
    # abaixa o original para 0.15 (~-16 dB) na janela do CTA.
    checa("audio original continua abaixado no CTA",
          orig_antes - orig_no_cta >= 10.0,
          f"(caiu so {orig_antes - orig_no_cta:.2f} dB — o ducking do CTA "
          f"quebrou junto com a remocao do sino)")
    checa("a locucao entrou mesmo sem o sino",
          medir(video2, FREQ_ORIGINAL, inicio_cta + 0.1, 1.0)
          < medir(video2, FREQ_ORIGINAL, 0.5, 1.0) - 10.0,
          "(o ducking nao aconteceu, sinal de que o CTA nao foi aplicado)")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
