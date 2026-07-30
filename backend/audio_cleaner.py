"""
Separacao de voz/instrumental nos clipes coletados.

Unico modulo do projeto que conhece o Demucs. A interface e uma funcao:

    separar_audio(wav_entrada, wav_saida, manter="voz"|"sons") -> bool

Trocar de modelo depois (MDX-Net, etc) e reescrever este arquivo; os dois
pipelines de render nao precisam saber.

Os dois modos saem da MESMA passada do modelo, so muda qual lado e descartado:

  manter="voz"   fica o stem `vocals` (voz falada e cantada). Musica, torcida,
                 apito e ambiencia vao embora juntos. E o modo que resolve
                 copyright: a musica protegida sai do clipe.

  manter="sons"  fica `other+drums+bass` (musica, ambiencia, efeitos). A voz e
                 o canto saem. Serve para tirar narracao/comentarista e colocar
                 a propria voz em cima. ATENCAO: este modo MANTEM a musica,
                 inclusive a com copyright — nao protege de claim nenhum.

Nos dois casos musica e efeito sonoro andam juntos: nao ha como separar os
dois, vivem no mesmo stem.
"""
import os
import subprocess
import threading

# Nome do modelo Demucs. htdemucs e o padrao (v4, hibrido tempo/espectro).
# htdemucs_ft separa um pouco melhor mas roda 4 modelos em sequencia — 4x o
# tempo. Nao compensa aqui: o material e voz sobre musica, nao mixagem de
# estudio.
MODELO = "htdemucs"

_lock_carga = threading.Lock()

# Serializa os forward passes. NAO e sobre VRAM (o pico medido foi 0.90 GB de
# 8 GB): duas chamadas concorrentes ao mesmo nn.Module morrem com
# "CUDA error: invalid argument". montar_ranking roda os itens em
# ThreadPoolExecutor(max_workers=2), entao isso acontecia de verdade — e como
# o ranking aborta inteiro quando um item falha, derrubava metade dos rankings.
# Custo de serializar: os cortes entram em fila, ~4.5s cada.
_lock_inferencia = threading.Lock()

_separator = None


def _get_separator():
    """
    Carrega o htdemucs uma vez por processo.

    Subir o modelo leva alguns segundos. Como separar_audio e chamada por corte,
    recarregar a cada chamada dominaria o custo — seriam ~5s de carga contra
    ~2-3s de inferencia. O lock protege o caso de dois itens sendo processados
    em paralelo (o ranking usa thread pool).

    O erro de carga NAO e memorizado de proposito: uma falha transitoria (GPU
    ocupada por outro processo, por exemplo) nao pode envenenar o processo do
    servidor para sempre.
    """
    global _separator
    with _lock_carga:
        if _separator is not None:
            return _separator

        import torch
        from demucs.api import Separator

        device = "cuda" if torch.cuda.is_available() else "cpu"
        _separator = Separator(model=MODELO, device=device, progress=False)
        print(f"[cleaner] {MODELO} carregado em {device}")
        return _separator


MODOS = ("voz", "sons")

# Os stems que sobram em cada modo. htdemucs separa em 4; "sons" e a soma dos
# tres que nao sao voz.
_STEMS_POR_MODO = {
    "voz": ("vocals",),
    "sons": ("other", "drums", "bass"),
}


def separar_audio(wav_entrada: str, wav_saida: str, manter: str = "voz") -> bool:
    """
    Escreve em `wav_saida` so o lado pedido de `wav_entrada`. True se deu certo.

    `manter="voz"` deixa a voz e joga a musica fora; `manter="sons"` faz o
    contrario. Ver o docstring do modulo para o que cada um serve.

    Modo desconhecido devolve False em vez de cair no default: um erro de
    digitacao entregaria silenciosamente o OPOSTO do que foi pedido, e no modo
    "voz" isso significa publicar um video com a musica protegida achando que
    esta limpo.

    Nunca deixa arquivo pela metade: escreve num .parcial e so troca pelo
    destino no fim (mesmo padrao de _adicionar_trilha_fundo). Um wav truncado
    no lugar do audio limpo seria pior que falhar — o render seguiria com audio
    quebrado.
    """
    if manter not in _STEMS_POR_MODO:
        print(f"[cleaner] modo desconhecido: {manter!r} (esperado: {MODOS})")
        return False

    if not wav_entrada or not os.path.exists(wav_entrada):
        print(f"[cleaner] entrada nao existe: {wav_entrada}")
        return False

    parcial = wav_saida + ".parcial.wav"
    try:
        from demucs.api import save_audio

        sep = _get_separator()
        with _lock_inferencia:
            _, stems = sep.separate_audio_file(wav_entrada)

        nomes = _STEMS_POR_MODO[manter]
        saida = stems[nomes[0]]
        for nome in nomes[1:]:
            saida = saida + stems[nome]

        save_audio(saida, parcial, samplerate=sep.samplerate)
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


