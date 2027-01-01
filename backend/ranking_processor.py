"""
backend/ranking_processor.py — Pipeline da aba "Ranking" (Top N).

Reaproveita ao máximo video_processor.py, subtitles.py, narration.py e
drive_uploader.py. As funções aqui apenas orquestram e adicionam o que é
específico de ranking: download de trecho, badge de número, transições,
concatenação em passos e normalização de loudness.
"""
from __future__ import annotations

import os
import time
import json
import tempfile
import shutil
import subprocess
import asyncio
import threading

from config import (
    WIDTH, HEIGHT, VIDEO_SCALE_RATIO_VERTICAL, VIDEO_SCALE_RATIO_HORIZONTAL, VIDEO_Y_DEFAULT,
    FONT_DEFAULT, COR_TITULO_DEFAULT, FILTRO_DEFAULT, TITLE_Y_DEFAULT,
    OVERLAYS, TITLE_FONT_SIZE,
    RANKING_DURACAO_FIXA_DEFAULT, RANKING_DURACAO_TOPO_PROP,
    RANKING_DURACAO_BASE_PROP, RANKING_TRANSICAO_DUR_S,
    RANKING_BADGE_FONT_SIZE, RANKING_BADGE_COR,
    RANKING_BADGE_TOP_FRAC, RANKING_TARGET_LUFS, RANKING_FPS,
    RANKING_TITLE_WIDTH_RATIO, RANKING_SHORTS_SCALE_RATIO, RANKING_TITLE_FONT_SIZE,
    RANKING_ITEM_LINE_H, RANKING_NORMALIZAR_AUDIO_FINAL,
    OUTPUT_DIR, DOWNLOAD_DIR, SFX_DIR, MUSIC_DIR,
    RANKING_OUTRO_DEFAULT_TEXTO, is_valid_cookies_file, COOKIES_FILE,
    YT_FORMAT, SFX_VOLUME,
)
from video_processor import (
    GPU_AVAILABLE, CODEC_VIDEO, FFMPEG_PARAMS,
    baixar_video, extrair_frame, gerar_titulo_clip,
    _get_video_duration, _video_id_from_url,
    _adicionar_hook, _adicionar_trilha_fundo,
    _ydl_opts, mensagem_erro_download, preparar_overlay_render,
)
import subtitles
import narration
import drive_uploader
import marcas


# ── Helpers de Paths ───────────────────────────────────────────────────────────

_RANK_TMP = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ranking_tmp")
LAYERED_TRANSITIONS = False

def _rank_tmp_dir() -> str:
    os.makedirs(_RANK_TMP, exist_ok=True)
    return _RANK_TMP


def _run(cmd: list[str], timeout: int = 600) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, capture_output=True, timeout=timeout)


def _dimensoes_video(path: str) -> tuple[int, int] | None:
    """Lê (largura, altura) do primeiro stream de vídeo via ffprobe.

    Devolve None se o ffprobe falhar, der timeout ou não devolver dimensões
    válidas — quem chama cai no fallback (horizontal).
    """
    if not path or not os.path.exists(path):
        return None
    try:
        r = _run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "csv=p=0:s=x", path],
            timeout=15,
        )
        if r.returncode != 0:
            return None
        saida = (r.stdout or b"").decode("utf-8", "replace").strip().splitlines()
        if not saida:
            return None
        partes = saida[0].strip().split("x")
        if len(partes) != 2:
            return None
        w, h = int(partes[0]), int(partes[1])
        if w <= 0 or h <= 0:
            return None
        return w, h
    except Exception:
        return None


def _resolver_layout_modo(layout_configurado: str | None, link: str, raw_path: str) -> str:
    """Resolve o layout efetivo do item: `shorts` ou `horizontal`.

    - Link `/shorts/` ou `/reel/` força `shorts`.
    - `"auto"` usa a orientação real do trecho baixado (vertical → `shorts`,
      horizontal ou falha do probe → `horizontal`).
    - Ausente/`None` mantém o padrão histórico `horizontal`; valores manuais
      (`"horizontal"`/`"shorts"`) passam como estão.
    """
    layout_modo = layout_configurado or "horizontal"
    if "/shorts/" in link.lower() or "/reel/" in link.lower():
        return "shorts"
    if layout_modo == "auto":
        dims = _dimensoes_video(raw_path)
        return "shorts" if (dims and dims[0] < dims[1]) else "horizontal"
    return layout_modo


# ── 1. Download de trecho ──────────────────────────────────────────────────────

# Último motivo de falha de download / montagem por thread (baixar_trecho roda
# dentro de ThreadPoolExecutor no montar_ranking). Serve para trocar o erro
# genérico "falha ao montar item (link inválido?)" por algo acionável, como
# "Shorts restrito/não baixável".
_erro_local = threading.local()


def _registrar_erro_download(msg: str) -> None:
    _erro_local.erro_download = msg


def consumir_erro_download() -> str | None:
    """Devolve (e limpa) o último erro de download da thread atual."""
    msg = getattr(_erro_local, "erro_download", None)
    _erro_local.erro_download = None
    return msg


def _registrar_erro_item(msg: str) -> None:
    _erro_local.erro_item = msg


def consumir_erro_item() -> str | None:
    """Devolve (e limpa) o motivo de falha do item montado nesta thread."""
    msg = getattr(_erro_local, "erro_item", None)
    _erro_local.erro_item = None
    return msg


def baixar_trecho(link: str, inicio_s: float, fim_s: float) -> str | None:
    """
    Baixa SÓ o trecho [inicio_s, fim_s] do vídeo.
    Estratégia:
      1) yt-dlp download_ranges (corta na origem, mais rápido);
      2) fallback: baixa o vídeo inteiro e recorta localmente com ffmpeg.
    Retorna o path do .mp4 do trecho ou None (o motivo fica em
    `consumir_erro_download()` na mesma thread).
    """
    os.makedirs(DOWNLOAD_DIR, exist_ok=True)
    _erro_local.erro_download = None
    vid_id = _video_id_from_url(link, int(time.time()))
    # Décimos na chave: 2.2–8.0 e 2.8–8.9 antes colidiam em `rk_{id}_2_8.mp4`
    # e o segundo item reutilizava o trecho errado do cache.
    ini_key = int(round(float(inicio_s) * 10))
    fim_key = int(round(float(fim_s) * 10))
    out_path = os.path.join(DOWNLOAD_DIR, f"rk_{vid_id}_{ini_key}_{fim_key}.mp4")
    if os.path.exists(out_path):
        if os.path.getsize(out_path) > 1000:
            return out_path
        try:
            os.unlink(out_path)
        except OSError:
            pass

    # Tenta corte na origem
    try:
        from yt_dlp.utils import download_range_func
        ydl_opts = _ydl_opts(
            outtmpl=out_path,
            format=YT_FORMAT,
            merge_output_format="mp4",
            force_keyframes_at_cuts=True,
            download_ranges=download_range_func(None, [(inicio_s, fim_s)]),
        )
        import yt_dlp
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.extract_info(link, download=True)
        if os.path.exists(out_path) and os.path.getsize(out_path) > 1000:
            return out_path
    except Exception as e:
        print(f"[ranking] corte na origem falhou ({e}) — baixando completo")

    # Fallback: download completo + recorte local
    try:
        full = baixar_video(link)
        if not full or not os.path.exists(full):
            msg = "download completo não gerou arquivo"
            print(f"[ranking] {msg}")
            _registrar_erro_download(msg)
            return None
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-ss", f"{inicio_s:.2f}", "-to", f"{fim_s:.2f}",
            "-i", full,
            "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
            out_path,
        ]
        r = _run(cmd, timeout=300)
        try:
            os.unlink(full)
        except OSError:
            pass
        if r.returncode == 0 and os.path.exists(out_path):
            return out_path
        detalhe = r.stderr.decode('utf-8', 'replace')[-300:]
        print(f"[ranking] recorte local falhou (rc={r.returncode}): {detalhe}")
        _registrar_erro_download(f"recorte local falhou (rc={r.returncode}): {detalhe[:200]}")
        return None
    except Exception as e:
        msg = str(e) if isinstance(e, RuntimeError) else mensagem_erro_download(link, e)
        print(f"[ranking] baixar_trecho erro: {msg}")
        _registrar_erro_download(msg)
        return None


