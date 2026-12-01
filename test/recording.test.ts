import { describe, expect, it } from 'vitest'
import {
  AUTO_ZOOM, autoZooms, clockLabel, displayDetail, displayPlacement, estimatedFileBytes, isNarrationLanguage, systemVoiceFor, exportFileName, exportPlan, parseExportOptions, recordingElapsedMs, sizeLabel,
  validRecordingSource, wavDurationMs, zoomClicks, type InteractionEvent, type RecordingState
} from '../src/shared/recording'
import { recordingAgentNote } from '../src/shared/recordingAgentNote'

const click = (timeMs: number, x: number, y: number, type = 'click'): InteractionEvent => ({ timeMs, type, x, y })
const { paddingBeforeMs, paddingAfterMs } = AUTO_ZOOM

// os mesmos casos do ScreenRx (autoZoom.test.ts): o zoom daqui tem de sair igual ao de lá
describe('zoom automático nos cliques', () => {
  it('não gera nada sem cliques completos', () => {
    expect(autoZooms([], 60_000)).toEqual([])
    expect(autoZooms([click(1000, 0.5, 0.5, 'mouseDown')], 60_000)).toEqual([])
  })

  it('junta cliques próximos num zoom centrado entre eles', () => {
    const zooms = autoZooms([click(5000, 0.72, 0.4), click(6300, 0.74, 0.42)], 60_000)
    expect(zooms).toHaveLength(1)
    expect(zooms[0]).toMatchObject({ startMs: 5000 - paddingBeforeMs, endMs: 6300 + paddingAfterMs, scale: AUTO_ZOOM.scale })
    expect(zooms[0]?.x).toBeCloseTo(0.73)
    expect(zooms[0]?.y).toBeCloseTo(0.41)
  })

  it('começa outro zoom depois de uma pausa longa entre cliques', () => {
    const zooms = autoZooms([click(2000, 0.5, 0.5), click(2000 + AUTO_ZOOM.clickClusterMergeGapMs + 1500, 0.5, 0.5)], 60_000)
    expect(zooms).toHaveLength(2)
    expect(zooms[0]?.endMs).toBeLessThanOrEqual(zooms[1]?.startMs ?? 0)
  })

  it('começa outro zoom para um clique longe na tela, com os dois colados', () => {
    const zooms = autoZooms([click(2000, 0.1, 0.1), click(2800, 0.9, 0.9)], 60_000)
    expect(zooms).toHaveLength(2)
    expect(zooms[0]?.x).toBeCloseTo(0.1)
    expect(zooms[1]?.x).toBeCloseTo(0.9)
    // sem sobreposição e sem folga: a câmera desliza de um foco ao outro
    expect(zooms[0]?.endMs).toBe(zooms[1]?.startMs)
  })

  it('nunca sai da gravação', () => {
    const zooms = autoZooms([click(100, 0.5, 0.5), click(9900, 0.5, 0.5)], 10_000)
    expect(zooms[0]?.startMs).toBe(0)
    expect(zooms.at(-1)?.endMs).toBe(10_000)
  })

  it('ignora cliques fora da área gravada e aceita qualquer ordem', () => {
    const events = [click(9000, 0.5, 0.5), click(3000, 1.4, 0.5), click(1000, 0.2, 0.2, 'doubleClick')]
    expect(autoZooms(events, 60_000).map((zoom) => zoom.startMs)).toEqual([1000 - paddingBeforeMs, 9000 - paddingBeforeMs])
    expect(zoomClicks(events, 60_000)).toHaveLength(2)
  })
})