def caminho_cache(dir_base: str, video_id: str, inicio_s: float, fim_s: float,
                  manter: str = "voz") -> str:
    """
    Caminho do wav separado de um trecho.

    Trim E modo entram no nome de proposito. O trim porque mudar o corte tem que
    gerar chave nova, senao o render reusaria o audio do trecho antigo. O modo
    porque "voz" e "sons" sao opostos: com a mesma chave, trocar de modo
    entregaria o wav do modo anterior — o oposto do pedido, sem erro na tela.

    O padrao `_stem_<modo>.wav` e contrato com a limpeza de downloads em
    main.py, que varre por `*_stem_*.wav`. Mudar aqui sem mudar la deixa wav
    orfao acumulando em downloads/.
    """
    return os.path.join(
        dir_base, f"{video_id}_{inicio_s:.2f}_{fim_s:.2f}_stem_{manter}.wav"
    )


def limpar_audio_do_video(video_path: str, wav_cache: str,
                          manter: str = "voz") -> bool:
    """
    Troca o audio de `video_path` pelo lado pedido, no proprio arquivo.

    `wav_cache` e onde o audio separado mora — use caminho_cache para montar,
    porque a chave TEM que incluir o modo. Existindo, o modelo e pulado, e o
    que faz re-render sair de graca depois da primeira vez.

    O video e remuxado com -c:v copy: nao reencoda. Isso importa duas vezes —
    imagem nao degrada a cada render, e o passo custa segundos em vez de
    minutos.

    Em qualquer falha devolve False e deixa `video_path` exatamente como
    estava. Nunca um mp4 pela metade: quem chama vai abortar o render, e o
    arquivo precisa continuar valido.
    """
    if not video_path or not os.path.exists(video_path):
        print(f"[cleaner] video nao existe: {video_path}")
        return False

    if not os.path.exists(wav_cache):
        bruto = wav_cache + ".bruto.wav"
        try:
            r = subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-i", video_path,
                 "-map", "0:a:0", "-vn", "-ac", "2", "-ar", "44100", bruto],
                capture_output=True, timeout=120,
            )
            if r.returncode != 0 or not os.path.exists(bruto):
                erro = r.stderr.decode("utf-8", errors="replace")[-300:]
                print(f"[cleaner] nao extraiu o audio de "
                      f"{os.path.basename(video_path)}: {erro}")
                return False
            if not separar_audio(bruto, wav_cache, manter=manter):
                return False
        except Exception as e:
            print(f"[cleaner] erro extraindo audio: {e}")
            return False
        finally:
            if os.path.exists(bruto):
                try:
                    os.unlink(bruto)
                except OSError:
                    pass
    else:
        print(f"[cleaner] cache: {os.path.basename(wav_cache)}")

    # Sem -shortest de proposito: se a voz vier um tico mais curta, -shortest
    # cortaria FRAMES DE VIDEO, encurtando o clipe e dessincronizando tudo que
    # vem depois (intro, legenda, trilha). Sobra de silencio no fim e inofensiva.
    saida = video_path + ".limpo.mp4"
    try:
        r = subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error",
             "-i", video_path, "-i", wav_cache,
             "-map", "0:v:0", "-map", "1:a:0",
             "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
             "-ac", "2", "-ar", "44100", saida],
            capture_output=True, timeout=180,
        )
        if r.returncode != 0:
            erro = r.stderr.decode("utf-8", errors="replace")[-300:]
            print(f"[cleaner] remux falhou (rc={r.returncode}): {erro}")
            return False
        os.replace(saida, video_path)
        return True
    except Exception as e:
        print(f"[cleaner] erro no remux: {e}")
        return False
    finally:
        if os.path.exists(saida):
            try:
                os.unlink(saida)
            except OSError:
                pass
