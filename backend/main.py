from __future__ import annotations

import asyncio
import json
import logging
import math
import os
import random
import sys
import tempfile
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

# Console UTF-8 no Windows (evita UnicodeEncodeError em prints com emoji)
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

from fastapi import FastAPI, HTTPException, Request, UploadFile, File, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from config import (
    OUTPUT_DIR, DOWNLOAD_DIR, OVERLAYS, TITULOS_PADRAO, ROOT, overlay_path,
    OVERLAYS_DIR,
    FONTS, FONT_DEFAULT, FILTROS, FILTRO_DEFAULT,
    TITLE_Y_DEFAULT, TITLE_Y_MIN, TITLE_Y_MAX,
    VIDEO_Y_DEFAULT, VIDEO_Y_MIN, VIDEO_Y_MAX,
    CORES_TITULO, COR_TITULO_DEFAULT,
    FRAMES_DIR, TARJA_DEFAULT, SFX_DIR, MUSIC_DIR,
    HOOK_TIPOS, HOOK_TIPO_DEFAULT, HOOK_SOM_OPCOES, HOOK_SOM_ENTRADA_DEFAULT,
    HOOK_SOM_SAIDA_DEFAULT, HOOK_TEXT_DEFAULT, HOOK_DURATION_S,
    RANKING_TRANSICAO_SFX_POOL,
)


# ── Log de acesso ─────────────────────────────────────────────────────────────
# A extensão pergunta o status dos rankings a cada 3s e o painel pede frames de
# preview a cada mexida no trim. O log de acesso do uvicorn registrava todas,
# enchendo o console e escondendo o progresso do render.
#
# Silenciamos apenas os GET bem-sucedidos dessas rotas de polling. Continuam
# aparecendo: qualquer resposta de erro (>= 400), toda mutação (POST, PATCH,
# DELETE) e qualquer outra rota.
class _FiltroLogPolling(logging.Filter):
    ROTAS_DE_POLLING = ("/api/ranking", "/api/frame")

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            _, metodo, caminho, _, status = record.args
            status = int(status)
        except (TypeError, ValueError):
            # Formato de log inesperado (outra versão do uvicorn): na dúvida,
            # deixa passar. Barulho a mais é melhor que perder um erro.
            return True
        if metodo != "GET" or status >= 400:
            return True
        caminho = caminho.split("?", 1)[0]
        return not any(
            caminho == rota or caminho.startswith(rota + "/")
            for rota in self.ROTAS_DE_POLLING
        )


logging.getLogger("uvicorn.access").addFilter(_FiltroLogPolling())
from video_processor import GPU_AVAILABLE, CODEC_VIDEO, gpu_info, processar_video, proximo_titulo, extrair_frame, extrair_frame_ex, obter_duracao
from viral_fetcher import buscar_videos_virais
import drive_uploader
import marcas
import pastas
import ranking_processor as ranking_p
from marcas import MarcaEntrada, MarcaSaida
from config import (
    RANKING_ORDEM_DEFAULT, RANKING_DURACAO_FIXA_DEFAULT,
    RANKING_COR_TITULO_DEFAULT, RANKING_TRILHA_MODO_DEFAULT,
    RANKING_TRANSICAO_DEFAULT, RANKING_OUTRO_DEFAULT_TEXTO, RANKING_OUTRO_DEFAULT,
)

# ── App ───────────────────────────────────────────────────────────────────────

app = FastAPI(title="Video Editor API", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs(OUTPUT_DIR,   exist_ok=True)
os.makedirs(DOWNLOAD_DIR, exist_ok=True)
os.makedirs(FRAMES_DIR,   exist_ok=True)

# ── Frontend buildado (frontend/dist) na mesma origem do backend ──────────────
# O app desktop abre http://127.0.0.1:8090 direto no Edge/Chrome --app, sem
# Vite dev. `ROOT` é a pasta do projeto (pai de backend/), então o caminho
# funciona independente do cwd usado para subir o servidor.
FRONTEND_DIST = os.path.join(ROOT, "frontend", "dist")
_FRONTEND_ASSETS = os.path.join(FRONTEND_DIST, "assets")
if os.path.isdir(_FRONTEND_ASSETS):
    app.mount("/assets", StaticFiles(directory=_FRONTEND_ASSETS), name="frontend-assets")


def _extrair_video_id(url: str) -> str | None:
    """Extrai o video_id do URL (YouTube, Instagram)."""
    if not url:
        return None
    # YouTube
    for marca in ("shorts/", "embed/", "live/"):
        if marca in url:
            return url.split(marca)[-1].split("?")[0].split("&")[0].split("/")[0]
    if "v=" in url:
        return url.split("v=")[-1].split("&")[0].split("?")[0].split("/")[0]
    if "youtu.be/" in url:
        return url.split("youtu.be/")[-1].split("?")[0].split("&")[0].split("/")[0]
    # Instagram
    if "/reel/" in url:
        return url.split("/reel/")[-1].split("/")[0].split("?")[0].split("&")[0]
    if "/p/" in url:
        return url.split("/p/")[-1].split("/")[0].split("?")[0].split("&")[0]
    return None


def _cleanup_download(url: str | None) -> list[str]:
    """
    Apaga apenas o arquivo cru baixado (downloads/<id>.mp4) após upload OK.
    O vídeo final em clips/ NÃO é apagado — fica preservado localmente.
    Devolve lista de paths removidos.
    """
    removidos = []
    vid_id = _extrair_video_id(url or "")
    if vid_id:
        cru = os.path.join(DOWNLOAD_DIR, f"{vid_id}.mp4")
        if os.path.exists(cru):
            try:
                os.remove(cru)
                removidos.append(cru)
            except OSError as e:
                print(f"[cleanup] falha apagando download {cru}: {e}")
    return removidos

# ── Estado em memória ─────────────────────────────────────────────────────────

lista_videos: list[dict] = []
_queue_worker_task: asyncio.Task | None = None
_processing = False  # mantido para compatibilidade

# Ranking (Top N) — fila dedicada
lista_rankings: list[dict] = []
_ranking_worker_task: asyncio.Task | None = None

# ── Persistência do estado em disco ───────────────────────────────────────────
# `lista_videos`/`lista_rankings` vivem em memória; sem isso um reinício do
# backend apagava filas e projetos (e o app seguia com um rid que
# virava 404). O estado é salvo em backend/estado.json por um loop no startup
# sempre que muda e uma última vez no shutdown; a gravação é atômica
# (arquivo temporário + os.replace).

ESTADO_ARQ = os.path.join(os.path.dirname(os.path.abspath(__file__)), "estado.json")
_INTERVALO_PERSISTENCIA_S = 1.5
_ultimo_estado_salvo: str | None = None
_persistencia_task: asyncio.Task | None = None

_STATUS_VIDEO_EM_EXECUCAO = (
    "na_fila", "processando", "baixando", "convertendo", "exportando",
)
_STATUS_RANKING_EM_EXECUCAO = ("na_fila", "processando", "processando_itens")


def _normalizar_estado_carregado(videos: list[dict], rankings: list[dict]) -> None:
    """Solta status presos numa execução anterior à do processo atual.

    Nenhum worker está rodando para um item carregado do disco; deixá-lo em
    'na_fila'/'processando' faria a interface achar que ele vai andar sozinho
    (ou travaria a edição com 409). Campos desconhecidos são preservados.
    """
    for v in videos:
        if v.get("status") in _STATUS_VIDEO_EM_EXECUCAO:
            v["status"] = "editando"
    for rk in rankings:
        if rk.get("status") in _STATUS_RANKING_EM_EXECUCAO:
            rk["status"] = "editando"
        marca_snap = rk.get("marca")
        if isinstance(marca_snap, dict):
            marcas.normalizar_snapshot_projeto(marca_snap)


def _estado_atual_json() -> str:
    """JSON canônico do estado (sem timestamp) para detectar mudanças."""
    return json.dumps(
        {"videos": lista_videos, "rankings": lista_rankings},
        ensure_ascii=False,
        separators=(",", ":"),
    )


def _salvar_estado() -> bool:
    """Grava lista_videos/lista_rankings em ESTADO_ARQ de forma atômica."""
    global _ultimo_estado_salvo
    try:
        videos_json = json.dumps(lista_videos, ensure_ascii=False, separators=(",", ":"))
        rankings_json = json.dumps(lista_rankings, ensure_ascii=False, separators=(",", ":"))
    except Exception as e:
        # Um worker pode estar mutando um dicionário durante o dump; tenta de
        # novo no próximo ciclo em vez de derrubar o loop.
        print(f"[estado] falha ao serializar estado: {e}")
        return False

    snapshot = '{"videos":' + videos_json + ',"rankings":' + rankings_json + "}"
    salvo_em = datetime.now().astimezone().isoformat(timespec="seconds")
    conteudo = snapshot[:-1] + ',"salvo_em":' + json.dumps(salvo_em) + "}"

    tmp = None
    try:
        pasta = os.path.dirname(os.path.abspath(ESTADO_ARQ)) or "."
        os.makedirs(pasta, exist_ok=True)
        fd, tmp = tempfile.mkstemp(prefix=".estado_", suffix=".tmp", dir=pasta)
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(conteudo)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, ESTADO_ARQ)
        tmp = None
        _ultimo_estado_salvo = snapshot
        return True
    except Exception as e:
        print(f"[estado] falha ao salvar {ESTADO_ARQ}: {e}")
        return False
    finally:
        if tmp:
            try:
                os.remove(tmp)
            except OSError:
                pass