describe('plano de exportação', () => {
  const options = { compression: 0, speed: 1, zoom: true } as const

  it('reduz a gravação ao limite do lado maior, com dimensões pares, sem ampliar', () => {
    const plan = exportPlan({ width: 3600, height: 2338 }, 60_000, options)
    expect(plan.width).toBe(2560)
    expect(plan.height % 2).toBe(0)
    expect(plan.width / plan.height).toBeCloseTo(3600 / 2338, 2)
    const small = exportPlan({ width: 1280, height: 720 }, 10_000, options)
    expect([small.width, small.height]).toEqual([1280, 720])
  })

  it('aperta mais a cada nível de compactação, trocando para HEVC a partir do nível médio', () => {
    const plans = ([0, 1, 2, 3, 4] as const).map((compression) => exportPlan({ width: 1920, height: 1080 }, 60_000, { ...options, compression }))
    expect(plans.map((plan) => plan.codec)).toEqual(['h264', 'h264', 'hevc', 'hevc', 'hevc'])
    for (let level = 1; level < plans.length; level++) {
      expect(plans[level]!.videoBitrate).toBeLessThan(plans[level - 1]!.videoBitrate)
      expect(plans[level]!.audioBitrate).toBeLessThanOrEqual(plans[level - 1]!.audioBitrate)
    }
    expect(plans[4]!.videoBitrate / plans[0]!.videoBitrate).toBeCloseTo(0.3, 2)
  })

  it('a velocidade encurta o arquivo e a estimativa de tamanho', () => {
    const normal = exportPlan({ width: 1920, height: 1080 }, 60_000, options)
    const fast = exportPlan({ width: 1920, height: 1080 }, 60_000, { ...options, speed: 2 })
    expect(fast.outputDurationMs).toBe(30_000)
    expect(estimatedFileBytes(normal, true)).toBeCloseTo(((normal.videoBitrate + normal.audioBitrate) / 8) * 60 * 1.02, -3)
    expect(estimatedFileBytes(fast, true)).toBeCloseTo(estimatedFileBytes(normal, true) / 2, -3)
    expect(estimatedFileBytes(normal, false)).toBeLessThan(estimatedFileBytes(normal, true))
  })

  it('opções inválidas caem no padrão', () => {
    expect(parseExportOptions({ compression: 9, speed: 7, zoom: 'sim' })).toEqual({ compression: 2, speed: 1, zoom: true })
    expect(parseExportOptions({ compression: 4, speed: 1.5, zoom: false })).toEqual({ compression: 4, speed: 1.5, zoom: false })
    expect(parseExportOptions(null)).toEqual({ compression: 2, speed: 1, zoom: true })
  })

  it('o nome do arquivo leva o que foi gravado, a data e a velocidade', () => {
    const at = new Date(2026, 11, 1, 14, 32).toISOString()
    expect(exportFileName('Google Chrome — Tickets: Flexi', at, 1.5)).toBe('Google Chrome — Tickets Flexi 2026-12-01 14.32 1,5x.mp4')
    expect(exportFileName('', at, 1)).toBe('Gravação 2026-12-01 14.32.mp4')
  })
})

