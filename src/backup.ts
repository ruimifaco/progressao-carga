import {
  countdownOptions, loadUnits, occurrenceKinds, steps, validMetrics,
} from './model.ts'
import type { AppData, Cadence, Countdown, Equipment, Exercise, Metrics, Occurrence, Range, Rest, Session, SessionReview, SetLog, SetPlan, Unit, Workout } from './model.ts'

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
const bounded = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
const integer = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is number =>
  bounded(value, min, max) && Number.isSafeInteger(value)
const string = (value: unknown, max: number, min = 0): value is string =>
  typeof value === 'string' && value.trim().length >= min && value.length <= max
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-z\d_-]{1,100}$/i.test(value)
const unique = (items: { id: string }[]) => new Set(items.map(item => item.id)).size === items.length
const choice = (value: unknown) => value === undefined || countdownOptions.includes(value as Countdown)

function range(value: unknown, min: number): value is Range {
  return record(value) && integer(value.min, min) && integer(value.max, value.min)
}

function rest(value: unknown): value is Rest {
  return record(value) && integer(value.min) && integer(value.target, value.min) && integer(value.max, value.target)
}

function cadence(value: unknown): value is Cadence {
  return record(value) && typeof value.enabled === 'boolean' &&
    (value.first === 'concentrica' || value.first === 'excentrica') &&
    bounded(value.concentrica, 0.1, 30) && bounded(value.excentrica, 0.1, 30)
}

function equipment(value: unknown): value is Equipment {
  return record(value) && id(value.id) && string(value.name, 100, 1) &&
    loadUnits.includes(value.unit as Unit) && choice(value.countdown) &&
    (value.machine === undefined || string(value.machine, 100, 1)) &&
    (value.setup === undefined || string(value.setup, 100, 1))
}

function setPlan(value: unknown): value is SetPlan {
  return record(value) && id(value.id) && (value.kind === 'warmup' || value.kind === 'work') &&
    range(value.reps, 1) && (value.rir === null || range(value.rir, 0)) &&
    rest(value.rest) && string(value.hint, 200) &&
    (value.loads === undefined || (Array.isArray(value.loads) && value.loads.every(item =>
      record(item) && id(item.equipmentId) && typeof item.load === 'number' && Number.isFinite(item.load) && item.load >= 0)))
}

function exercise(value: unknown): value is Exercise {
  return record(value) && id(value.id) && id(value.key) && string(value.name, 100, 1) &&
    Array.isArray(value.equipment) && value.equipment.every(equipment) && unique(value.equipment) &&
    value.equipment.some(option => option.id === value.selectedEquipment) && cadence(value.cadence) &&
    choice(value.countdown) && Array.isArray(value.sets) && value.sets.length > 0 &&
    value.sets.every(setPlan) && unique(value.sets) && value.sets.every(set => {
      const equipmentIds = new Set((value.equipment as Equipment[]).map(item => item.id))
      const loads = set.loads ?? []
      return new Set(loads.map(item => item.equipmentId)).size === loads.length &&
        loads.every(item => equipmentIds.has(item.equipmentId))
    })
}

export function validWorkout(value: unknown): value is Workout {
  if (!record(value) || !id(value.id) || !string(value.name, 100, 1) ||
      !(value.day === null || integer(value.day, 0, 6)) ||
      !Array.isArray(value.exercises) || !value.exercises.length ||
      !value.exercises.every(exercise) || !unique(value.exercises)) return false
  return unique(value.exercises.flatMap(exercise => exercise.sets))
}

function metrics(value: unknown): value is Metrics {
  return record(value) && typeof value.note === 'string' && validMetrics(value as Metrics)
}

function setLog(value: unknown): value is SetLog {
  return record(value) && id(value.setId) && integer(value.startedAt) && integer(value.endedAt, value.startedAt) &&
    (value.restMs === null || integer(value.restMs)) && (value.metrics === null || metrics(value.metrics)) &&
    (value.equipment === undefined || equipment(value.equipment)) &&
    (value.preparationMs === undefined || typeof value.restMs === 'number' && integer(value.preparationMs, 0, value.restMs))
}

export function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function validReview(value: unknown): value is SessionReview {
  return record(value) && typeof value.discomfort === 'boolean' && string(value.detail, 200) &&
    string(value.nextDay, 200) && integer(value.boredom, 0, 4) && string(value.boredomNote, 200) &&
    (value.affectedSet === undefined || value.discomfort && id(value.affectedSet))
}

