"""
O toggle de limpeza no pipeline de video: falha tem que CHEGAR NA UI como erro,
e nao pode gastar GPU quando o audio do clipe seria descartado.

POR QUE O CONTRATO DE EMIT E O PONTO CENTRAL:
processar_video engole toda excecao num try/except e a converte em
{"type":"error", "message": ...} (video_processor.py). Ou seja: levantar
RuntimeError so serve se a mensagem realmente sair no evento — se o evento
"done" saisse junto, ou se a mensagem virasse algo opaco, o usuario acharia que
o video ficou pronto e limpo. Entao o que este teste mede sao os EVENTOS, nao o
valor de retorno.

Nao baixa nada nem chama Demucs: baixar_video e limpar_audio_do_video sao
substituidos, e gerar_titulo_clip levanta um sentinela para parar logo depois do
bloco de limpeza, sem entrar no render pesado.

Rodar:  backend/venv/Scripts/python.exe backend/test_video_limpeza_audio.py
"""
import asyncio
import os
import subprocess
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import video_processor as vp

FFMPEG = r"C:/Users/78787/Documents/ffmpeg/bin/ffmpeg"

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


class ParouAqui(Exception):
    """Sentinela: processar_video passou do bloco de limpeza."""


tmp = tempfile.mkdtemp(prefix="vid_limpeza_")
clipe = os.path.join(tmp, "xxxxxxxxxxx.mp4")
subprocess.run([FFMPEG, "-y", "-loglevel", "error",
                "-f", "lavfi", "-i", "color=c=purple:s=320x180:r=30:d=3",
                "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100:duration=3",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac",
                "-shortest", clipe], check=True, timeout=60)

BASE_ITEM = {
    "url": "https://www.youtube.com/watch?v=xxxxxxxxxxx",
    "title": "titulo qualquer",       # non-vazio: faz gerar_titulo_clip ser chamado
    "duration": 3.0,
    "trim_inicio_s": 0.0,
    "trim_fim_s": 3.0,
}

chamadas = []


def roda(item_extra, retorno_do_cleaner):
    """Executa processar_video com os stubs. Devolve a lista de eventos."""
    chamadas.clear()
    eventos = []

    async def emit(ev):
        eventos.append(ev)

    def cleaner_falso(video_path, wav_cache, manter="voz"):
        chamadas.append((video_path, wav_cache, manter))
        return retorno_do_cleaner

    originais = (vp.baixar_video, vp.limpar_audio_do_video, vp.gerar_titulo_clip)
    vp.baixar_video = lambda *a, **k: clipe
    vp.limpar_audio_do_video = cleaner_falso
    vp.gerar_titulo_clip = lambda *a, **k: (_ for _ in ()).throw(ParouAqui())
    try:
        item = {**BASE_ITEM, **item_extra}
        asyncio.run(vp.processar_video(item, 0, emit))
        return eventos
    finally:
        vp.baixar_video, vp.limpar_audio_do_video, vp.gerar_titulo_clip = originais


def status_de(eventos):
    return [e.get("value") for e in eventos if e.get("type") == "status"]


def erro_de(eventos):
    for e in eventos:
        if e.get("type") == "error":
            return e.get("message", "")
    return None


# ── Toggle desligado ───────────────────────────────────────────────────────
print("limpar_audio desligado:")
ev = roda({}, True)
checa("nao chama o cleaner", chamadas == [], f"(chamou com {chamadas})")
checa("nao emite status limpando_audio", "limpando_audio" not in status_de(ev),
      f"(status: {status_de(ev)})")

# ── Toggle ligado, limpeza OK ──────────────────────────────────────────────
print("limpar_audio ligado, limpeza OK:")
ev = roda({"limpar_audio": True}, True)
checa("chama o cleaner uma vez", len(chamadas) == 1, f"(chamou {len(chamadas)}x)")
checa("emite status limpando_audio", "limpando_audio" in status_de(ev),
      f"(status: {status_de(ev)} — sem isso o painel nao mostra a fase)")
