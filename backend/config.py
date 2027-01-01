# =========================
# CONFIGURAÇÕES FIXAS
# =========================
import os

WIDTH  = 1080
HEIGHT = 1920
MASK_HEIGHT = 1260
MASK_CENTER_Y = 1115
# 0.90 = reduz a escala para que vídeos horizontais e verticais
# fiquem menores e suas laterais não sejam cortadas pelo overlay.
VIDEO_SCALE_RATIO_VERTICAL = 0.937
VIDEO_SCALE_RATIO_HORIZONTAL = 1.65
# Modo "Vertical (Shorts)" do ranking/montagem: fração da LARGURA do quadro que
# o clipe ocupa. Era 0.937 (herdado de VIDEO_SCALE_RATIO_VERTICAL), o que deixava
# ~34px de sobra de cada lado para aparecer a borda que a máscara antiga
# desenhava. A máscara atual não tem essa borda, então o clipe vai de parede a
# parede. Baixe para <1.0 se algum dia a moldura voltar.
RANKING_SHORTS_SCALE_RATIO = 1.0

TITLE_FONT_SIZE  = 56   # px sobre 1080 largura ≈ 5.2% (espelhado no preview)
TITLE_WIDTH_RATIO = 0.85
# Ranking/montagem desenham o título geral em 85px (contra os 56px do pipeline
# de vídeo). Com 0.85 sobravam 898px úteis e frases comuns não cabiam —
# "MELHORES MOMENTOS" mede 946px e quebrava em duas linhas sozinha. 0.94 dá
# 995px úteis e mantém margem visível nas bordas.
RANKING_TITLE_WIDTH_RATIO = 0.96
# Tamanho do título geral no ranking/montagem. Baixou de 85 para caber mais
# texto por linha: 1016px úteis / 78px = 13.0 "em" contra os 11.7 de antes,
# +14% de caracteres. "OS MELHORES MOMENTOS" passou a caber em uma linha.
RANKING_TITLE_FONT_SIZE = 78
# Passo vertical de cada linha da lista lateral do ranking (px sobre 1920 altura).
# Espelha o preview da extensão: `.live-preview-item` usa 4.28cqw e o número
# dentro dele é 1.2em com line-height 1.2, então a linha mede 1.44 × 4.28cqw;
# `.live-preview-items-list` separa em 7.89cqw. Total 14.05% da largura = 152px.
# Era 210, calibrado no preview antigo de 225×400, que media em px absolutos: no
# painel largo (304×540) o preview mostrava 7.91% da altura e o vídeo desenhava
# 10.94%. Mexer aqui pede o mesmo ajuste em ranking_companion_live/sidepanel/
# sidepanel.css — backend/test_ranking_espacamento.py cobra os dois juntos.
RANKING_ITEM_LINE_H = 152
# Posição horizontal da lista lateral do ranking (px sobre 1080 largura).
# 40px ≈ 3.7% da largura (antes 65px ≈ 6.0%), aproximando a lista da borda lateral
# com margem de respiro segura sem encostar na parede.
RANKING_ITEM_X_OFFSET = 40
TITLE_Y_OFFSET   = 330

# Altura do título (slider no front). Maior = mais baixo na imagem.
TITLE_Y_MIN     = 50
TITLE_Y_MAX     = 700
TITLE_Y_DEFAULT = TITLE_Y_OFFSET

# Posição vertical do vídeo (slider no front). Positivo = desce (mostra topo),
# negativo = sobe (mostra base). Espelhado no preview.
VIDEO_Y_MIN     = -800
VIDEO_Y_MAX     = 800
VIDEO_Y_DEFAULT = 150

# ── Paths automáticos ─────────────────────────────────────────────────────────
# Dentro do Docker  → /app/
# Fora do Docker (Windows direto) → pasta raiz do projeto (um nível acima de backend/)

def _root() -> str:
    """Retorna a pasta raiz do projeto independente de onde está rodando."""
    # Sobe um nível a partir de backend/ — funciona sempre
    candidate = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
    # Dentro do Docker o projeto está em /app/ — verifica por um arquivo do
    # próprio backend que sempre existe lá (config.py). O antigo marcador
    # overlay1.png saiu da raiz quando os overlays foram para assets/overlays.
    docker_root = "/app"
    if os.path.exists(os.path.join(docker_root, "config.py")):
        return docker_root
    return candidate

ROOT = _root()

