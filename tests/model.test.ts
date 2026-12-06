import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBackup } from '../src/backup.ts'
import {
  beginExecution, cadenceAt, closeSession, countdownFor, finishSet, moveSet, newSession, nextSetIndex, selectExercise, previousResult,
  readyForNext, requestStart, restElapsed, restReadyToStart, restWarningTimes, saveMetrics, sessionRef, setCountdown, steps, toggleRestPause,
} from '../src/model.ts'
import type { AppData, Exercise, Session, Workout } from '../src/model.ts'
import { seed } from '../src/seed.ts'
import { trainingReport } from '../src/report.ts'

const startTime = new Date(2026, 11, 4, 17, 0).getTime()
const metrics = { load: 12.5, reps: 18, rir: null, note: 'Série registrada' }
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))

function oneExercise(data: AppData, exercise: Exercise): Workout {
  return { ...data.workouts[0], exercises: [exercise] }
}

function startNow(session: Session, now: number) {
  const index = session.phase === 'rest' ? nextSetIndex(session) : session.index
  steps(session.workout)[index].exercise.countdown = 0
  assert.equal(requestStart(session, now), true)
  assert.equal(beginExecution(session, now), true)
}

test('a ficha inicial preserva séries de trabalho, aquecimentos, descansos e RIR de cada treino', () => {
  const { workouts } = seed()
  const all = workouts.map(steps)
  assert.deepEqual(all.map(workout => workout.filter(step => step.set.kind === 'work').length), [10, 10, 9, 10])
  assert.deepEqual(all.map(workout => workout.filter(step => step.set.kind === 'warmup').length), [3, 3, 3, 2])
  const smith = workouts[2].exercises[0]
  assert.deepEqual(smith.sets.slice(0, 2).map(set => [set.reps.min, set.rest.min]), [[8, 45], [4, 90]])
  const supino = workouts[0].exercises[1]
  assert.equal(supino.cadence.first, 'excentrica')
  assert.equal(workouts[3].exercises[1].cadence.first, 'concentrica')
  assert.deepEqual(supino.sets.map(set => set.rir?.min ?? null), [null, 3, 2, 2, 2])
  assert.deepEqual(workouts[1].exercises[1].sets.at(-1)?.rest, { min: 60, target: 75, max: 90 })
})

test('mover um aquecimento preserva seus dados e os alvos fixos e em faixa', () => {
  const data = seed()
  const exercise = data.workouts[0].exercises[1]
  const expected = copy(exercise.sets[0])
  moveSet(exercise, 0, 1)
  assert.equal(exercise.sets[1].id, expected.id)
  moveSet(exercise, 1, -1)
  assert.deepEqual(exercise.sets[0], expected)
  assert.deepEqual(exercise.sets[0].reps, { min: 6, max: 6 })
  assert.deepEqual(exercise.sets[1].reps, { min: 8, max: 12 })
  assert.deepEqual(steps(oneExercise(data, exercise)).map(step => step.label),
    ['Aquecimento', 'Série 1 de 4', 'Série 2 de 4', 'Série 3 de 4', 'Série 4 de 4'])
})

test('contagem padrão começa em 10 s, pode mudar e precede execução e primeira fase', () => {
  const data = seed()
  const supino = data.workouts[0].exercises[1]
  const inclined = data.workouts[2].exercises[1]
  assert.equal(countdownFor(supino), 10)
  supino.countdown = 5
  assert.equal(countdownFor(inclined), 10)
  inclined.selectedEquipment = 'halteres'
  assert.equal(countdownFor(inclined), 10)
  let session = newSession(oneExercise(data, supino), startTime)
  assert.equal(requestStart(session, startTime), true)
  assert.equal(session.countdownEndsAt, startTime + 5000)
  assert.equal(session.executionStartedAt, null)
  assert.equal(beginExecution(session, startTime + 4999), false)
  assert.equal(finishSet(session, startTime + 4999), false)
  assert.equal(beginExecution(session, startTime + 5180), true)
  assert.equal(session.executionStartedAt, startTime + 5180)
  assert.equal(cadenceAt(supino.cadence, 0).phase, 'excentrica')
  assert.equal(cadenceAt({ ...supino.cadence, excentrica: 0.8 }, 800).phase, 'concentrica')

  data.active = session
  setCountdown(data, supino.key, 10)
  assert.equal(countdownFor(session.workout.exercises[0]), 10)
  const restored = parseBackup(JSON.stringify(data))
  session = newSession(oneExercise(restored, restored.workouts[0].exercises[1]), startTime)
  assert.equal(requestStart(session, startTime), true)
  assert.equal(session.countdownEndsAt, startTime + 10000)
  setCountdown(restored, supino.key, 0)
  session = newSession(oneExercise(restored, restored.workouts[0].exercises[1]), startTime)
  startNow(session, startTime)
  assert.equal(countdownFor(restored.workouts[0].exercises[0]), 10)
})

