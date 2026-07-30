"""
O toggle de limpeza de audio no ranking: aborta quando falha e NUNCA envenena o
cache de download.

POR QUE O CACHE E O PONTO CENTRAL DESTE TESTE:
baixar_trecho devolve o mp4 do cache se ele ja existe (ranking_processor:70), e
esse arquivo sobrevive entre renders. Se a limpeza rodasse nele, o trecho ficaria
sem musica PARA SEMPRE — o usuario desligaria o toggle, renderizaria de novo e
continuaria recebendo audio so-voz, sem nada na tela explicando o porque. Por
isso montar_item copia para <nome>_limpo.mp4 e limpa a copia. Este teste trava
essa copia: se alguem "simplificar" passando `raw` direto para o cleaner, quebra
aqui.

Nao chama Demucs nem baixa nada: baixar_trecho e limpar_audio_do_video sao
substituidos, e _video_id_from_url levanta um sentinela para o teste parar logo
depois do bloco de limpeza, sem entrar no render pesado.

Rodar:  backend/venv/Scripts/python.exe backend/test_ranking_limpeza_audio.py
"""
import hashlib
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# montar_item imprime caixa (├─) e emoji (✔️). Rodando com a saida redirecionada
# o stdout cai no encoding do locale (cp1252 aqui) e esses prints estouram
# UnicodeEncodeError ANTES de chegar no que este teste mede. Nao e bug do
# recurso: test_item_download_falho.py nunca bateu nisso porque o stub dele faz
# montar_item sair antes desses prints.
sys.stdout.reconfigure(encoding="utf-8", errors="replace")
sys.stderr.reconfigure(encoding="utf-8", errors="replace")

import ranking_processor as rp

FFMPEG = r"C:/Users/78787/Documents/ffmpeg/bin/ffmpeg"

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def md5(path):
    with open(path, "rb") as f:
        return hashlib.md5(f.read()).hexdigest()


class ParouAqui(Exception):
    """Sentinela: montar_item passou do bloco de limpeza."""


ITEM = {"link": "https://www.youtube.com/watch?v=xxxxxxxxxxx",
        "trim_inicio_s": 0.0, "trim_fim_s": 10.0, "titulo_item": "item de teste"}

tmp = tempfile.mkdtemp(prefix="rk_limpeza_")
trecho = os.path.join(tmp, "rk_xxxxxxxxxxx_0_10.mp4")
subprocess.run([FFMPEG, "-y", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=green:s=320x180:r=30:d=2",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=2",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                "-shortest", trecho], check=True, timeout=60)
md5_trecho_original = md5(trecho)

chamadas = []
modos = []


def roda(ranking, retorno_do_cleaner):
    """Executa montar_item com os stubs e devolve a excecao que saiu."""
    chamadas.clear()
    modos.clear()

    def cleaner_falso(video_path, wav_cache, manter="voz"):
        chamadas.append(video_path)
        modos.append(manter)
        return retorno_do_cleaner

    orig_baixar = rp.baixar_trecho
    orig_cleaner = rp.limpar_audio_do_video
    orig_vid_id = rp._video_id_from_url
    rp.baixar_trecho = lambda *a, **k: trecho
    rp.limpar_audio_do_video = cleaner_falso
    rp._video_id_from_url = lambda *a, **k: (_ for _ in ()).throw(ParouAqui())
    try:
        rp.montar_item(ranking, dict(ITEM), 1, 0, None)
        return None
    except Exception as e:
        return e
    finally:
        rp.baixar_trecho = orig_baixar
        rp.limpar_audio_do_video = orig_cleaner
        rp._video_id_from_url = orig_vid_id


BASE = {"titulo_geral": "teste", "trilha_modo": "50_50"}

# ── Toggle desligado: nada de limpeza, e nada muda ─────────────────────────
print("limpar_audio desligado:")
erro = roda(dict(BASE), True)
checa("nao chama o cleaner", chamadas == [], f"(chamou com {chamadas})")
checa("chegou no render (passou do bloco)", isinstance(erro, ParouAqui),
      f"(saiu {type(erro).__name__}: {erro})")