def _carregar_estado() -> None:
    """Carrega ESTADO_ARQ (se existir) nas listas globais; ignora inválido/vazio."""
    if not os.path.isfile(ESTADO_ARQ):
        return
    try:
        with open(ESTADO_ARQ, "r", encoding="utf-8") as f:
            bruto = f.read()
        if not bruto.strip():
            print(f"[estado] {ESTADO_ARQ} vazio — ignorado")
            return
        dados = json.loads(bruto)
        if not isinstance(dados, dict):
            raise ValueError("conteúdo não é um objeto JSON")
        videos = dados.get("videos", [])
        rankings = dados.get("rankings", [])
        if not isinstance(videos, list) or not isinstance(rankings, list):
            raise ValueError("'videos' e 'rankings' devem ser listas")
        videos = [v for v in videos if isinstance(v, dict)]
        rankings = [r for r in rankings if isinstance(r, dict)]
        _normalizar_estado_carregado(videos, rankings)
        lista_videos[:] = videos
        lista_rankings[:] = rankings
        print(f"[estado] carregado de {ESTADO_ARQ}: {len(videos)} vídeo(s), {len(rankings)} ranking(s)")
    except Exception as e:
        print(f"[estado] falha ao carregar {ESTADO_ARQ}: {e} — ignorado")


async def _loop_persistencia_estado():
    """Salva o estado em disco sempre que ele muda (a cada ~1,5s)."""
    while True:
        try:
            await asyncio.sleep(_INTERVALO_PERSISTENCIA_S)
            atual = _estado_atual_json()
            if atual != _ultimo_estado_salvo:
                await asyncio.to_thread(_salvar_estado)
        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"[estado] erro no loop de persistência: {e}")


_carregar_estado()

# ── WebSocket manager ─────────────────────────────────────────────────────────

class WSManager:
    def __init__(self):
        self.connections: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self.connections.append(ws)

    def disconnect(self, ws: WebSocket):
        self.connections.remove(ws)

    async def broadcast(self, data: dict):
        dead = []
        for ws in list(self.connections):
            try:
                # Se um cliente (aba/janela fechada ou travada) parar de ler, o
                # send_json podia ficar pendurado e congelar o event loop inteiro
                # (todas as rotas HTTP param). Um timeout por envio evita isso.
                await asyncio.wait_for(ws.send_json(data), timeout=1.5)
            except Exception:
                dead.append(ws)
        for ws in dead:
            try:
                self.connections.remove(ws)
            except ValueError:
                pass


manager = WSManager()


def criar_emit_para(item: dict):
    """Cria uma emit wrapper que injeta 'id' do vídeo e resolve 'idx' dinâmico."""
    async def emit(event: dict):
        event["id"] = item.get("id", "")
        try:
            event["idx"] = lista_videos.index(item)
        except ValueError:
            event["idx"] = -1
        await manager.broadcast(event)
    return emit


async def _background_queue_worker():
    """
    Worker contínuo: monitora lista_videos e processa 'na_fila' um por um.
    Roda enquanto o servidor estiver ativo.
    """
    import time as _time
    batch_started_at: int | None = None
    PER_VIDEO_TIMEOUT_S = 1500

    while True:
        try:
            item = None
            for v in lista_videos:
                if v.get("status") == "na_fila" and not v.get("processado"):
                    item = v
                    break

            if item is None:
                if batch_started_at is not None:
                    now = int(_time.time() * 1000)
                    await manager.broadcast({
                        "type": "all_done", "started_at": batch_started_at,
                        "finished_at": now, "elapsed_ms": now - batch_started_at,
                    })
                    batch_started_at = None
                await asyncio.sleep(1)
                continue

            if batch_started_at is None:
                batch_started_at = int(_time.time() * 1000)
                total = sum(1 for v in lista_videos if v.get("status") == "na_fila" and not v.get("processado"))
                await manager.broadcast({"type": "batch_started", "at": batch_started_at, "total": total})

            item["status"] = "processando"
            emit_fn = criar_emit_para(item)

            try:
                idx = lista_videos.index(item)
                path = await asyncio.wait_for(
                    processar_video(item, idx, emit_fn),
                    timeout=PER_VIDEO_TIMEOUT_S,
                )
            except asyncio.TimeoutError:
                print(f"[worker] vídeo excedeu {PER_VIDEO_TIMEOUT_S}s — abortado")
                item["status"] = "erro"
                await emit_fn({"type": "error", "message": f"timeout: excedeu {PER_VIDEO_TIMEOUT_S}s"})
                continue
            except Exception as e:
                print(f"[worker] vídeo levantou {type(e).__name__}: {e}")
                item["status"] = "erro"
                await emit_fn({"type": "error", "message": str(e)})
                continue

            if not path:
                item["status"] = "erro"
                continue

            item["output_path"] = path
            item["processado"] = True

            item["status"] = "enviando_drive"
            await emit_fn({"type": "uploading"})
            try:
                pasta_dest = pastas.selecionada()
                if pasta_dest and pasta_dest.get("drive_folder_id"):
                    info = await asyncio.to_thread(drive_uploader.upload_para, pasta_dest["drive_folder_id"], path)
                else:
                    info = await asyncio.to_thread(drive_uploader.upload, path)
                
                item["drive_id"] = info["file_id"]
                item["drive_url"] = info["web_view_link"]
                item["status"] = "concluido"
                await emit_fn({"type": "uploaded", "drive_id": info["file_id"], "drive_url": info["web_view_link"]})
                
                removidos = _cleanup_download(item.get("url"))
                await emit_fn({"type": "cleaned", "removed": removidos})
            except Exception as e:
                print(f"[drive] upload falhou: {e}")
                item["status"] = "erro_upload"
                item["upload_error"] = str(e)
                await emit_fn({"type": "upload_error", "error": str(e)})

        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"[worker] erro inesperado: {e}")
            await asyncio.sleep(5)


# ── Worker de Ranking (fila dedicada) ──────────────────────────────────────────

def _criar_ranking_emit(rk: dict):
    """Cria emit sync que injeta ranking_id e id, e faz broadcast via loop do servidor."""
    loop = asyncio.get_event_loop()
    def emit(ev: dict):
        ev = dict(ev)
        ev["ranking_id"] = rk.get("id", "")
        ev["id"] = rk.get("id", "")
        try:
            asyncio.run_coroutine_threadsafe(manager.broadcast(ev), loop)
            if ev.get("type") == "item_iniciado":
                prog = {
                    "type": "ranking_progress",
                    "id": rk.get("id", ""),
                    "ranking_id": rk.get("id", ""),
                    "atual": ev.get("posicao", 1),
                    "total": len(rk.get("itens", [])),
                }
                asyncio.run_coroutine_threadsafe(manager.broadcast(prog), loop)
        except Exception:
            pass
    return emit