def gerar_thumb(link: str, t: float = 3.0) -> str | None:
    """Frame de preview do vídeo de origem (reaproveita extrair_frame)."""
    fd, out = tempfile.mkstemp(suffix=".jpg", prefix="rk_thumb_", dir=_rank_tmp_dir())
    os.close(fd)
    if extrair_frame(link, out, t):
        return out
    try:
        os.unlink(out)
    except OSError:
        pass
    return None


# ── 2. Badge de número ──────────────────────────────────────────────────────────

def _render_side_list_png(ranking: dict, current_posicao: int) -> str | None:
    """
    Gera um PNG (1080x1920 transparente) contendo a lista lateral de itens.
    A ordem cronológica em que os itens aparecem no vídeo define o que é exibido.
    """
    try:
        import tempfile
        from PIL import Image, ImageDraw, ImageFont
        from config import FONT_DEFAULT, font_path, RANKING_ITEM_X_OFFSET
        
        fd, path = tempfile.mkstemp(suffix=".png", prefix="rk_sidelist_", dir=_rank_tmp_dir())
        os.close(fd)
        
        ordem = ranking.get("ordem", "decrescente")
        itens_cronologicos = sorted(ranking.get("itens", []), key=lambda x: x.get("posicao", 0), reverse=(ordem == "decrescente"))
        
        # Encontra o índice cronológico do item atual
        idx_current = 0
        for i, it in enumerate(itens_cronologicos):
            if it.get("posicao") == current_posicao:
                idx_current = i
                break
                
        # A lista visual DEVE ser sempre 1 no topo, N em baixo
        itens_visuais = sorted(ranking.get("itens", []), key=lambda x: x.get("posicao", 0))
        
        # Medidas equivalentes ao frontend:
        y_offset = int(ranking.get("itens_y") or 820)
        x_offset = int(ranking.get("itens_x") or RANKING_ITEM_X_OFFSET)
        line_height = RANKING_ITEM_LINE_H
        
        font_file = font_path(ranking.get("font", FONT_DEFAULT))
        try:
            font = ImageFont.truetype(font_file, 56)
            font_num = ImageFont.truetype(font_file, 66)
        except Exception:
            font = ImageFont.load_default()
            font_num = font
            
        try:
            ascent_num, _ = font_num.getmetrics()
            ascent_title, _ = font.getmetrics()
            baseline_offset = ascent_num - ascent_title
        except Exception:
            baseline_offset = 10
            
        img = Image.new("RGBA", (WIDTH, HEIGHT), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        
        COLORIDO_PRESETS = [
            "#00FF66",  # Verde (Item 1)
            "#FFD400",  # Amarelo (Item 2)
            "#FF3333",  # Vermelho (Item 3)
            "#FF2D95",  # Rosa (Item 4)
            "#8B5CF6",  # Roxo (Item 5)
            "#00BDFF",  # Ciano (Item 6)
            "#FF7F00",  # Laranja (Item 7)
            "#FF00FF",  # Magenta (Item 8)
            "#A3E635",  # Lima (Item 9)
            "#14B8A6"   # Teal (Item 10)
        ]
        
        esquema = ranking.get("esquema_cores", "roxo_verde")
        is_colorido = (esquema == "colorido")
        color_map = {
            "roxo_verde": ("#8B5CF6", "#00FF66"),
            "azul_amarelo": ("#3B82F6", "#FFD400"),
            "cinza_ciano": ("#A1A1AA", "#00BDFF"),
            "rosa_roxo": ("#FF2D95", "#8B5CF6"),
            "amarelo_verde": ("#FFD400", "#00FF66"),
        }
        past_color, current_color = color_map.get(esquema, ("#8B5CF6", "#00FF66"))
        
        for it in itens_visuais:
            pos = it.get("posicao")
            
            # Qual é o índice cronológico deste item (it) na linha do tempo?
            idx_this = 0
            for i, c_it in enumerate(itens_cronologicos):
                if c_it.get("posicao") == pos:
                    idx_this = i
                    break
                    
            # Oculta títulos futuros (itens que aparecem cronologicamente depois do atual)
            if idx_this > idx_current:
                titulo = ""
            else:
                titulo = it.get("titulo_item") or f"Item {pos}"
                
            num_text = f"{pos}."
            
            # Destaque visual
            is_current = (pos == current_posicao)
            
            title_color = "#FFFFFF"
            if is_colorido:
                # O número tem cor correspondente à sua posição, e o título é branco
                num_fill = COLORIDO_PRESETS[(pos - 1) % len(COLORIDO_PRESETS)]
            else:
                # O número pega a cor do esquema (atual ou passada)
                num_fill = current_color if is_current else past_color
            
            # 1. Desenha o número (primeiro contorno grosso preto, depois o interior do número)
            draw.text((x_offset, y_offset), num_text, font=font_num, fill="black", 
                      stroke_width=5, stroke_fill="black")
            draw.text((x_offset, y_offset), num_text, font=font_num, fill=num_fill)
            
            # 2. Desenha o título do lado (primeiro contorno grosso preto, depois a cor do preenchimento)
            if titulo:
                num_width = draw.textlength(num_text + " ", font=font_num)
                draw.text((x_offset + num_width, y_offset + baseline_offset), titulo, font=font, fill="black", 
                          stroke_width=5, stroke_fill="black")
                draw.text((x_offset + num_width, y_offset + baseline_offset), titulo, font=font, fill=title_color)
            
            y_offset += line_height
            
        img.save(path, "PNG")
        return path if os.path.exists(path) else None
    except Exception as e:
        print(f"[ranking] sidelist falhou: {e}")
        return None


def _render_lista_png(ranking: dict, item: dict, posicao: int) -> str | None:
    """
    Faixa de texto sobre o vídeo, conforme o tipo do projeto.

    Montagem não desenha texto nenhum por corte: `titulo_item` serve só para
    você se organizar na lista da extensão e para a narração, nunca vai à tela.
    Quem rotula a montagem é o título geral, no topo.
    """
    if ranking.get("tipo") == "montagem":
        return None
    return _render_side_list_png(ranking, posicao)


# ── 3. Montar um item ──────────────────────────────────────────────────────────

def titulo_visivel_no_video(ranking: dict) -> bool:
    """False quando o preset da marca manda ocultar o título no vídeo.

    O título continua valendo como nome do arquivo salvo; só não é desenhado.
    Projeto legado (sem marca) mantém o título visível."""
    marca = ranking.get("marca") if isinstance(ranking.get("marca"), dict) else None
    if marca is None:
        return True
    valor = marca.get("mostrar_titulo")
    if isinstance(valor, bool):
        return valor
    mid = marca.get("id")
    try:
        if mid:
            return bool(marcas.obter_marca(str(mid)).get("mostrar_titulo", True))
    except Exception:
        pass
    return True


def _render_title_png(ranking: dict, item: dict) -> str | None:
    if not titulo_visivel_no_video(ranking):
        return None
    text = (ranking.get("titulo_geral") or "").strip()
    if not text:
        return None
    try:
        fd, path = tempfile.mkstemp(suffix=".png", prefix="rk_title_", dir=_rank_tmp_dir())
        os.close(fd)
        clip = gerar_titulo_clip(
            text, 1.0,
            font_label=ranking.get("font", FONT_DEFAULT),
            title_y=0,
            cor_label=ranking.get("cor_titulo", COR_TITULO_DEFAULT),
            borda=ranking.get("titulo_borda", True),
            font_size=RANKING_TITLE_FONT_SIZE,
            width_ratio=RANKING_TITLE_WIDTH_RATIO,
        )
        if not clip:
            return None
        clip.save_frame(path, t=0)
        clip.close()
        return path if os.path.exists(path) else None
    except Exception as e:
        print(f"[ranking] title png falhou: {e}")
        return None


def montar_item(ranking: dict, item: dict, posicao: int, idx: int, emit) -> str | None:
    """
    Baixa o trecho e renderiza 1 item vertical (9:16) com filtro, overlay global,
    lista lateral e título do item. Normaliza o áudio.
    Retorna o path do .mp4 do item ou None.
    """
    link = (item.get("link") or "").strip()
    if not link:
        return None

    _erro_local.erro_item = None

    inicio = float(item.get("trim_inicio_s") or item.get("inicio") or 0)
    fim = float(item.get("trim_fim_s") or item.get("fim") or 0)
    if fim <= inicio:
        fim = inicio + 10.0

    try:
        if emit:
            asyncio.get_event_loop().run_until_complete if False else None
    except Exception:
        pass

    # Download do trecho
    print(f"   ├─ [Fase 1/4 - Download] Baixando trecho de {inicio}s a {fim}s (Duração: {fim-inicio:.1f}s)...")
    raw = baixar_trecho(link, inicio, fim)
    if not raw:
        # Sem este return o None seguia para os argumentos do ffmpeg e o item
        # morria com "TypeError: expected str, bytes or os.PathLike object,
        # not NoneType" — um erro opaco que escondia a causa real.
        motivo = consumir_erro_download() or "falha ao baixar o trecho"
        _registrar_erro_item(motivo)
        hint = ""
        if not (os.path.exists(COOKIES_FILE) and is_valid_cookies_file(COOKIES_FILE)):
            hint = (
                " Se o motivo for 403/Forbidden, é falta de cookies: "
                "exporte um cookies.txt do navegador logado no YouTube "
                "(extensão 'Get cookies.txt LOCALLY') e salve em "
                f"{COOKIES_FILE}."
            )
        print(
            f"   └─ [Fase 1/4 - Download] ❌ Falhou no item #{posicao}. {motivo}{hint}"
        )
        return None
    print(f"   ├─ [Fase 1/4 - Download] ✔️ Trecho baixado com sucesso.")

    os.makedirs(OUTPUT_DIR, exist_ok=True)
    vid_id = _video_id_from_url(link, idx)
    out_path = os.path.join(OUTPUT_DIR, f"rk_item_{idx}_{vid_id}.mp4")

    # PNGeis (lista lateral + título)
    if LAYERED_TRANSITIONS:
        sidelist_png = None
        title_png = None
    else:
        sidelist_png = _render_lista_png(ranking, item, posicao)
        title_png = _render_title_png(ranking, item)
    # ── Render tarja como PNG via MoviePy (1 frame, rápido) ──
    tarja_png = None
    tarja_dict = item.get("tarja")
    if tarja_dict and tarja_dict.get("ativo"):
        from moviepy import CompositeVideoClip
        from video_processor import gerar_tarja_clips
        tarja_clips = gerar_tarja_clips(tarja_dict, 1.0)
        if tarja_clips:
            tc = CompositeVideoClip(tarja_clips, size=(WIDTH, HEIGHT))
            fd, tarja_png = tempfile.mkstemp(suffix=".png", prefix="mpy_tarja_")
            os.close(fd)
            tc.save_frame(tarja_png, t=0)
            tc.close()

    if LAYERED_TRANSITIONS:
        overlay_path_local = None
    else:
        overlay_path_local = preparar_overlay_render(
            OVERLAYS.get(ranking.get("overlay", "1"))
        ) if ranking.get("overlay") else None
    video_y = int(item.get("video_y", VIDEO_Y_DEFAULT))
    
    # Link /shorts/ e /reel/ força shorts; "auto" usa a orientação real de `raw`
    # (já baixado/recortado); ausente mantém o padrão histórico horizontal.
    layout_modo = _resolver_layout_modo(ranking.get("layout_modo", "horizontal"), link, raw)

    # No modo shorts o clipe preenche a LARGURA inteira: as bordas laterais dele
    # encostam nas bordas do quadro. A altura acompanha a proporção — sobra faixa
    # preta em cima/embaixo se o clipe for menos alto que 9:16, e o excedente é
    # cortado pela moldura se for mais alto.
    if layout_modo == "shorts":
        scale_w = int(WIDTH * RANKING_SHORTS_SCALE_RATIO)
        scale_h = int(HEIGHT * RANKING_SHORTS_SCALE_RATIO)
    else:
        scale_w = int(WIDTH * VIDEO_SCALE_RATIO_HORIZONTAL) # 1782
        scale_h = int(HEIGHT * VIDEO_SCALE_RATIO_VERTICAL) # 1799
        
    pad_y = (HEIGHT - scale_h) // 2 + video_y

    print(f"   ├─ [Fase 2/4 - Composição] Ajustando escala no modo {layout_modo} (9:16)...")
    filtros: list[str] = []
    inputs: list[str] = ["ffmpeg", "-y", "-loglevel", "error", "-i", raw]
    i = 1

    if layout_modo == "shorts":
        # Modo Shorts: largura travada no quadro (parede a parede) e altura livre.
        # Antes a escala era feita pela ALTURA quando o clipe era vertical, então
        # um clipe mais alto que 9:16 encolhia e sobrava borda lateral mesmo com
        # ratio 1.0. Travando pela largura, as laterais sempre encostam.
        filtros.append(
            f"color=c=black:s={WIDTH}x{HEIGHT}:r={RANKING_FPS}[bg_black];"
            f"[0:v]scale={scale_w}:-2:flags=lanczos[vid];"
            f"[bg_black][vid]overlay=(W-w)/2:(H-h)/2+{video_y}:shortest=1[cur]"
        )
    else:
        # Modo Horizontal (Live): Enquadra com fundo desfocado
        filtros.append(
            f"[0:v]split=2[v_bg][v_main];"
            # O blur roda em 1/4 da resolução e volta ampliado. Desfocar direto
            # no frame de ~2584px custava 4x mais CPU e fazia item longo estourar
            # o timeout de 300s (medido: 48s de clipe 60fps levava ~143s com dois
            # itens em paralelo; agora ~59s). Blur ampliado continua sendo blur,
            # então o resultado visual é equivalente.
            f"[v_bg]scale='if(gt(iw,ih),1.45*{scale_w},-2)':'if(gt(iw,ih),-2,1.35*{scale_h})',"
            f"scale=trunc(iw/4/2)*2:trunc(ih/4/2)*2,boxblur=3:2,"
            f"scale=trunc(iw*4/2)*2:trunc(ih*4/2)*2[bg_blurred];"
            f"color=c=black:s={WIDTH}x{HEIGHT}:r={RANKING_FPS}[bg_black];"
            f"[bg_black][bg_blurred]overlay=(W-w)/2:(H-h)/2+{video_y}:shortest=1[bg_canvas];"
            f"[v_main]scale='if(gt(iw,ih),{scale_w},-2)':'if(gt(iw,ih),-2,{scale_h})':flags=lanczos[vid];"
            f"[bg_canvas][vid]overlay=(W-w)/2:(H-h)/2+{video_y}:shortest=1[cur]"
        )
    cur = "cur"

    # Filtro de vídeo
    flt = item.get("filtro", FILTRO_DEFAULT)
    if flt == "Preto e Branco":
        filtros.append(f"[{cur}]hue=s=0[vid]")
        cur = "vid"
    elif flt == "Suave":
        filtros.append(f"[{cur}]eq=brightness=0.04:contrast=0.9:gamma=0.92[vid]")
        cur = "vid"

    # ── Apply Tarja overlay (above video, below overlay mask) ──
    # shortest=1 em TODO overlay alimentado por "-loop 1": sem ele o PNG é uma
    # fonte infinita e o eof_action=repeat padrão faz o overlay seguir gerando
    # frames para sempre depois que o clipe acaba. O item então só parava no
    # comprimento do áudio — 300s do anullsrc no modo 100_musica —, e 6 itens
    # viravam ~30 min de vídeo.
    if tarja_png and os.path.exists(tarja_png):
        inputs += ["-loop", "1", "-i", tarja_png]
        filtros.append(f"[{cur}][{i}:v]overlay=0:0:shortest=1[tarj]")
        cur = "tarj"
        i += 1

    if overlay_path_local and os.path.exists(overlay_path_local):
        inputs += ["-loop", "1", "-i", overlay_path_local]
        filtros.append(f"[{cur}][{i}:v]overlay=0:0:shortest=1[ov]")
        cur = "ov"
        i += 1

    if sidelist_png:
        # A lista lateral já é do tamanho do vídeo (WIDTHxHEIGHT) e com fundo transparente.
        inputs += ["-loop", "1", "-i", sidelist_png]
        filtros.append(f"[{cur}][{i}:v]overlay=0:0:shortest=1[bd]")
        cur = "bd"
        i += 1

    if title_png:
        inputs += ["-loop", "1", "-i", title_png]
        title_y = int(ranking.get("title_y", TITLE_Y_DEFAULT))
        filtros.append(f"[{cur}][{i}:v]overlay=(W-w)/2:{title_y}:shortest=1[t]")
        cur = "t"
        i += 1

    if cur != "final_v":
        filtros.append(f"[{cur}]copy[final_v]")
        cur = "final_v"

    # Áudio original do item (muta se trilha_modo for 100_musica)
    # No modo 50_50 mantemos o original em 1.0 (100% real, como diz o rótulo do painel).
    # Antes era 2.0 (+6 dB), o que fazia a música própria do clipe fonte soar como uma
    # segunda trilha por cima da trilha de fundo escolhida.
    trilha_modo = ranking.get("trilha_modo", "100_musica")
    vol_base = 0.0 if trilha_modo == "100_musica" else 1.0

    # Narração do item
    narracao_wav = None
    if ranking.get("narrar_titulos_itens"):
        from narration import gerar_wav
        texto = item.get("titulo_item") or f"Item {posicao}"
        voice = item.get("voice") or ranking.get("voice", "padrao")
        try:
            narracao_wav = gerar_wav(texto, voice)
        except Exception as e:
            print(f"[ranking] Erro gerando narração do item {posicao}: {e}")

    # Efeito sonoro na introdução do item (transicao_sfx)
    sfx_path = None
    transicao_sfx = ranking.get("transicao_sfx", "none")
    if transicao_sfx and transicao_sfx != "none":
        for ext in [".mp3", ".wav", ".MP3", ".WAV"]:
            cand = os.path.join(SFX_DIR, f"{transicao_sfx}{ext}")
            if os.path.exists(cand):
                sfx_path = cand
                break

    # Monta grafo de áudio
    extra_audios = []
    dur_nar_item = 0.0
    if narracao_wav and os.path.exists(narracao_wav):
        inputs += ["-i", narracao_wav]
        try:
            from narration import get_audio_duration
            dur_nar_item = get_audio_duration(narracao_wav)
        except Exception:
            dur_nar_item = 2.5
        filtros.append(f"[{i}:a]volume=1.8[a_nar]")
        extra_audios.append("a_nar")
        i += 1

    if sfx_path:
        inputs += ["-i", sfx_path]
        filtros.append(f"[{i}:a]volume={SFX_VOLUME}[a_sfx]")
        extra_audios.append("a_sfx")
        i += 1

    a_map = "0:a?"
    if trilha_modo == "100_musica":
        # O silêncio acompanha o clipe. Fixo em 300s ele virava o stream mais
        # longo e ditava a duração do item; a trilha real entra depois, no
        # vídeo final, via _adicionar_trilha_fundo.
        dur_raw = _get_video_duration(raw)
        dur_silencio = f"{dur_raw + 1.0:.3f}" if dur_raw else "300"
        inputs += ["-f", "lavfi", "-t", dur_silencio, "-i", "anullsrc=r=44100:cl=stereo"]
        silent_idx = i
        i += 1
        if extra_audios:
            mix_inputs = [f"{silent_idx}:a"] + extra_audios
            n_mix = len(mix_inputs)
            mix_str = "".join(f"[{label}]" for label in mix_inputs)
            filtros.append(f"{mix_str}amix=inputs={n_mix}:duration=first:dropout_transition=0:normalize=0[aout]")
            a_map = "[aout]"
        else:
            a_map = f"{silent_idx}:a"
    elif extra_audios:
        if dur_nar_item > 0:
            filtros.append(f"[0:a]volume='if(between(t,0,{dur_nar_item+0.25}),0.2,{vol_base})':eval=frame[base_a]")
        else:
            filtros.append(f"[0:a]volume={vol_base}[base_a]")
        mix_inputs = ["base_a"] + extra_audios
        n_mix = len(mix_inputs)
        mix_str = "".join(f"[{label}]" for label in mix_inputs)
        filtros.append(f"{mix_str}amix=inputs={n_mix}:duration=first:dropout_transition=0:normalize=0[aout]")
        a_map = "[aout]"
    elif vol_base != 1.0:
        filtros.append(f"[0:a]volume={vol_base}[aout]")
        a_map = "[aout]"

    # Normalizar as propriedades de vídeo (FPS, formato de cor, timebase) para garantir que
    # todos os clipes de itens fiquem idênticos antes de entrar nas transições!
    filtros.append(f"[{cur}]fps={RANKING_FPS},format=yuv420p,settb=1/{RANKING_FPS}[final_v]")
    cur = "final_v"

    cmd = inputs + [
        "-filter_complex", ";".join(filtros),
        "-map", f"[{cur}]", "-map", a_map,
        "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
        "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
        "-shortest", out_path,
    ]
    r = _run(cmd, timeout=300)
    for p in [sidelist_png, title_png, tarja_png, narracao_wav]:
        if p and os.path.exists(p):
            try: os.unlink(p)
            except OSError:
                pass
    if r.returncode != 0:
        print(f"[ranking] compose item {idx} falhou: {r.stderr.decode('utf-8','replace')[-400:]}")
        try: os.unlink(raw)
        except OSError: pass
        return None

    try: os.unlink(raw)
    except OSError: pass

    # Narração do item (opcional)
    texto = (item.get("narracao_texto") or "").strip()
    if texto:
        wav = narration.gerar_wav(texto, item.get("voice", "padrao"))
        if wav:
            _mix_narracao_simples(out_path, wav)
            try: os.unlink(wav)
            except OSError: pass

    # Normaliza loudness (desativado nos itens para velocidade; feito de uma vez no vídeo final)
    print(f"   ├─ [Fase 3/4 - Áudio] Ignorando normalização individual (feita no final para velocidade)...")

    print(f"   └─ [Fase 4/4 - Concluído] ✔️ Item #{posicao} finalizado com sucesso!")
    return out_path


def _mix_narracao_simples(video_path: str, wav_path: str) -> bool:
    """Mixa uma narração por cima do item abaixando o som original EXATAMENTE na hora da narração."""
    from video_processor import NARRATION_DUCK_VOLUME
    from narration import get_audio_duration
    dur_nar = get_audio_duration(wav_path)
    if dur_nar <= 0:
        dur_nar = 2.5
    t_start = 0.2
    t_end = round(0.3 + dur_nar + 0.15, 2)
    out = video_path + ".narr.mp4"
    fc = (
        f"[0:a]volume='if(between(t,{t_start},{t_end}),{NARRATION_DUCK_VOLUME},1)':eval=frame[orig];"
        f"[1:a]adelay=300|300,volume=1.8[nar];"
        f"[orig][nar]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[final]"
    )
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", video_path, "-i", wav_path,
        "-filter_complex", fc,
        "-map", "0:v:0", "-map", "[final]",
        "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
        out,
    ]
    r = _run(cmd, timeout=120)
    if r.returncode == 0 and os.path.exists(out):
        os.replace(out, video_path)
        return True
    return False