checa("cache de download intacto", md5(trecho) == md5_trecho_original)

# ── Toggle ligado e limpeza OK: usa a copia, cache preservado ──────────────
print("limpar_audio ligado, limpeza OK:")
erro = roda({**BASE, "limpar_audio": True}, True)
checa("chamou o cleaner uma vez", len(chamadas) == 1, f"(chamou {len(chamadas)}x)")
checa("NAO passou o arquivo do cache para o cleaner",
      chamadas and chamadas[0] != trecho,
      f"(passou {chamadas[0] if chamadas else None!r} — limpar o proprio cache "
      f"deixa o trecho sem musica para sempre)")
checa("passou uma copia _limpo_<modo>.mp4",
      chamadas and chamadas[0].endswith("_limpo_voz.mp4"),
      f"(passou {chamadas[0] if chamadas else None!r})")
checa("modo default e voz", modos == ["voz"], f"(modos: {modos})")
checa("cache de download continua com a musica",
      md5(trecho) == md5_trecho_original,
      "(o mp4 do cache foi alterado — desligar o toggle nao volta mais)")
checa("a copia existe de verdade",
      chamadas and os.path.exists(chamadas[0]))
checa("seguiu para o render depois de limpar", isinstance(erro, ParouAqui),
      f"(saiu {type(erro).__name__}: {erro})")

copia = chamadas[0] if chamadas else None
if copia and os.path.exists(copia):
    os.unlink(copia)

# ── Toggle ligado mas modo 100_musica: nao gasta GPU ───────────────────────
# No modo 100_musica o audio do item entra em 0.0 (ranking_processor:500), ou
# seja a musica do clipe nao chega no video de jeito nenhum. Limpar ali seria
# ~3s de GPU por corte para jogar o resultado no lixo.
print("limpar_audio ligado mas trilha_modo=100_musica:")
erro = roda({**BASE, "trilha_modo": "100_musica", "limpar_audio": True}, True)
checa("nao chama o cleaner", chamadas == [],
      f"(chamou com {chamadas} — o audio do item ja vem mudo nesse modo)")
checa("segue o render normalmente", isinstance(erro, ParouAqui),
      f"(saiu {type(erro).__name__}: {erro})")

# ── Toggle ligado e limpeza falha: aborta com mensagem util ────────────────
print("limpar_audio ligado, limpeza FALHA:")
erro = roda({**BASE, "limpar_audio": True}, False)
checa("levanta RuntimeError", isinstance(erro, RuntimeError),
      f"(saiu {type(erro).__name__}: {erro})")
checa("nao chega no render", not isinstance(erro, ParouAqui))
checa("mensagem fala de audio", erro and "áudio" in str(erro).lower(),
      f"(mensagem: {erro})")
checa("mensagem diz qual item", erro and "#1" in str(erro), f"(mensagem: {erro})")
checa("cache de download intacto na falha", md5(trecho) == md5_trecho_original)
checa("nao deixa a copia _limpo_<modo>.mp4 para tras",
      not os.path.exists(os.path.splitext(trecho)[0] + "_limpo_voz.mp4"),
      "(a copia sobreviveu a falha — o render seguinte a reusaria como se "
      "estivesse limpa)")

# ── Modo sons: o parametro tem que chegar no cleaner ───────────────────────
# Se o modo nao fosse repassado, o cleaner cairia no default "voz" e entregaria
# o OPOSTO do pedido — voz preservada onde o usuario queria voz removida.
print("limpar_audio_modo=sons:")
erro = roda({**BASE, "limpar_audio": True, "limpar_audio_modo": "sons"}, True)
checa("repassa manter='sons' para o cleaner", modos == ["sons"],
      f"(modos: {modos} — o modo nao chegou, o cleaner faria o oposto)")
checa("a copia leva o modo no nome",
      chamadas and chamadas[0].endswith("_limpo_sons.mp4"),
      f"(passou {chamadas[0] if chamadas else None!r} — sem o modo no nome, "
      f"trocar de modo reusaria o mp4 do modo anterior)")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
