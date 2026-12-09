import { describe, expect, it } from 'vitest'
import type { AgentTurn } from '../src/shared/types'
import { CONSCIOUSNESS_MAX_BYTES, CONSCIOUSNESS_NAME_MAX, validateConsciousnessInput } from '../src/shared/consciousness'
import { CONSCIOUSNESS_REQUEST, consciousnessPreamble, consciousnessText } from '../src/shared/consciousnessRequest'

describe('validateConsciousnessInput', () => {
  it('apara o nome e o documento e só leva o projeto quando há um', () => {
    expect(validateConsciousnessInput({ name: '  Frete da loja ', content: '\n# Frete\n', project: ' loja ', extra: 1 })).toEqual({ name: 'Frete da loja', content: '# Frete', project: 'loja' })
    expect(validateConsciousnessInput({ name: 'x', content: 'y', project: '  ' })).toEqual({ name: 'x', content: 'y' })
  })
  it('recusa nome vazio, longo ou com quebra de linha, documento vazio e o que passa do limite', () => {
    const bad = [null, [], {}, { name: ' ', content: 'x' }, { name: 'x'.repeat(CONSCIOUSNESS_NAME_MAX + 1), content: 'x' }, { name: 'a\nb', content: 'x' }, { name: 'x', content: '   ' }, { name: 'x', content: 7 }, { name: 'x', content: 'y', project: 7 }, { name: 'x', content: 'y\0' }, { name: 'x', content: 'y'.repeat(CONSCIOUSNESS_MAX_BYTES) }]
    for (const input of bad) expect(() => validateConsciousnessInput(input), JSON.stringify(input)?.slice(0, 60)).toThrow()
    expect(validateConsciousnessInput({ name: 'x'.repeat(CONSCIOUSNESS_NAME_MAX), content: 'y' }).name).toHaveLength(CONSCIOUSNESS_NAME_MAX)
  })
})

describe('consciousnessText', () => {
  const blocks = (...b: AgentTurn['blocks']) => ({ blocks: b })
  it('junta o texto da resposta e deixa de fora ferramentas, arquivos e o plano gravado pelo agente', () => {
    const turn = blocks(
      { kind: 'text', text: '# Frete\n\nObjetivo: calcular por CEP.\n' },
      { kind: 'tool', id: '1', name: 'Bash', title: 'git status', ok: true, open: false },
      { kind: 'text', text: 'Plano antigo', plan: true },
      { kind: 'files', paths: ['src/frete.ts'] },
      { kind: 'text', text: '  ' },
      { kind: 'text', text: '## Pendências\n\n1. Testar.' }
    )
    expect(consciousnessText(turn)).toBe('# Frete\n\nObjetivo: calcular por CEP.\n\n## Pendências\n\n1. Testar.')
  })
  it('resposta sem texto: nada a salvar', () => {
    expect(consciousnessText(blocks({ kind: 'tool', id: '1', name: 'Read', title: 'a.ts', ok: true, open: false }))).toBe('')
  })
})

describe('pedido e contexto da consciência', () => {
  it('o pedido diz para quem é o documento e que só a resposta é salva', () => {
    expect(CONSCIOUSNESS_REQUEST).toContain('Só o texto desta sua resposta é salvo')
    expect(CONSCIOUSNESS_REQUEST).toContain('Não inclua senhas, tokens nem chaves')
  })
  it('o contexto importado leva o nome e o documento, e pede para conferir o estado atual', () => {
    const p = consciousnessPreamble('\n# Frete\n\nFalta testar.\n', 'Frete da loja')
    expect(p).toContain('("Frete da loja")')
    expect(p).toContain('confira o estado atual')
    expect(p.endsWith('# Frete\n\nFalta testar.')).toBe(true)
    expect(consciousnessPreamble('x')).not.toContain('(')
  })
})
