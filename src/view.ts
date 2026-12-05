import { countdownFor, countdownOptions, cadenceAt, equipmentFor, nextSetIndex, plannedLoad, previousResult, steps } from './model.ts'
import type { AppData, Exercise, Metrics, Range, Rest, Session, SetLog, Unit } from './model.ts'

export const weekdays = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado']
export const phases = { concentrica: 'Concêntrica', excentrica: 'Excêntrica' } as const
const dateFormat = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })
export const sessionDate = (session: Session) => dateFormat.format(new Date(`${session.date}T12:00:00`))
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 })

export function html(value: unknown) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]!)
}

export function seconds(milliseconds: number) {
  const total = Math.max(0, Math.floor(milliseconds / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const rangeText = ({ min, max }: Range) => min === max ? String(min) : `${min}–${max}`
const restText = ({ min, target, max }: Rest) =>
  min === max ? `${min} s` : `${min} / ${target} / ${max} s`
const unitLabels: Record<Unit, string> = { total: 'kg totais', halter: 'kg por halter', lado: 'kg por lado' }
export const unitText = (unit: Unit) => unitLabels[unit]
const loadText = (metrics: Metrics, unit: Unit) => `${decimal.format(metrics.load)} ${unitText(unit)} · ${metrics.reps} reps`
const plural = (number: number, singular: string, pluralForm: string) => `${number} ${number === 1 ? singular : pluralForm}`
export function workoutCount(session: Session) {
  return `${session.logs.length}/${steps(session.workout).length} séries`
}

export function training(data: AppData, now = new Date()) {
  const today = data.workouts.find(workout => workout.day === now.getDay())
  return `
    <header class="page-heading">
      <p class="eyebrow">${html(weekdays[now.getDay()])} <span>·</span> ${now.getDate()} de ${html(new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(now))}</p>
      <h1>Seu treino</h1>
    </header>
    ${data.active ? `<section class="panel current">
      <div><p class="eyebrow">Sessão em andamento</p><h2>${html(data.active.workout.name)}</h2><p>${workoutCount(data.active)}</p></div>
      <button class="primary" data-action="nav" data-view="session">Retomar treino <span aria-hidden="true">→</span></button>
    </section>` : ''}
    <div class="section-heading"><h2>Minha ficha</h2><button class="quiet" data-action="new-plan">+ Novo treino</button></div>
    <div class="workouts">
      ${data.workouts.map(workout => {
        const workCount = steps(workout).filter(step => step.set.kind === 'work').length
        const isToday = today?.id === workout.id
        return `<article class="panel workout ${isToday ? 'today' : ''}">
          <div class="workout-title"><h3>${html(workout.name)}</h3>${isToday ? '<span class="tag">Hoje</span>' : ''}</div>
          <p class="workout-meta">${plural(workout.exercises.length, 'exercício', 'exercícios')} <span>·</span> ${plural(workCount, 'série de trabalho', 'séries de trabalho')}</p>
          <ol class="exercise-list">${workout.exercises.map(exercise => `<li>${html(exercise.name)}</li>`).join('')}</ol>
          <div class="actions"><button class="${isToday && !data.active ? 'primary' : 'secondary'}" data-action="start-workout" data-id="${html(workout.id)}" ${data.active ? 'disabled' : ''}>Iniciar treino <span aria-hidden="true">→</span></button>
          <button class="quiet" data-action="edit-plan" data-id="${html(workout.id)}">Editar ficha</button></div>
        </article>`
      }).join('')}
    </div>`
}

function countdownChoices(exercise: Exercise) {
  return `<fieldset class="countdown-options">
    <legend>Contagem antes da série</legend>
    <div class="segments">${countdownOptions.map(value => `
      <button class="segment" data-action="countdown" data-key="${html(exercise.key)}" data-seconds="${value}"
        aria-pressed="${countdownFor(exercise) === value}">${value === 0 ? '0 s · sem espera' : `${value} s`}</button>
    `).join('')}</div>
  </fieldset>`
}

function previousText(data: AppData, step: ReturnType<typeof steps>[number], session: Session) {
  const { exercise, set } = step
  const previous = previousResult([session], exercise, set, false) ?? previousResult(data.history, exercise, set)
  return previous?.metrics ? loadText(previous.metrics, equipmentFor(exercise).unit) : 'Sem registro comparável'
}

function preparation(step: ReturnType<typeof steps>[number]) {
  const { exercise, set } = step
  const equipment = equipmentFor(exercise)
  return `<div class="details">
    <p><span>Equipamento</span> ${html(equipment.name)} · ${unitText(equipment.unit)}</p>
    <p><span>Descanso previsto</span> ${restText(set.rest)}</p>
    ${set.hint ? `<p>${html(set.hint)}</p>` : ''}
  </div>${countdownChoices(exercise)}
  ${exercise.cadence.enabled ? `<button class="quiet preview" data-action="preview" data-exercise="${html(exercise.id)}">Ouvir cadência</button>` : ''}`
}

function targets(set: ReturnType<typeof steps>[number]['set']) {
  return `<p class="set-targets">Reps alvo <strong>${rangeText(set.reps)}</strong> · RIR alvo <strong>${set.rir ? rangeText(set.rir) : 'Livre'}</strong></p>`
}

function plannedLoadText({ exercise, set }: ReturnType<typeof steps>[number]) {
  const equipment = equipmentFor(exercise)
  const load = plannedLoad(set, equipment.id)
  return load === undefined ? '' :
    `<p class="previous-load">Carga planejada · ${decimal.format(load)} ${unitText(equipment.unit)}</p>`
}

function logForm(session: Session, log: SetLog, exercise: Exercise, suggestedLoad?: number) {
  const { metrics } = log
  const load = metrics?.load ?? suggestedLoad
  const estimate = !metrics && exercise.cadence.enabled
    ? cadenceAt(exercise.cadence, log.endedAt - log.startedAt).reps : 0
  return `<form class="log-form" data-form="log" data-session="${html(session.id)}" data-set="${html(log.setId)}">
    <div class="fields">
      <label>Carga (${unitText(equipmentFor(exercise).unit)})<input name="load" inputmode="decimal" value="${load === undefined ? '' : String(load).replace('.', ',')}" required></label>
      <label>Reps feitas<input name="reps" type="number" inputmode="numeric" min="0" step="1" value="${metrics?.reps ?? ''}" required></label>
      <label>RIR realizado <small>opcional</small><input name="rir" type="number" inputmode="numeric" min="0" step="1" value="${metrics?.rir ?? ''}"></label>
      <label>Nota <small>opcional</small><input name="note" value="${html(metrics?.note ?? '')}" maxlength="200"></label>
    </div>
    ${estimate ? `<button class="quiet" type="button" data-action="use-estimate" data-reps="${estimate}">Usar estimativa de ${estimate} reps</button>` : ''}
    <button class="secondary" type="submit">${metrics ? 'Salvar correção' : 'Salvar registro'}</button>
  </form>`
}

function logSummary(session: Session, log: SetLog, step: ReturnType<typeof steps>[number]) {
  const { metrics } = log
  return `
    <details class="log-entry">
      <summary><span><strong>${html(step.exercise.name)}</strong><small>${step.label}</small></span>
      <span>${metrics ? loadText(metrics, equipmentFor(step.exercise).unit) : 'Registro pendente'}</span></summary>
      <div class="log-details">
        <p>Execução ${seconds(log.endedAt - log.startedAt)} · descanso previsto ${restText(step.set.rest)}
        ${log.restMs === null ? '' : ` · descanso real ${seconds(log.restMs)}`}
        ${metrics?.rir == null ? '' : ` · RIR ${metrics.rir}`}</p>
        ${metrics?.note ? `<p>${html(metrics.note)}</p>` : ''}
        ${logForm(session, log, step.exercise)}
      </div>
    </details>`
}

export function activeSession(data: AppData) {
  const session = data.active
  if (!session) return `<header class="page-heading"><h1>Sessão</h1></header>
    <section class="panel empty"><p>Nenhum treino em andamento.</p><button class="primary" data-action="nav" data-view="training">Escolher treino</button></section>`

  const all = steps(session.workout)
  const current = all[session.index]
  const next = all[nextSetIndex(session, all)]
  const last = session.logs.at(-1)
  const complete = session.logs.length === all.length
  const resting = session.phase === 'rest' && !!last
  const canBrowse = session.phase === 'ready' || resting
  const selected = session.workout.exercises.find(exercise => exercise.id === session.selectedExercise) ??
    (resting ? next?.exercise : current.exercise) ?? current.exercise
  const selectedLogs = session.logs.filter(log => selected.sets.some(set => set.id === log.setId))
  const navigation = canBrowse ? `<div class="exercise-navigation" role="group" aria-label="Exercícios do treino">
    ${session.workout.exercises.map(exercise => `<button class="segment" data-action="select-exercise"
    data-id="${html(exercise.id)}" aria-pressed="${exercise.id === selected.id}">${html(exercise.name)}</button>`).join('')}
  </div>` : ''

  let content: string
  if (resting) {
    const { min, target, max } = current.set.rest
    const milestones = min === max ? [['Previsto', target]] : [['Mínimo', min], ['Previsto', target], ['Máximo', max]]
    const suggested = previousResult([session], current.exercise, current.set, false) ??
      previousResult(data.history, current.exercise, current.set)
    content = `<section class="panel set-panel">
      <div class="timer rest-timer"><div><p class="eyebrow">Descanso</p><div class="clock" data-clock>0:00</div></div>
        <div><p data-rest-status></p><strong data-rest-countdown></strong></div></div>
      <div class="targets milestones" role="group" aria-label="Tempo de descanso">${milestones.map(([label, value]) =>
        `<button class="segment" data-action="rest-target" data-seconds="${value}" data-rest-mark="${value}"
          aria-pressed="${value === (session.restTarget ?? target)}"><span>${label}</span><strong>${value} s</strong></button>`).join('')}</div>
      <button class="secondary wide" data-action="resume-rest-audio" hidden>Ativar avisos sonoros</button>
      ${!last.metrics ? `<div class="record">
        <h3>Registrar série</h3><p>${html(current.exercise.name)} · ${current.label}</p>
        ${targets(current.set)}
        ${logForm(session, last, current.exercise,
          plannedLoad(current.set, equipmentFor(current.exercise).id) ?? suggested?.metrics?.load)}
      </div>` : ''}
      ${complete ? `<button class="primary wide" data-action="close-session" ${last.metrics ? '' : 'disabled'}>Concluir sessão</button>` : ''}
    </section>
    ${!complete && next ? `<section class="panel set-panel next">
      <p class="eyebrow">A seguir · ${next.label}</p><h2>${html(next.exercise.name)}</h2>
      ${targets(next.set)}
      ${plannedLoadText(next)}
      <p class="previous-load">Último registro · ${previousText(data, next, session)}</p>
      ${!selectedLogs.length ? preparation(next) : ''}
      <button class="primary wide" data-action="start-set" disabled>Iniciar próxima série</button>
    </section>` : ''}`
  } else {
    const state = session.phase
    content = `<section class="panel set-panel">
      <p class="eyebrow">${current.label}</p><h2>${html(current.exercise.name)}</h2>
      ${state === 'countdown' ? `<div class="timer"><div><p class="eyebrow" data-clock-label>Prepare-se</p><div class="clock" data-clock></div></div></div>
        <button class="secondary wide" data-action="resume-countdown" hidden>Retomar contagem</button>` : ''}
      ${state === 'running' ? `<div class="timer"><div><p class="eyebrow">Em execução</p><div class="clock" data-clock>0:00</div></div>
        ${current.exercise.cadence.enabled ? '<div class="cadence-phase"><strong data-phase></strong><progress data-phase-progress max="1" value="0"></progress><p data-estimated-reps></p></div>' : ''}</div>
        <button class="primary wide" data-action="finish-set">Terminei a série</button>
        ${current.exercise.cadence.enabled ? '<button class="quiet" data-action="resume-guide">Retomar guia sonoro</button>' : ''}` : ''}
      ${targets(current.set)}
      ${plannedLoadText(current)}
      <p class="previous-load">Último registro · ${previousText(data, current, session)}</p>
      ${state === 'ready' ? `${preparation(current)}<button class="primary wide" data-action="start-set">Iniciar série</button>` : ''}
    </section>`
  }

  const recorded = selectedLogs.filter(log => log.metrics)
  return `
    <header class="page-heading session-heading">
      <p class="eyebrow">Sessão em andamento</p><h1>${html(session.workout.name)}</h1>
      <div class="progress-row"><progress max="${all.length}" value="${session.logs.length}" aria-label="Séries concluídas"></progress><span>${workoutCount(session)}</span></div>
      ${navigation}
    </header>
    ${content}
    ${recorded.length && canBrowse ? `<details class="panel earlier"><summary>Registros de ${html(selected.name)}</summary>
      ${recorded.map(log => logSummary(session, log, all.find(step => step.set.id === log.setId)!)).join('')}</details>` : ''}
    ${resting && complete ? '' : `<button class="quiet end-session" data-action="close-session"
      ${session.logs.some(log => !log.metrics) ? 'disabled' : ''}>${session.logs.length ? 'Encerrar sessão parcial' : 'Sair da sessão'}</button>`}
  `
}

export function history(data: AppData) {
  const ordered = [...data.history].sort((left, right) => right.startedAt - left.startedAt)
  return `<header class="page-heading"><h1>Histórico</h1></header>
    ${ordered.length ? ordered.map(session => {
      const all = steps(session.workout)
      return `<details class="panel history-item">
        <summary>
          <span><strong>${html(session.workout.name)}</strong><small>${sessionDate(session)} · ${workoutCount(session)}</small></span>
          <span class="tag">${session.logs.length === all.length ? 'Completa' : 'Parcial'}</span>
        </summary>
        <button class="quiet danger" data-action="delete-session" data-id="${html(session.id)}">Apagar sessão</button>
        <div class="history-logs">${session.logs.map(log => logSummary(session, log, all.find(step => step.set.id === log.setId)!)).join('')}</div>
      </details>`
    }).join('') : '<section class="panel empty"><p>Suas sessões concluídas ou parciais aparecem aqui.</p></section>'}
    <section class="panel backup">
      <h2>Backup local</h2>
      <p>Guarde uma cópia da ficha, dos registros e da sessão em andamento.</p>
      <div class="actions">
        <button class="secondary" data-action="export">Exportar JSON</button>
        <button class="quiet" data-action="import">Importar JSON</button>
      </div>
    </section>`
}
