"""
Teste comportamental de audio_cleaner.separar_audio: mede se a musica sai de
verdade e se a voz sobrevive.

POR QUE FALA REAL (Piper) E NAO UM TOM, como nos outros testes de audio:
os testes de trilha usam dois tons puros em frequencias distintas porque so
precisam medir volume. Aqui nao da: o Demucs decide o que e voz e o que e
instrumento pelo TIMBRE. Um seno de 1000 Hz nao tem nada de voz, entao o
modelo joga ele no instrumental junto com a "musica" — o teste falharia
apontando um bug que nao existe. Fala real e a unica entrada que faz o modelo
se comportar como se comporta em producao.

A "musica" continua sendo um tom, mas em 6000 Hz: fora da banda da fala, da
para medir isolada por bandpass sem contaminar a medicao da voz.

  voz    = Piper pt_BR-faber-medium (fala real, banda ~300-3000 Hz)
  musica = 6000 Hz continuo

Os DOIS modos sao medidos com a mesma mistura, um espelhando o outro:
  manter="voz"  → musica cai, voz sobrevive   (tira copyright)
  manter="sons" → voz cai, musica sobrevive   (tira narracao/comentarista)

DURACAO E CRITERIO, NAO DETALHE: o audio limpo e remuxado no lugar do
original com -c:v copy. Se o modelo devolver duracao diferente da entrada, o
video dessincroniza da voz — e um bug silencioso, que ninguem ve em teste de
volume. Por isso a duracao esta travada aqui.

Rodar:  backend/venv/Scripts/python.exe backend/test_audio_cleaner.py
"""
import os
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from audio_cleaner import caminho_cache, limpar_audio_do_video, separar_audio
from narration import PIPER_AVAILABLE, gerar_wav_titulo

FFMPEG = r"C:/Users/78787/Documents/ffmpeg/bin/ffmpeg"
FFPROBE = r"C:/Users/78787/Documents/ffmpeg/bin/ffprobe"

FREQ_MUSICA = 6000
FREQ_VOZ = 1000

# Nivel da fala em -16 dB (mesma faixa realista usada em
# test_trilha_ducking_audio) e musica audivel por baixo, em -20 dB. Nao uso
# escala cheia: clipe real nunca vem assim, e o modelo se comporta diferente
# com material clipado.
NIVEL_VOZ = 0.15
NIVEL_MUSICA = 0.10

# A musica tem que cair de forma inequivoca. 15 dB e uma queda que ja nao
# sobra nada audivel por baixo da fala; se cair menos que isso, o stem
# instrumental nao esta sendo descartado de verdade.
QUEDA_MUSICA_MIN_DB = 15.0

# A voz nao pode ser sacrificada junto. O modelo sempre come um pouco, e o
# reencode AAC mede alguns decimos — 6 dB e o limite onde ainda soa igual.
#
# CONTROLE NEGATIVO (rodado em 2026-07-29, RTX 3060 Ti): este limite de 6 dB
# nao e frouxo por acidente, ele distingue os dois casos de verdade. Medido na
# mesma mistura: o stem `vocals` perde 0.00 dB na banda de voz, e o
# instrumental (other+drums+bass) perde 25.40 dB — silencio digital. Ou seja,
# se o codigo pegasse o stem errado o check acusaria com folga de 19 dB. Sem
# esse controle o "ok" aqui nao provaria nada.
PERDA_VOZ_MAX_DB = 6.0

# Dessincronia: 50 ms ja e perceptivel em labial. Tolerancia de 1 frame a 30fps.
TOLERANCIA_DUR_S = 0.033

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


def medir(path, freq):
    """mean_volume em dB da banda `freq` no arquivo inteiro."""
    r = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-i", path,
         "-af", f"bandpass=f={freq}:w=200,volumedetect", "-f", "null", "-"],
        capture_output=True,
    )
    saida = r.stderr.decode("utf-8", errors="replace")
    m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", saida)
    if not m:
        raise SystemExit(f"nao consegui medir {path} @ {freq}Hz:\n{saida[-500:]}")
    return float(m.group(1))


def duracao(path):
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration",
         "-of", "default=nw=1:nk=1", path],
        capture_output=True,
    )
    return float(r.stdout.decode().strip())


if not PIPER_AVAILABLE:
    print("Piper indisponivel — este teste precisa de fala real. Pulando.")
    sys.exit(0)

tmp = tempfile.mkdtemp(prefix="cleaner_test_")

# ── Monta a entrada: fala real do Piper + tom de 6000 Hz por cima ──────────
wav_voz = gerar_wav_titulo(
    "Olha o que esse jogador fez na hora do aperto, simplesmente inacreditavel."
)
if not wav_voz or not os.path.exists(wav_voz):
    print("Piper nao gerou o wav de fala. Pulando.")
    sys.exit(0)

