import './style.css'
import { Cues, defaultCueVolume } from './audio.ts'
import { parseBackup, validWorkout } from './backup.ts'
import { blankExercise, blankSet, blankWorkout, editor, readEditor, updateEditorUnit } from './editor.ts'
import {
  beginExecution, cadenceAt, closeSession, countdownOptions, finishSet, localDate, matches, moveSet,
  newSession, parseLoad, readyForNext, requestStart, restElapsed, restWarningTimes, saveMetrics, selectExercise, sessionRef,
  setCountdown, steps, validMetrics,
} from './model.ts'
import type { AppData, Cadence, Countdown, Metrics, Rest, Session, SessionRef, Workout } from './model.ts'
import { update } from './storage.ts'
import { activeSession, history, phases, seconds, sessionDate, training } from './view.ts'

type Screen = 'training' | 'session' | 'history' | 'editor'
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
let countdownArm: { ref: SessionRef; audible: boolean; lastSecond: number } | null = null
let signaling = false
let guide: { id: string; startedAt: number; phaseIndex: number } | null = null
let restWarnings: ReturnType<typeof prepareRestWarnings> | null = null
let preview: { cadence: Cadence; started: number; last: number } | null = null
let foreground = 0
let noticeTimer = 0
let busy = false
let cachedStep: ReturnType<typeof steps>[number] | undefined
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
    cachedStep = cachedSession ? steps(cachedSession.workout)[cachedSession.index] : undefined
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
  screen = to
  render()
  window.scrollTo(0, 0)
  main.focus({ preventScroll: true })
}

function render() {
  main.innerHTML = screen === 'training' ? training(data) : screen === 'session' ? activeSession(data) :
    screen === 'editor' && draft ? editor(draft, expanded) : history(data)
  for (const link of document.querySelectorAll<HTMLElement>('nav [data-view]')) {
    if (link.dataset.view === screen) link.setAttribute('aria-current', 'page')
    else link.removeAttribute('aria-current')
  }
  tick()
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
  const second = Math.ceil(left / 1000)
  if (second < 1 || second > 5 || second >= lastSecond) return lastSecond
  if (second * 1000 - left > 600) return second
  if (!cues.running) return lastSecond
  stopPreview()
  cues.countdown()
  return second
}

function tickRestWarnings(session: Session, rest: Rest, elapsed: number) {
  if (document.hidden) return false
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
    if (position.reps >= 2 || document.hidden || !cues.running) stopPreview()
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
      setText('[data-estimated-reps]', `${position.reps} reps no ritmo`)
      const progress = main.querySelector<HTMLProgressElement>('[data-phase-progress]')
      if (progress) progress.value = 1 - position.remaining / position.duration
      const resume = main.querySelector<HTMLButtonElement>('[data-action="resume-guide"]')
      if (resume) resume.textContent = guide ? 'Reiniciar guia sonoro' : 'Retomar guia sonoro'
    }
  }

  if (session.phase === 'rest') {
    const elapsed = restElapsed(session, now)
    const warningsPending = tickRestWarnings(session, step.set.rest, elapsed)
    if (screen !== 'session') return
    const audioButton = main.querySelector<HTMLButtonElement>('[data-action="resume-rest-audio"]')
    if (audioButton) audioButton.hidden = !warningsPending || !!cues.running
    const { min, target, max } = step.set.rest
    const selected = session.restTarget ?? target
    const remaining = Math.ceil((selected * 1000 - elapsed) / 1000)
    setText('[data-clock]', seconds(elapsed))
    setText('[data-rest-countdown]', remaining > 0 && remaining <= 5 ? `Faltam ${remaining} s` : '')
    setText('[data-rest-status]', elapsed >= max * 1000 ? (min === max ? 'Tempo previsto atingido' : 'Máximo atingido') :
      elapsed >= target * 1000 ? 'Padrão atingido' : elapsed >= min * 1000 ? 'Mínimo atingido' : 'Descansando')
    for (const mark of main.querySelectorAll<HTMLElement>('[data-rest-mark]')) {
      mark.classList.toggle('reached', elapsed >= Number(mark.dataset.restMark) * 1000)
      mark.setAttribute('aria-pressed', String(Number(mark.dataset.restMark) === selected))
    }
    const next = main.querySelector<HTMLButtonElement>('[data-action="start-set"]')
    if (next) next.disabled = !session.logs.at(-1)?.metrics || elapsed < min * 1000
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
  if (!session || (session.phase !== 'ready' && !readyForNext(session, Date.now()))) return
  const ref = sessionRef(session)
  const epoch = foreground
  stopPreview()
  if (session.phase === 'rest') cues.stop()
  const unlocking = cues.unlock()
  let requested = false
  await change(state => {
    if (matches(state.active, ref)) requested = requestStart(state.active, Date.now())
  })
  if (screen === 'session') go('session')
  if (requested && data.active) await armAfterUnlock(sessionRef(data.active), unlocking, epoch, true)
}