export function validOccurrence(value: unknown): value is Occurrence {
  return record(value) && id(value.id) && validDate(value.date) &&
    occurrenceKinds.includes(value.kind as Occurrence['kind']) &&
    string(value.workout, 100) && string(value.reason, 200, 1) && string(value.preference, 200)
}

function session(value: unknown, archived: boolean): value is Session {
  if (!record(value) || !id(value.id) || !validDate(value.date) || !validWorkout(value.workout) ||
      !integer(value.startedAt) || !Array.isArray(value.logs) || !value.logs.every(setLog)) return false
  const all = steps(value.workout)
  if (!integer(value.index, 0, all.length - 1)) return false

  const { index, logs, startedAt, phase, executionStartedAt, countdownEndsAt, endedAt } = value
  const ids = new Set(all.map(step => step.set.id))
  if (value.gym !== undefined && !string(value.gym, 100, 1) ||
      value.watchStarted !== undefined && typeof value.watchStarted !== 'boolean' ||
      value.review !== undefined && (!validReview(value.review) ||
        value.review.affectedSet !== undefined && !logs.some(log => log.setId === (value.review as SessionReview).affectedSet)) ||
      value.preparationStartedAt !== undefined && (phase !== 'countdown' || !integer(value.preparationStartedAt, startedAt))) return false
  if (new Set(logs.map(log => log.setId)).size !== logs.length) return false
  const { selectedExercise, restTarget, restPausedAt, restPausedMs } = value
  if (selectedExercise !== undefined && (archived || (phase !== 'ready' && phase !== 'rest') ||
      !all.some(step => step.exercise.id === selectedExercise))) return false
  const { min, target, max } = all[index].set.rest
  if (restTarget !== undefined && (archived || phase !== 'rest' ||
      (restTarget !== min && restTarget !== target && restTarget !== max))) return false
  for (const [position, log] of logs.entries()) {
    const next = logs[position + 1]
    if (!ids.has(log.setId) || log.startedAt < startedAt ||
        (next && (next.startedAt < log.endedAt ||
          log.restMs !== next.startedAt - log.endedAt))) return false
  }

  const last = logs.at(-1)
  if (restPausedAt !== undefined || restPausedMs !== undefined) {
    if (archived || phase !== 'rest' || !last ||
        (restPausedAt !== undefined && !integer(restPausedAt, last.endedAt)) ||
        (restPausedMs !== undefined && !integer(restPausedMs))) return false
  }
  if (last && phase !== 'running' && last.restMs !== null && (!archived || logs.length === all.length)) return false
  if (archived) {
    return phase === 'rest' && last?.setId === all[index].set.id &&
      integer(endedAt, last.endedAt) &&
      executionStartedAt === null && countdownEndsAt === null
  }
  if (endedAt !== null) return false
  const earliest = last?.endedAt ?? startedAt
  switch (phase) {
    case 'ready':
      return !logs.length && (selectedExercise === undefined || all[index].exercise.id === selectedExercise) &&
        executionStartedAt === null && countdownEndsAt === null
    case 'countdown':
      return !logs.some(log => log.setId === all[index].set.id) &&
        executionStartedAt === null && integer(countdownEndsAt, earliest)
    case 'running':
      return !logs.some(log => log.setId === all[index].set.id) && countdownEndsAt === null && integer(executionStartedAt, earliest) &&
        (!last || last.restMs === executionStartedAt - last.endedAt)
    case 'rest':
      return last?.setId === all[index].set.id && executionStartedAt === null && countdownEndsAt === null
    default:
      return false
  }
}

export function parseBackup(text: string): AppData {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('O arquivo não contém JSON válido.')
  }
  if (!record(data) || data.version !== 1 || !Array.isArray(data.workouts) ||
      !data.workouts.every(validWorkout) || !unique(data.workouts) ||
      !Array.isArray(data.history) || !data.history.every(item => session(item, true)) || !unique(data.history) ||
      (data.occurrences !== undefined && (!Array.isArray(data.occurrences) ||
        !data.occurrences.every(validOccurrence) || !unique(data.occurrences))) ||
      !(data.active === null || session(data.active, false)) ||
      (data.active && data.history.some(item => item.id === (data.active as Session).id))) {
    throw new Error('O arquivo não corresponde a um backup válido do app.')
  }
  return data as AppData
}