dur_voz = duracao(wav_voz)
mistura = os.path.join(tmp, "mistura.wav")
run([FFMPEG, "-y", "-loglevel", "error",
     "-i", wav_voz,
     "-f", "lavfi", "-i",
     f"sine=frequency={FREQ_MUSICA}:sample_rate=44100:duration={dur_voz:.3f}",
     "-filter_complex",
     f"[0:a]aresample=44100,volume={NIVEL_VOZ}[v];"
     f"[1:a]volume={NIVEL_MUSICA}[m];"
     f"[v][m]amix=inputs=2:duration=first:normalize=0[a]",
     "-map", "[a]", "-ac", "2", "-ar", "44100", mistura])

limpo = os.path.join(tmp, "limpo.wav")

mus_antes = medir(mistura, FREQ_MUSICA)
voz_antes = medir(mistura, FREQ_VOZ)

# ── Caso principal: separacao de uma mistura valida ────────────────────────
ok = separar_audio(mistura, limpo)

print("=" * 68)
checa("retorna True numa entrada valida", ok is True)

if not ok or not os.path.exists(limpo):
    print("  (separacao nao produziu saida — resto das medicoes impossivel)")
    print(f"\n{len(FALHAS)} falha(s)")
    sys.exit(1)

mus_depois = medir(limpo, FREQ_MUSICA)
voz_depois = medir(limpo, FREQ_VOZ)
queda_musica = mus_antes - mus_depois
perda_voz = voz_antes - voz_depois

print(f"  musica (6000 Hz)  antes {mus_antes:7.2f} dB -> depois {mus_depois:7.2f} dB"
      f"   queda {queda_musica:6.2f} dB")
print(f"  voz    (1000 Hz)  antes {voz_antes:7.2f} dB -> depois {voz_depois:7.2f} dB"
      f"   perda {perda_voz:6.2f} dB")
print(f"  duracao           antes {dur_voz:7.3f} s  -> depois {duracao(limpo):7.3f} s")
print("=" * 68)

checa(f"musica cai >= {QUEDA_MUSICA_MIN_DB} dB", queda_musica >= QUEDA_MUSICA_MIN_DB,
      f"(caiu {queda_musica:.2f} dB — o stem instrumental nao esta sendo descartado)")
checa(f"voz perde <= {PERDA_VOZ_MAX_DB} dB", perda_voz <= PERDA_VOZ_MAX_DB,
      f"(perdeu {perda_voz:.2f} dB — o modelo esta comendo a fala junto com a musica)")
checa(f"duracao preservada (+-{TOLERANCIA_DUR_S}s)",
      abs(duracao(limpo) - dur_voz) <= TOLERANCIA_DUR_S,
      f"(entrada {dur_voz:.3f}s vs saida {duracao(limpo):.3f}s — "
      f"o remux com -c:v copy vai dessincronizar o video)")

# ── Modo inverso: manter="sons" (joga a voz e o canto fora) ────────────────
#
# Espelho exato do caso acima. Os limites sao os MESMOS de proposito: se um modo
# separa bem, o outro tem que separar igual — sao os dois lados da mesma passada
# do modelo. Usar limites diferentes esconderia um lado ruim.
#
# ATENCAO ao ler este teste: este modo MANTEM a musica, inclusive a com
# copyright. Ele nao serve para escapar de claim, serve para tirar
# narracao/comentarista e ficar so com a ambiencia.
print("modo sons (joga a voz fora):")
so_sons = os.path.join(tmp, "so_sons.wav")
ok_sons = separar_audio(mistura, so_sons, manter="sons")
checa("retorna True", ok_sons is True)

if ok_sons and os.path.exists(so_sons):
    mus_sons = medir(so_sons, FREQ_MUSICA)
    voz_sons = medir(so_sons, FREQ_VOZ)
    queda_voz = voz_antes - voz_sons
    perda_musica = mus_antes - mus_sons

    print(f"  voz    (1000 Hz)  antes {voz_antes:7.2f} dB -> depois {voz_sons:7.2f} dB"
          f"   queda {queda_voz:6.2f} dB")
    print(f"  musica (6000 Hz)  antes {mus_antes:7.2f} dB -> depois {mus_sons:7.2f} dB"
          f"   perda {perda_musica:6.2f} dB")

    checa(f"voz cai >= {QUEDA_MUSICA_MIN_DB} dB", queda_voz >= QUEDA_MUSICA_MIN_DB,
          f"(caiu {queda_voz:.2f} dB — o stem de voz nao esta sendo descartado)")
    checa(f"musica perde <= {PERDA_VOZ_MAX_DB} dB", perda_musica <= PERDA_VOZ_MAX_DB,
          f"(perdeu {perda_musica:.2f} dB — os sons estao sumindo junto com a voz)")
    checa(f"duracao preservada (+-{TOLERANCIA_DUR_S}s)",
          abs(duracao(so_sons) - dur_voz) <= TOLERANCIA_DUR_S,
          f"(entrada {dur_voz:.3f}s vs saida {duracao(so_sons):.3f}s)")
    # Se os dois modos devolvessem a mesma coisa, os checks acima poderiam
    # passar por coincidencia num material facil. Isto trava que sao opostos.
    checa("as duas saidas sao de fato diferentes",
          abs(medir(limpo, FREQ_VOZ) - voz_sons) >= 10.0,
          "(os dois modos produziram audio parecido na banda de voz — "
          "provavelmente o parametro manter esta sendo ignorado)")