async def _background_ranking_worker():
    """
    Worker contínuo para rankings. Processa um ranking 'na_fila' por vez,
    montando todos os itens e concatenando. Roda em paralelo à fila de vídeos.
    """
    import time as _time
    PER_ITEM_TIMEOUT_S = 600

    while True:
        try:
            rk = None
            for cand in lista_rankings:
                if cand.get("status") == "na_fila" and not cand.get("processado"):
                    rk = cand
                    break

            if rk is None:
                await asyncio.sleep(1)
                continue

            now_start = int(_time.time() * 1000)
            rk["status"] = "processando"
            rk["started_at"] = now_start
            rk["finished_at"] = None
            rk["elapsed_ms"] = None
            emit_fn = _criar_ranking_emit(rk)
            erros_itens: list[str] = []

            def emit_com_motivo(ev: dict) -> None:
                if isinstance(ev, dict) and ev.get("type") == "item_erro" and ev.get("message"):
                    erros_itens.append(str(ev["message"]))
                emit_fn(ev)

            await manager.broadcast({
                "type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"],
                "value": "processando", "started_at": now_start,
            })
            await manager.broadcast({"type": "ranking_iniciado", "id": rk["id"], "ranking_id": rk["id"]})

            try:
                path = await asyncio.wait_for(
                    asyncio.to_thread(ranking_p.montar_ranking, rk, emit_com_motivo),
                    timeout=PER_ITEM_TIMEOUT_S * max(1, len(rk.get("itens", []))),
                )
            except asyncio.TimeoutError:
                rk["status"] = "erro"
                await manager.broadcast({"type": "ranking_error", "id": rk["id"], "ranking_id": rk["id"], "message": "timeout"})
                await manager.broadcast({"type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"], "value": "erro"})
                continue
            except Exception as e:
                rk["status"] = "erro"
                await manager.broadcast({"type": "ranking_error", "id": rk["id"], "ranking_id": rk["id"], "message": str(e)})
                await manager.broadcast({"type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"], "value": "erro"})
                continue

            if not path:
                rk["status"] = "erro"
                detalhe = erros_itens[-1] if erros_itens else "Falha na geração final do vídeo"
                await manager.broadcast({"type": "ranking_error", "id": rk["id"], "ranking_id": rk["id"], "message": detalhe})
                await manager.broadcast({"type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"], "value": "erro"})
                continue

            rk["output_path"] = path
            rk["processado"] = True

            # Upload Drive
            rk["status"] = "enviando_drive"
            await manager.broadcast({
                "type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"],
                "value": "enviando_drive",
            })
            await manager.broadcast({"type": "ranking_uploading", "id": rk["id"], "ranking_id": rk["id"]})
            try:
                pasta_dest = pastas.selecionada()
                if pasta_dest and pasta_dest.get("drive_folder_id"):
                    info = await asyncio.to_thread(drive_uploader.upload_para, pasta_dest["drive_folder_id"], path)
                else:
                    info = await asyncio.to_thread(drive_uploader.upload, path)
                rk["drive_id"] = info["file_id"]
                rk["drive_url"] = info["web_view_link"]
                rk["status"] = "concluido"
                now_end = int(_time.time() * 1000)
                rk["finished_at"] = now_end
                rk["elapsed_ms"] = now_end - now_start
                await manager.broadcast({
                    "type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"],
                    "value": "concluido", "drive_id": info["file_id"], "drive_url": info["web_view_link"],
                    "elapsed_ms": rk["elapsed_ms"],
                })
                await manager.broadcast({
                    "type": "ranking_done", "id": rk["id"], "ranking_id": rk["id"],
                    "drive_id": info["file_id"], "drive_url": info["web_view_link"],
                    "elapsed_ms": rk["elapsed_ms"],
                })
            except Exception as e:
                rk["status"] = "erro_upload"
                rk["upload_error"] = str(e)
                await manager.broadcast({"type": "ranking_error", "id": rk["id"], "ranking_id": rk["id"], "message": str(e)})
                await manager.broadcast({"type": "ranking_status", "id": rk["id"], "ranking_id": rk["id"], "value": "erro_upload"})

        except asyncio.CancelledError:
            break
        except Exception as e:
            print(f"[ranking-worker] erro inesperado: {e}")
            await asyncio.sleep(5)


# ── Modelos ───────────────────────────────────────────────────────────────────

class AddVideoRequest(BaseModel):
    url: str
    title: str | None = None

class Tarja(BaseModel):
    ativo: bool  = False
    x:     float = 0.35
    y:     float = 0.45
    w:     float = 0.30
    h:     float = 0.07
    texto: str   = ""

class NarrationItem(BaseModel):
    id:           str
    text:         str
    start_sec:    float
    freeze:       bool = False
    legenda:      bool = False


# ── Ranking (Top N) ────────────────────────────────────────────────────────────

class RankingItemModel(BaseModel):
    posicao:          int
    link:             str = ""
    duracao_original_s: float | None = None
    trim_inicio_s:    float = 0.0
    trim_fim_s:       float = 0.0
    titulo_item:      str = ""
    video_y:          int = 0
    overlay:          str | None = None
    filtro:           str = "Nenhum"
    narracao_texto:   str | None = None
    transicao_sfx:    str = "none"
    transicao_tipo:   str = "default"
    thumb_cache:      str | None = None
    status_link:      str = "verificando"
    tarja:            Tarja | None = None


class RankingModel(BaseModel):
    id:              str
    titulo_geral:    str = ""
    ordem:           str = "decrescente"
    quantidade:      int = 3
    duracao_modo:    str = "fixa"
    duracao_fixa_s:  float = 12.0
    transicao_tipo:  str = "flash"
    transicao_sfx:   str = "none"
    trilha_fundo:    str | None = None
    trilha_modo:     str = RANKING_TRILHA_MODO_DEFAULT
    hook:            dict | None = None
    outro:           dict | None = None
    legenda:         dict | None = None
    status:          str = "editando"
    itens:           list[dict] = []


class UpdateVideoRequest(BaseModel):
    title:           str             | None = None
    video_y:         int             | None = None
    overlay:         str             | None = None
    font:            str             | None = None
    title_y:         int             | None = None
    filtro:          str             | None = None
    cor_titulo:      str             | None = None
    titulo_borda:    bool            | None = None
    tarja:           Tarja           | None = None
    narrar_titulo:   bool            | None = None
    travar_inicio:   bool            | None = None
    gerar_legenda:   bool            | None = None
    estilo_legenda:  str             | None = None
    narrations:      list[NarrationItem] | None = None
    voice:           str             | None = None
    hook_ativo:      bool            | None = None
    hook_tipo:       str             | None = None
    hook_texto:      str             | None = None
    hook_som_entrada:str             | None = None
    hook_som_saida:  str             | None = None
    musica_fundo:    str             | None = None
    musica_modo:     str             | None = None
    trim_inicio_s:   float           | None = None
    trim_fim_s:      float           | None = None

class SearchRequest(BaseModel):
    tema:       str
    quantidade: int = 3

# ── Rotas ─────────────────────────────────────────────────────────────────────

@app.get("/api/gpu")
def gpu_status():
    return gpu_info()


@app.get("/api/videos")
def get_videos():
    return lista_videos


@app.post("/api/videos")
def add_video(req: AddVideoRequest):
    duracao = obter_duracao(req.url.strip())
    item = {
        "id":             str(uuid.uuid4()),
        "url":            req.url.strip(),
        "title":          req.title or proximo_titulo(),
        "duration":       duracao,
        "video_y":        VIDEO_Y_DEFAULT,
        "overlay":        "1",
        "font":           FONT_DEFAULT,
        "title_y":        TITLE_Y_DEFAULT,
        "filtro":         FILTRO_DEFAULT,
        "cor_titulo":     COR_TITULO_DEFAULT,
        "titulo_borda":   True,
        "tarja":          dict(TARJA_DEFAULT),
        "narrar_titulo":  False,
        "travar_inicio":  False,
        "narrations":     [],
        "gerar_legenda":  False,
        "estilo_legenda": "AMARELO_CLASSICO",
        "voice":          "padrao",
        "hook_ativo":     False,
        "hook_tipo":      HOOK_TIPO_DEFAULT,
        "hook_texto":     "",
        "hook_som_entrada": HOOK_SOM_ENTRADA_DEFAULT,
        "hook_som_saida":   HOOK_SOM_SAIDA_DEFAULT,
        "musica_fundo":   "none",
        "musica_modo":    "100_musica",
        "trim_inicio_s":  0.0,
        "trim_fim_s":     duracao if (duracao and duracao > 0) else 12.0,
        "status":         "editando",
        "processado":     False,
    }
    lista_videos.append(item)
    return {"idx": len(lista_videos) - 1, "video": item}


@app.delete("/api/videos/{idx}")
def delete_video(idx: int):
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    removed = lista_videos.pop(idx)
    return {"removed": removed}