# ── 4. Transições ───────────────────────────────────────────────────────────────

def aplicar_transicao(clip_a: str, clip_b: str, tipo: str, sfx_path: str | None) -> str | None:
    """
    Concatena clip_a + transição + clip_b.
    Se tipo for 'none' ou inválido, realiza corte seco (concatenar_simples).
    """
    if not tipo or tipo == "none":
        return concatenar_simples([clip_a, clip_b])

    # Mapeamento do tipo para o xfade do FFmpeg (tipo_transicao, duracao_segundos)
    mapping = {
        "fade_preto": ("fade_preto", 0.2),
        "slide_up": ("slideup", 0.5),
        "slide_left": ("slideleft", 0.5),
    }
    
    if tipo not in mapping:
        return concatenar_simples([clip_a, clip_b])

    xfade_type, dur_s = mapping[tipo]

    dur_a = _get_video_duration(clip_a) or 0.0
    if dur_a <= dur_s:
        # Se clip_a for muito curto para a transição, faz corte seco
        return concatenar_simples([clip_a, clip_b])

    fd, out = tempfile.mkstemp(suffix=".mp4", prefix="rk_trans_", dir=_rank_tmp_dir())
    os.close(fd)

    if xfade_type == "fade_preto":
        # Para evitar qualquer desync de áudio/vídeo e garantir que o item anterior termine de forma abrupta e limpa,
        # cortamos o final do clipe anterior (dur_a - dur_s) e concatenamos com o clipe seguinte (que entra com fade-in de 0.2s)
        offset = dur_a - dur_s
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", clip_a, "-i", clip_b,
            "-filter_complex",
            f"[0:v]trim=end={offset:.2f},setpts=PTS-STARTPTS[v0];"
            f"[0:a]atrim=end={offset:.2f},asetpts=PTS-STARTPTS[a0];"
            f"[1:v]fade=t=in:st=0:d={dur_s:.2f}[v1];"
            f"[1:a]afade=t=in:st=0:d={dur_s:.2f}[a1];"
            f"[v0][v1]concat=n=2:v=1:a=0[v];"
            f"[a0][a1]concat=n=2:v=0:a=1[a]",
            "-map", "[v]", "-map", "[a]",
            "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
            out
        ]
    else:
        # Slides usam xfade e acrossfade com overlap de 0.5s
        offset = dur_a - dur_s
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", clip_a, "-i", clip_b,
            "-filter_complex",
            f"[0:v]setpts=PTS-STARTPTS[v0];"
            f"[1:v]setpts=PTS-STARTPTS[v1];"
            f"[v0][v1]xfade=transition={xfade_type}:duration={dur_s:.2f}:offset={offset:.2f}[v];"
            f"[0:a][1:a]acrossfade=d={dur_s:.2f}[a]",
            "-map", "[v]", "-map", "[a]",
            "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
            out
        ]

    r = _run(cmd, timeout=120)
    if r.returncode == 0 and os.path.exists(out):
        try: os.unlink(clip_a)
        except OSError: pass
        return out
    else:
        err = r.stderr.decode("utf-8", errors="replace") if r.stderr else ""
        print(f"[ranking] transicao ({tipo}) falhou, usando corte seco. Erro: {err}")
        return concatenar_simples([clip_a, clip_b])