print("modo invalido:")
checa("manter desconhecido retorna False",
      separar_audio(mistura, os.path.join(tmp, "nunca.wav"), manter="xpto") is False,
      "(um modo com erro de digitacao tem que falhar alto, nao cair "
      "silenciosamente no default e entregar o oposto do pedido)")
checa("manter desconhecido nao deixa saida",
      not os.path.exists(os.path.join(tmp, "nunca.wav")))

# ── Cache: o modo TEM que entrar na chave ──────────────────────────────────
# Sem isso, trocar de modo reusaria o wav do modo anterior e entregaria
# exatamente o oposto do pedido, sem erro nenhum na tela.
print("chave de cache por modo:")
c_voz = caminho_cache(tmp, "abc123", 0.0, 12.0, manter="voz")
c_sons = caminho_cache(tmp, "abc123", 0.0, 12.0, manter="sons")
checa("voz e sons geram caminhos diferentes", c_voz != c_sons,
      f"(os dois deram {c_voz!r} — trocar o modo reusaria o wav errado)")
checa("os dois batem com o glob _stem_*.wav (contrato da limpeza em main.py)",
      "_stem_" in os.path.basename(c_voz) and c_voz.endswith(".wav")
      and "_stem_" in os.path.basename(c_sons) and c_sons.endswith(".wav"),
      f"(voz={os.path.basename(c_voz)}, sons={os.path.basename(c_sons)})")

# ── Falhas: precisam retornar False e nao deixar arquivo pela metade ───────
print("entrada invalida:")

fantasma = os.path.join(tmp, "nao_existe.wav")
saida_fantasma = os.path.join(tmp, "saida_fantasma.wav")
checa("arquivo inexistente retorna False",
      separar_audio(fantasma, saida_fantasma) is False)
checa("arquivo inexistente nao deixa saida", not os.path.exists(saida_fantasma))

lixo = os.path.join(tmp, "lixo.wav")
with open(lixo, "wb") as f:
    f.write(b"isso nao e audio" * 64)
saida_lixo = os.path.join(tmp, "saida_lixo.wav")
checa("arquivo corrompido retorna False", separar_audio(lixo, saida_lixo) is False)
checa("arquivo corrompido nao deixa saida parcial", not os.path.exists(saida_lixo))

# ══ limpar_audio_do_video: o que os pipelines de render chamam ════════════
#
# Substitui o audio do mp4 no lugar, com -c:v copy. Tres coisas tem que valer:
# a musica sai, o VIDEO nao e reencodado (senao perde qualidade a cada render
# e custa minutos), e falha nao pode destruir o arquivo de entrada.
print("limpar_audio_do_video:")


def md5_video(path):
    """md5 so do bitstream de video, sem reencodar — prova se houve reencode."""
    r = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-i", path,
         "-map", "0:v", "-c", "copy", "-f", "md5", "-"],
        capture_output=True,
    )
    return r.stdout.decode().strip()


def monta_video(destino, wav_audio):
    run([FFMPEG, "-y", "-loglevel", "error",
         "-f", "lavfi", "-i", f"color=c=blue:s=320x180:r=30:d={dur_voz:.3f}",
         "-i", wav_audio,
         "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
         "-b:a", "192k", "-ac", "2", "-ar", "44100", "-shortest", destino])


video = os.path.join(tmp, "clipe.mp4")
monta_video(video, mistura)

v_md5_antes = md5_video(video)
mus_video_antes = medir(video, FREQ_MUSICA)
cache = os.path.join(tmp, "clipe_0.00_4.00_voz.wav")

ok_video = limpar_audio_do_video(video, cache)
checa("retorna True num mp4 valido", ok_video is True)

if ok_video:
    checa(f"musica cai >= {QUEDA_MUSICA_MIN_DB} dB no mp4",
          mus_video_antes - medir(video, FREQ_MUSICA) >= QUEDA_MUSICA_MIN_DB,
          f"(caiu {mus_video_antes - medir(video, FREQ_MUSICA):.2f} dB)")
    checa("video NAO foi reencodado", md5_video(video) == v_md5_antes,
          "(o bitstream mudou — perdeu o -c:v copy, cada render vai degradar "
          "a imagem e custar minutos)")
    checa("gravou o cache", os.path.exists(cache))

