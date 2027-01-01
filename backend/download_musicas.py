# -*- coding: utf-8 -*-
"""
Baixa as trilhas de fundo instrumentais usadas em ``music/``.

Todas vêm do Mixkit (https://mixkit.co/free-stock-music/) sob a
Mixkit Stock Music Free License (https://mixkit.co/license/#musicFree):
uso gratuito em vídeos, inclusive comerciais, sem atribuição; não
redistribuir a música isolada.

São 4 faixas para montagem/gameplay e 10 no estilo infantil, todas
instrumentais. O arquivo MP3 é salvo direto em ``music/``; o backend lê a
pasta em runtime via ``GET /api/music``.
"""
import os
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MUSIC_DIR = os.path.join(ROOT, "music")

MIXKIT_BASE = "https://assets.mixkit.co/music"
TRACKS = [
    # Gameplay / montagem (instrumentais)
    {"id": "369",  "file": "Gameplay_Need_for_Speed_Trap.mp3",
     "titulo": "Need for speed", "genero": "Trap", "artista": "Arulo"},
    {"id": "1103", "file": "Gameplay_KO_Games_Breakbeat.mp3",
     "titulo": "K.O. Games", "genero": "Breakbeat", "artista": "Michael Ramir C."},
    {"id": "82",   "file": "Gameplay_Keeping_Fit_Chiptune.mp3",
     "titulo": "Keeping Fit", "genero": "Chiptune", "artista": "Ahjay Stelino"},
    {"id": "777",  "file": "Gameplay_A_Game_EDM.mp3",
     "titulo": "A Game", "genero": "EDM", "artista": "Michael Ramir C."},
    # Infantil (instrumentais)
    {"id": "5",    "file": "Infantil_Feeling_Happy.mp3",
     "titulo": "Feeling Happy", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "1076", "file": "Infantil_Smile.mp3",
     "titulo": "Smile", "genero": "Children", "artista": "Michael Ramir C."},
    {"id": "9",    "file": "Infantil_Kidding_Around.mp3",
     "titulo": "Kidding Around", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "1072", "file": "Infantil_Owies_Ukulele.mp3",
     "titulo": "Owies Ukulele", "genero": "Children", "artista": "Michael Ramir C."},
    # Mais infantis (instrumentais de fundo, estilo toquinho/ukulele/playful)
    {"id": "10",   "file": "Infantil_Playful.mp3",
     "titulo": "Playful", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "12",   "file": "Infantil_Playground_Fun.mp3",
     "titulo": "Playground Fun", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "3",    "file": "Infantil_Dance_with_Me.mp3",
     "titulo": "Dance with Me", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "91",   "file": "Infantil_Summers_Here.mp3",
     "titulo": "Summer's Here", "genero": "Children", "artista": "Ahjay Stelino"},
    {"id": "823",  "file": "Infantil_Be_Happy_2.mp3",
     "titulo": "Be Happy 2", "genero": "Children", "artista": "Michael Ramir C."},
    {"id": "1057", "file": "Infantil_Cupcakes.mp3",
     "titulo": "Cupcakes", "genero": "Children", "artista": "Michael Ramir C."},
]

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


def baixar(track: dict) -> bool:
    destino = os.path.join(MUSIC_DIR, track["file"])
    if os.path.exists(destino) and os.path.getsize(destino) > 50_000:
        print(f"[ok] {track['file']} já existe")
        return True
    url = f"{MIXKIT_BASE}/{track['id']}/{track['id']}.mp3"
    print(f"[baixando] {track['file']} <- {url}")
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = resp.read()
        if len(data) < 50_000:
            print(f"[falha] {track['file']}: arquivo muito pequeno ({len(data)} bytes)")
            return False
        with open(destino, "wb") as fh:
            fh.write(data)
        print(f"[ok] {track['file']} ({len(data) / 1024 / 1024:.2f} MB)")
        return True
    except Exception as exc:
        print(f"[erro] {track['file']}: {exc}")
        return False


def main() -> int:
    os.makedirs(MUSIC_DIR, exist_ok=True)
    falhas = 0
    for track in TRACKS:
        if not baixar(track):
            falhas += 1
    print(f"{len(TRACKS) - falhas}/{len(TRACKS)} trilhas disponíveis em {MUSIC_DIR}")
    return 0 if falhas == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