@app.patch("/api/videos/{idx}")
def update_video(idx: int, req: UpdateVideoRequest):
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    if req.title           is not None: lista_videos[idx]["title"]          = req.title
    if req.video_y         is not None:
        lista_videos[idx]["video_y"] = max(VIDEO_Y_MIN, min(VIDEO_Y_MAX, int(req.video_y)))
    if req.overlay         is not None: lista_videos[idx]["overlay"]        = req.overlay
    if req.font            is not None: lista_videos[idx]["font"]           = req.font
    if req.title_y         is not None:
        lista_videos[idx]["title_y"] = max(TITLE_Y_MIN, min(TITLE_Y_MAX, int(req.title_y)))
    if req.filtro          is not None: lista_videos[idx]["filtro"]         = req.filtro
    if req.cor_titulo      is not None: lista_videos[idx]["cor_titulo"]     = req.cor_titulo
    if req.titulo_borda    is not None: lista_videos[idx]["titulo_borda"]   = req.titulo_borda
    if req.tarja           is not None: lista_videos[idx]["tarja"]          = req.tarja.model_dump()
    if req.narrar_titulo   is not None: lista_videos[idx]["narrar_titulo"]  = req.narrar_titulo
    if req.travar_inicio   is not None: lista_videos[idx]["travar_inicio"]  = req.travar_inicio
    if req.narrations      is not None: lista_videos[idx]["narrations"]     = [n.model_dump() for n in req.narrations]
    if req.gerar_legenda   is not None: lista_videos[idx]["gerar_legenda"]  = req.gerar_legenda
    if req.estilo_legenda  is not None: lista_videos[idx]["estilo_legenda"] = req.estilo_legenda
    if req.voice           is not None: lista_videos[idx]["voice"]          = req.voice
    if req.hook_ativo      is not None: lista_videos[idx]["hook_ativo"]     = req.hook_ativo
    if req.hook_tipo       is not None: lista_videos[idx]["hook_tipo"]      = req.hook_tipo
    if req.hook_texto      is not None: lista_videos[idx]["hook_texto"]     = req.hook_texto
    if req.hook_som_entrada is not None: lista_videos[idx]["hook_som_entrada"] = req.hook_som_entrada
    if req.hook_som_saida   is not None: lista_videos[idx]["hook_som_saida"]   = req.hook_som_saida
    if req.musica_fundo    is not None: lista_videos[idx]["musica_fundo"]   = req.musica_fundo
    if req.musica_modo     is not None: lista_videos[idx]["musica_modo"]    = req.musica_modo
    if req.trim_inicio_s   is not None: lista_videos[idx]["trim_inicio_s"]  = req.trim_inicio_s
    if req.trim_fim_s      is not None: lista_videos[idx]["trim_fim_s"]     = req.trim_fim_s
    return lista_videos[idx]


@app.post("/api/videos/{idx}/queue")
def queue_video(idx: int):
    """Coloca um vídeo individual na fila de processamento (status → na_fila)."""
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    item = lista_videos[idx]
    if item.get("processado"):
        raise HTTPException(400, "Vídeo já foi processado")
    item["status"] = "na_fila"
    return {"ok": True, "video": item}


@app.delete("/api/videos/{idx}/queue")
def dequeue_video(idx: int):
    """Remove um vídeo da fila de processamento (status → editando)."""
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    item = lista_videos[idx]
    if item.get("status") == "na_fila":
        item["status"] = "editando"
    return {"ok": True, "video": item}


@app.post("/api/search")
def search_viral(req: SearchRequest):
    videos = buscar_videos_virais(req.tema, req.quantidade)
    added  = []
    for v in videos:
        item = {
            "id":             str(uuid.uuid4()),
            "url":            v["url"],
            "title":          proximo_titulo(),
            "duration":       v.get("duration"),
            "video_y":        VIDEO_Y_DEFAULT,
            "overlay":        "1",
            "font":           FONT_DEFAULT,
            "title_y":        TITLE_Y_DEFAULT,
            "filtro":         FILTRO_DEFAULT,
            "cor_titulo":     COR_TITULO_DEFAULT,
        "titulo_borda":   True,
        "tarja":          dict(TARJA_DEFAULT),
            "narrar_titulo":  False,
            "travar_inicio":  False,
            "narrations":     [],
            "gerar_legenda":  False,
            "estilo_legenda": "AMARELO_CLASSICO",
            "voice":          "padrao",
            "hook_ativo":     False,
            "hook_tipo":      HOOK_TIPO_DEFAULT,
            "hook_texto":     "",
            "hook_som_entrada": HOOK_SOM_ENTRADA_DEFAULT,
            "hook_som_saida":   HOOK_SOM_SAIDA_DEFAULT,
            "musica_fundo":   "none",
            "musica_modo":    "100_musica",
            "status":         "editando",
            "processado":     False,
        }
        lista_videos.append(item)
        added.append({"idx": len(lista_videos) - 1, "video": item})
    return {"added": added, "total": len(added)}


@app.post("/api/process")
async def process_all():
    """
    Coloca todos os vídeos 'editando' na fila de processamento.
    O worker contínuo (_background_queue_worker) processa automaticamente.
    Já não bloqueia com 409 — você pode clicar PROCESSAR quantas vezes quiser.
    """
    enfileirados = 0
    for v in lista_videos:
        if v.get("status") == "editando" and not v.get("processado"):
            v["status"] = "na_fila"
            enfileirados += 1
    return {"started": enfileirados > 0, "enfileirados": enfileirados, "total": len(lista_videos)}


@app.post("/api/processing/reset")
async def reset_processing():
    """
    Cancela o worker atual e devolve vídeos travados como 'processando'
    para 'na_fila'. Útil se o worker ficou preso (Whisper/ffmpeg travado).
    """
    global _queue_worker_task, _processing
    if _queue_worker_task and not _queue_worker_task.done():
        _queue_worker_task.cancel()
        _queue_worker_task = None
        _processing = False

    reabertos = []
    for item in lista_videos:
        if item.get("status") == "processando" and not item.get("processado"):
            item["status"] = "na_fila"
            reabertos.append(item.get("id", ""))

    # Garante que o worker reinicia
    if not _queue_worker_task or _queue_worker_task.done():
        _queue_worker_task = asyncio.create_task(_background_queue_worker())

    return {"ok": True, "reabertos": reabertos}


@app.post("/api/videos/{idx}/retry-upload")
async def retry_upload(idx: int):
    """Tenta reenviar para o Drive um clip cujo upload anterior falhou."""
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    item = lista_videos[idx]
    path = item.get("output_path")
    if not path or not os.path.exists(path):
        raise HTTPException(400, "Arquivo local não existe — não dá pra reenviar")

    item["status"] = "enviando_drive"
    await manager.broadcast({"type": "uploading", "idx": idx})
    try:
        pasta_dest = pastas.selecionada()
        if pasta_dest and pasta_dest.get("drive_folder_id"):
            info = await asyncio.to_thread(drive_uploader.upload_para, pasta_dest["drive_folder_id"], path)
        else:
            info = await asyncio.to_thread(drive_uploader.upload, path)
        item["drive_id"]  = info["file_id"]
        item["drive_url"] = info["web_view_link"]
        item["status"]    = "concluido"
        item.pop("upload_error", None)
        await manager.broadcast({
            "type": "uploaded", "idx": idx,
            "drive_id": info["file_id"], "drive_url": info["web_view_link"],
        })
        removidos = _cleanup_download(item.get("url"))
        await manager.broadcast({"type": "cleaned", "idx": idx,
                                 "removed": removidos})
        return {"ok": True, "drive_url": info["web_view_link"],
                "removed": removidos}
    except Exception as e:
        item["status"]       = "erro_upload"
        item["upload_error"] = str(e)
        await manager.broadcast({"type": "upload_error", "idx": idx, "error": str(e)})
        raise HTTPException(500, f"upload falhou: {e}")


@app.delete("/api/videos/{idx}/local")
def delete_local_file(idx: int):
    """Apaga o arquivo local do clip (não tira da fila — só libera disco)."""
    if idx < 0 or idx >= len(lista_videos):
        raise HTTPException(404, "Vídeo não encontrado")
    item = lista_videos[idx]
    path = item.get("output_path")
    if not path or not os.path.exists(path):
        return {"ok": True, "already_gone": True}
    try:
        os.remove(path)
        item["output_path"] = None
        return {"ok": True}
    except OSError as e:
        raise HTTPException(500, f"falha ao apagar: {e}")


@app.get("/api/drive/status")
def drive_status():
    """Mostra se o Drive está configurado (credentials/token)."""
    return drive_uploader.status()


# ── Pastas (destino do upload no Drive) ─────────────────────────────────────

@app.get("/api/pastas")
def listar_pastas():
    return {
        "pastas": pastas.listar(),
        "selecionada": pastas.selecionada(),
    }


@app.post("/api/pastas")
def adicionar_pasta(req: dict):
    nome = req.get("nome", "").strip()
    link = req.get("drive_link", "").strip()
    if not nome or not link:
        raise HTTPException(400, "nome e drive_link são obrigatórios")
    nova = pastas.adicionar(nome, link)
    if nova is None:
        raise HTTPException(400, "Não foi possível extrair o ID da pasta do link. Use um link do tipo drive.google.com/drive/folders/XXX")
    return nova


@app.delete("/api/pastas/{pasta_id}")
def remover_pasta(pasta_id: str):
    if not pastas.remover(pasta_id):
        raise HTTPException(404, "Pasta não encontrada")
    return {"ok": True}


