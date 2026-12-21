interface ScaleRow { label: string; rate: number }
interface Scale {
  type: 'scale'
  id: string
  label: string
  unit: string
  min: number
  max: number
  initial: number
  step: number
  rows: ScaleRow[]
}

const text = (value: unknown, max: number) => typeof value === 'string' && value.length > 0 && value.length <= max
const validRow = (row: ScaleRow) => row && text(row.label, 80) && Number.isFinite(row.rate) && row.rate >= 0 && row.rate <= 1e6

function valid(scale: Scale) {
  return scale?.type === 'scale' && typeof scale.id === 'string' && /^[\w-]{1,48}$/.test(scale.id) &&
    text(scale.label, 80) && text(scale.unit, 20) && [scale.min, scale.max, scale.initial, scale.step].every(Number.isSafeInteger) &&
    scale.min >= 0 && scale.max <= 1e6 && scale.min < scale.max && scale.step > 0 &&
    scale.min <= scale.initial && scale.initial <= scale.max && (scale.initial - scale.min) % scale.step === 0 &&
    (scale.max - scale.min) % scale.step === 0 && Array.isArray(scale.rows) && scale.rows.length <= 8 && scale.rows.every(validRow)
}

// Activity ids are regenerated on reopen. The row list and the model's
// suggested initial value must not overwrite a choice made on this client.
const choices = new WeakMap<object, Map<string, number>>()
export function comparison(owner: object, thread: string, payload: unknown) {
  const content = payload as { status: string; scale?: Scale }
  const scale = content?.scale
  if (!scale || !valid(scale) || !(content.status === 'building' || content.status === 'ready' && scale.rows.length)) return
  const { id, label, unit, min, max, step } = scale
  const key = JSON.stringify([thread, id, label, unit, min, max, step])
  let saved = choices.get(owner)
  if (!saved) {
    saved = new Map()
    choices.set(owner, saved)
  }
  return {
    ...scale, key, building: content.status === 'building',
    read: () => saved.get(key) ?? scale.initial,
    choose(value: number) {
      if (!Number.isSafeInteger(value) || value < min || value > max || (value - min) % step) return
      saved.delete(key)
      if (saved.size >= 128) saved.delete(saved.keys().next().value!)
      saved.set(key, value)
    },
  }
}

export type Comparison = NonNullable<ReturnType<typeof comparison>>
