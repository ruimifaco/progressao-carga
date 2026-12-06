import './style.css'
import { Cues, defaultCueVolume } from './audio.ts'
import { parseBackup, validDate, validOccurrence, validReview, validWorkout } from './backup.ts'
import { blankExercise, blankSet, blankWorkout, editor, readEditor, updateEditorUnit } from './editor.ts'
import {
  beginExecution, cadenceAt, closeSession, countdownFor, countdownOptions, equipmentFor, finishSet, gymChoices, localDate, matches, moveSet,
  newSession, nextSetIndex, parseLoad, requestStart, restElapsed, restReadyToStart, restWarningTimes, saveMetrics, selectExercise, sessionRef,
  setCountdown, steps, toggleRestPause, validMetrics,
} from './model.ts'
import type { AppData, Cadence, Countdown, Metrics, Rest, Session, SessionRef, Workout } from './model.ts'
import { trainingReport } from './report.ts'
import { update } from './storage.ts'
import { activeSession, history, loadText, phases, seconds, sessionDate, sessionReview, sessionSetup, training } from './view.ts'

type Screen = 'training' | 'session' | 'history' | 'editor' | 'setup' | 'review'
const main = document.querySelector<HTMLElement>('main')!
const notice = document.querySelector<HTMLElement>('#notice')!
const importInput = document.querySelector<HTMLInputElement>('#backup-file')!
const cues = new Cues()
const volumeInput = document.querySelector<HTMLInputElement>('#cue-volume')!
const volumeValue = document.querySelector<HTMLOutputElement>('#cue-volume-value')!
const volumeKey = 'progressao-de-carga:volume-dos-sinais'
let data: AppData
let screen: Screen
let draft: Workout | null = null
let expanded = new Set<string>()
let setupWorkout: Workout | undefined
let reviewId: string | undefined
let finishRequestedAt: number | undefined
let keepScreenAwake = false
let wakeLock: WakeLockSentinel | undefined
let wakeRequest = false
let countdownArm: { ref: SessionRef; audible: boolean; lastSecond: number } | null = null
let signaling = false
let guide: { id: string; startedAt: number; phaseIndex: number } | null = null
let restWarnings: ReturnType<typeof prepareRestWarnings> | null = null
let automaticRest: SessionRef | null = null
let preview: { cadence: Cadence; started: number; last: number } | null = null
let foreground = 0
let noticeTimer = 0
let busy = false
let cachedStep: ReturnType<typeof steps>[number] | undefined
let cachedNext: ReturnType<typeof steps>[number] | undefined
let cachedSession: AppData['active'] = null

function updateCueVolume() {
  const percent = volumeInput.valueAsNumber
  cues.setVolume(percent)
  volumeValue.value = `${percent}%`
}

volumeInput.value = String(defaultCueVolume)
try {
  const stored = localStorage.getItem(volumeKey)
  if (stored !== null && /^\d{1,3}$/.test(stored) && Number(stored) <= 100) volumeInput.value = stored
} catch {
  // The slider remains available if local preferences are unavailable.
}
updateCueVolume()
volumeInput.addEventListener('input', updateCueVolume)
volumeInput.addEventListener('change', () => {
  try {
    localStorage.setItem(volumeKey, volumeInput.value)
  } catch {
    // Keep the volume in memory for this visit.
  }
})

function currentStep() {
  if (data.active !== cachedSession) {
    cachedSession = data.active
    const all = cachedSession ? steps(cachedSession.workout) : []
    cachedStep = cachedSession ? all[cachedSession.index] : undefined
    cachedNext = cachedSession?.phase === 'rest' ? all[nextSetIndex(cachedSession, all)] : undefined
  }
  return cachedStep
}

function message(text: string) {
  notice.textContent = text
  notice.hidden = false
  window.clearTimeout(noticeTimer)
  noticeTimer = window.setTimeout(() => { notice.hidden = true }, 5500)
}

function report(error: unknown) {
  message(error instanceof Error ? error.message : 'Não foi possível concluir a ação.')
}

function go(to: Screen) {
  stopPreview()
  if (to !== 'session') automaticRest = null
  screen = to
  render()
  window.scrollTo(0, 0)
  main.focus({ preventScroll: true })
}

