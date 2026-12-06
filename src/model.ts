export type Countdown = 0 | 5 | 10
export const countdownOptions = [0, 5, 10] as const
export const defaultCountdown: Countdown = 10
export const gymChoices = ['de Rede', 'Prédio', 'Casa de praia'] as const
export type Range = { min: number; max: number }
export type Rest = { min: number; target: number; max: number }
export type Phase = 'concentrica' | 'excentrica'
export const loadUnits = ['total', 'halter', 'lado', 'placas'] as const
export type Unit = typeof loadUnits[number]
export type Cadence = { enabled: boolean; first: Phase; concentrica: number; excentrica: number }
export type Equipment = { id: string; name: string; unit: Unit; countdown?: Countdown; machine?: string; setup?: string }
export type SetPlan = {
  id: string; kind: 'warmup' | 'work'; reps: Range; rir: Range | null; rest: Rest; hint: string
  loads?: { equipmentId: string; load: number }[]
}

export function plannedLoad(set: SetPlan, equipmentId: string) {
  return set.loads?.find(item => item.equipmentId === equipmentId)?.load
}

export function parseLoad(value: string) {
  const decimal = value.trim().replace(',', '.')
  return /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$/i.test(decimal) ? Number(decimal) : NaN
}
export type Exercise = {
  id: string
  key: string
  name: string
  equipment: Equipment[]
  selectedEquipment: string
  cadence: Cadence
  countdown?: Countdown
  sets: SetPlan[]
}
export type Workout = { id: string; name: string; day: number | null; exercises: Exercise[] }
export type Metrics = { load: number | null; reps: number | null; rir: number | Range | null; note: string }
export type SetLog = {
  setId: string; startedAt: number; endedAt: number; restMs: number | null; metrics: Metrics | null
  equipment?: Equipment
  preparationMs?: number
}
export type SessionReview = {
  discomfort: boolean; affectedSet?: string; detail: string; nextDay: string; boredom: number; boredomNote: string
}
export const occurrenceKinds = ['perdido', 'encurtado', 'modificado'] as const
export type Occurrence = { id: string; date: string; kind: typeof occurrenceKinds[number]; workout: string; reason: string; preference: string }
export const firstReview = { title: 'Primeira reavaliação da ficha 1.0', through: '2026-12-17' }
export type Session = {
  id: string
  date: string
  workout: Workout
  startedAt: number
  index: number
  phase: 'ready' | 'countdown' | 'running' | 'rest'
  countdownEndsAt: number | null
  executionStartedAt: number | null
  logs: SetLog[]
  endedAt: number | null
  selectedExercise?: string
  restTarget?: number
  restPausedAt?: number
  restPausedMs?: number
  gym?: string
  watchStarted?: boolean
  preparationStartedAt?: number
  review?: SessionReview
}
export type AppData = { version: 1; workouts: Workout[]; history: Session[]; active: Session | null; occurrences?: Occurrence[] }

export function steps(workout: Workout) {
  return workout.exercises.flatMap((exercise, exerciseIndex) => {
    const workTotal = exercise.sets.filter(set => set.kind === 'work').length
    let workNumber = 0
    return exercise.sets.map(set => ({
      exercise,
      exerciseIndex,
      set,
      label: set.kind === 'warmup' ? 'Aquecimento' : `Série ${++workNumber} de ${workTotal}`,
    }))
  })
}

export function equipmentFor(exercise: Exercise) {
  return exercise.equipment.find(equipment => equipment.id === exercise.selectedEquipment) ?? exercise.equipment[0]
}

export function countdownFor(exercise: Exercise): Countdown {
  return exercise.countdown ?? defaultCountdown
}