test('restaura descanso de 95 s, bloqueia término duplicado e separa descanso real do prescrito', () => {
  const data = seed()
  const exercise = data.workouts[1].exercises[1]
  exercise.sets.shift()
  const session = newSession(oneExercise(data, exercise), startTime)
  startNow(session, startTime)
  const ended = startTime + 19000
  assert.equal(finishSet(session, ended), true)
  assert.equal(finishSet(session, ended + 30), false)
  assert.equal(session.logs.length, 1)
  assert.equal(saveMetrics(session, session.logs[0].setId, metrics), true)
  data.active = session
  const restored = parseBackup(JSON.stringify(data)).active!
  assert.equal(readyForNext(restored, ended + 59000), false)
  assert.equal(readyForNext(restored, ended + 60000), true)
  assert.equal(readyForNext(restored, ended + 75000), true)
  assert.equal(readyForNext(restored, ended + 90000), true)
  assert.equal(restElapsed(restored, ended + 95000), 95000)
  assert.equal(restored.phase, 'rest')
  restored.workout.exercises[0].countdown = 10
  assert.equal(requestStart(restored, ended + 95000), true)
  assert.equal(beginExecution(restored, ended + 105180), true)
  assert.equal(restored.logs[0].restMs, 105180)
  assert.deepEqual(steps(restored.workout)[0].set.rest, { min: 60, target: 75, max: 90 })
})

test('calcula os avisos 10 s antes de cada tempo distinto de descanso', () => {
  assert.deepEqual(restWarningTimes({ min: 60, target: 75, max: 90 }), [50000, 65000, 80000])
  assert.deepEqual(restWarningTimes({ min: 90, target: 90, max: 120 }), [80000, 110000])
  assert.deepEqual(restWarningTimes({ min: 45, target: 45, max: 45 }), [35000])
  assert.deepEqual(restWarningTimes({ min: 0, target: 5, max: 10 }), [0])
})

test('preserva histórico depois de editar a ficha e compara somente o mesmo equipamento', () => {
  const data = seed()
  const exercise = data.workouts[2].exercises[1]
  const session = newSession(oneExercise(data, exercise), startTime)
  startNow(session, startTime)
  finishSet(session, startTime + 5000)
  saveMetrics(session, session.logs[0].setId, metrics)
  data.active = session
  assert.equal(closeSession(data, sessionRef(session), startTime + 5200), true)
  assert.equal(data.history[0].date, '2026-12-04')

  exercise.sets[0].reps = { min: 9, max: 9 }
  moveSet(exercise, 0, 1)
  assert.deepEqual(data.history[0].workout.exercises[0].sets[0].reps, { min: 6, max: 6 })
  assert.equal(previousResult(data.history, exercise, exercise.sets[1])?.metrics?.load, 12.5)
  exercise.selectedEquipment = 'halteres'
  assert.equal(previousResult(data.history, exercise, exercise.sets[1]), undefined)
  assert.deepEqual(parseBackup(JSON.stringify(data)), copy(data))
})

test('aceita backup de sessão parcial durante a série seguinte e rejeita dados inconsistentes', () => {
  const data = seed()
  const session = newSession(data.workouts[0], startTime)
  data.active = session
  startNow(session, startTime)
  finishSet(session, startTime + 3000)
  saveMetrics(session, session.logs[0].setId, metrics)
  startNow(session, startTime + 48500)
  assert.equal(closeSession(data, sessionRef(session), startTime + 51000), true)
  assert.deepEqual(parseBackup(JSON.stringify(data)), copy(data))

  const invalidCountdown = copy(data)
  Reflect.set(invalidCountdown.workouts[0].exercises[1], 'countdown', 7)
  assert.throws(() => parseBackup(JSON.stringify(invalidCountdown)), /backup válido/)
  const invalidHistory = copy(data)
  invalidHistory.history[0].logs[0].setId = 'inexistente'
  assert.throws(() => parseBackup(JSON.stringify(invalidHistory)), /backup válido/)
  assert.throws(() => parseBackup('{'), /JSON válido/)
})

