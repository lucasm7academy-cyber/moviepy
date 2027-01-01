"""
Presets de marca: contrato HTTP Pydantic, validação, snapshot no projeto,
destino seguro em clips/<pasta>/ e CTA/trilha no render da marca.

Tudo offline e isolado: catálogo, clips, overlays, músicas e sfx apontam para
um diretório temporário; nenhum arquivo real do projeto (marcas.json, clips/,
midia) é alterado.

Rodar:  backend/venv/Scripts/python.exe backend/test_marcas.py
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from fastapi.testclient import TestClient

import config
import main
import marcas
import ranking_processor as rp
import video_processor as vp

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


tmp = tempfile.mkdtemp(prefix="marcas_test_")
clips = os.path.join(tmp, "clips")
overlays = os.path.join(tmp, "overlays")
music = os.path.join(tmp, "music")
sfx = os.path.join(tmp, "sfx")
os.makedirs(clips)
os.makedirs(overlays)
os.makedirs(music)
os.makedirs(sfx)

for nome in ("overlay1.png", "overlay2.png", "overlay3.png"):
    with open(os.path.join(overlays, nome), "wb") as f:
        f.write(b"png")
for nome in ("Infantil_A.mp3", "Infantil_B.mp3", "Gameplay_B.mp3"):
    with open(os.path.join(music, nome), "wb") as f:
        f.write(b"mp3")
for nome in ("locucao_ok.mp3", "cta_segue_nois.mp3"):
    with open(os.path.join(sfx, nome), "wb") as f:
        f.write(b"mp3")

# Guarda estado real para restaurar no finally.
ORIG = {
    "MARCAS_ARQ": marcas.MARCAS_ARQ,
    "OUTPUT_DIR": config.OUTPUT_DIR,
    "OVERLAYS_DIR": config.OVERLAYS_DIR,
    "MUSIC_DIR": config.MUSIC_DIR,
    "SFX_DIR": config.SFX_DIR,
    "main_OUTPUT_DIR": main.OUTPUT_DIR,
    "rp_OUTPUT_DIR": rp.OUTPUT_DIR,
    "rp_RANK_TMP": rp._RANK_TMP,
    "lista_rankings": list(main.lista_rankings),
}

marcas.MARCAS_ARQ = os.path.join(tmp, "marcas.json")
config.OUTPUT_DIR = clips
config.OVERLAYS_DIR = overlays
config.MUSIC_DIR = music
config.SFX_DIR = sfx
main.OUTPUT_DIR = clips
rp.OUTPUT_DIR = clips
rp._RANK_TMP = os.path.join(tmp, "ranking_tmp")
main.lista_rankings.clear()
# Este bloco testa o catálogo vazio e o cadastro explícito: opt-out explícito do seed.
marcas.recarregar()

client = TestClient(main.app)

MARCA_TESTE = {
    "nome": "Marca Teste",
    "ativo": True,
    "overlay": "1",
    "overlays": ["1", "2"],
    "fonte": "Padrão",
    "musicas": ["Infantil_A.mp3", "Infantil_B.mp3"],
    "locucao_final": None,
    "mostrar_titulo": True,
}
CAMPOS_MARCA = {
    "id", "nome", "ativo", "pasta", "overlay", "overlays",
    "fonte", "musicas", "locucao_final", "mostrar_titulo",
}

try:
    # ── Contrato / catálogo ────────────────────────────────────────────────
    print("contrato e OpenAPI:")
    r = client.get("/api/marcas")
    checa("GET /api/marcas começa vazio", r.status_code == 200 and r.json() == [], r.text)

    schema = client.get("/openapi.json").json()
    schemas = schema.get("components", {}).get("schemas", {})
    checa("OpenAPI expõe MarcaEntrada/MarcaSaida",
          set(schemas.get("MarcaEntrada", {}).get("properties", {}).keys())
          == CAMPOS_MARCA - {"id", "pasta"}
          and set(schemas.get("MarcaSaida", {}).get("properties", {}).keys())
          == CAMPOS_MARCA,
          f"entrada={schemas.get('MarcaEntrada', {}).get('properties', {}).keys()} "
          f"saida={schemas.get('MarcaSaida', {}).get('properties', {}).keys()}")
    checa("CreateRankingRequest aceita marca_id",
          "marca_id" in schemas.get("CreateRankingRequest", {}).get("properties", {}))

    r = client.post("/api/marcas", json={**MARCA_TESTE, "nome": ""})
    checa("nome vazio -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    r = client.post("/api/marcas", json={**MARCA_TESTE, "nome": "!!!"})
    checa("nome que não gera slug -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")

    r = client.post("/api/marcas", json=MARCA_TESTE)
    checa("POST /api/marcas cria Marca Teste", r.status_code == 200, f"{r.status_code}: {r.text}")
    marca_teste = r.json()
    checa("shape exato da marca", set(marca_teste.keys()) == CAMPOS_MARCA, str(marca_teste.keys()))
    checa("slug pasta=marca_teste", marca_teste.get("pasta") == "marca-teste", repr(marca_teste.get("pasta")))
    checa("id preenchido pelo servidor", bool(marca_teste.get("id")))
    checa("preset não cria pasta no cadastro", not os.path.exists(os.path.join(clips, "marca-teste")))

    r = client.post("/api/marcas", json={**MARCA_TESTE, "nome": "Marca Teste"})
    checa("nome/pasta duplicado -> 409", r.status_code == 409, f"{r.status_code}: {r.text}")

    print("\nvalidação de referências (422):")
    for rotulo, alteracao in (
        ("overlay inexistente", {"overlay": "99", "overlays": ["99"]}),
        ("overlays com id inexistente", {"overlays": ["1", "99"]}),
        ("overlay fora de overlays", {"overlay": "2", "overlays": ["1"]}),
        ("fonte inexistente", {"nome": "Ref Fonte", "fonte": "Inexistente"}),
        ("música inexistente", {"nome": "Ref Musica", "musicas": ["nao_existe.mp3"]}),
        ("música com traversal", {"nome": "Ref Path", "musicas": ["../play.mp3"]}),
        ("locução inexistente", {"nome": "Ref Loc", "locucao_final": "nao_existe.mp3"}),
        ("locução com traversal", {"nome": "Ref Loc2", "locucao_final": "../locucao_ok.mp3"}),
    ):
        r = client.post("/api/marcas", json={**MARCA_TESTE, **alteracao})
        checa(rotulo + " -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")

    r = client.put("/api/marcas/nao-existe", json=MARCA_TESTE)
    checa("PUT marca desconhecida -> 404", r.status_code == 404, f"{r.status_code}: {r.text}")

    # ── PUT, desativação, pasta estável ────────────────────────────────────
    print("\nPUT / desativação:")
    os.makedirs(os.path.join(clips, "marca-teste"))
    with open(os.path.join(clips, "marca-teste", "clip_existente.mp4"), "wb") as f:
        f.write(b"clip")
    alterado = {**MARCA_TESTE, "nome": "Marca Teste Educação", "ativo": False}
    r = client.put(f"/api/marcas/{marca_teste['id']}", json=alterado)
    checa("PUT desativa e renomeia", r.status_code == 200 and r.json().get("ativo") is False
          and r.json().get("nome") == "Marca Teste Educação", f"{r.status_code}: {r.text}")
    atualizada = r.json()
    checa("id/pasta estáveis no PUT",
          atualizada.get("id") == marca_teste["id"] and atualizada.get("pasta") == "marca-teste",
          str(atualizada))
    checa("desativar não apaga clips",
          os.path.isfile(os.path.join(clips, "marca-teste", "clip_existente.mp4")))
    r = client.get("/api/marcas")
    checa("GET inclui inativas",
          any(m["id"] == marca_teste["id"] and m["ativo"] is False for m in r.json()),
          r.text)

    outra = {**MARCA_TESTE, "nome": "Outra Marca", "overlays": ["1"], "locucao_final": "locucao_ok.mp3"}
    r = client.post("/api/marcas", json=outra)
    checa("cria segunda marca", r.status_code == 200, f"{r.status_code}: {r.text}")
    outra_marca = r.json()
    r = client.put(f"/api/marcas/{outra_marca['id']}",
                   json={**outra, "nome": "Marca Teste Educação"})
    checa("PUT nome duplicado -> 409", r.status_code == 409, f"{r.status_code}: {r.text}")

    # Reativa Marca Teste no preset original.
    marca_teste = client.put(f"/api/marcas/{marca_teste['id']}", json=MARCA_TESTE).json()

    # ── Snapshot no projeto ────────────────────────────────────────────────
    print("\nPOST /api/ranking com e sem marca:")
    r = client.post("/api/ranking", json={"titulo_geral": "Legado", "tipo": "ranking"})
    legado = r.json()
    checa("legado mantém overlay 3/Padrão e marca null",
          r.status_code == 200 and legado.get("overlay") == "3"
          and legado.get("font") == "Padrão" and legado.get("marca") is None,
          str(legado))

    r = client.post("/api/ranking", json={
        "titulo_geral": "Com Marca", "tipo": "ranking", "marca_id": marca_teste["id"],
    })
    checa("POST branded cria", r.status_code == 200, f"{r.status_code}: {r.text}")
    branded = r.json()
    checa("snapshot aplica overlay e fonte",
          branded.get("overlay") == "1" and branded.get("font") == "Padrão",
          f"overlay={branded.get('overlay')} font={branded.get('font')}")
    checa("snapshot tem o mesmo shape da marca",
          isinstance(branded.get("marca"), dict)
          and set(branded["marca"].keys()) == CAMPOS_MARCA
          and branded["marca"] == marca_teste,
          str(branded.get("marca")))
    rid = branded["id"]
    r = client.get(f"/api/ranking/{rid}")
    checa("GET projeto devolve snapshot", r.json().get("marca") == marca_teste)
    r = client.get("/api/ranking")
    checa("GET lista devolve snapshot",
          any(x["id"] == rid and x.get("marca") == marca_teste for x in r.json()))

    r = client.post("/api/ranking", json={
        "titulo_geral": "Marca X", "marca_id": "inexistente",
    })
    checa("marca_id inexistente -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    r = client.put(f"/api/marcas/{outra_marca['id']}",
                   json={**outra, "ativo": False})
    checa("desativa outra marca", r.status_code == 200 and r.json().get("ativo") is False,
          f"{r.status_code}: {r.text}")
    r = client.post("/api/ranking", json={
        "titulo_geral": "Marca Inativa", "marca_id": outra_marca["id"],
    })
    checa("marca inativa -> 422 explicando escolher outra",
          r.status_code == 422
          and "inativa" in r.text.lower() and "escolha outra" in r.text.lower(),
          f"{r.status_code}: {r.text}")

    # Corrida carregamento x desativação: snapshot pega lock do catálogo.
    print("\ncorrida marca ativa/inativa:")
    marca_corrida = client.post("/api/marcas", json={
        "nome": "Corrida", "overlay": "1", "overlays": ["1"],
        "fonte": "Padrão", "musicas": [], "locucao_final": None,
    }).json()
    entrou_snapshot = threading.Event()
    libera_snapshot = threading.Event()
    orig_snapshot_marca = marcas.snapshot_marca

    def snapshot_lento(m):
        entrou_snapshot.set()
        libera_snapshot.wait(2.0)
        return orig_snapshot_marca(m)

    resultado_corrida = {}
    def thread_cria():
        try:
            resultado_corrida["snap"] = marcas.snapshot_para_novo_projeto(marca_corrida["id"])
        except Exception as e:
            resultado_corrida["erro"] = e

    def thread_desativa():
        marcas.atualizar_marca(marca_corrida["id"], {
            **marca_corrida, "ativo": False,
        })

    marcas.snapshot_marca = snapshot_lento
    try:
        ta = threading.Thread(target=thread_cria)
        ta.start()
        entrou_snapshot.wait(2.0)
        tb = threading.Thread(target=thread_desativa)
        tb.start()
        # O PUT de desativação precisa esperar o lock do snapshot em andamento.
        tb.join(0.15)
        checa("PUT de desativação aguarda a reserva do snapshot", tb.is_alive())
        libera_snapshot.set()
        ta.join(2.0)
        tb.join(2.0)
    finally:
        marcas.snapshot_marca = orig_snapshot_marca
    checa("snapshot concorrente fica congelado ativo",
          isinstance(resultado_corrida.get("snap"), dict)
          and resultado_corrida["snap"].get("ativo") is True
          and "erro" not in resultado_corrida,
          str(resultado_corrida))
    try:
        marcas.snapshot_para_novo_projeto(marca_corrida["id"])
        ok_inativa = False
    except marcas.ErroMarca as e:
        ok_inativa = e.status_code == 422 and "inativa" in str(e).lower()
    checa("após a desativação o snapshot novo é recusado (422)", ok_inativa)
    r = client.post("/api/ranking", json={
        "titulo_geral": "Marca Y", "marca_id": marca_teste["id"],
        "trilha_fundo": "Gameplay_B.mp3",
    })
    checa("POST branded com trilha fora do preset -> 422", r.status_code == 422,
          f"{r.status_code}: {r.text}")
    r = client.post("/api/ranking", json={
        "titulo_geral": "Marca Z", "marca_id": marca_teste["id"],
        "trilha_fundo": "Infantil_A.mp3",
    })
    checa("POST branded com trilha permitida", r.status_code == 200
          and r.json().get("trilha_fundo") == "Infantil_A.mp3", f"{r.status_code}: {r.text}")

    # Mudar o preset só afeta projetos NOVOS.
    novo_preset = {**MARCA_TESTE, "overlay": "2", "fonte": "Manuscrita"}
    r = client.put(f"/api/marcas/{marca_teste['id']}", json=novo_preset)
    checa("PUT altera preset", r.status_code == 200, f"{r.status_code}: {r.text}")
    checa("projeto antigo conserva snapshot",
          client.get(f"/api/ranking/{rid}").json().get("marca") == marca_teste
          and client.get(f"/api/ranking/{rid}").json().get("overlay") == "1"
          and client.get(f"/api/ranking/{rid}").json().get("font") == "Padrão")
    r = client.post("/api/ranking", json={
        "titulo_geral": "Projeto Novo", "marca_id": marca_teste["id"],
    })
    novo = r.json()
    checa("projeto novo usa preset novo",
          novo.get("overlay") == "2" and novo.get("font") == "Manuscrita"
          and novo["marca"]["overlay"] == "2" and novo["marca"]["fonte"] == "Manuscrita",
          str(novo))
    # Volta ao preset original para os próximos checks.
    marca_teste = client.put(f"/api/marcas/{marca_teste['id']}", json=MARCA_TESTE).json()

    # Título oculto por marca: snapshot propaga e render não desenha o título.
    r = client.post("/api/marcas", json={**MARCA_TESTE, "nome": "Oculta", "mostrar_titulo": False})
    oculta = r.json()
    checa("POST aceita mostrar_titulo=false", r.status_code == 200
          and oculta.get("mostrar_titulo") is False, f"{r.status_code}: {r.text}")
    r = client.post("/api/ranking", json={
        "titulo_geral": "Nome Do Arquivo", "tipo": "montagem", "marca_id": oculta["id"],
    })
    rk_oculto = r.json()
    checa("snapshot propaga mostrar_titulo=false",
          rk_oculto.get("marca", {}).get("mostrar_titulo") is False, str(rk_oculto.get("marca")))
    checa("helper esconde título para marca mostrar_titulo=false",
          rp.titulo_visivel_no_video(rk_oculto) is False
          and rp._render_title_png(rk_oculto, {"posicao": 1}) is None)
    checa("helper mantém título com marca mostrar_titulo=true",
          rp.titulo_visivel_no_video(novo) is True
          and rp.titulo_visivel_no_video({"titulo_geral": "Legado"}) is True)

    # Snapshot com referência inválida (overlay apagado do disco) -> 422.
    with open(os.path.join(overlays, "overlay3.png"), "wb") as f:
        f.write(b"png")
    r = client.post("/api/marcas", json={
        "nome": "Temporária", "overlay": "3", "overlays": ["3"],
        "fonte": "Padrão",
    })
    temp_marca = r.json()
    os.remove(os.path.join(overlays, "overlay3.png"))
    r = client.post("/api/ranking", json={
        "titulo_geral": "Inválido", "marca_id": temp_marca["id"],
    })
    checa("snapshot com overlay sumido -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    with open(os.path.join(overlays, "overlay3.png"), "wb") as f:
        f.write(b"png")

    # ── PATCH branded vs legado ────────────────────────────────────────────
    print("\nPATCH branded (trilhas/overlay/fonte permitidos):")
    r = client.patch(f"/api/ranking/{rid}", json={"trilha_fundo": "Infantil_B.mp3"})
    checa("trilha permitida aceita", r.status_code == 200
          and r.json().get("trilha_fundo") == "Infantil_B.mp3", f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid}", json={"trilha_fundo": "none"})
    checa("none aceito", r.status_code == 200 and r.json().get("trilha_fundo") == "none",
          f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid}", json={"trilha_fundo": "Gameplay_B.mp3"})
    checa("trilha fora do preset -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    checa("trilha anterior preservada após 422",
          client.get(f"/api/ranking/{rid}").json().get("trilha_fundo") == "none")
    r = client.patch(f"/api/ranking/{rid}",
                     json={"trilha_fundo": None, "titulo_geral": "X"})
    checa("null em trilha continua no-op legado", r.status_code == 200
          and r.json().get("trilha_fundo") == "none" and r.json().get("titulo_geral") == "X")
    r = client.patch(f"/api/ranking/{rid}", json={"overlay": "2"})
    checa("overlay alternativo permitido", r.status_code == 200
          and r.json().get("overlay") == "2", f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid}", json={"overlay": ""})
    checa('overlay "" = nenhum permitido no projeto de marca',
          r.status_code == 200 and r.json().get("overlay") == "",
          f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid}", json={"overlay": "3"})
    checa("overlay fora da lista -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    checa("overlay anterior preservado após 422",
          client.get(f"/api/ranking/{rid}").json().get("overlay") == "")
    r = client.patch(f"/api/ranking/{rid}", json={"font": "Manuscrita"})
    checa("fonte válida do catálogo pode sobrescrever o default da marca",
          r.status_code == 200 and r.json().get("font") == "Manuscrita",
          f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid}", json={"font": "Fonte Inexistente"})
    checa("fonte fora do catálogo -> 422", r.status_code == 422, f"{r.status_code}: {r.text}")
    checa("fonte anterior preservada após 422",
          client.get(f"/api/ranking/{rid}").json().get("font") == "Manuscrita")
    r = client.patch(f"/api/ranking/{rid}",
                     json={"titulo_geral": "Nao Deve Gravar", "trilha_fundo": "nope.mp3"})
    checa("PATCH branded inválido não aplica parcialmente",
          r.status_code == 422
          and client.get(f"/api/ranking/{rid}").json().get("titulo_geral") != "Nao Deve Gravar")

    r = client.post("/api/marcas", json={
        "nome": "Sem Musica", "overlay": "1", "overlays": ["1"],
        "fonte": "Padrão", "musicas": [], "locucao_final": None,
    })
    sem_musica = r.json()
    r = client.post("/api/ranking", json={
        "titulo_geral": "Sem Musica RK", "marca_id": sem_musica["id"],
    })
    rid_sm = r.json()["id"]
    r = client.patch(f"/api/ranking/{rid_sm}", json={"trilha_fundo": "Infantil_A.mp3"})
    checa("marca sem músicas rejeita trilha -> 422", r.status_code == 422,
          f"{r.status_code}: {r.text}")
    r = client.patch(f"/api/ranking/{rid_sm}", json={"trilha_fundo": "none"})
    checa("marca sem músicas aceita none", r.status_code == 200
          and r.json().get("trilha_fundo") == "none")
    r = client.patch(f"/api/ranking/{rid_sm}", json={"overlay": "2"})
    checa("overlay de outra marca (fora do preset) -> 422", r.status_code == 422,
          f"{r.status_code}: {r.text}")

    r = client.patch(f"/api/ranking/{legado['id']}", json={
        "trilha_fundo": "Gameplay_B.mp3", "overlay": "2", "font": "Manuscrita",
    })
    checa("PATCH legado continua livre", r.status_code == 200
          and r.json().get("trilha_fundo") == "Gameplay_B.mp3"
          and r.json().get("overlay") == "2"
          and r.json().get("font") == "Manuscrita",
          f"{r.status_code}: {r.text}")

    # ── Paths seguros e clips ──────────────────────────────────────────────
    print("\npaths e /api/clips:")
    for invalido in ("../fora", "..", "a/b", "C:\\fora", "CON", "pasta."):
        try:
            marcas.caminho_pasta_marca(invalido)
            ok = False
        except marcas.ErroMarca:
            ok = True
        checa(f"pasta insegura rejeitada: {invalido!r}", ok)

    os.makedirs(os.path.join(clips, "marca-teste"), exist_ok=True)
    with open(os.path.join(clips, "legado.mp4"), "wb") as f:
        f.write(b"legado")
    with open(os.path.join(clips, "marca-teste", "Vídeo da Marca.mp4"), "wb") as f:
        f.write(b"marca")
    os.makedirs(os.path.join(clips, "marca-teste", "sub"), exist_ok=True)
    with open(os.path.join(clips, "marca-teste", "sub", "outro.mp4"), "wb") as f:
        f.write(b"sub")

    r = client.get("/api/clips")
    clips_list = r.json()
    por_nome = {c["filename"]: c for c in clips_list}
    checa("lista clips raiz e subpastas",
          {"legado.mp4", "marca-teste/Vídeo da Marca.mp4", "marca-teste/sub/outro.mp4"}
          <= set(por_nome.keys()), str(list(por_nome.keys())))
    checa("url codificada preserva subpasta",
          por_nome.get("marca-teste/Vídeo da Marca.mp4", {}).get("url")
          == "/api/clips/marca-teste/V%C3%ADdeo%20da%20Marca.mp4",
          str(por_nome.get("marca-teste/Vídeo da Marca.mp4")))
    r = client.get("/api/clips/legado.mp4")
    checa("serve clip legado", r.status_code == 200 and r.content == b"legado")
    r = client.get("/api/clips/marca-teste/sub/outro.mp4")
    checa("serve clip em subpasta", r.status_code == 200 and r.content == b"sub")
    r = client.get("/api/clips/marca-teste/V%C3%ADdeo%20da%20Marca.mp4")
    checa("serve clip com acento/espaço", r.status_code == 200 and r.content == b"marca")

    with open(os.path.join(clips, "marca-teste", "segredo.txt"), "wb") as f:
        f.write(b"nao e video")
    r = client.get("/api/clips/marca-teste/segredo.txt")
    checa("serve_clip recusa não-.mp4 em subpasta", r.status_code == 404,
          f"{r.status_code}: {r.text[:80]}")
    try:
        main.serve_clip("marca-teste/segredo.txt")
        ok_txt = False
    except Exception as e:
        ok_txt = getattr(e, "status_code", None) == 404
    checa("serve_clip direto também recusa não-.mp4", ok_txt)
    checa("listagem não inclui não-.mp4",
          all(not c["filename"].endswith(".txt") for c in client.get("/api/clips").json()))

    for ruim in ("../backend/main.py", "marca-teste/../../main.py", "C:/Windows/win.ini",
                 "/etc/passwd", "..\\backend\\main.py", "marca-teste//x.mp4"):
        try:
            main.serve_clip(ruim)
            ok = False
        except Exception as e:
            ok = getattr(e, "status_code", None) == 404
        checa(f"serve_clip bloqueia {ruim!r}", ok)

    # Link/junction dentro de clips apontando para fora.
    fora = os.path.join(tmp, "fora")
    os.makedirs(fora)
    with open(os.path.join(fora, "segredo.mp4"), "wb") as f:
        f.write(b"segredo")
    link_ok = False
    try:
        os.symlink(fora, os.path.join(clips, "linkfora"), target_is_directory=True)
        link_ok = True
    except OSError:
        link_ok = False
    if link_ok:
        try:
            marcas.caminho_pasta_marca("linkfora")
            ok = False
        except marcas.ErroMarca:
            ok = True
        checa("pasta da marca que é link -> rejeitada", ok)
        r = client.get("/api/clips/linkfora/segredo.mp4")
        checa("serve_clip bloqueia link fora de clips", r.status_code == 404,
              f"{r.status_code}: {r.text[:80]}")
        try:
            os.rmdir(os.path.join(clips, "linkfora"))
        except OSError:
            pass
    else:
        print("  skip  link simbólico indisponível neste ambiente")

    # ── mover_clip_para_marca ──────────────────────────────────────────────
    print("\nmover clip para pasta da marca:")
    def cria_origem(nome, conteudo):
        p = os.path.join(tmp, nome)
        with open(p, "wb") as f:
            f.write(conteudo)
        return p

    p1 = marcas.mover_clip_para_marca(
        cria_origem("o1.mp4", b"v1"), "novamarca", "Meu Vídeo")
    checa("pasta criada no primeiro render e arquivo movido",
          p1 == os.path.join(clips, "novamarca", "Meu Vídeo.mp4")
          and open(p1, "rb").read() == b"v1", p1)
    p2 = marcas.mover_clip_para_marca(
        cria_origem("o2.mp4", b"v2"), "novamarca", "Meu Vídeo")
    checa("não sobrescreve clip de outro projeto com mesmo título",
          p2 == os.path.join(clips, "novamarca", "Meu Vídeo (2).mp4")
          and open(p1, "rb").read() == b"v1"
          and open(p2, "rb").read() == b"v2", p2)
    p1b = marcas.mover_clip_para_marca(
        cria_origem("o3.mp4", b"v3"), "novamarca", "Meu Vídeo",
        anteriores=[p1])
    checa("mesmo projeto substitui o próprio arquivo anterior",
          p1b == p1 and open(p1, "rb").read() == b"v3", p1b)

    # Falha na troca atômica não pode apagar o clip anterior do mesmo projeto.
    origem_falha = cria_origem("o_falha.mp4", b"v_falha")
    orig_replace = marcas.os.replace
    def replace_falha(*args, **kwargs):
        raise OSError("falha simulada no replace")
    marcas.os.replace = replace_falha
    try:
        try:
            marcas.mover_clip_para_marca(origem_falha, "novamarca", "Meu Vídeo",
                                         anteriores=[p1])
            erro_falha = None
        except Exception as e:
            erro_falha = e
    finally:
        marcas.os.replace = orig_replace
    checa("falha ao substituir preserva clip anterior e origem",
          erro_falha is not None
          and open(p1, "rb").read() == b"v3"
          and os.path.isfile(origem_falha),
          f"erro={erro_falha}")

    try:
        marcas.mover_clip_para_marca(cria_origem("o4.mp4", b"v4"), "../fora", "x")
        ok = False
    except marcas.ErroMarca:
        ok = True
    checa("mover rejeita pasta insegura", ok
          and not os.path.exists(os.path.join(tmp, "fora", "x.mp4")))

    resultados = []
    erros = []
    def mover_thread(idx):
        try:
            resultados.append(marcas.mover_clip_para_marca(
                cria_origem(f"t{idx}.mp4", f"t{idx}".encode()),
                "novamarca", "Concorrente"))
        except Exception as e:
            erros.append(e)
    threads = [threading.Thread(target=mover_thread, args=(i,)) for i in range(4)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    checa("concorrência reserva destinos distintos",
          not erros and len(resultados) == 4 and len(set(resultados)) == 4
          and all(os.path.isfile(p) for p in resultados),
          f"erros={erros} resultados={resultados}")

    # ── Render (stubs, sem ffmpeg/rede) ────────────────────────────────────
    print("\nrender branded: trilha, CTA e pasta:")
    orig_montar_item = rp.montar_item
    orig_concat = rp.concatenar_ranking
    orig_trilha = rp._adicionar_trilha_fundo
    orig_cta = vp.adicionar_cta_final_audio

    chamadas_trilha = []
    chamadas_cta = []

    def fake_montar_item(ranking, item, posicao, idx, emit):
        emit({"type": "item_concluido", "posicao": posicao, "path": "fake"})
        return "fake_item.mp4"

    def fake_concat(*args, **kwargs):
        os.makedirs(clips, exist_ok=True)
        p = os.path.join(clips, "falso_final.mp4")
        with open(p, "wb") as f:
            f.write(b"final")
        return p

    def fake_trilha(path, musica, modo):
        chamadas_trilha.append((musica, modo))
        return True

    def fake_cta(path, voz=None):
        chamadas_cta.append({"path": path, "voz": voz})
        return True

    rp.montar_item = fake_montar_item
    rp.concatenar_ranking = fake_concat
    rp._adicionar_trilha_fundo = fake_trilha
    vp.adicionar_cta_final_audio = fake_cta

    def rk_render(titulo, marca, trilha=None):
        return {
            "id": f"rk_{titulo}",
            "tipo": "ranking",
            "titulo_geral": titulo,
            "ordem": "decrescente",
            "status": "processando",
            "itens": [{"posicao": 1, "link": "https://youtu.be/x",
                       "titulo_item": "A"}],
            "transicao_sfx": "none",
            "transicao_tipo": "fade_preto",
            "trilha_fundo": trilha,
            "trilha_modo": "50_50",
            "hook": None,
            "outro": {"estilo": "none", "texto": ""},
            "legenda": {"ativa": False},
            "font": "Padrão",
            "overlay": "1",
            "marca": marca,
        }

    marca_sem_loc = {**marca_teste, "musicas": [], "locucao_final": None}
    chamadas_trilha.clear(); chamadas_cta.clear()
    out = rp.montar_ranking(rk_render("Render Sem Locucao", marca_sem_loc), lambda e: None)
    checa("render branded grava em clips/<pasta>/<titulo>.mp4",
          out == os.path.join(clips, "marca-teste", "Render Sem Locucao.mp4")
          and os.path.isfile(out), str(out))
    checa("marca com locucao_final null não aplica CTA legado", len(chamadas_cta) == 0,
          str(chamadas_cta))

    marca_com_loc = {**marca_teste, "locucao_final": "locucao_ok.mp3"}
    chamadas_trilha.clear(); chamadas_cta.clear()
    out = rp.montar_ranking(rk_render("Render Com Locucao", marca_com_loc), lambda e: None)
    checa("locução vinculada chama CTA com o arquivo da marca",
          len(chamadas_cta) == 1
          and chamadas_cta[0]["voz"] == os.path.join(os.path.realpath(sfx), "locucao_ok.mp3"),
          str(chamadas_cta))

    marca_sem_arquivo = {**marca_teste, "locucao_final": "ausente.mp3"}
    chamadas_trilha.clear(); chamadas_cta.clear()
    out = rp.montar_ranking(rk_render("Render Locucao Ausente", marca_sem_arquivo), lambda e: None)
    checa("locução vinculada ausente não aplica CTA/ducking nem fallback",
          len(chamadas_cta) == 0 and out and os.path.isfile(out),
          f"cta={chamadas_cta} out={out}")

    marca_musicas = {**marca_teste, "musicas": ["Infantil_A.mp3"], "locucao_final": None}
    chamadas_trilha.clear(); chamadas_cta.clear()
    rp.montar_ranking(rk_render("Render Trilha Fora", marca_musicas, "Gameplay_B.mp3"),
                      lambda e: None)
    checa("render branded ignora trilha fora do preset", chamadas_trilha == [],
          str(chamadas_trilha))
    chamadas_trilha.clear(); chamadas_cta.clear()
    rp.montar_ranking(rk_render("Render Trilha Ok", marca_musicas, "Infantil_A.mp3"),
                      lambda e: None)
    checa("render branded mixa trilha permitida",
          chamadas_trilha == [("Infantil_A.mp3", "50_50")], str(chamadas_trilha))

    chamadas_trilha.clear(); chamadas_cta.clear()
    out_legado = rp.montar_ranking(
        rk_render("Render Legado", None, "Gameplay_B.mp3"), lambda e: None)
    checa("render legado segue na raiz, trilha livre e CTA legado",
          out_legado == os.path.join(clips, "Render Legado.mp4")
          and chamadas_trilha == [("Gameplay_B.mp3", "50_50")]
          and len(chamadas_cta) == 1 and chamadas_cta[0]["voz"] is None,
          f"out={out_legado} trilha={chamadas_trilha} cta={chamadas_cta}")

    # CTA com voz ausente retorna False sem chamar ffmpeg.
    orig_run = vp.subprocess.run
    def run_proibido(*args, **kwargs):
        raise AssertionError("ffmpeg não deveria rodar sem o arquivo de locução")
    vp.subprocess.run = run_proibido
    try:
        ok_sem = orig_cta("nao_existe.mp4",
                          voz=os.path.join(sfx, "ausente.mp3"))
    finally:
        vp.subprocess.run = orig_run
        rp.montar_item = orig_montar_item
        rp.concatenar_ranking = orig_concat
        rp._adicionar_trilha_fundo = orig_trilha
        vp.adicionar_cta_final_audio = orig_cta
    checa("CTA com voz ausente devolve False sem tocar ffmpeg", ok_sem is False)

    # ── CTA de marca usa duração real (ffmpeg offline) ─────────────────────
    print("\nCTA marca usa duração real da locução (ffmpeg offline):")
    ffmpeg = shutil.which("ffmpeg")
    ffprobe = shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        print("  skip  ffmpeg/ffprobe indisponíveis no PATH")
    else:
        cta_tmp = os.path.join(tmp, "cta_test")
        os.makedirs(cta_tmp, exist_ok=True)

        def run_cmd(cmd):
            r = subprocess.run(cmd, capture_output=True, timeout=120)
            if r.returncode != 0:
                raise RuntimeError(
                    f"ffmpeg falhou: {r.stderr.decode('utf-8', 'replace')[-300:]}"
                )

        def medir(path, freq, inicio, dur):
            r = subprocess.run(
                [ffmpeg, "-hide_banner", "-nostats",
                 "-ss", str(inicio), "-t", str(dur), "-i", path,
                 "-af", f"bandpass=f={freq}:w=200,volumedetect",
                 "-f", "null", "-"],
                capture_output=True, timeout=60,
            )
            saida = r.stderr.decode("utf-8", "replace")
            m = re.search(r"mean_volume:\s*(-?[\d.]+) dB", saida)
            if not m:
                raise RuntimeError(f"não mediu {freq}Hz: {saida[-200:]}")
            return float(m.group(1))

        video_base = os.path.join(cta_tmp, "video_10s.mp4")
        run_cmd([
            ffmpeg, "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "color=c=navy:s=320x180:r=30:d=10",
            "-f", "lavfi", "-i", "sine=frequency=1000:sample_rate=44100:duration=10",
            "-c:v", "libx264", "-pix_fmt", "yuv420p",
            "-c:a", "aac", "-b:a", "192k", "-ac", "2", "-ar", "44100",
            "-shortest", video_base,
        ])
        locucao_4s = os.path.join(cta_tmp, "locucao_4s.wav")
        run_cmd([
            ffmpeg, "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "sine=frequency=4000:sample_rate=44100:duration=4",
            "-c:a", "pcm_s16le", locucao_4s,
        ])
        dur_real = vp._duracao_audio_arquivo(locucao_4s)
        checa("ffprobe lê duração real da locução (~4s)",
              dur_real is not None and 3.8 <= dur_real <= 4.2, str(dur_real))

        video_marca = os.path.join(cta_tmp, "video_marca.mp4")
        shutil.copy2(video_base, video_marca)
        ok_marca = orig_cta(video_marca, voz=locucao_4s)
        checa("CTA de marca aplicado com ffmpeg", ok_marca is True)
        if ok_marca:
            fala_antes = medir(video_marca, 4000, 4.5, 1.0)
            fala_inicio = medir(video_marca, 4000, 6.4, 1.0)
            fala_fim = medir(video_marca, 4000, 8.6, 1.0)
            orig_antes = medir(video_marca, 1000, 1.0, 1.0)
            orig_durante = medir(video_marca, 1000, 7.0, 1.0)
            checa("marca: locução começa em ~6s (duração real), não em 7.6s",
                  fala_antes < fala_inicio - 15 and fala_inicio > -45,
                  f"4.5s={fala_antes:.2f}dB 6.4s={fala_inicio:.2f}dB")
            checa("marca: locução continua presente perto do fim (não cortada)",
                  fala_fim > -45, f"8.6s={fala_fim:.2f}dB")
            checa("marca: áudio original abaixado durante a locução",
                  orig_antes - orig_durante >= 10.0,
                  f"antes={orig_antes:.2f}dB durante={orig_durante:.2f}dB")

        sfx_legado = os.path.join(cta_tmp, "sfx_legado")
        os.makedirs(sfx_legado, exist_ok=True)
        legado_mp3 = os.path.join(sfx_legado, "cta_segue_nois.mp3")
        run_cmd([
            ffmpeg, "-y", "-loglevel", "error",
            "-f", "lavfi", "-i", "sine=frequency=6000:sample_rate=44100:duration=4",
            "-c:a", "libmp3lame", "-b:a", "192k", legado_mp3,
        ])
        video_legado_cta = os.path.join(cta_tmp, "video_legado_cta.mp4")
        shutil.copy2(video_base, video_legado_cta)
        config.SFX_DIR = sfx_legado
        try:
            ok_legado = orig_cta(video_legado_cta)  # sem voz: legado 2,4s fixos
        finally:
            config.SFX_DIR = sfx
        checa("CTA legado sem voz aplicado com ffmpeg", ok_legado is True)
        if ok_legado:
            leg_antes = medir(video_legado_cta, 6000, 6.4, 1.0)
            leg_inicio = medir(video_legado_cta, 6000, 7.9, 1.0)
            checa("legado sem voz mantém início fixo em dur-2,4s (~7,6s)",
                  leg_antes < leg_inicio - 15 and leg_inicio > -45,
                  f"6.4s={leg_antes:.2f}dB 7.9s={leg_inicio:.2f}dB")

    # Catalogo: ausente comeca vazio; catalogo antigo sem mostrar_titulo fica visivel.
    print("\ncatalogo de marcas:")
    catalogo_caso = os.path.join(tmp, "catalogo_caso")
    cat_clips = os.path.join(catalogo_caso, "clips")
    cat_overlays = os.path.join(catalogo_caso, "overlays")
    cat_music = os.path.join(catalogo_caso, "music")
    cat_sfx = os.path.join(catalogo_caso, "sfx")
    for d in (cat_clips, cat_overlays, cat_music, cat_sfx):
        os.makedirs(d, exist_ok=True)
    config.OUTPUT_DIR = cat_clips
    config.OVERLAYS_DIR = cat_overlays
    config.MUSIC_DIR = cat_music
    config.SFX_DIR = cat_sfx
    cat_arq = os.path.join(catalogo_caso, "marcas.json")
    marcas.MARCAS_ARQ = cat_arq
    marcas.recarregar()
    checa("catalogo ausente comeca vazio", marcas.listar_marcas() == [])
    checa("catalogo ausente nao cria arquivo no boot", not os.path.exists(cat_arq))
    antigo_arq = os.path.join(catalogo_caso, "marcas_antigo.json")
    with open(antigo_arq, "w", encoding="utf-8") as f:
        f.write('{"marcas": [{"id": "marca-a", "nome": "Marca A", "pasta": "marca-a"}, '
                '{"id": "marca-b", "nome": "Marca B", "pasta": "marca-b"}]}')
    marcas.MARCAS_ARQ = antigo_arq
    marcas.recarregar()
    antigos = {m["id"]: m for m in marcas.listar_marcas()}
    checa("catalogo antigo sem mostrar_titulo assume visivel",
          antigos["marca-a"]["mostrar_titulo"] is True
          and antigos["marca-b"]["mostrar_titulo"] is True, str(antigos))
    vazio_arq = os.path.join(catalogo_caso, "marcas_vazio.json")
    with open(vazio_arq, "w", encoding="utf-8") as f:
        f.write('{"marcas": []}')
    marcas.MARCAS_ARQ = vazio_arq
    marcas.recarregar()
    checa("catalogo vazio salvo permanece vazio", marcas.listar_marcas() == [])

finally:
    shutil.rmtree(tmp, ignore_errors=True)
    marcas.MARCAS_ARQ = ORIG["MARCAS_ARQ"]
    config.OUTPUT_DIR = ORIG["OUTPUT_DIR"]
    config.OVERLAYS_DIR = ORIG["OVERLAYS_DIR"]
    config.MUSIC_DIR = ORIG["MUSIC_DIR"]
    config.SFX_DIR = ORIG["SFX_DIR"]
    main.OUTPUT_DIR = ORIG["main_OUTPUT_DIR"]
    rp.OUTPUT_DIR = ORIG["rp_OUTPUT_DIR"]
    rp._RANK_TMP = ORIG["rp_RANK_TMP"]
    main.lista_rankings[:] = ORIG["lista_rankings"]
    marcas.recarregar()

print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