@app.put("/api/pastas/selecionada")
def selecionar_pasta(req: dict):
    id_ = req.get("id", "")
    if not pastas.definir_selecionada(id_):
        raise HTTPException(404, "Pasta não encontrada")
    return {"ok": True, "pasta": pastas.selecionada()}


# ── Marcas (preset local de overlay/fonte/trilhas/locução) ──────────────────

@app.get("/api/marcas", response_model=list[MarcaSaida])
def listar_marcas():
    """Lista todas as marcas locais, inclusive as inativas."""
    return marcas.listar_marcas()


@app.post("/api/marcas", response_model=MarcaSaida)
def criar_marca(req: MarcaEntrada):
    try:
        return marcas.criar_marca(req)
    except marcas.ErroMarca as e:
        raise HTTPException(e.status_code, str(e))


@app.put("/api/marcas/{marca_id}", response_model=MarcaSaida)
def atualizar_marca(marca_id: str, req: MarcaEntrada):
    try:
        return marcas.atualizar_marca(marca_id, req)
    except marcas.ErroMarca as e:
        raise HTTPException(e.status_code, str(e))


def _clip_dentro_clips(base_real: str, caminho: str) -> bool:
    try:
        real = os.path.realpath(caminho)
    except OSError:
        return False
    try:
        comum = os.path.commonpath(
            [os.path.normcase(base_real), os.path.normcase(real)]
        )
    except ValueError:
        return False
    return comum == os.path.normcase(base_real)


@app.get("/api/clips")
def list_clips():
    """Lista MP4s da raiz e subpastas de clips/, sem expor links para fora."""
    from urllib.parse import quote

    clips_dir = Path(OUTPUT_DIR)
    if not clips_dir.exists():
        return []
    base_real = os.path.realpath(str(clips_dir))
    arquivos: list[tuple[float, str, int]] = []
    for raiz, dirs, nomes in os.walk(clips_dir, followlinks=False):
        # Poda subpastas que sejam links/reparse apontando para fora de clips/.
        dirs[:] = [
            d for d in dirs
            if _clip_dentro_clips(base_real, os.path.join(raiz, d))
            and not os.path.islink(os.path.join(raiz, d))
        ]
        for nome in nomes:
            if not nome.lower().endswith(".mp4"):
                continue
            full = os.path.join(raiz, nome)
            if os.path.islink(full) or not _clip_dentro_clips(base_real, full):
                continue
            try:
                st = os.stat(full)
            except OSError:
                continue
            if not os.path.isfile(full):
                continue
            rel = os.path.relpath(full, str(clips_dir)).replace(os.sep, "/")
            if rel.startswith("../") or rel == "..":
                continue
            arquivos.append((st.st_mtime, rel, st.st_size))
    arquivos.sort(key=lambda item: item[0], reverse=True)
    return [
        {
            "filename": rel,
            "size_mb":  round(size / 1_048_576, 1),
            "url":      f"/api/clips/{quote(rel, safe='/')}",
        }
        for _, rel, size in arquivos
    ]


@app.get("/api/clips/{filename:path}")
def serve_clip(filename: str):
    clips_dir = Path(OUTPUT_DIR)
    base_real = os.path.realpath(str(clips_dir))
    nome = (filename or "").replace("\\", "/")
    if (
        not nome
        or "\x00" in nome
        or nome.startswith("/")
        or ":" in nome
    ):
        raise HTTPException(404, "Arquivo não encontrado")
    partes = nome.split("/")
    if any(p in ("", ".", "..") for p in partes):
        raise HTTPException(404, "Arquivo não encontrado")
    path = os.path.join(base_real, *partes)
    real = os.path.realpath(path)
    if (
        not _clip_dentro_clips(base_real, real)
        or os.path.normcase(real) == os.path.normcase(base_real)
        or os.path.islink(path)
    ):
        raise HTTPException(404, "Arquivo não encontrado")
    if not os.path.isfile(real) or not real.lower().endswith(".mp4"):
        raise HTTPException(404, "Arquivo não encontrado")
    return FileResponse(real, media_type="video/mp4",
                        filename=os.path.basename(real))


@app.get("/api/overlays")
def list_overlays():
    result = []
    for key, path in OVERLAYS.items():
        # cache-bust por mtime (assim o front recarrega a imagem após substituir)
        try:
            mtime = int(os.path.getmtime(path))
        except OSError:
            mtime = 0
        result.append({
            "id":     key,
            "exists": os.path.exists(path),
            "url":    f"/api/overlay/{key}?v={mtime}",
        })
    return result


@app.get("/api/overlay/{key}")
def serve_overlay(key: str):
    path = OVERLAYS.get(key)
    if not path or not os.path.exists(path):
        raise HTTPException(404, "Overlay não encontrado")
    return FileResponse(path, media_type="image/png")


def _next_overlay_key() -> str:
    """Próxima chave numérica livre (1, 2, 3, ...) na raiz."""
    existentes = {int(k) for k in OVERLAYS.keys()}
    i = 1
    while i in existentes:
        i += 1
    return str(i)


@app.post("/api/overlays")
async def upload_overlay(file: UploadFile = File(...)):
    """Recebe um PNG e salva como overlayN.png na raiz do projeto.

    Aceita apenas PNG. Limite de tamanho 10 MB.
    """
    if not file.filename:
        raise HTTPException(400, "Arquivo sem nome")

    content_type = (file.content_type or "").lower()
    name_lower = file.filename.lower()
    if "png" not in content_type and not name_lower.endswith(".png"):
        raise HTTPException(400, "Apenas arquivos PNG são aceitos")

    data = await file.read()
    if not data:
        raise HTTPException(400, "Arquivo vazio")
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(400, "Arquivo maior que 10 MB")

    # Validação leve: começa com a assinatura PNG?
    if not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise HTTPException(400, "Conteúdo não é um PNG válido")

    key = _next_overlay_key()
    dest = overlay_path(key)
    os.makedirs(OVERLAYS_DIR, exist_ok=True)
    with open(dest, "wb") as f:
        f.write(data)

    try:
        mtime = int(os.path.getmtime(dest))
    except OSError:
        mtime = 0

    return {
        "id":     key,
        "exists": True,
        "url":    f"/api/overlay/{key}?v={mtime}",
    }


@app.delete("/api/overlays/{key}")
def delete_overlay(key: str):
    """Remove o overlayN.png da raiz. Não renumera outros overlays."""
    path = OVERLAYS.get(key)
    if not path:
        raise HTTPException(404, "Overlay não encontrado")
    try:
        os.remove(path)
    except OSError as e:
        raise HTTPException(500, f"Falha ao remover: {e}")

    # Se algum vídeo na fila usava esse overlay, realoca para o primeiro disponível
    restantes = list(OVERLAYS.keys())
    fallback = restantes[0] if restantes else "1"
    for v in lista_videos:
        if v.get("overlay") == key:
            v["overlay"] = fallback

    # Presets de marca não podem ficar apontando para um overlay apagado.
    try:
        marcas.remover_overlay_das_marcas(key)
    except Exception as e:
        print(f"[marcas] falha ao atualizar presets após remover overlay {key}: {e}")

    return {"ok": True, "deleted": key}


@app.get("/api/frame")
def get_frame(url: str, t: float = 3.0):
    """Extrai (e cacheia) 1 frame do vídeo para o tempo t no preview. Roda em threadpool
    (def sync) — não bloqueia a fila de processamento.

    Só o frame real extraído pelo ffmpeg é cacheado como `{vid}_t{t}.jpg`. A
    thumbnail de fallback (Shorts restritos etc.) vai para `{vid}_thumb.jpg`
    e não envenena o cache de um tempo específico.
    """
    vid = _extrair_video_id(url)
    if not vid:
        raise HTTPException(400, "URL inválida")
    cache = os.path.join(FRAMES_DIR, f"{vid}_t{t:.1f}.jpg")
    if os.path.exists(cache):
        return FileResponse(cache, media_type="image/jpeg")

    os.makedirs(FRAMES_DIR, exist_ok=True)
    tmp = os.path.join(FRAMES_DIR, f"{vid}_tmp_{uuid.uuid4().hex}.jpg")
    ok, origem = extrair_frame_ex(url, tmp, t=t)
    if not ok or not os.path.exists(tmp):
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise HTTPException(404, "Frame indisponível")

    if origem == "thumb":
        thumb_cache = os.path.join(FRAMES_DIR, f"{vid}_thumb.jpg")
        try:
            os.replace(tmp, thumb_cache)
        except OSError:
            thumb_cache = tmp
        return FileResponse(thumb_cache, media_type="image/jpeg")

    try:
        os.replace(tmp, cache)
    except OSError:
        cache = tmp
    return FileResponse(cache, media_type="image/jpeg")


