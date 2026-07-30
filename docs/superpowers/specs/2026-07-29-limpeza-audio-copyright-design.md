# Limpeza de áudio: remover música com copyright dos clipes

**Data:** 2026-07-29
**Status:** aprovado

## Problema

Os clipes coletados vêm com música de fundo protegida por copyright embutida no
áudio. O Facebook detecta e notifica; hoje a correção é manual, clicando no botão
da própria plataforma que separa a música da voz.

Nos modos de trilha `ducking` e `50_50` o app mantém o áudio original do clipe a
100% (`video_processor.py:1979`), então a música protegida vai para o vídeo final.
No modo `100_musica` o áudio do clipe já vem mudo, e ali o problema nunca existiu.

## Solução

Separação de fontes local (Demucs / htdemucs), acionada por um toggle por vídeo.
Quando ligado, o trecho usado do clipe passa pelo modelo, o stem instrumental é
descartado e só a voz segue para a mixagem. Todo o sistema de música atual roda
depois, sem alteração.

### Decisões tomadas

**Só voz, seca.** O stem `vocals` carrega voz falada e cantada; música, torcida,
som de bola, apito e ambiência vão todos para o stem descartado. Manter o
instrumental atenuado preservaria a ambiência, mas a música continuaria
identificável pelo Content ID — o que anula o objetivo. A ambiência se recompõe
com a trilha própria e os SFX de preset que o app já tem.

**Ganho colateral no ducking.** O filtro atual precisa de um passa-banda no
gatilho (`highpass=200,lowpass=4000`, `video_processor.py:1659`) justamente para
evitar que a música embutida no clipe dispare o compressor. Com o clipe limpo, o
gatilho passa a ser voz pura e o ducking fica preciso. O passa-banda **não** será
removido nesta versão: mexer nele altera o comportamento de vídeos já produzidos.
Decisão adiada até ouvir o resultado.

**Falha aborta o render.** Se a separação falhar, o vídeo não sai. Cair no áudio
original em silêncio produziria um vídeo com música que o usuário publicaria
achando que está limpo — exatamente o problema que o recurso existe para resolver.

**Demucs sobre torch.** Escolhido em vez de MDX-Net/ONNX (mais leve, ~800 MB de
venv contra ~3,5 GB) porque não há incerteza de dependência: é o modelo de
referência, roda na RTX 3060 Ti, e o custo de disco é uma vez só. A escolha é
reversível de barato — ver "Isolamento" abaixo.

## Arquitetura

### Isolamento

Módulo novo `backend/audio_cleaner.py`, com uma função pública:

```python
def separar_voz(wav_entrada: str, wav_saida: str) -> bool
```

Nenhum outro arquivo do projeto sabe que Demucs existe. Trocar de modelo depois é
editar um arquivo, sem tocar nos dois pipelines de render.

### Fluxo — pipeline de vídeo

Ponto de injeção: `processar_video`, depois do bloco de trim
(`video_processor.py:1850-1866`). Ali `video_path` já é `cut_<vid_id>.mp4`, o
trecho exato que será usado.

1. Extrai o áudio: `ffmpeg -i video_path -vn -ac 2 -ar 44100` → `seg.wav`
2. `separar_voz(seg.wav, seg_voz.wav)`
3. Remuxa: `ffmpeg -i video_path -i seg_voz.wav -map 0:v -map 1:a -c:v copy`

O passo 3 é o que mantém a mudança pequena: o `filter_complex` da composição
(~70 linhas, `video_processor.py:1925-1991`) não muda, porque a semântica de
`[0:a]` continua idêntica — só o conteúdo é outro.

### Fluxo — pipeline de ranking

`ranking_processor.baixar_trecho` (`ranking_processor.py:59`) já baixa apenas o
trecho, então é o ponto de injeção equivalente. A trilha no ranking é global
(`ranking["trilha_fundo"]` / `trilha_modo`), não por item — o toggle segue a mesma
granularidade.

### Cache

`downloads/<video_id>_<ini>_<fim>_voz.wav`. Existindo o arquivo, o Demucs é
pulado: re-render sai de graça. Mudar o trim gera chave nova naturalmente.
`_cleanup_download` (`main.py:115`) passa a apagar esses wavs junto com o mp4 cru.

### Estado e API

Campo `limpar_audio: bool = False`:
- schema do item em `main.py`, defaults nos dois pontos de criação (~524, ~628) e
  no PATCH (~569)
- equivalente no objeto de ranking

### UI

Toggle "🎤 Só a voz (remover música do clipe)" no bloco Trilha Sonora
(`ConfigPanel.tsx:785`), posicionado **fora** do condicional
`musica_fundo !== 'none'` (`ConfigPanel.tsx:799`) — limpar a voz faz sentido mesmo
sem música própria selecionada. Desabilitado quando `musica_modo === '100_musica'`,
onde o áudio já está mudo e rodar o modelo seria desperdício de GPU.

Propagação: `api.ts`, `RankingList.tsx`, `RankingGlobalConfigPanel.tsx` e o
sidepanel da extensão (`ranking_companion_live/sidepanel/`).

### Progresso e erro

Status novo `limpando_audio` no websocket, seguindo o padrão de
`await cb("status", "musica_fundo")` (`video_processor.py:2177`). Falha emite erro
`limpeza_audio_falhou` e interrompe o render.

## Testes

No padrão dos `test_filtro_trilha.py` / `test_trilha_ducking_audio.py` existentes:

- wav sintético de voz + tom puro → o tom desaparece na saída (verificação por
  FFT), o conteúdo de voz sobrevive
- Demucs falhando → `separar_voz` retorna `False` e não deixa arquivo parcial
- cache hit não re-executa o modelo
- toggle desligado → pipeline idêntico ao atual (regressão)

## Custo

| | |
|---|---|
| Instalação, uma vez | torch+cu124 + demucs, ~2,5 GB; venv 388 MB → ~3,5 GB |
| Por corte, 1ª vez | ~2–3s de GPU |
| Ranking de 8 itens | ~20s a mais no render |
| Re-render (cache) | zero |
| VRAM | ~3 GB de 8 GB, sem concorrente no backend hoje |
| Recorrente | R$ 0, 100% local |

## Fora de escopo

- Remover o passa-banda do gatilho de ducking (decisão adiada)
- Preservar efeitos sonoros do clipe separadamente da música
- Toggle por corte individual dentro de um ranking
- Garantia de que o Content ID não vai identificar nada: a separação reduz muito
  o risco, mas não é o mesmo que a plataforma liberar o claim por construção