# Cache: se o wav ja existe, o modelo tem que ser PULADO. Provo isso por
# comportamento, sem mock: ponho um tom de 3000 Hz no cache e verifico que ele
# aparece no video. Se o modelo tivesse rodado, 3000 Hz nao estaria la.
print("cache:")
video2 = os.path.join(tmp, "clipe2.mp4")
monta_video(video2, mistura)
cache_falso = os.path.join(tmp, "cache_plantado_voz.wav")
run([FFMPEG, "-y", "-loglevel", "error",
     "-f", "lavfi", "-i",
     f"sine=frequency=3000:sample_rate=44100:duration={dur_voz:.3f}",
     "-ac", "2", "-ar", "44100", cache_falso])

checa("retorna True usando cache", limpar_audio_do_video(video2, cache_falso) is True)
checa("usou o cache em vez de rodar o modelo", medir(video2, 3000) > -30.0,
      f"(3000 Hz mediu {medir(video2, 3000):.2f} dB — o tom plantado no cache "
      f"nao chegou no video, entao o cache foi ignorado e o modelo rodou)")

# Falha nao pode destruir a entrada: video sem faixa de audio nenhuma.
print("falha preserva a entrada:")
video_mudo = os.path.join(tmp, "mudo.mp4")
run([FFMPEG, "-y", "-loglevel", "error",
     "-f", "lavfi", "-i", "color=c=red:s=320x180:r=30:d=2",
     "-c:v", "libx264", "-pix_fmt", "yuv420p", video_mudo])
md5_mudo_antes = md5_video(video_mudo)
tam_mudo_antes = os.path.getsize(video_mudo)

checa("video sem audio retorna False",
      limpar_audio_do_video(video_mudo, os.path.join(tmp, "mudo_voz.wav")) is False)
checa("video sem audio ficou intacto",
      md5_video(video_mudo) == md5_mudo_antes
      and os.path.getsize(video_mudo) == tam_mudo_antes,
      "(a entrada foi corrompida numa falha — o render seguinte usaria lixo)")

# ══ Duas separacoes ao mesmo tempo ════════════════════════════════════════
#
# montar_ranking roda os itens em ThreadPoolExecutor(max_workers=2), entao dois
# cortes chamam o separador simultaneamente. Medido em 2026-07-29 SEM lock de
# inferencia: thread 0 devolveu True e a thread 1 morreu com
# "CUDA error: invalid argument" — dois forward passes concorrentes no mesmo
# nn.Module nao sobrevivem. Como o ranking aborta inteiro quando um item falha
# (ranking_processor:1035), isso derrubava metade dos rankings.
#
# NAO e falta de VRAM: o pico medido foi 0.90 GB de 8 GB. Serializar nao custa
# memoria, custa so a fila — ~4.5s por corte, um depois do outro.
print("duas separacoes concorrentes:")

import threading  # noqa: E402  (local: so este bloco precisa)

entradas_conc = []
for i in range(2):
    p = os.path.join(tmp, f"conc_ent{i}.wav")
    run([FFMPEG, "-y", "-loglevel", "error",
         "-stream_loop", "-1", "-i", wav_voz,
         "-f", "lavfi", "-i",
         f"sine=frequency={FREQ_MUSICA}:sample_rate=44100:duration=12",
         "-filter_complex",
         f"[0:a]aresample=44100,volume={NIVEL_VOZ}[v];"
         f"[1:a]volume={NIVEL_MUSICA}[m];"
         f"[v][m]amix=inputs=2:duration=first:normalize=0[a]",
         "-map", "[a]", "-ac", "2", "-ar", "44100", "-t", "12", p])
    entradas_conc.append(p)

res_conc = {}


def _separa_em_thread(i):
    try:
        res_conc[i] = separar_audio(entradas_conc[i],
                                  os.path.join(tmp, f"conc_saida{i}.wav"))
    except Exception as e:
        res_conc[i] = f"{type(e).__name__}: {e}"


ths = [threading.Thread(target=_separa_em_thread, args=(i,)) for i in range(2)]
for t in ths:
    t.start()
for t in ths:
    t.join()

checa("as duas threads terminam com True",
      res_conc.get(0) is True and res_conc.get(1) is True,
      f"(thread 0: {res_conc.get(0)!r}, thread 1: {res_conc.get(1)!r} — "
      f"sem serializar a inferencia uma das duas morre com CUDA error)")
checa("as duas saidas existem",
      all(os.path.exists(os.path.join(tmp, f"conc_saida{i}.wav")) for i in range(2)))

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