@app.get("/api/options")
def get_options():
    """Opções de fonte/filtro/altura para o frontend montar os controles."""
    return {
        "fonts":   list(FONTS.keys()),
        "font_default":   FONT_DEFAULT,
        "filtros": FILTROS,
        "filtro_default": FILTRO_DEFAULT,
        "title_y": {"min": TITLE_Y_MIN, "max": TITLE_Y_MAX, "default": TITLE_Y_DEFAULT},
        "video_y": {"min": VIDEO_Y_MIN, "max": VIDEO_Y_MAX, "default": VIDEO_Y_DEFAULT},
        "cores":   CORES_TITULO,
        "cor_default": COR_TITULO_DEFAULT,
        "hook_tipos":  HOOK_TIPOS,
        "hook_tipo_default":  HOOK_TIPO_DEFAULT,
        "hook_som_opcoes":    HOOK_SOM_OPCOES,
        "hook_som_entrada_default": HOOK_SOM_ENTRADA_DEFAULT,
        "hook_som_saida_default":   HOOK_SOM_SAIDA_DEFAULT,
        "hook_texto_default": HOOK_TEXT_DEFAULT,
        "hook_duracao":       HOOK_DURATION_S,
    }


@app.get("/api/narration-voices")
def narration_voices():
    """Lista vozes disponíveis para narração: Padrão (Piper) + vozes XTTS."""
    from narration import PIPER_AVAILABLE
    vozes = [
        {"id": "padrao", "label": "Padrão (Piper)", "desc": "TTS local rápido" if PIPER_AVAILABLE else "TTS local indisponível", "tipo": "local"},
    ]
    # Tenta buscar vozes do XTTS
    try:
        import json, urllib.request
        from narration import XTTS_BASE_URL
        req = urllib.request.Request(f"{XTTS_BASE_URL}/voz/voices", method="GET")
        with urllib.request.urlopen(req, timeout=5) as resp:
            xtts_vozes = json.loads(resp.read())
        for v in xtts_vozes:
            vozes.append({
                "id": v["id"],
                "label": v["label"],
                "desc": v.get("desc", f"XTTS — {v['label']}"),
                "tipo": v.get("tipo", "xtts"),
            })
    except Exception as e:
        print(f"[narration-voices] XTTS indisponível: {e}")
        vozes.append({"id": "", "label": "XTTS offline", "desc": "Serviço de voz IA não está rodando", "tipo": "offline"})
    return vozes


@app.get("/api/sfx")
def list_sfx():
    """Lista arquivos de som (efeitos sonoros) disponíveis em SFX_DIR."""
    if not os.path.isdir(SFX_DIR):
        return []
    exts = {".mp3", ".wav", ".ogg", ".m4a"}
    files = []
    for f in os.listdir(SFX_DIR):
        name, ext = os.path.splitext(f)
        if ext.lower() in exts:
            files.append({"id": name, "file": f, "label": name.replace("_", " ").title()})
    return sorted(files, key=lambda x: x["id"])


@app.get("/api/music")
def list_music():
    """Lista arquivos de trilha sonora disponíveis em MUSIC_DIR."""
    if not os.path.isdir(MUSIC_DIR):
        return []
    exts = {".mp3", ".wav", ".ogg", ".m4a", ".flac"}
    files = []
    for f in os.listdir(MUSIC_DIR):
        name, ext = os.path.splitext(f)
        if ext.lower() in exts:
            files.append({"id": name, "file": f, "label": name.replace("_", " ").title()})
    return sorted(files, key=lambda x: x["id"])


# ── Ranking (Top N) ────────────────────────────────────────────────────────────

class CreateRankingRequest(BaseModel):
    titulo_geral:  str = ""
    # Zero = nasce vazio e cresce a cada Enter. Quem quiser posições
    # pré-criadas ainda pode pedir um número explícito.
    quantidade:    int = 0
    ordem:         str = "decrescente"
    overlay:       str | None = None
    narrar_titulo_geral: bool = False
    legendar_titulo_geral: bool = False
    trilha_fundo:  str | None = None
    trilha_modo:   str | None = RANKING_TRILHA_MODO_DEFAULT
    tipo:          str = "ranking"
    marca_id:      str | None = None


def _novo_item_ranking(posicao: int, modelo: dict | None = None) -> dict:
    """
    Item vazio de ranking/montagem na posição informada.

    `modelo` é o item anterior, quando existe: o corte novo herda dele os
    ajustes de enquadramento (altura vertical e filtro). Sem isso cada corte
    nascia centralizado e você reajustava a altura um por um — e o primeiro,
    que é salvo no mesmo Enter que o cria, ficava com a altura errada no vídeo.
    Herdar não é o mesmo que travar: o corte novo segue editável.

    O default de video_y é VIDEO_Y_DEFAULT (150), não 0: é o mesmo 150 que o
    painel já mostrava no slider e desenhava no preview. Antes o corte nascia
    com 0 salvo no backend, o preview prometia 150 — e o vídeo saía centralizado.
    """
    return {
        "posicao": posicao, "link": "", "duracao_original_s": None,
        "trim_inicio_s": 0.0, "trim_fim_s": 0.0, "titulo_item": "",
        "video_y": (modelo or {}).get("video_y", VIDEO_Y_DEFAULT),
        "overlay": None,
        "filtro": (modelo or {}).get("filtro", "Nenhum"),
        "narracao_texto": None, "thumb_cache": None, "status_link": "verificando",
        "tarja": dict(TARJA_DEFAULT),
        "transicao_tipo": "fade_preto",
        # Sorteado por item para a transição alternar dentro do mesmo vídeo.
        "transicao_sfx": random.choice(RANKING_TRANSICAO_SFX_POOL),
    }


@app.post("/api/ranking")
def criar_ranking(req: CreateRankingRequest):
    """
    Cria um projeto vazio. A quantidade de itens é dinâmica nos dois tipos: cada
    Enter no YouTube entra via POST /api/ranking/{rid}/items.

    `quantidade` continua honrada para quem quiser as posições pré-criadas (o
    preset de teste, os testes), mas sem o antigo teto de 3/4/5: a quantidade de
    itens só se conhece depois de curar, não antes.
    """
    tipo = "montagem" if req.tipo == "montagem" else "ranking"
    qtd = 0 if tipo == "montagem" else max(0, req.quantidade)
    itens = [_novo_item_ranking(i + 1) for i in range(qtd)]

    overlay_inicial = "3"
    font_inicial = "Padrão"
    snapshot_marca = None
    trilha_fundo = req.trilha_fundo
    if req.marca_id is not None:
        marca_id = req.marca_id.strip() if isinstance(req.marca_id, str) else ""
        if not marca_id:
            raise HTTPException(422, "marca_id inválido")
        try:
            snapshot_marca = marcas.snapshot_para_novo_projeto(marca_id)
        except marcas.ErroMarca as e:
            raise HTTPException(e.status_code, str(e))
        overlay_inicial = snapshot_marca["overlay"]
        font_inicial = snapshot_marca["fonte"]
        if (
            trilha_fundo is not None
            and trilha_fundo != "none"
            and trilha_fundo not in snapshot_marca["musicas"]
        ):
            raise HTTPException(
                422,
                f"trilha_fundo '{trilha_fundo}' não está permitida no preset da marca",
            )

    rk = {
        "id": str(uuid.uuid4()),
        "tipo": tipo,
        "titulo_geral": req.titulo_geral,
        "ordem": req.ordem if req.ordem in ("decrescente", "crescente") else RANKING_ORDEM_DEFAULT,
        "quantidade": qtd,
        "overlay": overlay_inicial,
        "narrar_titulo_geral": False,
        "narrar_titulos_itens": False,
        "gerar_legenda": False,
        "legendar_titulo_geral": req.legendar_titulo_geral,
        "transicao_tipo": "fade_preto",
        # Fallback global, usado por item que esteja com transicao_sfx="default".
        "transicao_sfx": random.choice(RANKING_TRANSICAO_SFX_POOL),
        "trilha_fundo": trilha_fundo,
        "trilha_modo": req.trilha_modo or RANKING_TRILHA_MODO_DEFAULT,
        "hook": None,
        "outro": {"texto": RANKING_OUTRO_DEFAULT_TEXTO, "estilo": RANKING_OUTRO_DEFAULT},
        "legenda": {"ativa": False, "estilo": "AMARELO_CLASSICO"},
        "status": "editando",
        "processado": False,
        "itens": itens,
        "title_y": 220,
        "font": font_inicial,
        "cor_titulo": RANKING_COR_TITULO_DEFAULT,
        "titulo_borda": True,
        "itens_y": 820,
        "esquema_cores": "colorido",
        "layout_modo": "auto",
        "marca": snapshot_marca,
    }
    lista_rankings.append(rk)
    return rk