function openEditor(workout: Workout) {
  draft = structuredClone(workout)
  expanded = new Set([draft.exercises[0].id])
  go('editor')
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
      await change(state => {
        const plan = state.workouts.find(workout => workout.id === id)
        if (plan && !state.active) state.active = newSession(plan, Date.now())
      })
      go('session')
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
      void cues.unlock()
      await change(state => { if (matches(state.active, ref)) state.active.restTarget = value })
      tick()
      break
    }
    case 'use-estimate': {
      const input = button.form?.elements.namedItem('reps')
      if (input instanceof HTMLInputElement) input.value = button.dataset.reps ?? ''
      break
    }
    case 'resume-rest-audio':
      if (await cues.unlock()) tick()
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
      }
      go('session')
      break
    }
    case 'close-session': {
      if (!session) break
      const partial = session.logs.length < steps(session.workout).length
      const prompt = session.logs.length ? 'Encerrar e salvar as séries registradas como sessão parcial?' : 'Sair desta sessão sem séries registradas?'
      if (partial && !window.confirm(prompt)) break
      suspendSound()
      let closed = false
      await change(state => { closed = closeSession(state, sessionRef(session), Date.now()) })
      if (!closed) {
        render()
        message('Salve o registro pendente antes de concluir.')
        break
      }
      go(session.logs.length ? 'history' : 'training')
      if (session.logs.length) message(partial ? 'Sessão parcial salva.' : 'Sessão concluída e salva.')
      break
    }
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
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const download = document.createElement('a')
      download.href = url
      download.download = `progressao-de-carga-${localDate(new Date())}.json`
      document.body.append(download)
      download.click()
      download.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      break
    }
    case 'import':
      importInput.click()
      break
    default:
      if (screen === 'editor') editStructure(button)
  }
}

async function handleSubmit(form: HTMLFormElement) {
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
  } else if (form.dataset.form === 'log') {
    const fields = new FormData(form)
    const load = parseLoad(String(fields.get('load')))
    const reps = String(fields.get('reps')).trim()
    const rir = String(fields.get('rir')).trim()
    const metrics: Metrics = {
      load,
      reps: reps ? Number(reps) : NaN, rir: rir ? Number(rir) : null, note: String(fields.get('note')).trim(),
    }
    if (!validMetrics(metrics)) {
      message('Confira a carga, as repetições e o RIR informado.')
      return
    }
    let saved = false
    await change(state => {
      const id = form.dataset.session
      const session = state.active?.id === id ? state.active : state.history.find(item => item.id === id)
      if (session) saved = saveMetrics(session, form.dataset.set!, metrics)
    })
    const open = [...main.querySelectorAll('details')].map(details => details.open)
    render()
    main.querySelectorAll('details').forEach((details, index) => { if (open[index]) details.open = true })
    message(saved ? 'Registro salvo.' : 'A série já não está disponível.')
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
  void run(() => handleSubmit(form))
})
main.addEventListener('change', updateEditorUnit)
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
  else tick()
})
window.addEventListener('pagehide', suspendSound)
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
