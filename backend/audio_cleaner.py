"""
Separacao de voz/instrumental — tira a musica com copyright dos clipes.

Unico modulo do projeto que conhece o Demucs. A interface e uma funcao:

    separar_voz(wav_entrada, wav_saida) -> bool

Trocar de modelo depois (MDX-Net, etc) e reescrever este arquivo; os dois
pipelines de render nao precisam saber.

O que sobra na saida e o stem `vocals`: voz falada e cantada. Musica, torcida,
apito e ambiencia vao todos embora junto — nao ha como separar efeito sonoro
de musica, os dois vivem no mesmo stem. A ambiencia se recompoe depois com a
trilha propria e os SFX de preset.
"""
import os
import threading

# Nome do modelo Demucs. htdemucs e o padrao (v4, hibrido tempo/espectro).
# htdemucs_ft separa um pouco melhor mas roda 4 modelos em sequencia — 4x o
# tempo. Nao compensa aqui: o material e voz sobre musica, nao mixagem de
# estudio.
MODELO = "htdemucs"

_lock = threading.Lock()
_separator = None


def _get_separator():
    """
    Carrega o htdemucs uma vez por processo.

    Subir o modelo leva alguns segundos. Como separar_voz e chamada por corte,
    recarregar a cada chamada dominaria o custo — seriam ~5s de carga contra
    ~2-3s de inferencia. O lock protege o caso de dois itens sendo processados
    em paralelo (o ranking usa thread pool).

    O erro de carga NAO e memorizado de proposito: uma falha transitoria (GPU
    ocupada por outro processo, por exemplo) nao pode envenenar o processo do
    servidor para sempre.
    """
    global _separator
    with _lock:
        if _separator is not None:
            return _separator

        import torch
        from demucs.api import Separator

        device = "cuda" if torch.cuda.is_available() else "cpu"
        _separator = Separator(model=MODELO, device=device, progress=False)
        print(f"[cleaner] {MODELO} carregado em {device}")
        return _separator


def separar_voz(wav_entrada: str, wav_saida: str) -> bool:
    """
    Escreve em `wav_saida` so a voz de `wav_entrada`. True se deu certo.

    Nunca deixa arquivo pela metade: escreve num .parcial e so troca pelo
    destino no fim (mesmo padrao de _adicionar_trilha_fundo). Um wav truncado
    no lugar do audio limpo seria pior que falhar — o render seguiria com audio
    quebrado.
    """
    if not wav_entrada or not os.path.exists(wav_entrada):
        print(f"[cleaner] entrada nao existe: {wav_entrada}")
        return False

    parcial = wav_saida + ".parcial.wav"
    try:
        from demucs.api import save_audio

        sep = _get_separator()
        _, stems = sep.separate_audio_file(wav_entrada)
        save_audio(stems["vocals"], parcial, samplerate=sep.samplerate)
        os.replace(parcial, wav_saida)
        return True
    except Exception as e:
        print(f"[cleaner] falhou em {os.path.basename(wav_entrada)}: {e}")
        return False
    finally:
        if os.path.exists(parcial):
            try:
                os.unlink(parcial)
            except OSError:
                pass