@app.get("/api/ranking")
def listar_rankings(tipo: str = "ranking"):
    """
    Lista rankings do tipo pedido. O default "ranking" mantém a extensão de
    ranking (que chama sem parâmetro) vendo só rankings, sem precisar mudar.
    Objetos criados antes do campo `tipo` contam como "ranking".
    """
    return [rk for rk in lista_rankings if rk.get("tipo", "ranking") == tipo]


@app.get("/api/ranking/{rid}")
def detalhe_ranking(rid: str):
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    return rk


@app.patch("/api/ranking/{rid}")
def editar_ranking(rid: str, req: dict):
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    marca_snap = rk.get("marca") if isinstance(rk.get("marca"), dict) else None
    if marca_snap is not None:
        if "overlay" in req and req["overlay"] is not None:
            valor = req["overlay"]
            # "" = nenhum overlay (atalho A / painel); ID precisa ser de alternativa da marca.
            if valor != "" and (
                valor not in (marca_snap.get("overlays") or [])
                or valor not in OVERLAYS
            ):
                raise HTTPException(
                    422,
                    f"overlay '{valor}' não está permitido no preset da marca",
                )
        if "font" in req and req["font"] is not None:
            if req["font"] not in FONTS:
                raise HTTPException(
                    422,
                    f"fonte '{req['font']}' inválida",
                )
        if "trilha_fundo" in req and req["trilha_fundo"] is not None:
            valor = req["trilha_fundo"]
            if valor != "none" and valor not in (marca_snap.get("musicas") or []):
                raise HTTPException(
                    422,
                    f"trilha_fundo '{valor}' não está permitida no preset da marca",
                )
    campos = ["titulo_geral", "ordem", "quantidade", "overlay", "narrar_titulo_geral", "legendar_titulo_geral",
              "narrar_titulos_itens", "transicao_tipo", "transicao_sfx", "trilha_fundo", "trilha_modo",
              "hook", "outro", "legenda", "status", "title_y", "font", "cor_titulo", "titulo_borda", "itens_y", "esquema_cores", "layout_modo"]
    for c in campos:
        if c in req and req[c] is not None:
            if c == "layout_modo" and req[c] not in ("auto", "horizontal", "shorts"):
                continue
            rk[c] = req[c]
            
    # Ajustar quantidade de itens se alterou
    if "quantidade" in req and req["quantidade"] is not None:
        qtd = req["quantidade"]
        itens = rk.get("itens", [])
        if len(itens) > qtd:
            rk["itens"] = itens[:qtd]
        elif len(itens) < qtd:
            # transicao_sfx é sorteado por item (dentro do helper): item criado ao
            # aumentar a quantidade antes herdava o global e destoava dos que ja existiam.
            for i in range(len(itens), qtd):
                itens.append(_novo_item_ranking(i + 1, modelo=itens[-1] if itens else None))
            rk["itens"] = itens

    return rk


@app.delete("/api/ranking/{rid}")
def remover_ranking(rid: str):
    global lista_rankings
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    lista_rankings = [r for r in lista_rankings if r.get("id") != rid]
    return {"ok": True}


@app.post("/api/ranking/items/duracao")
def ranking_item_duracao(req: dict):
    """Recebe um link e devolve a duração (sem baixar)."""
    link = (req.get("link") or "").strip()
    if not link:
        raise HTTPException(400, "link obrigatório")
    dur = obter_duracao(link)
    return {"duracao": dur}


def _duracao_original_payload(valor) -> float | None:
    """Valida `duracao_original_s` vindo do painel/extensão.

    Aceita número (ou string numérica) finito > 0 dentro de um limite
    plausível. Qualquer outra coisa vira None e o backend busca a duração.
    """
    if valor is None or isinstance(valor, bool):
        return None
    try:
        dur = float(str(valor).strip().replace(",", ".")) if isinstance(valor, str) else float(valor)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(dur) or dur <= 0 or dur > 604800:
        return None
    return dur


@app.post("/api/ranking/{rid}/items/{posicao}")
def definir_item(rid: str, posicao: int, req: dict):
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    item = next((it for it in rk.get("itens", []) if it.get("posicao") == posicao), None)
    if not item:
        raise HTTPException(404, "Posição não encontrada")
    old_link = item.get("link", "")
    new_link = (req.get("link") or "").strip()
    link_changed = bool(new_link and new_link != old_link)
    dur_payload = _duracao_original_payload(req.get("duracao_original_s"))

    for campo in ["link", "trim_inicio_s", "trim_fim_s", "titulo_item", "video_y",
                  "overlay", "filtro", "narracao_texto", "thumb_cache", "transicao_sfx", "transicao_tipo"]:
        if campo == "link":
            continue  # link vazio no request não apaga o link já salvo
        if campo in req and req[campo] is not None:
            item[campo] = req[campo]
    if new_link:
        item["link"] = new_link

    if "tarja" in req and req["tarja"] is not None:
        item["tarja"] = req["tarja"]

    # Valida link + busca duração. `duracao_original_s` no payload evita um
    # yt-dlp a cada save (painel/extensão já busca a duração do player); link
    # inalterado com duração já salva também não refaz a busca.
    dur = None
    validar_trim = False
    if new_link:
        validar_trim = True
        if dur_payload is not None:
            dur = dur_payload
            item["duracao_original_s"] = dur
            item["status_link"] = "ok"
        elif link_changed or not item.get("duracao_original_s"):
            dur = obter_duracao(new_link)
            item["duracao_original_s"] = dur
            item["status_link"] = "ok" if (dur and dur > 0) else "invalido"
        else:
            dur = item.get("duracao_original_s")
    elif dur_payload is not None and old_link:
        validar_trim = True
        dur = dur_payload
        item["duracao_original_s"] = dur
        item["status_link"] = "ok"

    if validar_trim:
        # Defaults de trim quando o link mudou e o request não trouxe o campo.
        if link_changed:
            if req.get("trim_inicio_s") is None:
                item["trim_inicio_s"] = 0.0
            if req.get("trim_fim_s") is None:
                item["trim_fim_s"] = float(dur) if dur else rk.get("duracao_fixa_s", 12.0)

        # Sanitiza o trim contra a duração real, inclusive quando o link mudou
        # e o request trouxe trim explícito (Shorts ~15-60s: o fallback do
        # service worker "início + 5s" pode passar do fim do vídeo).
        try:
            trim_ini = float(item.get("trim_inicio_s") or 0.0)
            trim_fim = float(item.get("trim_fim_s") or 0.0)
        except (TypeError, ValueError):
            trim_ini, trim_fim = 0.0, 0.0
        if trim_ini < 0:
            trim_ini = 0.0
        if dur and dur > 0:
            dur_f = float(dur)
            if trim_ini > dur_f:
                trim_ini = dur_f
            if trim_fim > dur_f or trim_fim <= trim_ini:
                trim_fim = dur_f
                if trim_fim <= trim_ini:
                    trim_ini = max(0.0, dur_f - min(1.0, dur_f))
                    trim_fim = dur_f
        elif trim_fim <= trim_ini:
            trim_fim = float(rk.get("duracao_fixa_s") or 12.0)
            if trim_fim <= trim_ini:
                trim_fim = trim_ini + 5.0
        item["trim_inicio_s"] = trim_ini
        item["trim_fim_s"] = trim_fim
    return item


@app.post("/api/ranking/{rid}/items")
def adicionar_item(rid: str):
    """
    Cria um corte vazio no fim da lista e devolve ele.

    Usado pela extensão de montagem, onde a quantidade de cortes é dinâmica em
    vez de presa em 3/4/5 (`RANKING_QUANTIDADES`).
    """
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    itens = rk.setdefault("itens", [])
    item = _novo_item_ranking(len(itens) + 1, modelo=itens[-1] if itens else None)
    itens.append(item)
    rk["quantidade"] = len(itens)
    return item


@app.delete("/api/ranking/{rid}/items/{posicao}")
def remover_item(rid: str, posicao: int):
    """Remove um corte e renumera as posições restantes para 1..N."""
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    itens = rk.get("itens", [])
    restantes = [it for it in itens if it.get("posicao") != posicao]
    if len(restantes) == len(itens):
        raise HTTPException(404, "Posição não encontrada")
    restantes.sort(key=lambda it: it.get("posicao", 0))
    for nova_pos, it in enumerate(restantes, start=1):
        it["posicao"] = nova_pos
    rk["itens"] = restantes
    rk["quantidade"] = len(restantes)
    return {"ok": True, "itens": restantes}