describe('estado e utilidades da gravação', () => {
  const state = (status: RecordingState['status']): RecordingState => ({ status, elapsedMs: 10_000, at: 1000, label: 'Tela', by: 'user', exporting: null })

  it('o tempo corre gravando e fica parado em pausa', () => {
    expect(recordingElapsedMs(state('recording'), 4000)).toBe(13_000)
    expect(recordingElapsedMs(state('paused'), 4000)).toBe(10_000)
    expect(clockLabel(75_000)).toBe('1:15')
    expect(clockLabel(3_725_000)).toBe('1:02:05')
    expect(sizeLabel(1_572_864)).toBe('1,5 MB')
  })

  it('valida a fonte pedida', () => {
    expect(validRecordingSource({ kind: 'display', displayId: 1 })).toBe(true)
    expect(validRecordingSource({ kind: 'window', windowId: 330 })).toBe(true)
    expect(validRecordingSource({ kind: 'window', displayId: 1 })).toBe(false)
    expect(validRecordingSource({ kind: 'display', displayId: '1' })).toBe(false)
    expect(validRecordingSource(null)).toBe(false)
  })

  it('lê a duração de um WAV pelo cabeçalho', () => {
    // 24 kHz, mono, 16 bits: 48 000 bytes por segundo; 1,5 s de dados
    const data = 72_000
    const wav = new Uint8Array(44 + data)
    const view = new DataView(wav.buffer)
    const tag = (offset: number, text: string) => [...text].forEach((c, i) => (wav[offset + i] = c.charCodeAt(0)))
    tag(0, 'RIFF'); view.setUint32(4, 36 + data, true); tag(8, 'WAVE')
    tag(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
    view.setUint32(24, 24_000, true); view.setUint32(28, 48_000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
    tag(36, 'data'); view.setUint32(40, data, true)
    expect(wavDurationMs(wav)).toBe(1500)
    // tamanho do bloco de dados sem preencher (gerado em fluxo): vale o que há no arquivo
    view.setUint32(40, 0xffffffff, true)
    expect(wavDurationMs(wav)).toBe(1500)
    expect(wavDurationMs(new Uint8Array(10))).toBe(0)
  })
})

// os mesmos casos do ScreenRx (sourceMenu.test.ts)
describe('o que distingue um monitor do outro', () => {
  const display = { widthPx: 3024, heightPx: 1964, scaleFactor: 2, isMain: true }
  // dois ultrawides empilhados, com um notebook à direita do de baixo (o principal)
  const arrangement = [
    { displayId: 2, bounds: { x: 0, y: 0, width: 3440, height: 1440 } },
    { displayId: 3, bounds: { x: 0, y: -1440, width: 3440, height: 1440 } },
    { displayId: 1, bounds: { x: 3440, y: 271, width: 1800, height: 1169 } }
  ]

  it('dá o tamanho em pontos e diz qual é o principal', () => {
    expect(displayDetail({ ...display, isMain: false })).toBe('1512 × 982')
    expect(displayDetail({ ...display, isMain: false, widthPx: 3440, heightPx: 1440, scaleFactor: 1 })).toBe('3440 × 1440')
    expect(displayDetail(display)).toBe('1512 × 982 · principal')
    expect(displayDetail(display, 'acima da principal')).toBe('1512 × 982 · principal')
  })

  it('diz onde um monitor fica ao lado do principal', () => {
    expect(displayPlacement(3, 2, arrangement)).toBe('acima da principal')
    expect(displayPlacement(1, 2, arrangement)).toBe('à direita da principal')
    expect(displayPlacement(2, 3, arrangement)).toBe('abaixo da principal')
    expect(displayPlacement(2, 1, arrangement)).toBe('à esquerda da principal')
    expect(displayDetail({ ...display, isMain: false }, displayPlacement(3, 2, arrangement))).toBe('1512 × 982 · acima da principal')
  })

  it('não diz nada do principal nem de um monitor que não sabe situar', () => {
    expect(displayPlacement(2, 2, arrangement)).toBeNull()
    expect(displayPlacement(9, 2, arrangement)).toBeNull()
    expect(displayPlacement(3, null, arrangement)).toBeNull()
  })
})

describe('idioma da narração', () => {
  // trecho real da saída de `say -v ?`
  const listing = [
    'Eddy (Chinês (China continental)) zh_CN    # 你好！我叫Eddy。',
    'Flo (Chinês (China continental)) zh_CN    # 你好！我叫Flo。',
    'Luciana             pt_BR    # Olá, meu nome é Luciana.',
    'Meijia              zh_TW    # 你好，我叫美佳。',
    'Tingting            zh_CN    # 你好！我叫婷婷。'
  ].join('\n')

  it('aceita só os idiomas com voz', () => {
    for (const code of ['pt', 'en', 'es', 'zh']) expect(isNarrationLanguage(code)).toBe(true)
    for (const code of ['fr', 'PT', '', null, 3]) expect(isNarrationLanguage(code)).toBe(false)
  })

  it('acha a voz do macOS para o idioma: a preferida, ou outra do mesmo idioma, ou nenhuma', () => {
    expect(systemVoiceFor(listing, 'zh_CN', 'Tingting')).toBe('Tingting')
    expect(systemVoiceFor(listing.replace(/^Tingting.*$/m, ''), 'zh_CN', 'Tingting')).toBe('Eddy (Chinês (China continental))')
    expect(systemVoiceFor(listing, 'zh_TW', 'Tingting')).toBe('Meijia')
    expect(systemVoiceFor(listing, 'ja_JP', 'Kyoko')).toBeNull()
    expect(systemVoiceFor('', 'zh_CN', 'Tingting')).toBeNull()
    // a voz do macOS é só o reserva do chinês: sem o ajudante OmniVoice (Intel), é ela que fala
  })
})

describe('instruções de gravação para os agentes', () => {
  it('explica como iniciar, narrar, parar e exportar pela API local', () => {
    const note = recordingAgentNote({ port: 1234, token: 'token-de-teste' }, 800)
    expect(note).toContain('<screen_recording>')
    expect(note).toContain('http://127.0.0.1:1234/recording')
    for (const operation of ['/sources', '/start', '/narrate', '/pause', '/resume', '/stop', '/export']) expect(note).toContain(operation)
    expect(note).toContain('800 caracteres')
    expect(note).toContain('"pt" português, "en" inglês, "es" espanhol, "zh" chinês')
    expect(note).toContain('você não baixa nada por conta própria')
    expect(note).toContain('0.5, 1, 1.25, 1.5, 2, 3')
    expect(note).toContain('coordenadas x e y')
    expect(note).toContain('"newWindow":true')
    expect(note).toContain('browser_click')
    expect(note).toContain('browser_hover')
    expect(note).toContain('Nunca desenhe um cursor próprio')
    expect(note).toContain('Modo Plano')
  })
})