# ── Assets (overlays e fontes) ────────────────────────────────────────────────
ASSETS_DIR  = os.path.join(ROOT, "assets")
OVERLAYS_DIR = os.path.join(ASSETS_DIR, "overlays")
FONTS_DIR    = os.path.join(ASSETS_DIR, "fonts")

FONT_PATH    = os.path.join(FONTS_DIR, "DejaVuSans-Bold.ttf")
OUTPUT_DIR   = os.path.join(ROOT, "clips")
DOWNLOAD_DIR = os.path.join(ROOT, "downloads")
FRAMES_DIR   = os.path.join(ROOT, "frames")   # cache de frames pro preview
COOKIES_FILE = os.path.join(ROOT, "cookies.txt")

# Player clients do YouTube usados pelo yt-dlp (>= 2026.12.12).
# "tv_embedded" nao existe mais ("Skipping unsupported client"). A cadeia
# usa "visionos" (maior resolucao), "android_vr" (fallback) e "tv_samsung",
# que e o client que libera Shorts "made for kids": nesses videos o YouTube
# responde UNPLAYABLE aos clients JSLESS e SABR-only aos clients web.
YT_PLAYER_CLIENTS = ["visionos", "android_vr", "tv_samsung"]
# Compatibilidade com quem importa o nome antigo (primeiro client da lista).
YT_PLAYER_CLIENT = YT_PLAYER_CLIENTS[0]

# Formato de download: prioriza H.264 (avc1) até 1080p com áudio m4a; cai para
# qualquer mp4 até 1080p e, por último, o melhor disponível.
# O limite é width<=1920 E height<=1920 para aceitar tanto horizontal 1920x1080
# quanto Shorts verticais 1080x1920. Antes height<=1080 excluía o 1080x1920 e o
# YouTube entregava 480x854, que era esticado para 1080x1920 (vídeo borrado).
YT_FORMAT = (
    "bv*[vcodec^=avc1][width<=1920][height<=1920]+ba[ext=m4a]"
    "/bv*[vcodec^=avc1][width<=1920][height<=1920]+ba"
    "/bv*[width<=1920][height<=1920][ext=mp4]+ba[ext=m4a]"
    "/b[width<=1920][height<=1920][ext=mp4]"
    "/best"
)

def is_valid_cookies_file(file_path: str) -> bool:
    """Verifica se o arquivo de cookies existe e tem o cabeçalho Netscape válido."""
    if not os.path.exists(file_path):
        return False
    try:
        with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
            first_line = f.readline()
            return "# Netscape HTTP Cookie File" in first_line or "Netscape" in first_line
    except Exception:
        return False

SFX_DIR = os.path.join(ROOT, "sfx")
MUSIC_DIR = os.path.join(ROOT, "music")

# Tarja (caixa preta + texto) — cobre marca d'água. Valores em fração 0..1.
TARJA_DEFAULT = {
    "ativo": False,
    "x": 0.35, "y": 0.45,   # canto superior-esquerdo da caixa (fração)
    "w": 0.30, "h": 0.07,   # largura/altura (fração)
    "texto": "@m7academy_",  # texto centralizado (opcional)
}

# Fontes disponíveis para o título (label → arquivo na raiz do projeto).
# A primeira é o padrão.
FONTS = {
    "Padrão":     "DejaVuSans-Bold.ttf",
    "Manuscrita": "Caveat-Bold.ttf",
    "Estilo 1":   "times.ttf",       # estilo Times New Roman pontuda
    "Estilo 2":   "arial.ttf",       # estilo Roboto (Arial)
}
FONT_DEFAULT = "Padrão"

def font_path(label: str) -> str:
    """Caminho absoluto da fonte pelo label; cai no padrão se não existir."""
    nome = FONTS.get(label, FONTS[FONT_DEFAULT])
    caminho = os.path.join(FONTS_DIR, nome)
    return caminho if os.path.exists(caminho) else FONT_PATH

# Filtros de vídeo (aplicados no vídeo, abaixo da máscara/overlay).
FILTROS = ["Nenhum", "Suave", "Preto e Branco"]
FILTRO_DEFAULT = "Nenhum"

# Cores do título (label → hex). A primeira é o padrão.
CORES_TITULO = {
    "Branco":   "#FFFFFF",
    "Amarelo":  "#FFD400",
    "Preto":    "#000000",
    "Vermelho": "#FF3B30",
    "Verde":    "#27E36B",
    "Azul":     "#3B82F6",
    "Rosa":     "#FF2D95",
}
COR_TITULO_DEFAULT = "Branco"