@app.patch("/api/ranking/{rid}/reorder")
def reordenar_ranking(rid: str, req: dict):
    """Recebe {'order': [pos1, pos2, ...]} — reatribui posições na nova ordem."""
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    _exigir_editavel(rk)
    nova_ordem = req.get("order") or []
    if not nova_ordem:
        return rk
    por_pos = {it.get("posicao"): it for it in rk.get("itens", [])}
    novos = []
    for novo_idx, velha_pos in enumerate(nova_ordem, start=1):
        it = por_pos.get(velha_pos)
        if it:
            it["posicao"] = novo_idx
            novos.append(it)
    if novos:
        rk["itens"] = novos
    return rk


@app.post("/api/ranking/{rid}/queue")
def enfileirar_ranking(rid: str):
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")

    tipo = rk.get("tipo", "ranking")
    nome = "A montagem" if tipo == "montagem" else "O ranking"
    st = rk.get("status")
    if st == "na_fila":
        raise HTTPException(409, f"{nome} já está na fila.")
    if st == "processando":
        raise HTTPException(409, f"{nome} já está renderizando.")
    if st == "enviando_drive":
        raise HTTPException(409, f"{nome} está enviando para o Drive.")
    if rk.get("processado") or st == "concluido":
        raise HTTPException(409, f"{nome} já foi processado. Use Reprocessar para gerar de novo.")

    # Valida os itens antes de enfileirar: sem isso o worker só falhava depois
    # com um erro genérico. Uma sobra vazia no fim (artefato do Enter) é
    # descartada, igual ao montar_ranking.
    itens = sorted(rk.get("itens", []), key=lambda it: it.get("posicao", 0))
    while itens and not (itens[-1].get("link") or "").strip():
        itens = itens[:-1]
    if not itens:
        raise HTTPException(
            400,
            f"{nome} não tem nenhum item com link. Adicione ao menos um vídeo antes de gerar.",
        )
    if tipo == "montagem":
        if not any((it.get("link") or "").strip() for it in itens):
            raise HTTPException(
                400,
                "A montagem não tem nenhum corte com link. Adicione ao menos um vídeo antes de gerar.",
            )
    else:
        sem_link = [it.get("posicao") for it in itens if not (it.get("link") or "").strip()]
        if sem_link:
            pos_str = ", ".join(str(p) for p in sem_link)
            raise HTTPException(
                400,
                f"Posição(ões) sem link no ranking: {pos_str}. "
                "Preencha o link ou remova o item antes de gerar.",
            )

    rk["status"] = "na_fila"
    rk["processado"] = False
    return {"ok": True, "ranking": rk}


@app.delete("/api/ranking/{rid}/queue")
def desenfileirar_ranking(rid: str):
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    if rk.get("status") == "na_fila":
        rk["status"] = "editando"
    return {"ok": True, "ranking": rk}

@app.post("/api/ranking/{rid}/reprocess")
def reprocessar_ranking(rid: str):
    """Reprocessa um ranking que já foi concluído ou falhou."""
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    
    rk["status"] = "editando"
    rk["processado"] = False
    if rk.get("output_path"):
        rk["output_anterior"] = rk["output_path"]
    rk["output_path"] = None
    rk["drive_id"] = None
    rk["drive_url"] = None
    rk["upload_error"] = None
    if "outro" in rk:
        rk["outro"]["estilo"] = "none"
    
    return {"ok": True, "ranking": rk}


@app.post("/api/ranking/process")
async def processar_rankings():
    enfileirados = 0
    for rk in lista_rankings:
        if rk.get("status") == "editando" and not rk.get("processado"):
            rk["status"] = "na_fila"
            enfileirados += 1
    return {"started": enfileirados > 0, "enfileirados": enfileirados, "total": len(lista_rankings)}


@app.get("/api/ranking/{rid}/frame")
def ranking_frame(rid: str, posicao: int = 1, t: float = 3.0):
    """Frame de preview de um item (reaproveita extrair_frame no link)."""
    rk = _buscar_ranking(rid)
    if not rk:
        raise HTTPException(404, "Ranking não encontrado")
    item = next((it for it in rk.get("itens", []) if it.get("posicao") == posicao), None)
    if not item or not item.get("link"):
        raise HTTPException(400, "item sem link")
    fd, out = tempfile.mkstemp(suffix=".jpg", prefix="rk_frame_")
    os.close(fd)
    if extrair_frame(item["link"], out, t):
        return FileResponse(out, media_type="image/jpeg")
    raise HTTPException(404, "Frame indisponível")


def _buscar_ranking(rid: str) -> dict | None:
    for rk in lista_rankings:
        if rk.get("id") == rid:
            return rk
    return None


# Quando o worker começa, montar_ranking tira uma foto da lista de itens
# (`itens = list(ranking.get("itens", []))`) e trabalha em cima dela. Editar
# depois disso não muda o vídeo que está saindo — o usuário mexe achando que
# mudou, e o resultado sai com o conteúdo antigo. Apagar um item é pior: o
# worker segue renderizando um corte que já sumiu da tela.
_STATUS_TRAVADOS = ("na_fila", "processando", "enviando_drive")


def _exigir_editavel(rk: dict) -> None:
    """409 quando o projeto está na fila ou renderizando."""
    st = rk.get("status")
    if st not in _STATUS_TRAVADOS:
        return
    nome = "A montagem" if rk.get("tipo") == "montagem" else "O ranking"
    if st == "na_fila":
        raise HTTPException(409, f"{nome} está na fila. Tire da fila para editar.")
    raise HTTPException(409, f"{nome} está renderizando. Espere terminar para editar.")


# ── WebSocket ─────────────────────────────────────────────────────────────────

@app.websocket("/ws/progress")
async def ws_progress(ws: WebSocket):
    await manager.connect(ws)
    try:
        while True:
            await ws.receive_text()   # mantém conexão viva
    except WebSocketDisconnect:
        manager.disconnect(ws)


# ── Frontend buildado (SPA) ────────────────────────────────────────────────────
# Deve ficar depois das rotas /api e /ws para não engolir nenhuma delas.

# "voz" continua reservado para que caminhos desse prefixo respondam 404 em vez
# de cair no fallback do SPA.
_PREFIXOS_RESERVADOS = ("api", "ws", "voz")


def _frontend_arquivo(rel: str) -> str | None:
    """Resolve um arquivo dentro de frontend/dist, bloqueando path traversal."""
    base = os.path.realpath(FRONTEND_DIST)
    alvo = os.path.realpath(os.path.join(base, rel))
    if alvo != base and alvo.startswith(base + os.sep) and os.path.isfile(alvo):
        return alvo
    return None


def _resposta_spa(full_path: str = "") -> Response:
    primeira = full_path.split("/", 1)[0]
    if primeira in _PREFIXOS_RESERVADOS:
        raise HTTPException(404, "Not found")

    if full_path:
        arquivo = _frontend_arquivo(full_path)
        if arquivo:
            if os.path.basename(arquivo) == "index.html":
                return FileResponse(arquivo, headers={"Cache-Control": "no-cache, no-store, must-revalidate"})
            return FileResponse(arquivo)

    index = os.path.join(FRONTEND_DIST, "index.html")
    if os.path.isfile(index):
        return FileResponse(index, headers={"Cache-Control": "no-cache, no-store, must-revalidate"})

    return JSONResponse(
        status_code=503,
        content={"detail": "Frontend não buildado. Rode 'npm run build' em frontend/."},
    )


@app.get("/")
async def spa_root():
    return _resposta_spa()


@app.get("/{full_path:path}")
async def spa_fallback(full_path: str):
    return _resposta_spa(full_path)


# ── Startup (inicia worker contínuo) ────────────────────────────────────────────

@app.on_event("startup")
async def _start_worker():
    global _queue_worker_task, _ranking_worker_task, _persistencia_task
    _queue_worker_task = asyncio.create_task(_background_queue_worker())
    _ranking_worker_task = asyncio.create_task(_background_ranking_worker())
    _persistencia_task = asyncio.create_task(_loop_persistencia_estado())
    print("[worker] fila contínua (vídeos + rankings) iniciada")


@app.on_event("shutdown")
async def _shutdown_workers():
    global _queue_worker_task, _ranking_worker_task, _persistencia_task
    if _persistencia_task and not _persistencia_task.done():
        _persistencia_task.cancel()
        try:
            await _persistencia_task
        except (asyncio.CancelledError, Exception):
            pass
    for task in (_queue_worker_task, _ranking_worker_task):
        if task and not task.done():
            task.cancel()
    _queue_worker_task = None
    _ranking_worker_task = None
    _persistencia_task = None
    try:
        await asyncio.to_thread(_salvar_estado)
    except Exception as e:
        print(f"[estado] falha ao salvar no shutdown: {e}")


# ── Entry point ───────────────────────────────────────────────────────────────

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8090, reload=False)
