import { countdownFor, countdownOptions, cadenceAt, equipmentFor, firstReview, gymChoices, localDate, nextSetIndex, occurrenceKinds, plannedLoad, previousResult, steps } from './model.ts'
import type { AppData, Equipment, Exercise, Metrics, Occurrence, Range, Rest, Session, SetLog, Unit, Workout } from './model.ts'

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
const unitLabels: Record<Unit, string> = { total: 'kg totais', halter: 'kg por halter', lado: 'kg por lado', placas: 'placas' }
export const unitText = (unit: Unit) => unitLabels[unit]
export const loadText = (metrics: Metrics, unit: Unit) =>
  `${metrics.load === null ? 'Carga pendente' : `${decimal.format(metrics.load)} ${unitText(unit)}`} · ${metrics.reps === null ? 'reps pendentes' : `${metrics.reps} reps`}`
const rirText = (rir: NonNullable<Metrics['rir']>) => typeof rir === 'number' ? String(rir) : rangeText(rir)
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
  const previous = previousResult([session], exercise, set, false, session.gym) ?? previousResult(data.history, exercise, set, true, session.gym)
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
  const equipment = log.equipment ?? equipmentFor(exercise)
  const { metrics } = log
  const estimate = exercise.cadence.enabled ? cadenceAt(exercise.cadence, log.endedAt - log.startedAt).reps : null
  return `<form class="log-form" data-form="log" data-session="${html(session.id)}" data-set="${html(log.setId)}">
    <div class="fields">
      <label>Carga (${unitText(equipment.unit)})<input name="load" inputmode="decimal" placeholder="${suggestedLoad === undefined ? '' : `Sugestão: ${decimal.format(suggestedLoad)}`}" value="${metrics?.load == null ? '' : String(metrics.load).replace('.', ',')}"></label>
      <label>Reps feitas<input name="reps" type="number" inputmode="numeric" min="0" step="1" placeholder="${estimate === null ? '' : `Estimativa: ${estimate}`}" value="${metrics?.reps ?? ''}"></label>
      <label>RIR realizado <small>opcional</small><input name="rir" placeholder="Ex.: 2 ou 1–2" value="${metrics?.rir == null ? '' : rirText(metrics.rir)}"></label>
    </div>
    <p class="field-help" data-log-status>${metrics?.load != null && metrics.reps != null ? 'Registro salvo' : 'Salvamento automático'}</p>
  </form>`
}