def cor_titulo_hex(label: str) -> str:
    return CORES_TITULO.get(label, CORES_TITULO[COR_TITULO_DEFAULT])

# Deslocamento Y do vídeo dentro do quadrado central do overlay.
# A base é (HEIGHT - clip.h) // 2 ≈ 58px (vídeo já centralizado).
# Folga total = 1920 - 1804 ≈ 116px → 58px pra cada lado.
#
# Convenção visual (intuitiva pro usuário):
#   CIMA  → desce o vídeo (revela MAIS do TOPO do conteúdo) → offset positivo
#   MEIO  → centralizado dentro do quadrado do overlay      → offset 0
#   BAIXO → sobe o vídeo  (revela MAIS da BASE do conteúdo) → offset negativo
#
# Valores limitados a ±50px (cabem na folga de 58px sem cortar o vídeo).
Y_PRESETS = {
    "CIMA":   200,   # desloca +200px — mostra topo do conteúdo
    "MEIO":     0,   # centralizado
    "BAIXO": -200,   # desloca -200px — mostra base do conteúdo
}

import re as _re

def overlay_path(key: str) -> str:
    """Caminho absoluto do overlayN.png em assets/overlays (existindo ou não)."""
    return os.path.join(OVERLAYS_DIR, f"overlay{key}.png")


def _list_overlay_keys() -> list[str]:
    """Lista (ordenada numericamente) das chaves de overlays disponíveis no disco."""
    keys: list[str] = []
    if not os.path.isdir(OVERLAYS_DIR):
        return keys
    pat = _re.compile(r"^overlay(\d+)\.png$", _re.IGNORECASE)
    for name in os.listdir(OVERLAYS_DIR):
        full = os.path.join(OVERLAYS_DIR, name)
        if not os.path.isfile(full):
            continue
        m = pat.match(name)
        if m:
            keys.append(m.group(1))
    keys.sort(key=lambda k: int(k))
    return keys


class _OverlaysProxy:
    """Compatível com o uso atual: OVERLAYS.get(key), OVERLAYS.items(), iter(OVERLAYS).

    Resolve a lista de overlays em runtime, escaneando overlay*.png em
    assets/overlays. Assim, adicionar/remover arquivos reflete imediatamente
    sem reiniciar o app.
    """

    def get(self, key, default=None):
        if key is None:
            return default
        path = overlay_path(str(key))
        return path if os.path.exists(path) else default

    def __getitem__(self, key):
        v = self.get(key)
        if v is None:
            raise KeyError(key)
        return v

    def __contains__(self, key):
        return self.get(key) is not None

    def keys(self):
        return _list_overlay_keys()

    def items(self):
        return [(k, overlay_path(k)) for k in _list_overlay_keys()]

    def values(self):
        return [overlay_path(k) for k in _list_overlay_keys()]

    def __iter__(self):
        return iter(_list_overlay_keys())

    def __len__(self):
        return len(_list_overlay_keys())


OVERLAYS = _OverlaysProxy()

# ── TTS (Piper) ───────────────────────────────────────────────────────────────
# Voz neural local. Override via env var se quiser outro caminho/modelo.
PIPER_EXE   = os.environ.get("PIPER_EXE",   r"C:\Piper\piper\piper.exe")
PIPER_MODEL = os.environ.get("PIPER_MODEL", r"C:\Piper\piper\models\pt_BR-faber-medium.onnx")

# Delay antes da voz começar (segundos) e volume do áudio original durante a fala
NARRATION_DELAY_S          = 0.0
NARRATION_DUCK_VOLUME      = 0.03
# Duração da rampa suave (fade in/out) ao entrar/sair do ducking — em segundos.
# 0 = corte seco; 0.3 = transição perceptível e natural.
NARRATION_FADE_S           = 0.3

# ── Efeitos sonoros (SFX de transições / badge) ──────────────────────────────
# -7 dB garante som presente e nítido sem estourar nem brigar com a voz principal.
SFX_VOLUME                 = "-7dB"