def concatenar_simples(paths: list[str]) -> str | None:
    fd, out = tempfile.mkstemp(suffix=".mp4", prefix="rk_cat_", dir=_rank_tmp_dir())
    os.close(fd)
    list_file = os.path.join(_rank_tmp_dir(), "rk_cat_list.txt")
    with open(list_file, "w", encoding="utf-8") as f:
        for p in paths:
            if p and os.path.exists(p):
                f.write(f"file '{p.replace(chr(92), '/')}'\n")
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "concat", "-safe", "0", "-i", list_file,
        "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
        "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
        out,
    ]
    r = _run(cmd, timeout=400)
    if r.returncode == 0 and os.path.exists(out):
        return out
    return None


def _mixar_sfx_em_ponto(video_path: str, sfx_path: str, timestamp_s: float, anticipation_s: float = 0.20) -> str:
    """Mixa um efeito sonoro no vídeo em um timestamp específico (em segundos) com antecipação."""
    if not sfx_path or not os.path.exists(sfx_path):
        return video_path
    delay_s = max(0.0, timestamp_s - anticipation_s)
    delay_ms = int(delay_s * 1000)
    fd, out = tempfile.mkstemp(suffix=".mp4", prefix="rk_sfx_", dir=_rank_tmp_dir())
    os.close(fd)
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", video_path, "-i", sfx_path,
        "-filter_complex",
            f"[1:a]adelay={delay_ms}|{delay_ms},volume={SFX_VOLUME}[sfx];[0:a][sfx]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[aout]",
        "-map", "0:v:0", "-map", "[aout]",
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
        out,
    ]
    r = _run(cmd, timeout=120)
    if r.returncode == 0 and os.path.exists(out):
        try: os.unlink(video_path)
        except OSError: pass
        return out
    if os.path.exists(out):
        try: os.unlink(out)
        except OSError: pass
    return video_path