export function localDate(date: Date) {
  const part = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${part(date.getMonth() + 1)}-${part(date.getDate())}`
}

export function newSession(workout: Workout, now: number): Session {
  return {
    id: crypto.randomUUID(),
    date: localDate(new Date(now)),
    workout: structuredClone(workout),
    startedAt: now,
    index: 0,
    phase: 'ready',
    countdownEndsAt: null,
    executionStartedAt: null,
    logs: [],
    endedAt: null,
  }
}

export function moveSet(exercise: Exercise, index: number, direction: -1 | 1) {
  const destination = index + direction
  if (index < 0 || index >= exercise.sets.length || destination < 0 || destination >= exercise.sets.length) return
  const [set] = exercise.sets.splice(index, 1)
  exercise.sets.splice(destination, 0, set)
}

export type SessionRef = { id: string; index: number; phase: Session['phase']; deadline: number | null }

export function sessionRef(session: Session): SessionRef {
  return { id: session.id, index: session.index, phase: session.phase, deadline: session.countdownEndsAt }
}

export function matches(session: Session | null, ref: SessionRef): session is Session {
  return !!session && session.id === ref.id && session.index === ref.index &&
    session.phase === ref.phase && session.countdownEndsAt === ref.deadline
}

export function restElapsed(session: Session, now: number) {
  return Math.max(0, (session.restPausedAt ?? now) - session.logs.at(-1)!.endedAt - (session.restPausedMs ?? 0))
}

export function toggleRestPause(session: Session, now: number) {
  if (session.phase !== 'rest') return
  if (session.restPausedAt === undefined) session.restPausedAt = now
  else {
    session.restPausedMs = (session.restPausedMs ?? 0) + Math.max(0, now - session.restPausedAt)
    delete session.restPausedAt
  }
}

export function restWarningTimes({ min, target, max }: Rest) {
  return [...new Set([min, target, max])]
    .filter(seconds => seconds >= 10)
    .map(seconds => (seconds - 10) * 1000)
}

export function nextSetIndex(session: Session, all = steps(session.workout)) {
  const logged = new Set(session.logs.map(log => log.setId))
  const order = [...all.slice(session.index + 1), ...all.slice(0, session.index + 1)]
  const next = session.selectedExercise
    ? all.find(step => step.exercise.id === session.selectedExercise && !logged.has(step.set.id))
    : order.find(step => !logged.has(step.set.id))
  return next ? all.indexOf(next) : -1
}

export function selectExercise(session: Session, id: string) {
  if (session.phase !== 'ready' && session.phase !== 'rest') return false
  if (!session.workout.exercises.some(exercise => exercise.id === id)) return false
  session.selectedExercise = id
  if (session.phase === 'ready') session.index = nextSetIndex(session)
  return true
}

export function readyForNext(session: Session, now: number) {
  const all = steps(session.workout)
  return session.phase === 'rest' && session.restPausedAt === undefined && nextSetIndex(session, all) >= 0 &&
    restElapsed(session, now) >= all[session.index].set.rest.min * 1000
}

export function requestStart(session: Session, now: number, prepare = true) {
  if (session.phase === 'rest') {
    if (!readyForNext(session, now)) return false
    session.index = nextSetIndex(session)
  } else if (session.phase !== 'ready') {
    return false
  }
  delete session.selectedExercise
  delete session.restTarget
  delete session.restPausedAt
  delete session.restPausedMs
  session.phase = 'countdown'
  session.preparationStartedAt = now
  session.countdownEndsAt = now + (prepare ? countdownFor(steps(session.workout)[session.index].exercise) * 1000 : 0)
  return true
}

export function restReadyToStart(session: Session, now: number) {
  if (!readyForNext(session, now)) return false
  const target = session.restTarget ?? steps(session.workout)[session.index].set.rest.target
  return restElapsed(session, now) >= target * 1000
}

export function beginExecution(session: Session, now: number) {
  if (session.phase !== 'countdown' || session.countdownEndsAt === null || now < session.countdownEndsAt) return false
  const previous = session.logs.at(-1)
  if (previous) {
    previous.restMs = Math.max(0, now - previous.endedAt)
    if (session.preparationStartedAt !== undefined) {
      previous.preparationMs = Math.min(previous.restMs, Math.max(0, now - session.preparationStartedAt))
    }
  }
  session.phase = 'running'
  delete session.preparationStartedAt
  session.countdownEndsAt = null
  session.executionStartedAt = now
  return true
}

export function finishSet(session: Session, now: number) {
  if (session.phase !== 'running' || session.executionStartedAt === null) return false
  const { set, exercise } = steps(session.workout)[session.index]
  session.logs.push({
    setId: set.id,
    startedAt: session.executionStartedAt,
    endedAt: Math.max(session.executionStartedAt, now),
    restMs: null,
    metrics: null,
    equipment: { ...equipmentFor(exercise) },
  })
  session.phase = 'rest'
  session.executionStartedAt = null
  return true
}

export function validMetrics(value: Metrics) {
  const natural = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0
  const rir = value.rir
  return (value.load === null || typeof value.load === 'number' && Number.isFinite(value.load) && value.load >= 0) &&
    (value.reps === null || natural(value.reps)) &&
    (rir === null || natural(rir) || typeof rir === 'object' && natural(rir.min) && natural(rir.max) && rir.min <= rir.max) &&
    typeof value.note === 'string' && value.note.length <= 200
}

export function saveMetrics(session: Session, setId: string, value: Metrics) {
  const log = session.logs.find(item => item.setId === setId)
  if (!log || !validMetrics(value)) return false
  log.metrics = value
  return true
}

export function closeSession(data: AppData, ref: SessionRef, now: number) {
  if (!matches(data.active, ref)) return false
  const session = data.active
  if (session.logs.length) {
    session.endedAt = Math.max(now, session.logs.at(-1)!.endedAt)
    session.phase = 'rest'
    session.index = steps(session.workout).findIndex(step => step.set.id === session.logs.at(-1)?.setId)
    session.countdownEndsAt = null
    session.executionStartedAt = null
    delete session.selectedExercise
    delete session.restTarget
    delete session.restPausedAt
    delete session.restPausedMs
    delete session.preparationStartedAt
    data.history.push(session)
  }
  data.active = null
  return true
}

export function setCountdown(data: AppData, exerciseKey: string, seconds: Countdown) {
  const plans = data.active ? [...data.workouts, data.active.workout] : data.workouts
  for (const plan of plans) {
    for (const exercise of plan.exercises) {
      if (exercise.key === exerciseKey) exercise.countdown = seconds
    }
  }
}

export function cadenceAt(cadence: Cadence, elapsed: number) {
  const first = cadence.first
  const second: Phase = first === 'concentrica' ? 'excentrica' : 'concentrica'
  const firstMs = Math.round(cadence[first] * 1000)
  const secondMs = Math.round(cadence[second] * 1000)
  const cycleMs = firstMs + secondMs
  const time = Math.max(0, elapsed)
  const cycles = Math.floor(time / cycleMs)
  const withinCycle = time % cycleMs
  if (withinCycle < firstMs) {
    return { phase: first, index: cycles * 2, cycles, reps: cycles + Number(first === 'concentrica'),
      duration: firstMs, remaining: firstMs - withinCycle }
  }
  return { phase: second, index: cycles * 2 + 1, cycles, reps: cycles + 1,
    duration: secondMs, remaining: cycleMs - withinCycle }
}

export function previousResult(history: Session[], exercise: Exercise, set: SetPlan, sameKind = true, gym?: string) {
  const equipment = equipmentFor(exercise)
  let latest: SetLog | undefined
  for (const session of history) {
    if (session.gym?.trim().toLowerCase() !== gym?.trim().toLowerCase()) continue
    const planned = new Map(steps(session.workout).map(step => [step.set.id, step]))
    for (const log of session.logs) {
      const step = planned.get(log.setId)
      if (!step || log.metrics?.load == null || log.endedAt <= (latest?.endedAt ?? -1)) continue
      const previousEquipment = log.equipment ?? equipmentFor(step.exercise)
      const machineMatches = equipment.machine || previousEquipment.machine
        ? equipment.machine?.trim().toLowerCase() === previousEquipment.machine?.trim().toLowerCase()
        : previousEquipment.id === equipment.id && previousEquipment.name === equipment.name
      if (step.exercise.key === exercise.key && (!sameKind || step.set.kind === set.kind) &&
          machineMatches &&
          previousEquipment.unit === equipment.unit) latest = log
    }
  }
  return latest
}