# ── Trilha de fundo (música) ─────────────────────────────────────────────────
# Nível da música no modo fixo (50_50 / padrão simples). 0.08 ≈ -22 dBFS
# (reduzido de 0.12 para ficar uma cama sonora bem suave de fundo).
TRILHA_VOL_FIXO            = 0.08
# Nível base da música no modo "ducking", em amplitude linear, ANTES do
# compressor (reduzido de 0.65 para 0.45 para a música ficar suave de fundo).
TRILHA_VOL_DUCK            = 0.45
# Parâmetros do sidechaincompress, calibrados por medição — rode
# backend/test_trilha_ducking_audio.py depois de mexer neles.
#
# O threshold é o ponto de disparo, e a redução escala com o quanto o gatilho
# passa dele. Por isso a profundidade do duck depende MUITO do volume da fala:
#
#   threshold/ratio | fala alta | fala média (-12dB) | fala baixa (-20dB)
#   0.018 / 12      |  12.0 dB  |       1.6 dB       |      0.0 dB
#   0.001 /  4      |  27.9 dB  |      19.7 dB       |     13.7 dB
#
# A primeira calibração usou um tom em escala cheia como "voz" e parou em
# 0.018, o que parecia certo (12 dB). Só que fala real nunca chega perto de
# escala cheia — ela vive na faixa -12 a -20 dB, onde aquele ajuste dava
# praticamente zero e a música não abaixava. Daí o threshold no piso.
#
# 0.001 é o mínimo aceito pelo ffmpeg (o filtro recusa abaixo de 0.000976563).
#
# Os dois parâmetros fazem coisas diferentes, e confundi-los custou duas
# rodadas de ajuste:
#   threshold = QUANDO dispara (sensibilidade)
#   ratio     = QUANTO abaixa depois de disparar (profundidade)
#
# Com threshold no piso, o nível da música durante a fala normal por ratio:
#   ratio 4   -> 0.052   (sumia; foi a queixa "abaixou demais")
#   ratio 2.5 -> 0.082
#   ratio 2   -> 0.111   <- atual
#   ratio 1.5 -> 0.184
# Referência: o modo 50_50 usa 0.12 fixo, e a base sem fala aqui é 0.5.
#
# ratio=2 deixa a música durante a fala praticamente no mesmo nível do modo
# fixo (0.111 vs 0.120), subindo para 0.5 nas pausas.
#
# Contrapartida: com o threshold no piso, qualquer som do clipe dispara o duck.
# Em clipe que já tem música própria alta e contínua, a trilha adicionada fica
# abaixada o tempo todo.
#
# 3a rodada — "muito pouca musica e muita fala". Varredura medindo tambem um
# cenario que faltava: clipe com som de fundo CONTINUO (gameplay/live), sem
# fala. Era ele que mantinha a trilha abaixada o tempo todo.
#
# O threshold nao e um lever utilizavel: ja esta no piso do ffmpeg e qualquer
# aumento apaga o duck (0.003 leva a fala normal de 10.8 -> 6.1 dB, e 0.006
# para 3.1 dB). Quem controla profundidade e o ratio; quem controla o nivel
# geral da musica e TRILHA_VOL_DUCK, sem mexer na profundidade.
#
#   vol/ratio  | duck fala | duck baixa | duck fundo | musica na fala
#   0.50 / 2.0 |   10.8 dB |    9.1 dB  |   3.9 dB   |   -41.3 dB   <- 2a rodada
#   0.65 / 1.7 |    9.0 dB |    7.5 dB  |   3.2 dB   |   -37.2 dB   <- atual
#   0.65 / 1.5 |    7.2 dB |    6.1 dB  |   2.6 dB   |   -35.4 dB
#
# 1.5 foi descartado: 6.1 dB na fala baixa raspa o piso de regressao de 6.0 e
# e por ali que a queixa "a musica nao abaixa" voltou da primeira vez.
TRILHA_DUCK_THRESHOLD      = 0.001
TRILHA_DUCK_RATIO          = 1.7
# attack curto pega o início da fala antes da música vazar por cima da primeira
# sílaba; release longo evita o bombeamento que denuncia compressão malfeita.
TRILHA_DUCK_ATTACK_MS      = 20
TRILHA_DUCK_RELEASE_MS     = 350

# ── Legendas automáticas (faster-whisper + libass) ───────────────────────────
# Whisper roda na GPU pra transcrever o áudio com timestamps por palavra.
WHISPER_MODEL_SIZE   = os.environ.get("WHISPER_MODEL_SIZE", "small")
WHISPER_DEVICE       = os.environ.get("WHISPER_DEVICE",     "cuda")     # "cpu" fallback
WHISPER_COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE",    "float16")  # "int8" em CPU

# Posição vertical da legenda dentro do frame 9:16 (0=topo, 1=base).
# 0.70 = ~70% da altura → meio-baixo, padrão TikTok, não sobrepõe o conteúdo.
LEGENDA_Y_FRAC    = 0.78
LEGENDA_FONT_SIZE = 64                  # pt; ASS escala em função do PlayResY
LEGENDA_FONT      = "DejaVu Sans"       # disponível via libass system fonts no Windows