function logSummary(session: Session, log: SetLog, step: ReturnType<typeof steps>[number]) {
  const { metrics } = log
  const equipment = log.equipment ?? equipmentFor(step.exercise)
  return `
    <details class="log-entry">
      <summary><span><strong>${html(step.exercise.name)}</strong><small>${step.label}</small></span>
      <span data-log-summary>${metrics ? loadText(metrics, equipment.unit) : 'Registro pendente'}</span></summary>
      <div class="log-details">
        <p>${html(equipment.machine ?? equipment.name)}${equipment.setup ? ` · ${html(equipment.setup)}` : ''}</p>
        <p>Execução ${seconds(log.endedAt - log.startedAt)} · descanso previsto ${restText(step.set.rest)}
        ${log.restMs === null ? '' : ` · descanso real ${seconds(log.restMs)}`}
        ${metrics?.rir == null ? '' : ` · RIR ${rirText(metrics.rir)}`}</p>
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
  const needsRecording = resting && (last.metrics?.load == null || last.metrics.reps == null)
  const canBrowse = session.phase === 'ready' || resting
  const selected = session.workout.exercises.find(exercise => exercise.id === session.selectedExercise) ??
    (resting ? next?.exercise : current.exercise) ?? current.exercise
  const showRecord = resting && (needsRecording || selected.id === current.exercise.id)
  const selectedLogs = session.logs.filter(log => selected.sets.some(set => set.id === log.setId))
  const navigation = canBrowse ? `<div class="exercise-navigation" role="group" aria-label="Exercícios do treino">
    ${session.workout.exercises.map(exercise => `<button class="segment" data-action="select-exercise"
    data-id="${html(exercise.id)}" aria-pressed="${exercise.id === selected.id}">${html(exercise.name)}</button>`).join('')}
  </div>` : ''

  let content: string
  if (resting) {
    const { min, target, max } = current.set.rest
    const milestones = min === max ? [['Previsto', target]] : [['Mínimo', min], ['Previsto', target], ['Máximo', max]]
    const actual = last.equipment
    const recordedExercise = actual ? { ...current.exercise, equipment: [actual], selectedEquipment: actual.id } : current.exercise
    const suggested = previousResult([session], recordedExercise, current.set, false, session.gym) ??
      previousResult(data.history, recordedExercise, current.set, true, session.gym)
    content = `<section class="panel set-panel">
      <div class="timer rest-timer"><div><p class="eyebrow">Descanso</p><div class="clock" data-clock>0:00</div></div>
        <div><p data-rest-status></p><strong data-rest-countdown></strong></div></div>
      <div class="targets milestones" role="group" aria-label="Tempo de descanso">${milestones.map(([label, value]) =>
        `<button class="segment" data-action="rest-target" data-seconds="${value}" data-rest-mark="${value}"
          aria-pressed="${value === (session.restTarget ?? target)}"><span>${label}</span><strong>${value} s</strong></button>`).join('')}</div>
      <button class="secondary wide" data-action="resume-rest-audio" hidden>Ativar avisos sonoros</button>
      ${next ? `<button class="secondary wide" data-action="pause-rest">${session.restPausedAt === undefined ? 'Pausar descanso' : 'Retomar descanso'}</button>` : ''}
      ${showRecord ? `<details class="record" data-series-record ${needsRecording ? 'open data-auto-collapse' : ''}>
        <summary><h3 data-record-title>${needsRecording ? 'Registrar série' : 'Editar série'}</h3>
          <small data-log-summary>${last.metrics ? loadText(last.metrics, equipmentFor(recordedExercise).unit) : ''}</small></summary>
        <p>${html(current.exercise.name)} · ${current.label}</p>
        ${targets(current.set)}
        ${logForm(session, last, current.exercise,
          plannedLoad(current.set, (last.equipment ?? equipmentFor(current.exercise)).id) ?? suggested?.metrics?.load ?? undefined)}
      </details>` : ''}
      ${complete ? `<button class="primary wide" data-action="close-session">Concluir sessão</button>` : ''}
    </section>
    ${!complete && next ? `<section class="panel set-panel next">
      <p class="eyebrow">A seguir · ${next.label}</p><h2>${html(next.exercise.name)}</h2>
      ${targets(next.set)}
      ${plannedLoadText(next)}
      <p class="previous-load">Último registro · ${previousText(data, next, session)}</p>
      ${machineForm(next.exercise)}
      ${!selectedLogs.length ? preparation(next) : ''}
      <button class="primary wide" data-action="start-set" hidden>Iniciar próxima série</button>
    </section>` : ''}`
  } else {
    const state = session.phase
    content = `<section class="panel set-panel">
      <p class="eyebrow">${current.label}</p><h2>${html(current.exercise.name)}</h2>
      ${state === 'countdown' ? `<div class="timer"><div><p class="eyebrow" data-clock-label>Prepare-se</p><div class="clock" data-clock></div></div></div>
        <button class="secondary wide" data-action="resume-countdown" hidden>Retomar contagem</button>` : ''}
      ${state === 'running' ? `<div class="series-display">
        <div class="cadence-ring" data-cadence-ring aria-label="Repetições estimadas pela cadência"><strong data-estimated-reps>${current.exercise.cadence.enabled ? Number(current.exercise.cadence.first === 'concentrica') : '–'}</strong></div>
        <div class="series-metrics">
          <div><strong>${rangeText(current.set.reps)}</strong><span>Reps alvo</span></div>
          <div><strong>${current.set.rir ? rangeText(current.set.rir) : 'Livre'}</strong><span>RIR alvo</span></div>
        </div></div>
        <div class="series-caption"><span class="eyebrow">Em execução</span><span data-clock>0:00</span>
          ${current.exercise.cadence.enabled ? '<span data-phase></span>' : ''}</div>
        <button class="primary wide" data-action="finish-set">Terminei a série</button>
        ${current.exercise.cadence.enabled ? '<button class="quiet" data-action="resume-guide">Retomar guia sonoro</button>' : ''}` : targets(current.set)}
      ${plannedLoadText(current)}
      <p class="previous-load">Último registro · ${previousText(data, current, session)}</p>
      ${state === 'ready' ? `${machineForm(current.exercise)}${preparation(current)}<button class="primary wide" data-action="start-set">Iniciar série</button>` : ''}
    </section>`
  }

  const recorded = selectedLogs.filter(log => !showRecord || log.setId !== last.setId)
  return `
    <header class="page-heading session-heading">
      <p class="eyebrow">Sessão em andamento</p><h1>${html(session.workout.name)}</h1>
      <div class="progress-row"><progress max="${all.length}" value="${session.logs.length}" aria-label="Séries concluídas"></progress><span>${workoutCount(session)}</span></div>
      ${session.gym ? `<p class="field-help">${html(session.gym)}</p>` : ''}
      ${navigation}
      <button class="quiet" data-action="wake-lock" aria-pressed="false" hidden>Manter tela ligada</button>
    </header>
    ${content}
    ${recorded.length && canBrowse ? `<details class="panel earlier"><summary>Registros de ${html(selected.name)}</summary>
      ${recorded.map(log => logSummary(session, log, all.find(step => step.set.id === log.setId)!)).join('')}</details>` : ''}
    ${resting && complete ? '' : `<button class="quiet end-session" data-action="close-session"
>${session.logs.length ? 'Encerrar sessão parcial' : 'Sair da sessão'}</button>`}
  `
}

function machineForm(exercise: Exercise) {
  const equipment = equipmentFor(exercise)
  return `<details class="session-context"><summary>Aparelho · ${html(equipment.machine ?? equipment.name)}</summary>
    <form class="compact-form" data-form="machine" data-exercise="${html(exercise.id)}">
      <label>Equipamento<select name="equipment">${exercise.equipment.map(option =>
        `<option value="${html(option.id)}" ${option.id === equipment.id ? 'selected' : ''}>${html(option.name)} · ${unitText(option.unit)}</option>`).join('')}</select></label>
      <label>Identificação do aparelho<input name="machine" placeholder="Ex.: Flexora do fundo" value="${html(equipment.machine ?? '')}" maxlength="100"></label>
      <label>Regulagem do banco<input name="setup" value="${html(equipment.setup ?? '')}" maxlength="100"></label>
      <button type="submit" class="secondary">Aplicar aparelho</button>
    </form></details>`
}

function yesNo(name: 'watch' | 'discomfort', question: string, yes = false) {
  return `<fieldset class="yes-no-question">
    <legend>${question}</legend>
    <div class="yes-no-options">
      <label><input type="radio" name="${name}" value="nao" ${yes ? '' : 'checked'}><span class="segment">Não</span></label>
      <label><input type="radio" name="${name}" value="sim" ${yes ? 'checked' : ''}><span class="segment">Sim</span></label>
    </div>
  </fieldset>`
}

export function sessionSetup(data: AppData, workout: Workout) {
  const lastGym = data.history.at(-1)?.gym
  return `<header class="page-heading"><h1>Iniciar ${html(workout.name)}</h1></header>
    <form class="panel compact-form" data-form="setup" data-workout="${html(workout.id)}">
      <label>Academia<select name="gym" required>
        <option value="">Selecione</option>${gymChoices.map(gym =>
          `<option value="${gym}" ${lastGym === gym ? 'selected' : ''}>${gym}</option>`).join('')}
      </select></label>
      ${yesNo('watch', 'Você iniciou o treino no Apple Watch?')}
      <button class="primary" type="submit">Começar sessão</button>
      <button class="quiet" type="button" data-action="nav" data-view="training">Voltar aos treinos</button>
    </form>`
}

export function sessionReview(session: Session) {
  const review = session.review
  const all = steps(session.workout)
  const partial = session.logs.length < all.length
  const archived = session.endedAt !== null
  const option = (value: string | number, caption: string, selected: boolean) =>
    `<option value="${html(value)}" ${selected ? 'selected' : ''}>${html(caption)}</option>`
  return `<header class="page-heading"><h1>${archived ? 'Editar avaliação' : 'Fechar treino'}</h1></header>
    <form class="panel compact-form" data-form="review" data-session="${html(session.id)}">
      ${yesNo('discomfort', 'Sentiu dor, desconforto ou algo limitou alguma série?', review?.discomfort)}
      <div class="compact-form" data-discomfort-fields ${review?.discomfort ? '' : 'hidden'}>
        <label>Exercício e série<select name="affectedSet"><option value="">Não especificado</option>
          ${session.logs.map(log => {
            const step = all.find(item => item.set.id === log.setId)!
            return option(log.setId, `${step.exercise.name} · ${step.label}`, log.setId === review?.affectedSet)
          }).join('')}
        </select></label>
        <label>O que aconteceu<textarea name="detail" maxlength="200">${html(review?.detail ?? '')}</textarea></label>
        <label>Como ficou no dia seguinte<textarea name="nextDay" maxlength="200">${html(review?.nextDay ?? '')}</textarea></label>
      </div>
      <div class="boredom-control">
        <label for="boredom">Quão chato foi o treino?</label>
        <output for="boredom" data-boredom-value>${review?.boredom ?? 0}/4</output>
        <input type="range" id="boredom" name="boredom" min="0" max="4" step="1" value="${review?.boredom ?? 0}">
        <div class="boredom-scale"><span>0 · Nada chato</span><span>4 · Muito chato</span></div>
      </div>
      <label data-boredom-field ${review?.boredom ? '' : 'hidden'}>O que deixou o treino chato? <small>opcional</small>
        <textarea name="boredomNote" maxlength="200">${html(review?.boredomNote ?? '')}</textarea></label>
      ${!archived ? `<label>Status da ocorrência<select name="occurrence"><option value="">${partial ? 'Encurtado · sem motivo registrado' : 'Sem alteração'}</option>
        ${partial ? '<option value="encurtado">Encurtado · informar motivo</option>' : ''}<option value="modificado">Modificado</option></select></label>
        <div class="compact-form" data-occurrence-fields hidden>
          <label>Motivo<input name="reason" maxlength="200"></label>
          <label>Mudança de preferência<input name="preference" maxlength="200"></label>
        </div>` : ''}
      <button class="primary" type="submit">${archived ? 'Salvar avaliação' : 'Finalizar treino'}</button>
      <button class="quiet" type="button" data-action="nav" data-view="${archived ? 'history' : 'session'}">Voltar</button>
    </form>`
}

function occurrenceForm(item?: Occurrence) {
  return `<form class="compact-form" data-form="occurrence" data-id="${html(item?.id ?? '')}">
    <label>Data<input type="date" name="date" required value="${item?.date ?? localDate(new Date())}"></label>
    <label>Treino<input name="workout" value="${html(item?.workout ?? '')}" maxlength="100"></label>
    <label>Ocorrência<select name="kind">${occurrenceKinds.map(kind =>
      `<option value="${kind}" ${kind === item?.kind ? 'selected' : ''}>${kind}</option>`).join('')}</select></label>
    <label>Motivo<input name="reason" required maxlength="200" value="${html(item?.reason ?? '')}"></label>
    <label>Mudança de preferência <small>opcional</small><input name="preference" maxlength="200" value="${html(item?.preference ?? '')}"></label>
    <button class="secondary" type="submit">Salvar ocorrência</button>
    ${item ? `<button class="quiet danger" type="button" data-action="delete-occurrence" data-id="${html(item.id)}">Excluir ocorrência</button>` : ''}
  </form>`
}

export function history(data: AppData) {
  const ordered = [...data.history].sort((left, right) => right.startedAt - left.startedAt)
  const inReview = ordered.filter(session => session.date <= firstReview.through)
  const sessionCard = (session: Session) => {
    const all = steps(session.workout)
    return `<details class="panel history-item">
      <summary>
        <span><strong>${html(session.workout.name)}</strong><small>${sessionDate(session)} · ${workoutCount(session)}${session.gym ? ` · ${html(session.gym)}` : ''}</small></span>
        <span class="tag">${session.logs.length === all.length ? 'Completa' : 'Parcial'}</span>
      </summary>
      <p>Duração · ${seconds((session.endedAt ?? session.startedAt) - session.startedAt)}${session.watchStarted === undefined ? '' : ` · Apple Watch ${session.watchStarted ? 'iniciado' : 'não iniciado'}`}</p>
      ${session.review ? `<p>Chatice · ${session.review.boredom}/4 · Dor, desconforto ou limitação ${session.review.discomfort ? 'sim' : 'não'}</p>` : ''}
      <button class="quiet" data-action="edit-review" data-id="${html(session.id)}">Editar avaliação</button>
      <button class="quiet danger" data-action="delete-session" data-id="${html(session.id)}">Apagar sessão</button>
      <div class="history-logs">${session.logs.map(log => logSummary(session, log, all.find(step => step.set.id === log.setId)!)).join('')}</div>
    </details>`
  }
  return `<header class="page-heading"><h1>Histórico</h1></header>
    ${ordered.filter(session => session.date > firstReview.through).map(sessionCard).join('')}
    <section class="history-group"><h2>${firstReview.title}</h2><p class="field-help">Treinos até 17/12/2026</p>
      ${inReview.length ? inReview.map(sessionCard).join('') : '<p class="field-help">Nenhuma sessão registrada nesse período.</p>'}
    </section>
    <details class="panel history-section"><summary>Ocorrências do treino</summary>
      ${occurrenceForm()}
      ${[...(data.occurrences ?? [])].sort((a,b) => b.date.localeCompare(a.date)).map(item =>
        `<details class="history-section"><summary>${item.date} · ${item.kind} · ${html(item.workout || item.reason)}</summary>
        ${occurrenceForm(item)}</details>`).join('')}
    </details>
    <details class="panel history-section"><summary>Exportar para análise</summary>
      <form class="compact-form" data-form="analysis">
        <label>De<input type="date" name="from"></label>
        <label>Até<input type="date" name="through" value="${firstReview.through}"></label>
        <label class="check"><input type="checkbox" name="notes">Incluir notas pessoais e motivos</label>
        <button class="secondary" type="submit" name="action" value="download">Baixar JSON para LLM</button>
        <button class="quiet" type="submit" name="action" value="preview">Ver texto para copiar</button>
        <label data-analysis-preview hidden>Texto para copiar<textarea readonly rows="10"></textarea></label>
      </form>
    </details>
    <section class="panel backup">
      <h2>Backup local</h2>
      <p>Guarde uma cópia da ficha, dos registros e da sessão em andamento.</p>
      <div class="actions">
        <button class="secondary" data-action="export">Exportar JSON</button>
        <button class="quiet" data-action="import">Importar JSON</button>
      </div>
    </section>`
}