test('pula um exercício, volta depois e preserva os registros na ordem em que foram realizados', () => {
  const data = seed()
  const session = newSession(data.workouts[2], startTime)
  data.active = session
  const [smith, supino, elevacao] = session.workout.exercises
  assert.ok(selectExercise(session, elevacao.id))
  assert.equal(steps(session.workout)[session.index].set.id, elevacao.sets[0].id)
  startNow(session, startTime)
  assert.equal(selectExercise(session, smith.id), false)
  finishSet(session, startTime + 10000)
  saveMetrics(session, elevacao.sets[0].id, metrics)
  assert.ok(selectExercise(session, supino.id))
  assert.equal(nextSetIndex(session), steps(session.workout).findIndex(step => step.set.id === supino.sets[0].id))
  const restored = parseBackup(JSON.stringify(data)).active!
  startNow(restored, startTime + 85000)
  finishSet(restored, startTime + 90000)
  saveMetrics(restored, supino.sets[0].id, metrics)
  data.active = restored
  assert.ok(closeSession(data, sessionRef(restored), startTime + 90001))
  assert.deepEqual(parseBackup(JSON.stringify(data)).history[0].logs.map(log => log.setId),
    [elevacao.sets[0].id, supino.sets[0].id])
})

test('conta a repetição no início da concêntrica em qualquer ordem de fases', () => {
  const cadence = seed().workouts[2].exercises[0].cadence
  assert.equal(cadenceAt(cadence, 0).reps, 0)
  assert.equal(cadenceAt(cadence, 2999).phase, 'excentrica')
  assert.equal(cadenceAt(cadence, 3000).phase, 'concentrica')
  assert.equal(cadenceAt(cadence, 3000).reps, 1)
  assert.equal(cadenceAt(cadence, 3999).reps, 1)
  assert.equal(cadenceAt(cadence, 4000).reps, 1)
  assert.equal(cadenceAt(cadence, 4000).phase, 'excentrica')
  const reversed = { ...cadence, first: 'concentrica' } as const
  assert.equal(cadenceAt(reversed, 0).reps, 1)
  assert.equal(cadenceAt(reversed, 1000).phase, 'excentrica')
  assert.equal(cadenceAt(reversed, 1000).reps, 1)
  assert.equal(cadenceAt(reversed, 4000).reps, 2)
})

test('compara placas por academia e máquina e exporta a primeira reavaliação até 17/12 inclusive', () => {
  const data = seed()
  function archive(day: number, gym: string, machine: string, load: number) {
    const time = new Date(2026, 11, day, 17).getTime()
    const workout = structuredClone(data.workouts[0])
    workout.exercises = workout.exercises.slice(0, 1)
    const exercise = workout.exercises[0]
    exercise.sets = exercise.sets.filter(set => set.kind === 'work')
    exercise.equipment[0].unit = 'placas'
    exercise.equipment[0].machine = machine
    const session = newSession(workout, time)
    session.gym = gym
    session.watchStarted = true
    data.active = session
    startNow(session, time)
    finishSet(session, time + 1000)
    saveMetrics(session, exercise.sets[0].id, { load, reps: 10, rir: { min: 1, max: 2 }, note: 'teste' })
    assert.ok(closeSession(data, sessionRef(session), time + 2000))
  }
  archive(16, 'Academia A', 'Máquina 1', 4)
  archive(17, 'Academia A', 'Máquina 1', 5)
  archive(17, 'Academia B', 'Máquina 1', 9)
  archive(18, 'Academia A', 'Máquina 2', 12)

  const restored = parseBackup(JSON.stringify(data))
  const exercise = restored.history[0].workout.exercises[0]
  assert.equal(previousResult(restored.history, exercise, exercise.sets[0], true, 'Academia A')?.metrics?.load, 5)
  const report = trainingReport(restored, '', '2026-12-17', false)
  assert.equal(report.treinos.length, 3)
  assert.equal(report.treinos[1].ciclo, 'Primeira reavaliação da ficha 1.0')
  assert.equal(report.treinos[1].series[0].unidade, 'placas')
  assert.deepEqual(report.treinos[1].series[0].rir, { min: 1, max: 2 })
  assert.equal(report.treinos[1].series[0].nota, undefined)
})

test('pausa o descanso, preserva a pausa no backup e inicia a próxima série sem preparar de novo', () => {
  const data = seed()
  const session = newSession(data.workouts[0], startTime)
  data.active = session
  startNow(session, startTime)
  const ended = startTime + 3000
  finishSet(session, ended)
  toggleRestPause(session, ended + 36000)
  const restored = parseBackup(JSON.stringify(data)).active!
  assert.equal(restElapsed(restored, ended + 100000), 36000)
  assert.equal(restReadyToStart(restored, ended + 100000), false)
  toggleRestPause(restored, ended + 100000)
  assert.equal(restReadyToStart(restored, ended + 108999), false)
  const nextStart = ended + 109000
  assert.equal(restReadyToStart(restored, nextStart), true)
  assert.equal(requestStart(restored, nextStart, false), true)
  assert.equal(beginExecution(restored, nextStart), true)
  assert.equal(restored.logs[0].restMs, 109000)
  assert.equal(restored.logs[0].preparationMs, 0)
})