function render() {
  const reviewing = data.active?.id === reviewId ? data.active : data.history.find(item => item.id === reviewId)
  main.innerHTML = screen === 'training' ? training(data) : screen === 'session' ? activeSession(data) :
    screen === 'editor' && draft ? editor(draft, expanded) : screen === 'setup' && setupWorkout ? sessionSetup(data, setupWorkout) :
    screen === 'review' && reviewing ? sessionReview(reviewing) : history(data)
  for (const link of document.querySelectorAll<HTMLElement>('nav [data-view]')) {
    if (link.dataset.view === screen) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  tick()
  void syncWakeLock()
}

async function syncWakeLock() {
  const active = keepScreenAwake && data?.active && !document.hidden
  const button = main.querySelector<HTMLButtonElement>('[data-action="wake-lock"]')
  if (button) {
    button.hidden = !navigator.wakeLock
    button.setAttribute('aria-pressed', String(keepScreenAwake))
  }
  if (!active) {
    if (wakeLock && !wakeLock.released) await wakeLock.release().catch(() => {})
    return
  }
  if (!navigator.wakeLock || wakeRequest || wakeLock && !wakeLock.released) return
  wakeRequest = true
  try {
    wakeLock = await navigator.wakeLock.request('screen')
    if (!keepScreenAwake || !data.active || document.hidden) await wakeLock.release()
  } catch {
    // The operating system may deny the request, such as in low power mode.
  } finally {
    wakeRequest = false
  }
}

async function change(mutation: (data: AppData) => void | AppData) {
  data = await update(mutation)
}

function setText(selector: string, text: string) {
  const element = main.querySelector<HTMLElement>(selector)
  if (element && element.textContent !== text) element.textContent = text
}

function stopPreview() {
  if (!preview) return
  preview = null
  cues.stop()
  for (const button of main.querySelectorAll<HTMLButtonElement>('[data-action="preview"]')) {
    button.textContent = 'Ouvir cadência'
  }
}

function suspendSound() {
  foreground++
  countdownArm = null
  guide = null
  restWarnings = null
  automaticRest = null
  stopPreview()
  cues.stop()
}

function prepareRestWarnings(session: Session, rest: Rest, after: number) {
  const target = (session.restTarget ?? rest.target) * 1000
  return {
    ref: sessionRef(session),
    endedAt: session.logs.at(-1)!.endedAt,
    pending: restWarningTimes(rest).filter(time => time > after),
    target,
    lastSecond: after < 0 ? 6 : Math.ceil((target - after) / 1000),
  }
}

function tickCountdownSound(left: number, lastSecond: number) {
  const current = Math.ceil(left / 1000)
  const upcoming = Math.floor(left / 1000)
  const second = current >= lastSecond && left - upcoming * 1000 <= 200 ? upcoming : current
  if (second < 1 || second > 5 || second >= lastSecond) return lastSecond
  if (second * 1000 - left > 600) return second
  if (!cues.running) return lastSecond
  stopPreview()
  cues.countdown(Math.max(0, (left - second * 1000) / 1000))
  return second
}

function tickRestWarnings(session: Session, rest: Rest, elapsed: number) {
  if (document.hidden || session.restPausedAt !== undefined) return false
  if (!restWarnings || !matches(session, restWarnings.ref) || restWarnings.endedAt !== session.logs.at(-1)!.endedAt) {
    restWarnings = prepareRestWarnings(session, rest, elapsed)
  }
  const { pending } = restWarnings
  while (pending.length && pending[0] <= elapsed) {
    // Tolerate timer jitter and audio activation without catching up on missed warnings.
    if (elapsed - pending[0] <= 600) {
      if (!cues.running) break
      stopPreview()
      cues.restWarning()
    }
    pending.shift()
  }
  const target = (session.restTarget ?? rest.target) * 1000
  if (restWarnings.target !== target) {
    restWarnings.target = target
    restWarnings.lastSecond = 6
  }
  const left = target - elapsed
  restWarnings.lastSecond = tickCountdownSound(left, restWarnings.lastSecond)
  return pending.length > 0 || left > 0 && restWarnings.lastSecond > 1
}

async function signalStart(arm: NonNullable<typeof countdownArm>) {
  if (signaling || document.hidden || !matches(data.active, arm.ref)) return
  signaling = true
  const delay = arm.audible ? cues.start() : 0
  if (delay) setText('[data-clock-label]', 'Sinal de início')
  try {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (document.hidden || countdownArm !== arm) return
    if (arm.audible && !cues.running) {
      countdownArm = null
      return
    }

    let started = false
    await change(state => {
      if (countdownArm === arm && matches(state.active, arm.ref)) started = beginExecution(state.active, Date.now())
    })
    if (countdownArm === arm) countdownArm = null
    if (started && arm.audible && !document.hidden && cues.running && data.active?.executionStartedAt != null) {
      guide = { id: data.active.id, startedAt: data.active.executionStartedAt, phaseIndex: -1 }
    }
    render()
  } catch (error) {
    if (countdownArm === arm) countdownArm = null
    report(error)
  } finally {
    signaling = false
  }
}

function tick() {
  const session = data?.active
  const step = data && currentStep()
  const now = Date.now()
  if (preview) {
    const position = cadenceAt(preview.cadence, now - preview.started)
    if (position.cycles >= 2 || document.hidden || !cues.running) stopPreview()
    else if (position.index !== preview.last) {
      preview.last = position.index
      cues.phase(position.phase, position.duration, position.duration - position.remaining)
    }
  }
  if (!session || !step) return

  if (session.phase === 'countdown' && session.countdownEndsAt !== null) {
    const left = session.countdownEndsAt - now
    const arm = countdownArm
    const armed = !!arm && matches(session, arm.ref) && (!arm.audible || cues.running)
    if (!armed && !signaling) countdownArm = null
    if (armed && left <= 0 && !signaling && !document.hidden && left > -1000) {
      void signalStart(arm)
    } else if (armed && left <= -1000 && !signaling) {
      countdownArm = null
    } else if (armed && arm.audible && !document.hidden && !signaling) {
      arm.lastSecond = tickCountdownSound(left, arm.lastSecond)
    }
    if (screen !== 'session') return
    setText('[data-clock]', left > 0 ? String(Math.ceil(left / 1000)) : '0')
    setText('[data-clock-label]', signaling && armed ? 'Sinal de início' : 'Prepare-se')
    const button = main.querySelector<HTMLButtonElement>('[data-action="resume-countdown"]')
    if (button) {
      button.hidden = !!countdownArm || signaling
      button.textContent = left > 0 ? 'Retomar contagem' : 'Dar sinal e iniciar'
    }
  }

  if (session.phase === 'running' && session.executionStartedAt !== null) {
    const elapsed = Math.max(0, now - session.executionStartedAt)
    const { cadence } = step.exercise
    const position = cadence.enabled ? cadenceAt(cadence, elapsed) : null
    if (guide && (guide.id !== session.id || guide.startedAt !== session.executionStartedAt || !cues.running)) guide = null
    if (guide && position && !document.hidden) {
      if (position.index > guide.phaseIndex) {
        guide.phaseIndex = position.index
        cues.phase(position.phase, position.duration, position.duration - position.remaining)
      }
      if (position.remaining <= 300 && position.index === guide.phaseIndex) {
        const following = cadenceAt(cadence, elapsed + position.remaining)
        guide.phaseIndex = following.index
        cues.phase(following.phase, following.duration, 0, position.remaining / 1000)
      }
    }
    if (screen !== 'session') return
    setText('[data-clock]', seconds(elapsed))
    if (position) {
      setText('[data-phase]', phases[position.phase])
      setText('[data-estimated-reps]', String(position.reps))
      const ring = main.querySelector<HTMLElement>('[data-cadence-ring]')
      if (ring) {
        ring.style.setProperty('--phase-progress', String(1 - position.remaining / position.duration))
        ring.dataset.cadencePhase = position.phase
      }
      const resume = main.querySelector<HTMLButtonElement>('[data-action="resume-guide"]')
      if (resume) resume.textContent = guide ? 'Reiniciar guia sonoro' : 'Retomar guia sonoro'
    }
  }

  if (session.phase === 'rest') {
    if (signaling) return
    const elapsed = restElapsed(session, now)
    const warningsPending = tickRestWarnings(session, step.set.rest, elapsed)
    if (screen !== 'session') return
    const audioButton = main.querySelector<HTMLButtonElement>('[data-action="resume-rest-audio"]')
    if (audioButton) {
      audioButton.hidden = !warningsPending
      audioButton.textContent = cues.running ? 'Reiniciar som do descanso' : 'Ativar avisos sonoros'
    }
    const { min, target, max } = step.set.rest
    const selected = session.restTarget ?? target
    const left = selected * 1000 - elapsed
    const remaining = Math.ceil(left / 1000)
    const paused = session.restPausedAt !== undefined
    const prepare = cachedNext ? countdownFor(cachedNext.exercise) : 0
    const preparing = remaining > 0 && remaining <= prepare
    const canAuto = !document.hidden && !paused && !!cachedNext
    if (!canAuto) automaticRest = null
    if (canAuto && left > 0 && (!automaticRest || !matches(session, automaticRest))) {
      automaticRest = sessionRef(session)
    }
    const autoDue = canAuto && left <= 0 && left >= -1000 && automaticRest !== null && matches(session, automaticRest)
    if (autoDue && !busy) {
      void run(startRestSet)
      return
    }
    setText('[data-clock]', seconds(elapsed))
    setText('[data-rest-countdown]', preparing ? `${remaining} s` : remaining > 0 && remaining <= 5 ? `Faltam ${remaining} s` : '')
    setText('[data-rest-status]', paused ? 'Descanso pausado' : preparing ? 'Prepare-se' :
      elapsed >= max * 1000 ? (min === max ? 'Tempo previsto atingido' : 'Máximo atingido') :
      elapsed >= target * 1000 ? 'Padrão atingido' : elapsed >= min * 1000 ? 'Mínimo atingido' : 'Descansando')
    for (const mark of main.querySelectorAll<HTMLElement>('[data-rest-mark]')) {
      mark.classList.toggle('reached', elapsed >= Number(mark.dataset.restMark) * 1000)
      mark.setAttribute('aria-pressed', String(Number(mark.dataset.restMark) === selected))
    }
    const next = main.querySelector<HTMLButtonElement>('[data-action="start-set"]')
    if (next) next.hidden = paused || left > 0 || autoDue
    const pause = main.querySelector<HTMLButtonElement>('[data-action="pause-rest"]')
    if (pause) pause.textContent = paused ? 'Retomar descanso' : 'Pausar descanso'
  }
}

async function armAfterUnlock(ref: SessionRef, unlocking: Promise<boolean>, epoch: number, fresh = false) {
  const audible = await unlocking
  if (document.hidden || epoch !== foreground || !matches(data.active, ref)) return
  if (!audible) message('Áudio indisponível. Acompanhe o início pela tela.')
  const remaining = (ref.deadline ?? Date.now()) - Date.now()
  countdownArm = { ref, audible, lastSecond: fresh ? 6 : Math.ceil(remaining / 1000) }
  if (ref.deadline !== null && Date.now() >= ref.deadline) void signalStart(countdownArm)
  tick()
}

async function startSet() {
  const session = data.active
  if (session?.phase === 'rest') return startRestSet()
  if (session?.phase !== 'ready') return
  const ref = sessionRef(session)
  const epoch = foreground
  stopPreview()
  const unlocking = cues.unlock()
  let requested = false
  await change(state => {
    if (matches(state.active, ref)) requested = requestStart(state.active, Date.now())
  })
  if (screen === 'session') go('session')
  if (requested && data.active) await armAfterUnlock(sessionRef(data.active), unlocking, epoch, true)
}

async function startRestSet() {
  const session = data.active
  if (!session || document.hidden || screen !== 'session' || !restReadyToStart(session, Date.now())) return
  const ref = sessionRef(session)
  const epoch = foreground
  automaticRest = null
  signaling = true
  stopPreview()
  cues.stop()
  setText('[data-rest-status]', 'Sinal de início')
  setText('[data-rest-countdown]', '')
  try {
    const audible = await cues.unlock()
    if (document.hidden || epoch !== foreground) return
    const delay = audible ? cues.start() : 0
    if (delay) await new Promise(resolve => setTimeout(resolve, delay))
    if (document.hidden || epoch !== foreground) return
    let started = false
    await change(state => {
      const now = Date.now()
      if (!document.hidden && epoch === foreground && screen === 'session' &&
          matches(state.active, ref) && restReadyToStart(state.active, now) && requestStart(state.active, now, false)) {
        started = beginExecution(state.active, now)
      }
    })
    if (started && audible && !document.hidden && cues.running && data.active?.executionStartedAt != null) {
      guide = { id: data.active.id, startedAt: data.active.executionStartedAt, phaseIndex: -1 }
    }
    if (started) go('session')
  } finally {
    signaling = false
  }
}

function openEditor(workout: Workout) {
  draft = structuredClone(workout)
  expanded = new Set([draft.exercises[0].id])
  go('editor')
}

async function recoverAudio() {
  const session = data?.active
  if (document.hidden || !session || session.phase === 'ready') return
  const ref = sessionRef(session)
  const epoch = foreground
  if (session.phase === 'countdown') {
    if (!countdownArm && session.countdownEndsAt! > Date.now()) {
      const unlocking = cues.unlock().then(ok => ok && !document.hidden && epoch === foreground)
      if (await unlocking && epoch === foreground && matches(data.active, ref) && session.countdownEndsAt! > Date.now()) {
        await armAfterUnlock(ref, unlocking, epoch)
      }
    }
    return
  }
  if (!await cues.unlock() || document.hidden || epoch !== foreground || !matches(data.active, ref)) return
  if (session.phase === 'running' && !guide && session.executionStartedAt !== null) {
    guide = { id: session.id, startedAt: session.executionStartedAt, phaseIndex: -1 }
  }
  tick()
}

function editStructure(button: HTMLButtonElement) {
  if (!draft) return
  const form = main.querySelector<HTMLFormElement>('form[data-form="editor"]')!
  readEditor(form, draft)
  expanded = new Set([...form.querySelectorAll<HTMLElement>('[data-edit-exercise][open]')].map(element => element.dataset.editExercise!))
  const { action, exercise: id } = button.dataset
  const index = Number(button.dataset.index)
  const exercise = draft.exercises.find(item => item.id === id)
  if (action === 'add-exercise') {
    const newExercise = blankExercise()
    draft.exercises.push(newExercise)
    expanded.add(newExercise.id)
  } else if (exercise) {
    switch (action) {
      case 'add-set': exercise.sets.push(blankSet()); break
      case 'remove-set': if (exercise.sets.length > 1) exercise.sets.splice(index, 1); break
      case 'move-up': moveSet(exercise, index, -1); break
      case 'move-down': moveSet(exercise, index, 1); break
      case 'remove-exercise':
        if (draft.exercises.length > 1) draft.exercises = draft.exercises.filter(item => item !== exercise)
        break
      case 'add-equipment':
        exercise.equipment.push({ id: crypto.randomUUID(), name: '', unit: 'total' })
        break
      case 'remove-equipment':
        if (exercise.equipment.length > 1) {
          const [removed] = exercise.equipment.splice(index, 1)
          if (removed.id === exercise.selectedEquipment) exercise.selectedEquipment = exercise.equipment[0].id
        }
        break
    }
  }
  render()
}

async function handleClick(button: HTMLButtonElement) {
  const { action, view, id } = button.dataset
  const session = data.active

  switch (action) {
    case 'nav':
      go(view as Screen)
      break
    case 'new-plan':
      openEditor(blankWorkout())
      break
    case 'edit-plan': {
      const plan = data.workouts.find(workout => workout.id === id)
      if (plan) openEditor(plan)
      break
    }
    case 'start-workout':
      setupWorkout = data.workouts.find(workout => workout.id === id)
      if (setupWorkout && !session) go('setup')
      break
    case 'wake-lock':
      keepScreenAwake = !keepScreenAwake
      await syncWakeLock()
      break
    case 'countdown': {
      const { key } = button.dataset
      const value = Number(button.dataset.seconds) as Countdown
      if (!key || !countdownOptions.includes(value)) break
      await change(state => setCountdown(state, key, value))
      for (const option of main.querySelectorAll<HTMLButtonElement>('[data-action="countdown"]')) {
        if (option.dataset.key === key) option.setAttribute('aria-pressed', String(option.dataset.seconds === String(value)))
      }
      message('Preferência salva para este exercício.')
      break
    }
    case 'preview': {
      if (preview) {
        stopPreview()
        break
      }
      const exercise = session?.workout.exercises.find(item => item.id === button.dataset.exercise)
      const epoch = foreground
      if (!exercise) break
      if (!await cues.unlock()) {
        message('Não foi possível tocar a prévia.')
        break
      }
      if (epoch !== foreground || !button.isConnected || document.hidden) break
      preview = { cadence: exercise.cadence, started: Date.now(), last: -1 }
      button.textContent = 'Parar prévia'
      tick()
      break
    }
    case 'start-set':
      await startSet()
      break
    case 'resume-countdown':
      if (session?.phase === 'countdown') await armAfterUnlock(sessionRef(session), cues.unlock(), foreground)
      break
    case 'resume-guide': {
      if (session?.phase !== 'running' || session.executionStartedAt === null) break
      const epoch = foreground
      guide = null
      if (await cues.restart()) {
        if (epoch !== foreground || !matches(data.active, sessionRef(session))) break
        guide = { id: session.id, startedAt: session.executionStartedAt, phaseIndex: -1 }
        tick()
      } else {
        message('Áudio indisponível. O guia visual continua na tela.')
      }
      break
    }
    case 'select-exercise': {
      if (!session || !id) break
      const pending = main.querySelector<HTMLFormElement>('.record form')
      const fields = pending ? new FormData(pending) : null
      const ref = sessionRef(session)
      await change(state => { if (matches(state.active, ref)) selectExercise(state.active, id) })
      go('session')
      const restored = main.querySelector<HTMLFormElement>('.record form')
      if (fields && restored && restored.dataset.set === pending?.dataset.set) {
        for (const [name, value] of fields) {
          const input = restored.elements.namedItem(name)
          if (input instanceof HTMLInputElement) input.value = String(value)
        }
      }
      break
    }
    case 'rest-target': {
      if (session?.phase !== 'rest') break
      const ref = sessionRef(session)
      const value = Number(button.dataset.seconds)
      const rest = currentStep()?.set.rest
      if (!rest || ![rest.min, rest.target, rest.max].includes(value)) break
      if (value !== (session.restTarget ?? rest.target)) {
        stopPreview()
        cues.stop()
      }
      void cues.unlock()
      await change(state => { if (matches(state.active, ref)) state.active.restTarget = value })
      tick()
      break
    }
    case 'pause-rest': {
      if (session?.phase !== 'rest') break
      const ref = sessionRef(session)
      automaticRest = null
      restWarnings = null
      stopPreview()
      cues.stop()
      if (session.restPausedAt !== undefined) void cues.unlock()
      await change(state => { if (matches(state.active, ref)) toggleRestPause(state.active, Date.now()) })
      tick()
      break
    }
    case 'resume-rest-audio':
      restWarnings = null
      if (await cues.restart()) tick()
      else message('Não foi possível ativar os avisos sonoros.')
      break
    case 'finish-set': {
      if (session?.phase !== 'running') break
      const ref = sessionRef(session)
      const now = Date.now()
      const epoch = foreground
      guide = null
      cues.stop()
      void cues.unlock()
      let finished = false
      await change(state => { if (matches(state.active, ref)) finished = finishSet(state.active, now) })
      const step = currentStep()
      if (finished && data.active && step && epoch === foreground && !document.hidden) {
        restWarnings = prepareRestWarnings(data.active, step.set.rest, -1)
        automaticRest = sessionRef(data.active)
      }
      go('session')
      break
    }
    case 'close-session': {
      if (!session) break
      if (session.logs.length) {
        reviewId = session.id
        finishRequestedAt = Date.now()
        go('review')
        break
      }
      if (!window.confirm('Sair desta sessão sem séries registradas?')) break
      suspendSound()
      await change(state => { closeSession(state, sessionRef(session), Date.now()) })
      go('training')
      break
    }
    case 'edit-review':
      reviewId = id
      finishRequestedAt = undefined
      go('review')
      break
    case 'delete-occurrence':
      if (window.confirm('Excluir esta ocorrência do treino?')) {
        await change(state => { state.occurrences = state.occurrences?.filter(item => item.id !== id) })
        render()
      }
      break
    case 'delete-session': {
      const archived = data.history.find(item => item.id === id)
      if (!archived || !window.confirm(`Apagar a sessão de ${archived.workout.name} de ${sessionDate(archived)}? Os registros dessa sessão serão removidos.`)) break
      let deleted = false
      await change(state => {
        const index = state.history.findIndex(item => item.id === archived.id)
        if (index >= 0) {
          state.history.splice(index, 1)
          deleted = true
        }
      })
      render()
      main.focus({ preventScroll: true })
      message(deleted ? 'Sessão apagada do histórico.' : 'Essa sessão já foi apagada.')
      break
    }
    case 'export': {
      data = await update()
      downloadJson(data, `progressao-de-carga-${localDate(new Date())}.json`)
      break
    }
    case 'import':
      importInput.click()
      break
    default:
      if (screen === 'editor') editStructure(button)
  }
}

function downloadJson(value: unknown, filename: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const download = document.createElement('a')
  download.href = url
  download.download = filename
  document.body.append(download)
  download.click()
  download.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function fieldReader(form: HTMLFormElement) {
  const fields = new FormData(form)
  return (name: string) => String(fields.get(name) ?? '').trim()
}

function sessionForLog(state: AppData, form: HTMLFormElement) {
  return state.active?.id === form.dataset.session ? state.active :
    state.history.find(item => item.id === form.dataset.session)
}

function collapseCompletedRecord(form: HTMLFormElement) {
  const record = form.closest<HTMLDetailsElement>('[data-series-record][data-auto-collapse]')
  if (!record?.isConnected || form.contains(document.activeElement) || form.querySelector('[aria-invalid="true"]')) return
  const metrics = sessionForLog(data, form)?.logs.find(log => log.setId === form.dataset.set)?.metrics
  if (metrics?.load == null || metrics.reps == null) return
  record.removeAttribute('data-auto-collapse')
  record.open = false
}

async function saveLogField(input: HTMLInputElement) {
  const form = input.form
  if (form?.dataset.form !== 'log') return
  const name = input.name
  const entered = input.value.trim()
  let fields: Partial<Metrics>
  switch (name) {
    case 'load': fields = { load: entered ? parseLoad(entered) : null }; break
    case 'reps': fields = { reps: input.validity.badInput ? NaN : entered ? Number(entered) : null }; break
    case 'rir': {
      const range = /^(\d+)\s*[-–—]\s*(\d+)$/.exec(entered)
      fields = { rir: !entered ? null : range ? { min: Number(range[1]), max: Number(range[2]) } :
        /^\d+$/.test(entered) ? Number(entered) : NaN }
      break
    }
    default: return
  }

  const status = form.querySelector<HTMLElement>('[data-log-status]')
  const blank: Metrics = { load: null, reps: null, rir: null, note: '' }
  if (!validMetrics({ ...blank, ...fields })) {
    input.setAttribute('aria-invalid', 'true')
    if (status) status.textContent = 'Confira o valor informado'
    return
  }

  input.removeAttribute('aria-invalid')
  if (status) status.textContent = 'Salvando…'
  await change(state => {
    const session = sessionForLog(state, form)
    const log = session?.logs.find(item => item.setId === form.dataset.set)
    if (session && log) saveMetrics(session, log.setId, { ...(log.metrics ?? blank), ...fields })
  })
  const savedSession = sessionForLog(data, form)
  const saved = savedSession?.logs.find(item => item.setId === form.dataset.set)
  if (status && input.value.trim() === entered && !form.querySelector('[aria-invalid="true"]')) {
    status.textContent = saved ? 'Registro salvo' : 'Série não encontrada'
  }
  const summary = form.closest('details')?.querySelector<HTMLElement>('[data-log-summary]')
  const step = savedSession && steps(savedSession.workout).find(item => item.set.id === saved?.setId)
  if (summary && step && saved?.metrics) summary.textContent = loadText(saved.metrics, (saved.equipment ?? equipmentFor(step.exercise)).unit)
  const title = form.closest('details')?.querySelector<HTMLElement>('[data-record-title]')
  if (title) title.textContent = saved?.metrics?.load != null && saved.metrics.reps != null ? 'Editar série' : 'Registrar série'
  collapseCompletedRecord(form)
}

async function handleSubmit(form: HTMLFormElement, submitter?: HTMLElement | null) {
  if (form.dataset.form === 'editor' && draft) {
    readEditor(form, draft)
    if (!validWorkout(draft)) {
      message('Confira as cargas, os nomes, os limites de reps e RIR e a ordem dos tempos de descanso.')
      return
    }
    const plan = draft
    await change(state => {
      const index = state.workouts.findIndex(workout => workout.id === plan.id)
      const original = state.workouts[index]
      if (index < 0) state.workouts.push(plan)
      else state.workouts[index] = plan
      for (const exercise of plan.exercises) {
        const prior = original?.exercises.find(item => item.id === exercise.id)
        if (prior?.countdown === exercise.countdown) continue
        if (exercise.countdown !== undefined) setCountdown(state, exercise.key, exercise.countdown)
        else {
          for (const workout of state.active ? [...state.workouts, state.active.workout] : state.workouts) {
            for (const item of workout.exercises) if (item.key === exercise.key) delete item.countdown
          }
        }
      }
    })
    draft = null
    go('training')
    message('Ficha salva.')
  } else if (form.dataset.form === 'setup') {
    const value = fieldReader(form)
    const gym = value('gym')
    const watch = value('watch')
    if (!gymChoices.some(choice => choice === gym) || watch !== 'sim' && watch !== 'nao') return
    await change(state => {
      const plan = state.workouts.find(item => item.id === form.dataset.workout)
      if (!plan || state.active) return
      const session = newSession(plan, Date.now())
      session.watchStarted = watch === 'sim'
      if (gym) {
        session.gym = gym
        const known = new Map<string, ReturnType<typeof equipmentFor>>()
        for (const prior of [...state.history].sort((a,b) => a.startedAt - b.startedAt)) {
          if (prior.gym?.toLowerCase() !== gym.toLowerCase()) continue
          const priorSteps = new Map(steps(prior.workout).map(step => [step.set.id, step]))
          for (const log of prior.logs) {
            const step = priorSteps.get(log.setId)!
            known.set(step.exercise.key, log.equipment ?? equipmentFor(step.exercise))
          }
        }
        for (const exercise of session.workout.exercises) {
          const recorded = known.get(exercise.key)
          const option = exercise.equipment.find(item => item.id === recorded?.id && item.unit === recorded?.unit)
          if (!recorded || !option) continue
          exercise.selectedEquipment = option.id
          option.machine = recorded.machine
          option.setup = recorded.setup
        }
      }
      state.active = session
    })
    go('session')
  } else if (form.dataset.form === 'machine') {
    const value = fieldReader(form)
    await change(state => {
      const session = state.active
      if (!session || (session.phase !== 'ready' && session.phase !== 'rest')) return
      const exercise = session.workout.exercises.find(item => item.id === form.dataset.exercise)
      const option = exercise?.equipment.find(item => item.id === value('equipment'))
      if (!exercise || !option) return
      exercise.selectedEquipment = option.id
      option.machine = value('machine') || undefined
      option.setup = value('setup') || undefined
    })
    render()
    message('Aparelho atualizado para as próximas séries.')
  } else if (form.dataset.form === 'review') {
    const value = fieldReader(form)
    const answer = value('discomfort')
    if (answer !== 'sim' && answer !== 'nao' || !value('boredom')) return
    const discomfort = answer === 'sim'
    const boredom = Number(value('boredom'))
    const review = {
      discomfort, affectedSet: discomfort ? value('affectedSet') || undefined : undefined,
      detail: discomfort ? value('detail') : '', nextDay: discomfort ? value('nextDay') : '',
      boredom, boredomNote: boredom ? value('boredomNote') : '',
    }
    if (!validReview(review)) return
    const kind = value('occurrence')
    if (kind && !value('reason')) {
      message('Informe o motivo da ocorrência.')
      return
    }
    let saved = false
    await change(state => {
      const active = state.active?.id === form.dataset.session ? state.active : null
      const session = active ?? state.history.find(item => item.id === form.dataset.session)
      if (!session || review.affectedSet && !session.logs.some(log => log.setId === review.affectedSet)) return
      if (active && kind) {
        const occurrence = { id: crypto.randomUUID(), date: active.date, kind, workout: active.workout.name,
          reason: value('reason'), preference: value('preference') }
        if (!validOccurrence(occurrence)) return
        (state.occurrences ??= []).push(occurrence)
      }
      session.review = review
      saved = !active || closeSession(state, sessionRef(active), finishRequestedAt ?? Date.now())
    })
    if (!saved) return
    if (!data.active) suspendSound()
    go('history')
    message('Avaliação salva.')
  } else if (form.dataset.form === 'occurrence') {
    const value = fieldReader(form)
    const occurrence = { id: form.dataset.id || crypto.randomUUID(), date: value('date'), kind: value('kind'),
      workout: value('workout'), reason: value('reason'), preference: value('preference') }
    if (!validOccurrence(occurrence)) {
      message('Confira a data e o motivo da ocorrência.')
      return
    }
    await change(state => {
      const list = state.occurrences ??= []
      const index = list.findIndex(item => item.id === occurrence.id)
      if (index < 0) list.push(occurrence)
      else list[index] = occurrence
    })
    render()
    message('Ocorrência salva.')
  } else if (form.dataset.form === 'analysis') {
    const value = fieldReader(form)
    const from = value('from')
    const through = value('through')
    if (from && !validDate(from) || through && !validDate(through) || from && through && from > through) {
      message('Confira o período da análise.')
      return
    }
    const report = trainingReport(await update(), from, through, value('notes') !== '')
    if (submitter instanceof HTMLButtonElement && submitter.value === 'preview') {
      const preview = form.querySelector<HTMLElement>('[data-analysis-preview]')!
      preview.hidden = false
      preview.querySelector('textarea')!.value = JSON.stringify(report, null, 2)
      preview.querySelector('textarea')!.focus()
    } else downloadJson(report, 'analise-de-treino.json')
  }
}

async function run(action: () => Promise<void>) {
  if (!data || busy) return
  busy = true
  try {
    await action()
  } catch (error) {
    report(error)
  } finally {
    busy = false
  }
}

document.addEventListener('click', event => {
  if (!(event.target instanceof Element)) return
  const button = event.target.closest<HTMLButtonElement>('button[data-action]')
  if (button) void run(() => handleClick(button))
})
main.addEventListener('submit', event => {
  const form = event.target
  if (!(form instanceof HTMLFormElement)) return
  event.preventDefault()
  void run(() => handleSubmit(form, event.submitter))
})
main.addEventListener('input', event => {
  const input = event.target
  if (input instanceof HTMLInputElement && input.form?.dataset.form === 'log') {
    void saveLogField(input).catch(report)
  }
  if (input instanceof HTMLInputElement && input.name === 'boredom' && input.form?.dataset.form === 'review') {
    input.form.querySelector<HTMLOutputElement>('[data-boredom-value]')!.value = `${input.value}/4`
    input.form.querySelector<HTMLElement>('[data-boredom-field]')!.hidden = input.value === '0'
  }
})
main.addEventListener('focusout', event => {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input.form?.dataset.form !== 'log') return
  const form = input.form
  window.setTimeout(() => collapseCompletedRecord(form), 0)
})
main.addEventListener('change', event => {
  updateEditorUnit(event)
  const input = event.target
  if (input instanceof HTMLInputElement && input.name === 'discomfort' && input.form?.dataset.form === 'review') {
    input.form.querySelector<HTMLElement>('[data-discomfort-fields]')!.hidden = fieldReader(input.form)('discomfort') !== 'sim'
  }
  const select = event.target
  if (!(select instanceof HTMLSelectElement)) return
  const form = select.form
  if (form?.dataset.form === 'review') {
    const occurrence = form.querySelector<HTMLElement>('[data-occurrence-fields]')
    if (occurrence) occurrence.hidden = !fieldReader(form)('occurrence')
  } else if (form?.dataset.form === 'machine') {
    const current = data.active?.workout.exercises.find(exercise => exercise.id === form.dataset.exercise)
    const option = current?.equipment.find(item => item.id === select.value)
    form.querySelector<HTMLInputElement>('[name="machine"]')!.value = option?.machine ?? ''
    form.querySelector<HTMLInputElement>('[name="setup"]')!.value = option?.setup ?? ''
  }
})
main.addEventListener('invalid', event => {
  if (event.target instanceof Element) {
    const group = event.target.closest('details')
    if (group) group.open = true
  }
}, true)
importInput.addEventListener('change', () => {
  const file = importInput.files?.[0]
  importInput.value = ''
  if (!file) return
  void run(async () => {
    const backup = parseBackup(await file.text())
    if (!window.confirm('Substituir a ficha, o histórico e a sessão em andamento pelos dados deste backup?')) return
    suspendSound()
    await change(() => backup)
    go('history')
    message('Backup importado.')
  })
})
document.addEventListener('visibilitychange', () => {
  if (document.hidden) suspendSound()
  else {
    tick()
    void recoverAudio().catch(report)
    void syncWakeLock()
  }
})
window.addEventListener('pagehide', suspendSound)
window.addEventListener('pageshow', event => {
  if (event.persisted) void recoverAudio().catch(report)
})
setInterval(tick, 40)

try {
  data = await update()
  screen = data.active ? 'session' : 'training'
  render()
} catch (error) {
  main.textContent = 'Não foi possível abrir o armazenamento local. Recarregue para tentar novamente.'
  report(error)
}

const offline = document.querySelector<HTMLElement>('#offline')!
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const showCacheReady = () => {
    if (navigator.serviceWorker.controller) offline.textContent = 'Disponível offline'
  }
  navigator.serviceWorker.addEventListener('controllerchange', showCacheReady)
  showCacheReady()
  try {
    const registration = await navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    const observeInstall = () => {
      const installing = registration.installing
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'redundant' && !navigator.serviceWorker.controller) {
          offline.textContent = 'Cache offline indisponível'
        }
      })
    }
    registration.addEventListener('updatefound', observeInstall)
    observeInstall()
    showCacheReady()
  } catch {
    if (!navigator.serviceWorker.controller) offline.textContent = 'Cache offline indisponível'
  }
} else {
  offline.textContent = import.meta.env.DEV ? 'Modo desenvolvimento' : 'Cache offline indisponível'
}
