"""
Editar um ranking/montagem enquanto ele renderiza nao tem efeito — e corrompe.

montar_ranking tira uma foto da lista de itens ao comecar
(`itens = list(ranking.get("itens", []))`) e trabalha em cima dela. Quem edita
depois disso mexe achando que mudou algo e recebe o video antigo; quem apaga um
item faz o worker seguir renderizando um corte que ja sumiu da tela.

Todas as rotas que mutam devolvem 409 quando o projeto esta na fila ou
renderizando. Sair da trava: tirar da fila (na_fila) ou reprocessar (travado).

Rodar:  backend/venv/Scripts/python.exe backend/test_edicao_travada.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import main
from main import CreateRankingRequest

FALHAS = []


def checa(nome, condicao, detalhe=""):
    if condicao:
        print(f"  ok    {nome}")
    else:
        print(f"  FALHA {nome} {detalhe}")
        FALHAS.append(nome)


def status_do_erro(fn, *a, **k):
    """Roda a rota e devolve (status_http, mensagem). None = passou sem erro."""
    try:
        fn(*a, **k)
        return (None, None)
    except Exception as e:
        return (getattr(e, "status_code", type(e).__name__), getattr(e, "detail", str(e)))


def projeto(tipo, status):
    main.lista_rankings.clear()
    rk = main.criar_ranking(CreateRankingRequest(titulo_geral="x", tipo=tipo))
    if tipo == "montagem":
        main.adicionar_item(rk["id"])
        main.adicionar_item(rk["id"])
    rk["status"] = status
    return rk


def todas_as_mutacoes(rk):
    """(nome, callable) de cada rota que altera o projeto."""
    rid = rk["id"]
    return [
        ("PATCH config",   lambda: main.editar_ranking(rid, {"titulo_geral": "novo"})),
        ("POST item",      lambda: main.definir_item(rid, 1, {"titulo_item": "novo"})),
        ("POST items",     lambda: main.adicionar_item(rid)),
        ("DELETE items",   lambda: main.remover_item(rid, 1)),
        ("PATCH reorder",  lambda: main.reordenar_ranking(rid, {"order": [2, 1]})),
        ("DELETE projeto", lambda: main.remover_ranking(rid)),
    ]


print("travado enquanto renderiza (montagem):")
for nome, chamar in todas_as_mutacoes(projeto("montagem", "processando")):
    st, msg = status_do_erro(chamar)
    checa(f"{nome} -> 409", st == 409, f"\n    devolveu {st}: {msg}")

print("\ntravado na fila (ranking):")
for nome, chamar in todas_as_mutacoes(projeto("ranking", "na_fila")):
    st, msg = status_do_erro(chamar)
    checa(f"{nome} -> 409", st == 409, f"\n    devolveu {st}: {msg}")

print("\ntravado enviando pro Drive (montagem):")
st, msg = status_do_erro(lambda: main.remover_item(projeto("montagem", "enviando_drive")["id"], 1))
checa("DELETE items -> 409", st == 409, f"\n    devolveu {st}: {msg}")

print("\nmensagem diz o que fazer:")
_, msg_fila = status_do_erro(lambda: main.adicionar_item(projeto("montagem", "na_fila")["id"]))
_, msg_proc = status_do_erro(lambda: main.adicionar_item(projeto("ranking", "processando")["id"]))
checa("na fila manda tirar da fila", "Tire da fila" in (msg_fila or ""), f"\n    disse: {msg_fila!r}")
checa("renderizando manda esperar", "Espere terminar" in (msg_proc or ""), f"\n    disse: {msg_proc!r}")
checa("montagem se chama montagem", "montagem" in (msg_fila or "").lower(), f"\n    disse: {msg_fila!r}")
checa("ranking se chama ranking", "ranking" in (msg_proc or "").lower(), f"\n    disse: {msg_proc!r}")

print("\nlivre quando da para editar:")
for status in ("editando", "concluido", "erro"):
    falhas_no_status = []
    for nome, chamar in todas_as_mutacoes(projeto("montagem", status)):
        st, msg = status_do_erro(chamar)
        if st is not None:
            falhas_no_status.append(f"{nome}={st}:{msg}")
    checa(f"status '{status}' deixa editar tudo", not falhas_no_status,
          f"\n    barrou: {falhas_no_status}")

print("\nsaidas da trava continuam funcionando:")
rk = projeto("montagem", "na_fila")
main.desenfileirar_ranking(rk["id"])
st, msg = status_do_erro(lambda: main.adicionar_item(rk["id"]))
checa("tirar da fila destrava", st is None and rk["status"] == "editando",
      f"\n    status={rk['status']!r}, add devolveu {st}: {msg}")

rk = projeto("ranking", "processando")
main.reprocessar_ranking(rk["id"])
st, msg = status_do_erro(lambda: main.editar_ranking(rk["id"], {"titulo_geral": "y"}))
checa("reprocessar resgata projeto travado", st is None and rk["status"] == "editando",
      f"\n    status={rk['status']!r}, patch devolveu {st}: {msg}")

print("\nenfileirar nao e bloqueado por si so:")
rk = projeto("montagem", "editando")
# /queue valida que existe ao menos um item com link antes de enfileirar.
rk["itens"][0]["link"] = "https://www.youtube.com/watch?v=teste123456"
st, msg = status_do_erro(lambda: main.enfileirar_ranking(rk["id"]))
checa("POST /queue funciona a partir de 'editando'", st is None and rk["status"] == "na_fila",
      f"\n    status={rk['status']!r}, devolveu {st}: {msg}")

# Regressao: enfileirar UM projeto nao pode travar os outros.
#
# queueAndProcessRanking chamava /queue e depois /api/ranking/process, e essa
# segunda rota varre a lista inteira enfileirando todo rascunho em "editando".
# Sozinho isso era inofensivo; junto com a trava, gerar um video deixava todos
# os outros rascunhos somente leitura — a cor nao salvava e o Enter nao gravava
# o item. A extensao parou de chamar /process (o worker varre "na_fila" sozinho).
print("\nenfileirar um projeto nao trava os outros:")
main.lista_rankings.clear()
alvo = main.criar_ranking(CreateRankingRequest(titulo_geral="vai processar", tipo="montagem"))
main.adicionar_item(alvo["id"])
alvo["itens"][0]["link"] = "https://www.youtube.com/watch?v=teste123456"
rascunho = main.criar_ranking(CreateRankingRequest(titulo_geral="rascunho", tipo="montagem"))
main.adicionar_item(rascunho["id"])
outro_rk = main.criar_ranking(CreateRankingRequest(titulo_geral="rascunho ranking"))

main.enfileirar_ranking(alvo["id"])

checa("o projeto enfileirado fica travado", status_do_erro(
    lambda: main.definir_item(alvo["id"], 1, {"titulo_item": "x"}))[0] == 409)
for nome, p in (("montagem", rascunho), ("ranking", outro_rk)):
    checa(f"rascunho de {nome} continua em 'editando'", p["status"] == "editando",
          f"\n    virou {p['status']!r}")
st, msg = status_do_erro(lambda: main.editar_ranking(rascunho["id"], {"cor_titulo": "Verde"}))
checa("rascunho continua salvando a cor", st is None, f"\n    devolveu {st}: {msg}")
st, msg = status_do_erro(lambda: main.definir_item(rascunho["id"], 1, {"titulo_item": "corte"}))
checa("rascunho continua gravando o item (Enter)", st is None, f"\n    devolveu {st}: {msg}")


print()
if FALHAS:
    print(f"{len(FALHAS)} falha(s): {', '.join(FALHAS)}")
    sys.exit(1)
print("todos os testes passaram")
sys.exit(0)