def concatenar_ranking(item_paths: list[str], itens_ordenados: list[dict], global_sfx: str, transicao_tipo: str) -> str | None:
    """Concatena os itens inserindo transições e mixando o efeito sonoro customizado ou global na troca entre cada par."""
    if not item_paths:
        return None

    # 1. Primeiro item: sem fade do preto — já começa direto no frame real do vídeo.
    # (o fade de transição só se aplica entre os itens subsequentes)

    if len(item_paths) == 1:
        return item_paths[0]

    result = item_paths[0]
    for idx, nxt in enumerate(item_paths[1:], start=1):
        entering_item = itens_ordenados[idx]
        
        # Tipo de transição customizada por item (ou fallback para global)
        tipo_trans = entering_item.get("transicao_tipo", "default")
        if not tipo_trans or tipo_trans == "default":
            tipo_trans = transicao_tipo

        # Transição customizada por som (ou fallback para global)
        transicao_sfx = entering_item.get("transicao_sfx", "none")
        if not transicao_sfx or transicao_sfx == "none":
            transicao_sfx = global_sfx

        sfx_file = None
        if transicao_sfx and transicao_sfx != "none":
            for ext in [".mp3", ".wav", ".MP3", ".WAV"]:
                cand = os.path.join(SFX_DIR, f"{transicao_sfx}{ext}")
                if os.path.exists(cand):
                    sfx_file = cand
                    break

        dur_before = _get_video_duration(result) or 0.0
        joined = aplicar_transicao(result, nxt, tipo_trans, sfx_file)
        if not joined:
            return None

        if sfx_file and os.path.exists(sfx_file):
            # Para fade_preto, a tela corta para o preto no início da transição (dur_before - 0.2).
            # Portanto, todos os efeitos sonoros devem tocar exatamente no início (dur_before - 0.2).
            # Para slides, o movimento começa em (dur_before - 0.5) e o corte central ocorre em (dur_before - 0.25).
            if tipo_trans == "fade_preto":
                sfx_delay_s = max(0.0, dur_before - 0.2)
            else:
                # slide_up ou slide_left
                transition_start_s = max(0.0, dur_before - 0.5)
                if transicao_sfx in ["click", "camera", "notificacao"]:
                    sfx_delay_s = transition_start_s + 0.25  # Midpoint da transição
                else:
                    sfx_delay_s = transition_start_s  # Whoosh no início

            joined = _mixar_sfx_em_ponto(joined, sfx_file, sfx_delay_s, anticipation_s=0.0)

        result = joined
    return result


