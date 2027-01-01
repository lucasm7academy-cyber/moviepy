"""Presets de marca (overlay, fonte, trilhas e locução final) do MoviePy.

O catálogo é local e persistido em ``backend/marcas.json`` (ignorado pelo Git),
separado do estado das filas (``estado.json``). Cada projeto de ranking/montagem
recebe um *snapshot* do preset no momento da criação; alterar a marca depois só
afeta projetos novos. Projetos sem marca continuam no caminho legado.

Rotas e modelos Pydantic ficam em ``main.py``; este módulo concentra o contrato
de dados, a validação contra os catálogos locais (overlays, músicas, sfx e
fontes) e o destino seguro dos clips dentro de ``clips/<pasta>/``.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import threading
import unicodedata
import uuid
from typing import Any

from pydantic import BaseModel, Field

import config


MARCAS_ARQ = os.path.join(os.path.dirname(os.path.abspath(__file__)), "marcas.json")

_lock = threading.Lock()
_saida_lock = threading.Lock()
_marcas: list[dict] = []

class ErroMarca(Exception):
    """Erro de negócio do catálogo de marcas (mapeado para HTTP em main.py)."""
    status_code = 422

    def __init__(self, mensagem: str, status_code: int | None = None):
        super().__init__(mensagem)
        if status_code is not None:
            self.status_code = status_code


class ErroValidacao(ErroMarca):
    status_code = 422


class ErroConflito(ErroMarca):
    status_code = 409


class ErroNaoEncontrado(ErroMarca):
    status_code = 404


# ── Contrato Pydantic ─────────────────────────────────────────────────────────

class MarcaEntrada(BaseModel):
    nome: str
    ativo: bool = True
    overlay: str | None = None
    overlays: list[str] = Field(default_factory=list)
    fonte: str = "Padrão"
    musicas: list[str] = Field(default_factory=list)
    locucao_final: str | None = None
    # Título do projeto aparece no vídeo renderizado? Desligado, o título
    # continua sendo o nome do arquivo salvo, mas não é desenhado sobre o overlay.
    mostrar_titulo: bool = True


class MarcaSaida(BaseModel):
    id: str
    nome: str
    ativo: bool
    pasta: str
    overlay: str | None = None
    overlays: list[str] = Field(default_factory=list)
    fonte: str = "Padrão"
    musicas: list[str] = Field(default_factory=list)
    locucao_final: str | None = None
    mostrar_titulo: bool = True


# ── Catálogo em disco ─────────────────────────────────────────────────────────

_EXTS_MUSICA = {".mp3", ".wav", ".ogg", ".m4a", ".flac"}
_EXTS_SFX = {".mp3", ".wav", ".ogg", ".m4a"}
_SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
_RESERVADOS_WIN = {
    "con", "prn", "aux", "nul",
    *(f"com{i}" for i in range(1, 10)),
    *(f"lpt{i}" for i in range(1, 10)),
}


def _normalizar_marca_armazenada(d: dict) -> dict | None:
    if not isinstance(d, dict):
        return None
    id_ = d.get("id")
    nome = d.get("nome")
    pasta = d.get("pasta")
    if not isinstance(id_, str) or not isinstance(nome, str) or not isinstance(pasta, str):
        return None
    if not id_.strip() or not nome.strip() or not _SLUG_RE.match(pasta):
        return None
    overlays_raw = d.get("overlays")
    overlays = [str(x) for x in overlays_raw] if isinstance(overlays_raw, list) else []
    overlay = d.get("overlay") if isinstance(d.get("overlay"), str) and d.get("overlay") else None
    # Presets antigos podiam salvar overlay=null com overlays permitidos; o
    # padrão efetivo passa a ser o primeiro permitido (auto-cura no boot).
    if overlay is None or (overlays and overlay not in overlays):
        overlay = overlays[0] if overlays else None
    musicas = d.get("musicas")
    mostrar_raw = d.get("mostrar_titulo")
    mostrar_titulo = mostrar_raw if isinstance(mostrar_raw, bool) else True
    return {
        "id": id_,
        "nome": nome,
        "ativo": bool(d.get("ativo", True)),
        "pasta": pasta,
        "overlay": overlay,
        "overlays": overlays,
        "fonte": d.get("fonte") if isinstance(d.get("fonte"), str) else "Padrão",
        "musicas": [str(x) for x in musicas] if isinstance(musicas, list) else [],
        "locucao_final": (
            d.get("locucao_final")
            if isinstance(d.get("locucao_final"), str) and d.get("locucao_final")
            else None
        ),
        "mostrar_titulo": mostrar_titulo,
    }


def recarregar() -> None:
    """Le MARCAS_ARQ para a memoria (usado no boot e em testes isolados).

    Sem catalogo local o catalogo comeca vazio; o arquivo so nasce no primeiro
    POST/PUT. Nenhuma marca e criada/gravada no boot.
    """
    with _lock:
        _marcas.clear()
        if not os.path.isfile(MARCAS_ARQ):
            return
        try:
            with open(MARCAS_ARQ, "r", encoding="utf-8") as f:
                bruto = json.load(f)
            itens = bruto.get("marcas", []) if isinstance(bruto, dict) else bruto
            if not isinstance(itens, list):
                raise ValueError("'marcas' deve ser uma lista")
            for item in itens:
                normalizada = _normalizar_marca_armazenada(item)
                if normalizada is not None:
                    _marcas.append(normalizada)
        except Exception as e:
            print(f"[marcas] falha ao carregar {MARCAS_ARQ}: {e} - ignorado")


def _salvar() -> None:
    pasta_arq = os.path.dirname(os.path.abspath(MARCAS_ARQ)) or "."
    os.makedirs(pasta_arq, exist_ok=True)
    tmp = None
    try:
        fd, tmp = tempfile.mkstemp(prefix=".marcas_", suffix=".tmp", dir=pasta_arq)
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            json.dump({"marcas": _marcas}, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, MARCAS_ARQ)
        tmp = None
    except Exception as e:
        raise ErroMarca(f"falha ao salvar catálogo de marcas: {e}", 500)
    finally:
        if tmp:
            try:
                os.remove(tmp)
            except OSError:
                pass


# ── Helpers ───────────────────────────────────────────────────────────────────

def gerar_slug(nome: str) -> str:
    """Slug ASCII, minusculo e deterministico."""
    texto = (nome or "").strip()
    texto = unicodedata.normalize("NFKD", texto)
    texto = "".join(c for c in texto if not unicodedata.combining(c))
    texto = texto.lower()
    texto = re.sub(r"[^a-z0-9]+", "-", texto).strip("-")
    return texto


def _listar_arquivos(dir_: str, exts: set[str]) -> set[str]:
    if not os.path.isdir(dir_):
        return set()
    nomes = set()
    for nome in os.listdir(dir_):
        caminho = os.path.join(dir_, nome)
        if os.path.isfile(caminho) and os.path.splitext(nome)[1].lower() in exts:
            nomes.add(nome)
    return nomes


def _ids_overlays() -> set[str]:
    return set(config.OVERLAYS.keys())


def _fontes() -> set[str]:
    return set(config.FONTS.keys())


def _modelo_entrada(entrada: MarcaEntrada | dict[str, Any]) -> MarcaEntrada:
    if isinstance(entrada, MarcaEntrada):
        return entrada
    return MarcaEntrada.model_validate(entrada)


def _validar_pasta_slug(pasta: str) -> None:
    if not isinstance(pasta, str) or not _SLUG_RE.match(pasta):
        raise ErroValidacao("pasta da marca inválida")
    if len(pasta) > 64:
        raise ErroValidacao("nome da marca gera pasta longa demais (máx. 64 caracteres)")
    if pasta.lower() in _RESERVADOS_WIN:
        raise ErroValidacao("nome da marca gera pasta reservada pelo sistema")


def _validar_entrada(entrada: MarcaEntrada, pasta_fixa: str | None = None) -> dict:
    nome = (entrada.nome or "").strip()
    if not nome:
        raise ErroValidacao("nome é obrigatório")
    if any(ord(c) < 32 for c in nome):
        raise ErroValidacao("nome contém caractere de controle")
    if len(nome) > 120:
        raise ErroValidacao("nome é longo demais (máx. 120 caracteres)")

    pasta = pasta_fixa if pasta_fixa is not None else gerar_slug(nome)
    if not pasta:
        raise ErroValidacao("nome não gera uma pasta válida")
    _validar_pasta_slug(pasta)

    ids_overlays = _ids_overlays()
    overlays: list[str] = []
    for bruto in entrada.overlays:
        o = (bruto or "").strip()
        if o not in ids_overlays:
            raise ErroValidacao(f"overlay inválido: {bruto!r}")
        if o not in overlays:
            overlays.append(o)

    overlay = entrada.overlay
    if overlay is not None:
        overlay = overlay.strip()
        if overlay not in ids_overlays:
            raise ErroValidacao(f"overlay inválido: {entrada.overlay!r}")
        if overlay not in overlays:
            raise ErroValidacao("overlay precisa estar listado em overlays")
    # Com overlays permitidos, sempre existe padrão: o primeiro da lista.
    if overlay is None and overlays:
        overlay = overlays[0]

    if entrada.fonte not in _fontes():
        raise ErroValidacao(f"fonte inválida: {entrada.fonte!r}")

    musicas_disponiveis = _listar_arquivos(config.MUSIC_DIR, _EXTS_MUSICA)
    musicas: list[str] = []
    for bruto in entrada.musicas:
        m = (bruto or "").strip()
        if m not in musicas_disponiveis:
            raise ErroValidacao(f"música inválida: {bruto!r}")
        if m not in musicas:
            musicas.append(m)

    locucao = entrada.locucao_final
    if locucao is not None:
        locucao = locucao.strip()
        if not locucao or locucao not in _listar_arquivos(config.SFX_DIR, _EXTS_SFX):
            raise ErroValidacao(f"locução final inválida: {entrada.locucao_final!r}")

    return {
        "nome": nome,
        "ativo": bool(entrada.ativo),
        "pasta": pasta,
        "overlay": overlay,
        "overlays": overlays,
        "fonte": entrada.fonte,
        "musicas": musicas,
        "locucao_final": locucao,
        "mostrar_titulo": bool(entrada.mostrar_titulo),
    }


def _checar_conflito(nome: str, pasta: str, ignorar_id: str | None) -> None:
    alvo_nome = nome.strip().casefold()
    for m in _marcas:
        if ignorar_id is not None and m.get("id") == ignorar_id:
            continue
        mesmo_nome = (m.get("nome") or "").strip().casefold() == alvo_nome
        mesma_pasta = m.get("pasta") == pasta
        if mesmo_nome or mesma_pasta:
            raise ErroConflito(
                f"marca duplicada: nome/pasta '{nome}' ({pasta}) já cadastrado"
            )


def _dentro(base: str, alvo: str) -> bool:
    try:
        return os.path.commonpath(
            [os.path.normcase(base), os.path.normcase(alvo)]
        ) == os.path.normcase(base)
    except ValueError:
        return False


def _e_link(caminho: str) -> bool:
    try:
        if os.path.islink(caminho):
            return True
        st = os.lstat(caminho)
        return bool(getattr(st, "st_file_attributes", 0) & 0x400)
    except OSError:
        return False


def caminho_pasta_marca(pasta: str) -> str:
    """Valida e devolve o caminho clips/<pasta> (sem criá-lo)."""
    _validar_pasta_slug(pasta)
    base = os.path.realpath(config.OUTPUT_DIR)
    alvo = os.path.join(base, pasta)
    real = os.path.realpath(alvo)
    if not _dentro(base, real) or os.path.normcase(real) == os.path.normcase(base):
        raise ErroValidacao("pasta da marca aponta para fora de clips/")
    if os.path.lexists(alvo):
        if _e_link(alvo):
            raise ErroValidacao("pasta da marca não pode ser um link")
        if not os.path.isdir(alvo):
            raise ErroValidacao("caminho da pasta da marca não é um diretório")
    return alvo


def _copiar(marca: dict) -> dict:
    return snapshot_marca(marca)


def snapshot_marca(marca: dict) -> dict:
    """Recorte imutável do preset com o mesmo shape da resposta da API."""
    overlays = list(marca.get("overlays") or [])
    overlay = marca.get("overlay")
    if overlay is None or (overlays and overlay not in overlays):
        overlay = overlays[0] if overlays else None
    return {
        "id": marca.get("id", ""),
        "nome": marca.get("nome", ""),
        "ativo": bool(marca.get("ativo", True)),
        "pasta": marca.get("pasta", ""),
        "overlay": overlay,
        "overlays": overlays,
        "fonte": marca.get("fonte", "Padrão"),
        "musicas": list(marca.get("musicas") or []),
        "locucao_final": marca.get("locucao_final"),
        "mostrar_titulo": (
            marca["mostrar_titulo"]
            if isinstance(marca.get("mostrar_titulo"), bool)
            else True
        ),
    }


def normalizar_snapshot_projeto(snap: dict) -> None:
    """Completa snapshot antigo de projeto (sem `mostrar_titulo`) pelo preset atual."""
    if not isinstance(snap, dict) or isinstance(snap.get("mostrar_titulo"), bool):
        return
    mid = snap.get("id")
    valor = None
    try:
        if mid:
            valor = obter_marca(str(mid)).get("mostrar_titulo")
    except ErroMarca:
        valor = None
    if not isinstance(valor, bool):
        valor = True
    snap["mostrar_titulo"] = valor


# ── Operações do catálogo ─────────────────────────────────────────────────────

def listar_marcas() -> list[dict]:
    with _lock:
        return [_copiar(m) for m in _marcas]


def obter_marca(marca_id: str) -> dict:
    with _lock:
        for m in _marcas:
            if m.get("id") == marca_id:
                return _copiar(m)
    raise ErroNaoEncontrado("Marca não encontrada")


def criar_marca(entrada: MarcaEntrada | dict[str, Any]) -> dict:
    modelo = _modelo_entrada(entrada)
    with _lock:
        dados = _validar_entrada(modelo, pasta_fixa=None)
        _checar_conflito(dados["nome"], dados["pasta"], None)
        # Não cria a pasta no cadastro: só valida que clips/<pasta> é seguro.
        caminho_pasta_marca(dados["pasta"])
        nova = {"id": str(uuid.uuid4()), **dados}
        _marcas.append(nova)
        try:
            _salvar()
        except Exception:
            _marcas.pop()
            raise
        return _copiar(nova)


def atualizar_marca(marca_id: str, entrada: MarcaEntrada | dict[str, Any]) -> dict:
    modelo = _modelo_entrada(entrada)
    with _lock:
        idx = next((i for i, m in enumerate(_marcas) if m.get("id") == marca_id), None)
        if idx is None:
            raise ErroNaoEncontrado("Marca não encontrada")
        pasta = _marcas[idx]["pasta"]  # pasta é estável após a criação
        dados = _validar_entrada(modelo, pasta_fixa=pasta)
        _checar_conflito(dados["nome"], pasta, marca_id)
        caminho_pasta_marca(pasta)
        atualizada = {"id": marca_id, **dados}
        anterior = _marcas[idx]
        _marcas[idx] = atualizada
        try:
            _salvar()
        except Exception:
            _marcas[idx] = anterior
            raise
        return _copiar(atualizada)


def remover_overlay_das_marcas(key: str) -> None:
    """Ao apagar um overlay, mantém os presets válidos (fallback no primeiro)."""
    with _lock:
        alterou = False
        for m in _marcas:
            overlays_atuais = list(m.get("overlays") or [])
            overlays_novos = [o for o in overlays_atuais if o != key]
            if overlays_novos != overlays_atuais:
                m["overlays"] = overlays_novos
                alterou = True
            if m.get("overlay") == key:
                m["overlay"] = overlays_novos[0] if overlays_novos else None
                alterou = True
        if alterou:
            try:
                _salvar()
            except ErroMarca as e:
                print(f"[marcas] aviso ao salvar após remover overlay {key}: {e}")


def validar_snapshot(marca: dict) -> None:
    """Valida overlay/fonte do snapshot contra os catálogos atuais."""
    ids_overlays = _ids_overlays()
    overlays = list(marca.get("overlays") or [])
    for o in overlays:
        if o not in ids_overlays:
            raise ErroValidacao(f"overlay do preset não existe mais: {o!r}")
    overlay = marca.get("overlay")
    if overlay is not None:
        if overlay not in overlays:
            raise ErroValidacao("overlay do preset não está na lista de overlays permitidos")
        if overlay not in ids_overlays:
            raise ErroValidacao(f"overlay do preset não existe mais: {overlay!r}")
    if marca.get("fonte") not in _fontes():
        raise ErroValidacao(f"fonte do preset inválida: {marca.get('fonte')!r}")


def snapshot_para_novo_projeto(marca_id: str) -> dict:
    """Snapshot de marca ativa para POST /api/ranking, atomicamente sob lock.

    A checagem de existência/atividade e a cópia do snapshot acontecem na mesma
    seção crítica do PUT da marca: se a marca for desativada antes, o POST vê
    inativa; se o PUT vier depois, o snapshot já foi congelado ativo.
    """
    with _lock:
        marca = next((m for m in _marcas if m.get("id") == marca_id), None)
        if marca is None:
            raise ErroValidacao(f"marca_id '{marca_id}' não existe")
        if not marca.get("ativo", False):
            raise ErroValidacao(
                f"A marca '{marca.get('nome', '')}' está inativa. "
                "Escolha outra marca para criar o projeto."
            )
        snap = snapshot_marca(marca)
        validar_snapshot(snap)
        return snap


# ── Destino dos clips ─────────────────────────────────────────────────────────

def _limpar_titulo_arquivo(titulo: str) -> str:
    t = (titulo or "").strip()
    t = "".join(
        ch for ch in t
        if ch not in '\\/*?:"<>|' and ord(ch) >= 32
    )
    t = " ".join(t.split())
    t = t.rstrip(". ")
    if not t or t in (".", ".."):
        t = "ranking"
    if t.split(".")[0].upper() in {r.upper() for r in _RESERVADOS_WIN}:
        t = f"ranking_{t}"
    return t


def mover_clip_para_marca(
    origem: str,
    pasta: str,
    titulo: str,
    anteriores: list[str | None] | None = None,
) -> str:
    """Move o clip final para clips/<pasta>/, criando a pasta no primeiro render.

    Não sobrescreve clip de outro projeto com o mesmo título: nesse caso escolhe
    ``titulo (2).mp4`` etc. Só substitui o arquivo anterior do MESMO projeto
    (caminhos em ``anteriores``). A escolha do nome e o move ficam sob lock para
    duas renderizações simultâneas não reservarem o mesmo destino.
    """
    with _saida_lock:
        if not origem or not os.path.isfile(origem):
            raise ErroValidacao("arquivo de origem do clip não encontrado")
        dir_alvo = caminho_pasta_marca(pasta)
        os.makedirs(dir_alvo, exist_ok=True)
        dir_real = os.path.realpath(dir_alvo)
        base = os.path.realpath(config.OUTPUT_DIR)
        if (
            _e_link(dir_alvo)
            or not _dentro(base, dir_real)
            or os.path.normcase(dir_real) == os.path.normcase(base)
        ):
            raise ErroValidacao("pasta da marca insegura para gravar o clip")

        nome_base = _limpar_titulo_arquivo(titulo)
        permitidos = set()
        for p in (anteriores or []):
            if p:
                try:
                    permitidos.add(os.path.normcase(os.path.realpath(p)))
                except OSError:
                    pass

        i = 1
        while True:
            nome = f"{nome_base}.mp4" if i == 1 else f"{nome_base} ({i}).mp4"
            alvo = os.path.join(dir_alvo, nome)
            alvo_real = os.path.realpath(alvo)
            if (
                not _dentro(dir_real, alvo_real)
                or os.path.normcase(os.path.dirname(alvo_real)) != os.path.normcase(dir_real)
            ):
                raise ErroValidacao("destino do clip inseguro")
            if not os.path.lexists(alvo):
                break
            if (
                os.path.isfile(alvo)
                and not _e_link(alvo)
                and os.path.normcase(alvo_real) in permitidos
            ):
                # Substituição atômica no próprio caminho: o clip anterior só
                # sai quando o novo arquivo já está pronto no mesmo volume.
                break
            i += 1

        try:
            try:
                os.replace(origem, alvo)
            except OSError:
                # Volumes diferentes (ou replace indisponível): copia para um
                # temporário no destino e troca com os.replace; o anterior fica
                # intacto se a cópia falhar.
                tmp_dest = os.path.join(
                    dir_alvo, f".{os.path.basename(alvo)}.{uuid.uuid4().hex}.tmp"
                )
                try:
                    shutil.copy2(origem, tmp_dest)
                    os.replace(tmp_dest, alvo)
                except Exception:
                    if os.path.lexists(tmp_dest):
                        try:
                            os.remove(tmp_dest)
                        except OSError:
                            pass
                    raise
                try:
                    os.unlink(origem)
                except OSError:
                    pass
        except Exception as e:
            raise ErroMarca(f"falha ao mover clip da marca: {e}", 500)
        return alvo


def resolver_locucao_final(nome: str | None) -> str | None:
    """Caminho de um arquivo de locução em sfx/ ou None se inválido/ausente."""
    if not nome or not isinstance(nome, str):
        return None
    if os.path.basename(nome) != nome or "/" in nome or "\\" in nome:
        return None
    if nome in (".", "..") or os.path.splitext(nome)[1].lower() not in _EXTS_SFX:
        return None
    base = os.path.realpath(config.SFX_DIR)
    alvo = os.path.join(base, nome)
    real = os.path.realpath(alvo)
    if not _dentro(base, real):
        return None
    if os.path.normcase(os.path.dirname(real)) != os.path.normcase(base):
        return None
    if _e_link(alvo) or not os.path.isfile(real):
        return None
    return real


recarregar()