# Máximo de palavras por legenda — mantém em 1 linha (evita quebrar/2 linhas).
LEGENDA_MAX_PALAVRAS = 3
# Margem lateral (px de cada lado). Maior = legenda mais estreita, longe das bordas.
# WIDTH=1080 → 180px de cada lado deixa ~720px úteis (~67% da largura).
LEGENDA_MARGIN_H  = 180

# Estilos suportados pelo subtitles.py. Ordem importa: o primeiro é o default.
ESTILOS_LEGENDA = ["AMARELO_CLASSICO", "POP_BRANCO", "BOX_HORMOZI", "NEON_VERDE"]

TITULOS_PADRAO = [
    "Você não vai acreditar no final...",
    "Isso mudou tudo...",
    "A verdade foi revelada...",
    "Ninguém esperava por isso...",
    "O que aconteceu aqui foi bizarro...",
    "Olha o que ele fez no final...",
    "Como isso é possível?",
    "Aquele momento que você perde a fala...",
    "Eu fiquei em choque com isso...",
    "A internet parou pra ver isso...",
    "Isso aqui deveria ser ilegal...",
    "A melhor reação que você vai ver hoje...",
    "Simplesmente inacreditável...",
    "O erro mais bizarro de todos os tempos...",
    "Aquele detalhe que ninguém percebeu...",
    "Essa é a coisa mais louca que vi hoje...",
    "Apenas 1% das pessoas conseguem ver...",
    "Nunca vi nada parecido com isso...",
    "Foi exatamente assim que aconteceu...",
    "Preste muita atenção nesse vídeo...",
    "Eles tentaram esconder isso de você...",
    "O momento exato que tudo deu errado...",
    "Essa genialidade passou dos limites...",
    "Como ele conseguiu fazer isso?",
    "O segredo foi finalmente revelado...",
    "A melhor jogada do ano?",
    "O combo mais insano que você vai ver...",
    "Quando o QI 200 entra em ação...",
    "O adversário simplesmente desistiu...",
    "O momento do milagre na partida...",
    "Aquele clutch de respeito...",
    "Isso é ter o controle total do jogo...",
    "Eles acharam que tinham ganhado...",
    "Foi assim que ele virou o jogo sozinho...",
    "A fuga mais épica de todas...",
    "Nem ele acreditou nessa play...",
    "Quando o treino finalmente dá resultado...",
    "A mecânica de um verdadeiro Pro Player...",
    "Essa estratégia quebrou o jogo...",
    "Como carregar seu time em 30 segundos...",
    "O famoso bait que deu muito certo...",
    "Essa punição foi pesada demais...",
    "A reação rápida que salvou tudo...",
    "Quando a sorte e a habilidade se juntam...",
    "Esse outplay entrou para a história...",
    "A defesa mais improvável do jogo...",
    "Eles subestimaram ele, e olha no que deu...",
    "A movimentação que deixou todo mundo tonto...",
    "Aquele prediction perfeito...",
    "O momento de tensão máxima..."
]

HOOK_PRESETS = [
    "Olha isso aqui...",
    "Eu não acredito nisso...",
    "Você precisa ver isso...",
    "Pare tudo o que está fazendo!",
    "Presta muita atenção nisso.",
    "Será que isso é real?",
    "Não pisca, senão você perde.",
    "Aposto que você não sabia disso.",
    "Isso vai explodir sua mente.",
    "Olha o que aconteceu aqui...",
    "Eu fiquei chocado com isso.",
    "Esse é o segredo...",
    "Fica até o final!",
    "A pior ideia que já tiveram.",
    "Como isso é possível?",
    "Isso não faz o menor sentido.",
    "A melhor coisa que vai ver hoje.",
    "Ninguém esperava por isso.",
    "Você já passou por isso?",
    "A verdade que não te contaram.",
    "Repara só nesse detalhe.",
    "Presta atenção nessa cena...",
    "A prova definitiva.",
    "Foi por isso que aconteceu...",
    "Olha a reação no final.",
    "A play do ano!",
    "Olha esse clutch!",
    "QI 200 ativado.",
    "Isso que é mecânica!",
    "A melhor virada de todas.",
    "Como ganhar sozinho.",
    "Olha o bait que ele deu.",
    "Aquele combo perfeito.",
    "Eles não entenderam nada.",
    "A fuga impossível.",
    "Isso é alto nível!",
    "Prediction insano.",
    "Olha o dano disso!",
    "A maior trollada.",
    "Nem ele acreditou.",
    "Esse erro custou caro.",
    "A melhor defesa.",
    "Isso que é carregar o time.",
    "Foi muito rápido.",
    "Olha essa movimentação.",
    "O famoso 1 contra 9.",
    "Deu a vida nessa play.",
    "Aquela clipada perfeita.",
    "Não perdoa um erro.",
    "Simplesmente amassou."
]

