import { describe, expect, it } from 'vitest'
import { fusionCaption, fusionDetail, readFusionConfirmation, readFusionRoute } from './fusion-route'

describe('readFusionRoute', () => {
  it('reads the exact payload for both roles', () => {
    expect(readFusionRoute({ route: 'lead', model: 'openrouter/gpt-6.3-astra', provider: 'openrouter', reason: 'context' }))
      .toEqual({ route: 'lead', model: 'openrouter/gpt-6.3-astra', provider: 'openrouter', reason: 'context' })
    expect(readFusionRoute({ route: 'sidekick', model: 'deepseek-v4.1-flash' }))
      .toEqual({ route: 'sidekick', model: 'deepseek-v4.1-flash' })
  })
  it('rejects missing, null and malformed values', () => {
    expect(readFusionRoute(null)).toBeNull()
    expect(readFusionRoute(undefined)).toBeNull()
    expect(readFusionRoute('sidekick')).toBeNull()
    expect(readFusionRoute({})).toBeNull()
    expect(readFusionRoute({ route: 'middle', model: 'x' })).toBeNull()
    expect(readFusionRoute({ route: 'lead' })).toBeNull()
    expect(readFusionRoute({ route: 'lead', model: '' })).toBeNull()
    expect(readFusionRoute({ route: 'lead', model: '   ' })).toBeNull()
    expect(readFusionRoute({ route: 'lead', model: 42 })).toBeNull()
  })
  it('trims the model and drops blank extras', () => {
    expect(readFusionRoute({ route: 'sidekick', model: '  m  ', provider: ' ', reason: '' }))
      .toEqual({ route: 'sidekick', model: 'm' })
  })
})

describe('fusionCaption', () => {
  it('says picked, names the role and preserves the exact model', () => {
    expect(fusionCaption({ route: 'sidekick', model: 'deepseek-v4.1-flash' }))
      .toBe('Fusion picked · sidekick · deepseek-v4.1-flash')
    expect(fusionCaption({ route: 'lead', model: 'openrouter/gpt-6.3-astra' }))
      .toBe('Fusion picked · lead · openrouter/gpt-6.3-astra')
  })
})

describe('fusionDetail', () => {
  it('explains each fallback reason honestly', () => {
    expect(fusionDetail({ route: 'lead', model: 'm', reason: 'unavailable' })).toMatch(/unavailable/)
    expect(fusionDetail({ route: 'lead', model: 'm', reason: 'private' })).toMatch(/skipped/)
    expect(fusionDetail({ route: 'lead', model: 'm', reason: 'uncertain' })).toMatch(/not confident/)
    expect(fusionDetail({ route: 'lead', model: 'm', reason: 'context' })).toMatch(/context was unavailable/)
    expect(fusionDetail({ route: 'lead', model: 'm', reason: 'unusual-code' })).toMatch(/unusual-code/)
  })
  it('includes the provider and never claims execution', () => {
    const detail = fusionDetail({ route: 'lead', model: 'm', provider: 'openrouter' })
    expect(detail).toMatch(/Provider · openrouter/)
    expect(detail).toMatch(/not proof of what executed/)
  })
})

describe('readFusionConfirmation', () => {
  it('reads a full challenge with the exact gateway warning', () => {
    expect(readFusionConfirmation({
      route: 'sidekick', model: 'deepseek-v4.1-flash', provider: 'openrouter',
      confirm: 'tok-42', confirm_message: '  Hermes will switch models for this conversation.  ',
    })).toEqual({
      route: 'sidekick', model: 'deepseek-v4.1-flash', provider: 'openrouter',
      confirm: 'tok-42', warning: 'Hermes will switch models for this conversation.',
    })
  })
  it('rejects a missing or blank warning, token, provider or pick', () => {
    const base = { route: 'lead', model: 'm', provider: 'p', confirm: 't', confirm_message: 'w' }
    expect(readFusionConfirmation({ ...base, confirm_message: undefined })).toBeNull()
    expect(readFusionConfirmation({ ...base, confirm_message: '   ' })).toBeNull()
    expect(readFusionConfirmation({ ...base, confirm: '' })).toBeNull()
    expect(readFusionConfirmation({ ...base, confirm: '  ' })).toBeNull()
    expect(readFusionConfirmation({ ...base, provider: '' })).toBeNull()
    expect(readFusionConfirmation({ ...base, route: 'middle' })).toBeNull()
    expect(readFusionConfirmation({ ...base, model: '' })).toBeNull()
    expect(readFusionConfirmation(null)).toBeNull()
    expect(readFusionConfirmation({})).toBeNull()
  })
})