# ── 5. Normalização de loudness ─────────────────────────────────────────────────

def normalizar_audio(path: str) -> str | None:
    """Normaliza loudness via ffmpeg loudnorm (2 passes). Retorna novo path."""
    fd, out = tempfile.mkstemp(suffix=".mp4", prefix="rk_norm_", dir=_rank_tmp_dir())
    os.close(fd)

    # Pass 1: medir
    p1 = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", path,
        "-af", f"loudnorm=I={RANKING_TARGET_LUFS}:TP=-1.5:LRA=11:print_format=json",
        "-f", "null", "-",
    ]
    r1 = _run(p1, timeout=120)
    measured = {}
    try:
        txt = r1.stderr.decode("utf-8", errors="replace")
        start = txt.find("{")
        end = txt.rfind("}") + 1
        if start >= 0 and end > start:
            measured = json.loads(txt[start:end])
    except Exception:
        measured = {}

    mi = measured.get("input_i", RANKING_TARGET_LUFS)
    mtp = measured.get("input_tp", -1.5)
    mlra = measured.get("input_lra", 11.0)
    mthr = measured.get("input_thresh", -20.0)
    off = measured.get("target_offset", 0.0)

    af = (
        f"loudnorm=I={RANKING_TARGET_LUFS}:TP=-1.5:LRA=11:"
        f"measured_I={mi}:measured_TP={mtp}:measured_LRA={mlra}:"
        f"measured_thresh={mthr}:offset={off}:linear=true"
    )
    p2 = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-i", path,
        "-af", af,
        "-c:v", "copy",
        "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
        out,
    ]
    r2 = _run(p2, timeout=180)
    if r2.returncode == 0 and os.path.exists(out) and os.path.getsize(out) > 1000:
        return out
    try: os.unlink(out)
    except OSError: pass
    return None


# ── 6. Outro / CTA final ────────────────────────────────────────────────────────

def _adicionar_outro(video_path: str, texto: str) -> bool:
    """
    Anexa um CTA final (textão estático ~3s) ao final do vídeo.
    Reaproveita a lógica visual do hook mas concatena DEPOIS.
    """
    import shutil as _sh
    tmpdir = tempfile.mkdtemp(prefix="rk_outro_", dir=_rank_tmp_dir())
    try:
        frame_path = os.path.join(tmpdir, "frame.jpg")
        # usa o último frame do vídeo como fundo (blur leve)
        r = _run([
            "ffmpeg", "-y", "-loglevel", "error",
            "-s", f"{RANKING_FPS}", "-i", video_path,
            "-vf", "select=eq(n\,0),scale=-2:720", "-frames:v", "1", frame_path,
        ], timeout=30)
        # fallback: blur do primeiro frame
        if r.returncode != 0 or not os.path.exists(frame_path):
            r = _run([
                "ffmpeg", "-y", "-loglevel", "error",
                "-i", video_path, "-frames:v", "1", "-q:v", "3", frame_path,
            ], timeout=30)

        dur = 3.0
        fps = RANKING_FPS
        bg = frame_path
        if not os.path.exists(bg):
            bg = frame_path
        outro_path = os.path.join(tmpdir, "outro.mp4")

        from moviepy import TextClip
        from config import font_path
        
        fd, txt_png = tempfile.mkstemp(suffix=".png", prefix="rk_outro_", dir=tmpdir)
        os.close(fd)
        tc = (TextClip(text=texto, font=font_path("Padrão"),
                       font_size=80, color="#FFFFFF", stroke_color="black",
                       stroke_width=6, size=(int(WIDTH*0.9), None),
                       method="caption", text_align="center").with_duration(1))
        tc.save_frame(txt_png, t=0)
        tc.close()

        vf = (f"loop=1:size={WIDTH}x{HEIGHT}:rate={fps}:file='{bg.replace(chr(92),'/')}',"
              f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=increase,crop={WIDTH}:{HEIGHT},"
              f"boxblur=lr=8:lp=2[bg];"
              f"movie='{txt_png.replace(chr(92),'/')}'[txt];"
              f"[bg][txt]overlay=(W-w)/2:(H-h)/2[outv]")
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", f"anullsrc=r=44100:cl=mono",
            "-filter_complex", vf,
            "-t", f"{dur:.2f}",
            "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
            outro_path,
        ]
        r2 = _run(cmd, timeout=60)
        if r2.returncode != 0 or not os.path.exists(outro_path):
            return False

        # concatena depois
        out_path = video_path + ".outro.mp4"
        cmd = [
            "ffmpeg", "-y", "-loglevel", "error",
            "-i", video_path, "-i", outro_path,
            "-filter_complex", "[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[outv][outa]",
            "-map", "[outv]", "-map", "[outa]",
            "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
            out_path,
        ]
        r3 = _run(cmd, timeout=120)
        if r3.returncode != 0:
            return False
        os.replace(out_path, video_path)
        return True
    except Exception as e:
        print(f"[ranking] outro falhou: {e}")
        return False
    finally:
        _sh.rmtree(tmpdir, ignore_errors=True)


# ── 7. Montar ranking completo ──────────────────────────────────────────────────