HOOK_TIPOS = ["textao", "corte_seco"]
HOOK_TIPO_DEFAULT = "textao"
HOOK_DURATION_S = 3.0
HOOK_TEXT_DEFAULT = "OLHA ISSO!"
HOOK_SOM_OPCOES = ["whoosh", "camera", "click", "notificacao", "none"]
HOOK_SOM_ENTRADA_DEFAULT = "notificacao"
HOOK_SOM_SAIDA_DEFAULT = "whoosh"
HOOK_FADE_DUR_S = 0.15

# ── Ranking (Top N) ────────────────────────────────────────────────────────────
# Pool de sorteio do efeito sonoro de transição. Cada item do ranking sorteia o
# seu na criação, então a transição alterna dentro do mesmo vídeo em vez de ser
# sempre a mesma.
#
# Ficam FORA do pool, de propósito, dois arquivos que existem em SFX_DIR:
#   notificacao    — destoa como som de transição (decisão do Lucas)
#   cta_segue_nois — é a locução "já segue nois aí" do CTA final, não um efeito
RANKING_TRANSICAO_SFX_POOL = ["camera", "click", "whoosh"]

RANKING_QUANTIDADES       = [3, 4, 5]
RANKING_ORDEM_DEFAULT      = "decrescente"   # 5 → 1 (topo primeiro)
# Presets de ranking/montagem recem-criados, a pedido do Lucas. Sao SO o ponto
# de partida: cada projeto continua editavel no painel depois de criado.
# Nao mexem no pipeline de video avulso, que segue com COR_TITULO_DEFAULT.
RANKING_COR_TITULO_DEFAULT  = "Amarelo"
RANKING_TRILHA_MODO_DEFAULT = "100_musica"   # Música nossa em 100% (áudio original mudo); O alterna no HUD
RANKING_DURACAO_FIXA_DEFAULT      = 12.0     # s por item (modo "fixa")
RANKING_DURACAO_TOPO_PROP        = 18.0     # s do item #1 (modo "proporcional")
RANKING_DURACAO_BASE_PROP       = 8.0      # s dos demais (modo "proporcional")
RANKING_TRANSICOES        = ["flash", "zoom_corte", "glitch"]
RANKING_TRANSICAO_DEFAULT = "nenhum"
RANKING_TRANSICAO_DUR_S   = 0.15           # duração da transição
RANKING_BADGE_FONT_SIZE   = 150            # px sobre 1080 largura
RANKING_BADGE_COR         = "#FFD400"
RANKING_OUTRO_DEFAULT_TEXTO = "Curte e segue para mais!"
RANKING_OUTRO_ESTILOS     = ["none", "textao"]
RANKING_OUTRO_DEFAULT     = "none"
RANKING_BADGE_PAD_S       = 0.12           # proporção da largura p/ margem do badge
RANKING_BADGE_TOP_FRAC    = 0.12           # fração da altura p/ posição do badge
RANKING_TARGET_LUFS       = -13.0          # normalização de loudness (loudnorm)
# DESLIGADO A PEDIDO, PARA TESTE. Volte para True para religar.
# É o loudnorm de 2 passes que roda no fim de montar_ranking e nivela o vídeo
# inteiro em RANKING_TARGET_LUFS. Com ele desligado o volume final é o que sair
# da mistura — clipes gravados baixo saem baixos, e a relação voz/música passa
# a depender só do modo de trilha. Também economiza dois passes de ffmpeg sobre
# o vídeo inteiro no fim do render.
RANKING_NORMALIZAR_AUDIO_FINAL = False
RANKING_FPS               = 30

# ── Upload para Google Drive ─────────────────────────────────────────────────
# CONGELADO a pedido do Lucas: os vídeos NÃO são mais enviados ao Drive, só
# ficam salvos na pasta local (clips/). Volte para True para religar o upload.
DRIVE_UPLOAD_ENABLED = False