# O padrao _stem_<modo>.wav e contrato com o glob de _cleanup_download em
# main.py: se mudar aqui sem mudar la, os wavs acumulam em downloads/ para sempre.
checa("passa um cache no padrao _stem_<modo>.wav",
      chamadas and "_stem_" in chamadas[0][1] and chamadas[0][1].endswith(".wav"),
      f"(passou {chamadas[0][1] if chamadas else None!r})")
checa("o cache leva o trecho no nome",
      chamadas and "0.00" in chamadas[0][1] and "3.00" in chamadas[0][1],
      f"(passou {chamadas[0][1] if chamadas else None!r} — sem o trim no nome, "
      f"mudar o corte reusaria a voz do trecho antigo)")
checa("modo default e voz",
      chamadas and chamadas[0][2] == "voz"
      and chamadas[0][1].endswith("_stem_voz.wav"),
      f"(passou modo={chamadas[0][2] if chamadas else None!r}, "
      f"cache={chamadas[0][1] if chamadas else None!r})")

# ── Modo sons: o parametro tem que chegar no cleaner e na chave de cache ───
# Se o modo nao fosse repassado, o cleaner cairia no default "voz" e entregaria
# o OPOSTO do pedido. E se nao entrasse na chave, trocar de modo reusaria o wav
# do modo anterior — o mesmo erro, por outro caminho.
print("limpar_audio_modo=sons:")
ev = roda({"limpar_audio": True, "limpar_audio_modo": "sons"}, True)
checa("repassa manter='sons'", chamadas and chamadas[0][2] == "sons",
      f"(passou {chamadas[0][2] if chamadas else None!r})")
checa("a chave de cache leva o modo",
      chamadas and chamadas[0][1].endswith("_stem_sons.wav"),
      f"(passou {chamadas[0][1] if chamadas else None!r})")

print("limpar_audio_modo ausente cai em voz:")
ev = roda({"limpar_audio": True}, True)
checa("default sem a chave e voz", chamadas and chamadas[0][2] == "voz",
      f"(passou {chamadas[0][2] if chamadas else None!r})")
ev = roda({"limpar_audio": True, "limpar_audio_modo": None}, True)
checa("chave presente valendo None tambem cai em voz",
      chamadas and chamadas[0][2] == "voz",
      f"(passou {chamadas[0][2] if chamadas else None!r} — o `or` no codigo "
      f"existe justamente para isso; .get com default devolveria None)")

# ── Toggle ligado mas 100% Musica: audio do clipe seria descartado ─────────
# Espelha _audio_do_clipe_e_usado. Trilha propria + 100_musica muta o clipe, e
# limpar ali seria ~3s de GPU por corte para nada.
print("limpar_audio ligado, mas trilha + 100_musica (audio mutado):")
ev = roda({"limpar_audio": True, "musica_fundo": "x.mp3",
           "musica_modo": "100_musica"}, True)
checa("nao chama o cleaner", chamadas == [],
      f"(chamou com {chamadas} — nesse modo o clipe entra em volume 0.0)")

print("limpar_audio ligado, sem trilha nenhuma (audio vai puro):")
ev = roda({"limpar_audio": True, "musica_fundo": "none",
           "musica_modo": "100_musica"}, True)
checa("CHAMA o cleaner", len(chamadas) == 1,
      "(sem trilha o audio do clipe entra a 100%, entao a limpeza e necessaria "
      "apesar do modo dizer 100_musica)")

# ── Toggle ligado e limpeza falha: tem que virar erro na UI ────────────────
print("limpar_audio ligado, limpeza FALHA:")
ev = roda({"limpar_audio": True}, False)
msg = erro_de(ev)
checa("emite evento de erro", msg is not None,
      f"(eventos: {[e.get('type') for e in ev]})")
checa("NAO emite evento done",
      not any(e.get("type") == "done" for e in ev),
      "(saiu 'done' junto com o erro — o painel marcaria o video como pronto)")
checa("nao chega no render", not any(
      e.get("value") == "exportando_final" for e in ev))
checa("mensagem fala de áudio", msg and "áudio" in msg.lower(), f"(mensagem: {msg})")
checa("mensagem explica que o video nao foi gerado",
      msg and ("não foi gerado" in msg.lower() or "nao foi gerado" in msg.lower()),
      f"(mensagem: {msg})")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
