"""
_cleanup_download tem que levar o cache da limpeza de audio junto com o mp4 cru.

POR QUE ESTE TESTE EXISTE (risco de drift silencioso):
o nome do wav de voz e um CONTRATO entre dois arquivos que nao se conhecem —
audio_cleaner.caminho_cache escreve, main._cleanup_download apaga por glob. Se
alguem mudar o sufixo num lado e nao no outro, nada quebra, nada avisa: os wavs
so vao acumulando em downloads/ para sempre. Entao aqui o nome NAO e escrito na
mao, ele vem de caminho_cache — se o sufixo mudar la, este teste cai.

Tambem trava o inverso, que e o erro pior: o glob usa o vid_id no meio do nome
(*<id>*_voz.wav) e um vid_id curto poderia casar arquivo de OUTRO video. Os
sobreviventes esperados estao travados abaixo.

Rodar:  backend/venv/Scripts/python.exe backend/test_cleanup_cache_audio.py
"""
import os
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


# DOWNLOAD_DIR e lido no import de main, entao aponto para um temp ANTES.
tmp = tempfile.mkdtemp(prefix="cleanup_test_")
os.environ["DOWNLOAD_DIR"] = tmp

import main  # noqa: E402
from audio_cleaner import caminho_cache  # noqa: E402

# main resolve DOWNLOAD_DIR do config no import; aponto os dois para o temp.
main.DOWNLOAD_DIR = tmp

VID = "abc123XYZ_9"
URL = f"https://www.youtube.com/watch?v={VID}"

# Nomes gerados pelo codigo de verdade, nao escritos na mao.
wav_video = caminho_cache(tmp, VID, 0.0, 12.0)
wav_ranking = os.path.join(tmp, f"rk_{VID}_0_12_voz.wav")
mp4_limpo_ranking = os.path.join(tmp, f"rk_{VID}_0_12_limpo.mp4")
mp4_cru = os.path.join(tmp, f"{VID}.mp4")

# Estes NAO podem ser tocados: outro video, mesmo formato de nome.
outro_wav = os.path.join(tmp, "outroVideo99_0.00_8.00_voz.wav")
outro_mp4 = os.path.join(tmp, "outroVideo99.mp4")
final_do_usuario = os.path.join(tmp, f"{VID}_final_editado.mp4")

deve_sumir = [mp4_cru, wav_video, wav_ranking, mp4_limpo_ranking]
deve_ficar = [outro_wav, outro_mp4, final_do_usuario]

for p in deve_sumir + deve_ficar:
    with open(p, "wb") as f:
        f.write(b"x" * 32)

removidos = main._cleanup_download(URL)

print("apaga o cache de audio do video processado:")
checa("mp4 cru removido", not os.path.exists(mp4_cru))
checa("wav de voz do pipeline de video removido", not os.path.exists(wav_video),
      f"(sobrou {os.path.basename(wav_video)} — caminho_cache e o glob do "
      f"_cleanup_download nao combinam mais)")
checa("wav de voz do ranking removido", not os.path.exists(wav_ranking),
      f"(sobrou {os.path.basename(wav_ranking)})")
checa("copia _limpo.mp4 do ranking removida", not os.path.exists(mp4_limpo_ranking),
      f"(sobrou {os.path.basename(mp4_limpo_ranking)})")

print("nao toca no que nao e dele:")
checa("wav de voz de outro video sobrevive", os.path.exists(outro_wav),
      "(o glob por vid_id no meio do nome pegou arquivo de outro video)")
checa("mp4 de outro video sobrevive", os.path.exists(outro_mp4))
checa("mp4 que nao e cache sobrevive", os.path.exists(final_do_usuario),
      "(o glob so deve pegar _voz.wav e _limpo.mp4)")

print("relatorio de retorno:")
checa("devolve os 4 caminhos removidos", len(removidos) == 4,
      f"(devolveu {len(removidos)}: {[os.path.basename(r) for r in removidos]})")

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