def montar_ranking(ranking: dict, emit) -> str | None:
    """
    Orquestra o pipeline de um ranking:
      1) monta cada item (download trecho → vertical → badge/título → narração → normalize)
      2) concatena com transições
      3) hook de intro (título geral)
      4) outro/CTA final
      5) trilha de fundo (duck)
      6) legenda automática (whisper)
      7) export final
    Retorna o path do clip final ou None.
    `emit` é uma função sync (não-async) que recebe dict de evento.
    """
    itens = list(ranking.get("itens", []))
    if not itens:
        return None

    ordem = ranking.get("ordem", "decrescente")
    e_montagem = ranking.get("tipo") == "montagem"
    rotulo_tipo = "MONTAGEM" if e_montagem else "RANKING"

    # O fluxo do Enter SEMPRE deixa item vazio sobrando no fim: ao nomear o
    # último item real, a extensão já cria o próximo, que fica esperando link.
    # Isso é artefato mecânico do atalho, não erro de curadoria — nos dois tipos
    # descarta calado. Sem isso montar_item devolveria None e derrubaria o vídeo
    # inteiro com "falha ao montar item (link inválido?)".
    itens = sorted(itens, key=lambda x: x.get("posicao", 0))
    while itens and not (itens[-1].get("link") or "").strip():
        sobra = itens.pop()
        print(f"[{rotulo_tipo}] Item vazio do fim descartado: #{sobra.get('posicao')}")

    # Buraco no MEIO é outra história. Na montagem a curadoria é livre, então
    # pula. No ranking continua sendo erro alto: pular furaria a numeração e o
    # vídeo iria de "4." para "2." sem avisar ninguém.
    if e_montagem:
        vazios = [it for it in itens if not (it.get("link") or "").strip()]
        if vazios:
            itens = [it for it in itens if (it.get("link") or "").strip()]
            print(f"[MONTAGEM] Pulando {len(vazios)} corte(s) sem link: "
                  f"{[it.get('posicao') for it in vazios]}")

    if not itens:
        print(f"[{rotulo_tipo}] ❌ Nenhum item com link — nada para emendar.")
        return None

    # A lista lateral lê ranking["itens"]. Sem trocar aqui, ela desenharia o
    # item que acabamos de descartar como uma linha numerada sem clipe.
    # montar_ranking só lê `ranking`, nunca escreve, então a cópia rasa é segura.
    ranking = dict(ranking, itens=itens)
    marca = ranking.get("marca") if isinstance(ranking.get("marca"), dict) else None

    # Ordena por posição final respeitando a ordem.
    # Montagem não ranqueia: os cortes saem sempre na ordem em que estão na lista.
    itens_ordenados = sorted(
        itens, key=lambda x: x.get("posicao", 0),
        reverse=(ordem == "decrescente" and not e_montagem),
    )

    print("\n" + "="*80)
    print(f"[PROCESSADOR] 🚀 INICIANDO {rotulo_tipo}: '{ranking.get('titulo_geral')}'")
    if e_montagem:
        print(f"[PROCESSADOR] Qtd: {len(itens_ordenados)} cortes | Overlay: {ranking.get('overlay')}")
    else:
        print(f"[PROCESSADOR] Qtd: {len(itens_ordenados)} itens | Ordem: {ordem} | Overlay: {ranking.get('overlay')} | Cores: {ranking.get('esquema_cores')}")
    print("="*80 + "\n")

    from concurrent.futures import ThreadPoolExecutor
    
    item_paths = [None] * len(itens_ordenados)
    errors = []
    
    def process_single_item(i, item):
        try:
            pos = item.get("posicao")
            print(f"[RANKING] [Item {i+1}/{len(itens_ordenados)}] Iniciando processamento do Item #{pos}: '{item.get('titulo_item')}'")
            emit({"type": "item_iniciado", "posicao": item.get("posicao"), "idx": i})
            p = montar_item(ranking, item, item.get("posicao", i + 1), i, emit)
            if not p:
                err_msg = consumir_erro_item() or "falha ao montar item (link inválido?)"
                emit({"type": "item_erro", "posicao": item.get("posicao"), "message": err_msg})
                errors.append((pos, err_msg))
                return
            item_paths[i] = p
            emit({"type": "item_concluido", "posicao": item.get("posicao"), "path": p})
        except Exception as e:
            emit({"type": "item_erro", "posicao": item.get("posicao"), "message": str(e)})
            errors.append((item.get("posicao"), str(e)))

    # Executa o processamento concorrente dos itens (paraleliza download e renderização)
    print(f"[RANKING] ⚡ Iniciando processamento paralelo de todos os {len(itens_ordenados)} itens...")
    with ThreadPoolExecutor(max_workers=2) as executor:
        # Executa todos concorrentemente e aguarda a finalização
        list(executor.map(lambda pair: process_single_item(pair[0], pair[1]), enumerate(itens_ordenados)))
        
    if errors or None in item_paths:
        print(f"[RANKING] ❌ Erro no processamento paralelo dos itens: {errors}")
        return None

    print(f"\n[RANKING] 🔄 Todos os itens processados. Iniciando emenda e transições...")
    emit({"type": "status", "value": "concatenando"})
    global_sfx = ranking.get("transicao_sfx", "none")
    final = concatenar_ranking(
        item_paths,
        itens_ordenados,
        global_sfx,
        ranking.get("transicao_tipo", "flash")
    )
    if not final:
        return None

    # ── Layered Transitions Overlay Step ──
    if LAYERED_TRANSITIONS:
        try:
            print(f"[RANKING] 🎨 Aplicando Overlays em Camadas (Overlay Mask + Título Geral + Side Lists)...")
            emit({"type": "status", "value": "aplicando_overlays"})
            
            # Calculate timings directly from the config trim fields (extremely fast and robust)
            durations = []
            for item in itens_ordenados:
                t_in = float(item.get("trim_inicio_s") or 0.0)
                t_out = float(item.get("trim_fim_s") or 10.0)
                d = t_out - t_in
                if d <= 0:
                    d = 10.0
                durations.append(d)
                
            timings = []
            current_time = 0.0
            
            tipo_trans_first = itens_ordenados[0].get("transicao_tipo", "default")
            if not tipo_trans_first or tipo_trans_first == "default":
                tipo_trans_first = ranking.get("transicao_tipo", "flash")
                
            entry_offset = 0.0
            if tipo_trans_first and tipo_trans_first != "none":
                dur_s = 0.2 if tipo_trans_first == "fade_preto" else 0.5
                dur_black = dur_s + 0.1
                entry_offset = dur_black - dur_s
                current_time = entry_offset

            for idx, p in enumerate(item_paths):
                dur = durations[idx] or 0.0
                transition_out_s = 0.0
                if idx < len(item_paths) - 1:
                    next_item = itens_ordenados[idx + 1]
                    tipo_trans = next_item.get("transicao_tipo", "default")
                    if not tipo_trans or tipo_trans == "default":
                        tipo_trans = ranking.get("transicao_tipo", "flash")
                    if tipo_trans and tipo_trans != "none":
                        transition_out_s = 0.2 if tipo_trans == "fade_preto" else 0.5
                
                end_time = current_time + dur - (transition_out_s / 2)
                timings.append((current_time, end_time))
                current_time = current_time + dur - transition_out_s

            # Generate overlay PNGs
            overlay_path_local = preparar_overlay_render(
                OVERLAYS.get(ranking.get("overlay", "1"))
            ) if ranking.get("overlay") else None
            
            title_png = _render_title_png(ranking, itens_ordenados[0])  # Use title from ranking config
            
            sidelist_pngs = []
            for idx, item in enumerate(itens_ordenados):
                pos = item.get("posicao", idx + 1)
                sidelist_pngs.append(_render_lista_png(ranking, item, pos))

            # Build FFmpeg command to overlay static mask, general title, and dynamic side lists
            inputs = ["ffmpeg", "-y", "-loglevel", "error", "-i", final]
            filter_nodes = []
            curr_in = "0:v"
            next_input_idx = 1
            
            # 1. Overlay Mask
            if overlay_path_local and os.path.exists(overlay_path_local):
                inputs += ["-loop", "1", "-i", overlay_path_local]
                filter_nodes.append(f"[{curr_in}][{next_input_idx}:v]overlay=0:0:shortest=1[ov_mask]")
                curr_in = "ov_mask"
                next_input_idx += 1
                
            # 2. General Title
            if title_png and os.path.exists(title_png):
                inputs += ["-loop", "1", "-i", title_png]
                title_y = int(ranking.get("title_y", TITLE_Y_DEFAULT))
                filter_nodes.append(f"[{curr_in}][{next_input_idx}:v]overlay=(W-w)/2:{title_y}:shortest=1[ov_title]")
                curr_in = "ov_title"
                next_input_idx += 1
                
            # 3. Side Lists
            for idx, (sidelist_path, (start_t, end_t)) in enumerate(zip(sidelist_pngs, timings)):
                if sidelist_path and os.path.exists(sidelist_path):
                    inputs += ["-loop", "1", "-i", sidelist_path]
                    out_node = f"ov_sd_{idx}"
                    filter_nodes.append(
                        f"[{curr_in}][{next_input_idx}:v]overlay=0:0:shortest=1:enable='between(t,{start_t:.3f},{end_t:.3f})'[{out_node}]"
                    )
                    curr_in = out_node
                    next_input_idx += 1
                    
            # Run final composition
            temp_out = final + ".layered.mp4"
            cmd = inputs + [
                "-filter_complex", ";".join(filter_nodes),
                "-map", f"[{curr_in}]", "-map", "0:a",
                "-c:v", CODEC_VIDEO, *FFMPEG_PARAMS,
                "-c:a", "copy",
                temp_out
            ]
            
            r_comp = _run(cmd, timeout=300)
            
            # Clean up temporary PNG files
            if title_png and os.path.exists(title_png):
                try: os.unlink(title_png)
                except OSError: pass
            for p_sd in sidelist_pngs:
                if p_sd and os.path.exists(p_sd):
                    try: os.unlink(p_sd)
                    except OSError: pass
                    
            if r_comp.returncode == 0 and os.path.exists(temp_out):
                os.replace(temp_out, final)
                print(f"[RANKING] ✔️ Overlays e textos aplicados com sucesso!")
            else:
                err = r_comp.stderr.decode("utf-8", errors="replace") if r_comp.stderr else ""
                print(f"[ranking] layered overlay composition falhou: {err}")
        except Exception as e:
            print(f"[ranking] erro ao processar layered overlays: {e}")

    # Hook de intro (título geral)
    hook = ranking.get("hook")
    if hook and hook.get("ativo"):
        try:
            print(f"[RANKING] 🎬 Adicionando gancho/introdução de título...")
            item_like = {
                "title": ranking.get("titulo_geral", ""),
                "hook_tipo": hook.get("tipo", "textao"),
                "hook_texto": hook.get("texto", ""),
                "hook_som_entrada": hook.get("som_entrada", "notificacao"),
                "hook_som_saida": hook.get("som_saida", "whoosh"),
                "voice": "padrao",
            }
            ok, _ = _adicionar_hook(final, item_like, None, None)
            if not ok:
                print("[ranking] hook falhou — continuando")
        except Exception as e:
            print(f"[ranking] hook erro: {e}")

    # Narração do título geral
    if ranking.get("narrar_titulo_geral") and ranking.get("titulo_geral"):
        try:
            print(f"[RANKING] 🎙️ Gerando e mixando narração do título geral...")
            wav = narration.gerar_wav(ranking["titulo_geral"], "padrao")
            if wav:
                _mix_narracao_simples(final, wav)
                try: os.unlink(wav)
                except OSError: pass
        except Exception as e:
            print(f"[ranking] narracao titulo erro: {e}")

    # Outro / CTA
    outro = ranking.get("outro")
    if outro and outro.get("estilo") not in (None, "none"):
        try:
            print(f"[RANKING] 📺 Adicionando encerramento/Outro...")
            _adicionar_outro(final, outro.get("texto", RANKING_OUTRO_DEFAULT_TEXTO))
        except Exception as e:
            print(f"[ranking] outro erro: {e}")

    # Trilha de fundo
    musica = ranking.get("trilha_fundo")
    if marca is not None:
        permitidas = marca.get("musicas") or []
        if musica and musica != "none" and musica not in permitidas:
            print(f"[RANKING] trilha '{musica}' fora do preset da marca — não aplicada")
            musica = None
    if musica and musica != "none":
        try:
            print(f"[RANKING] 🎵 Mixando trilha de fundo '{musica}'...")
            _adicionar_trilha_fundo(final, musica, ranking.get("trilha_modo", "100_musica"))
        except Exception as e:
            print(f"[ranking] trilha erro: {e}")

    # Legenda automática (sobre o vídeo final consolidado)
    legenda = ranking.get("legenda") or {}
    if legenda.get("ativa"):
        try:
            estilo = legenda.get("estilo", "AMARELO_CLASSICO")
            print(f"[RANKING] 📝 Aplicando legenda automática (Whisper - Estilo: {estilo})...")
            emit({"type": "status", "value": "legendando"})
            ok = subtitles.aplicar_legenda(final, estilo)
            if not ok:
                print("[ranking] legenda falhou")
        except Exception as e:
            print(f"[ranking] legenda erro: {e}")

    # CTA Outro Final: legado usa o áudio genérico; com marca só entra a
    # locução vinculada no preset (se existir em sfx/), sem fallback nem ducking.
    if marca is None:
        try:
            print(f"[RANKING] 🔉 Adicionando áudio CTA final...")
            from video_processor import adicionar_cta_final_audio
            adicionar_cta_final_audio(final)
        except Exception as e:
            print(f"[ranking] CTA final erro: {e}")
    else:
        locucao = marca.get("locucao_final")
        if locucao:
            voz_path = marcas.resolver_locucao_final(locucao)
            if voz_path:
                try:
                    print(f"[RANKING] 🔉 Adicionando locução final da marca '{locucao}'...")
                    from video_processor import adicionar_cta_final_audio
                    adicionar_cta_final_audio(final, voz=voz_path)
                except Exception as e:
                    print(f"[ranking] locução final erro: {e}")
            else:
                print(
                    f"[ranking] locução final vinculada ausente/inválida em sfx/: "
                    f"{locucao} — CTA não aplicado"
                )

    # Normalização final de loudness
    if not RANKING_NORMALIZAR_AUDIO_FINAL:
        print("[RANKING] 🔇 Normalização final DESLIGADA "
              "(RANKING_NORMALIZAR_AUDIO_FINAL=False em config.py)")
    else:
        try:
            print(f"[RANKING] 🔊 Normalizando volume do vídeo final...")
            norm = normalizar_audio(final)
            if norm and os.path.exists(norm):
                os.replace(norm, final)
        except Exception as e:
            print(f"[ranking] normalização final falhou: {e}")

    # Mover arquivo final para clips/ usando o título do ranking
    titulo_geral = ranking.get("titulo_geral") or "ranking"
    import re
    clean_title = re.sub(r'[\\/*?:\x22<>|]', '', titulo_geral).strip()
    clean_title = " ".join(clean_title.split())
    if not clean_title:
        clean_title = f"ranking_{ranking.get('id')}"
        
    if marca is not None:
        origem_final = final
        try:
            final = marcas.mover_clip_para_marca(
                origem_final,
                marca.get("pasta", ""),
                clean_title,
                anteriores=[ranking.get("output_path"), ranking.get("output_anterior")],
            )
        except Exception as e:
            print(f"[ranking] falha ao salvar clip na pasta da marca: {e}")
            return None
    else:
        final_rename = os.path.join(OUTPUT_DIR, f"{clean_title}.mp4")
        try:
            if os.path.exists(final_rename):
                try: os.unlink(final_rename)
                except OSError: pass
            shutil.move(final, final_rename)
            final = final_rename
        except Exception as e:
            print(f"[ranking] falha ao mover arquivo final: {e}, tentando copia...")
            try:
                shutil.copy2(final, final_rename)
                try: os.unlink(final)
                except OSError: pass
                final = final_rename
            except Exception as e2:
                print(f"[ranking] falha na copia tambem: {e2}, arquivo em: {final}")

    print("\n" + "="*80)
    print(f"[PROCESSADOR] 🎉 RANKING CONCLUÍDO COM SUCESSO!")
    print(f"[PROCESSADOR] Arquivo Final: {final}")
    print("="*80 + "\n")

    # Limpar clips intermediarios (APENAS depois do arquivo final estar seguro)
    import glob
    for pattern in ["rk_item_*.mp4", "rk_cat_*.mp4", "rk_trans_*.mp4", "rk_sfx_*.mp4", "rk_norm_*.mp4"]:
        for f in glob.glob(os.path.join(OUTPUT_DIR, pattern)):
            try: os.unlink(f)
            except OSError: pass
    if os.path.isdir(_RANK_TMP):
        try: shutil.rmtree(_RANK_TMP, ignore_errors=True)
        except Exception: pass

    return final
