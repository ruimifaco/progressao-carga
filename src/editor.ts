import { countdownOptions, defaultCountdown, loadUnits, parseLoad, plannedLoad, steps } from './model.ts'
import type { Countdown, Exercise, Phase, SetPlan, Unit, Workout } from './model.ts'
import { html, unitText, weekdays } from './view.ts'

export function blankSet(): SetPlan {
  return { id: crypto.randomUUID(), kind: 'work', reps: { min: 8, max: 12 }, rir: null, rest: { min: 90, target: 90, max: 90 }, hint: '' }
}

export function blankExercise(): Exercise {
  const id = crypto.randomUUID()
  const equipment = { id: crypto.randomUUID(), name: 'Máquina', unit: 'total' as const }
  return {
    id, key: id, name: '', equipment: [equipment], selectedEquipment: equipment.id,
    cadence: { enabled: true, first: 'concentrica', concentrica: 1, excentrica: 3 }, sets: [blankSet()],
  }
}

export function blankWorkout(): Workout {
  return { id: crypto.randomUUID(), day: null, name: '', exercises: [blankExercise()] }
}

function option(value: string | number, label: string | number, selected: boolean) {
  return `<option value="${html(value)}"${selected ? ' selected' : ''}>${html(label)}</option>`
}

function numeric(name: string, label: string, value: number | '', attributes = '') {
  return `<label>${label}<input type="number" name="${name}" value="${Number.isNaN(value) ? '' : value}" ${attributes}></label>`
}

function seriesFields(exercise: Exercise, set: SetPlan, index: number, label: string) {
  const key = `s-${set.id}`
  const attrs = `data-exercise="${html(exercise.id)}" data-index="${index}"`
  const count = exercise.sets.length
  const fixedRest = set.rest.min === set.rest.max
  return `
    <fieldset class="edit-set">
      <legend>${label}</legend>
      <label>Tipo<select name="${key}-kind">${option('work', 'Trabalho', set.kind === 'work')}${option('warmup', 'Aquecimento', set.kind === 'warmup')}</select></label>
      <div class="fields">
        ${numeric(`${key}-reps-min`, 'Reps (mín. ou fixas)', set.reps.min, 'min="1" required')}
        ${numeric(`${key}-reps-max`, 'Reps máximas', set.reps.max === set.reps.min ? '' : set.reps.max, 'min="1"')}
        ${numeric(`${key}-rir-min`, 'RIR (mín. ou fixo)', set.rir?.min ?? '', 'min="0"')}
        ${numeric(`${key}-rir-max`, 'RIR máximo', set.rir?.max === set.rir?.min ? '' : (set.rir?.max ?? ''), 'min="0"')}
      </div>
      <div class="fields three">
        ${numeric(`${key}-rest-min`, 'Descanso (s) mín. ou fixo', set.rest.min, 'min="0" required')}
        ${numeric(`${key}-rest-target`, 'Padrão (s)', fixedRest ? '' : set.rest.target, 'min="0"')}
        ${numeric(`${key}-rest-max`, 'Máximo (s)', fixedRest ? '' : set.rest.max, 'min="0"')}
      </div>
      <div class="fields">
        ${exercise.equipment.map(item => {
          const load = plannedLoad(set, item.id)
          const value = load === undefined || Number.isNaN(load) ? '' : String(load).replace('.', ',')
          return `<label><span>Carga planejada (${exercise.equipment.length > 1 ? `${html(item.name)} · ` : ''}<span data-load-unit="${html(item.id)}">${unitText(item.unit)}</span>)</span>
            <input name="${key}-load-${html(item.id)}" inputmode="decimal" value="${value}"></label>`
        }).join('')}
      </div>
      <label>Orientação de carga<input name="${key}-hint" value="${html(set.hint)}" maxlength="200"></label>
      <div class="actions">
        <button class="quiet" type="button" data-action="move-up" ${attrs} ${index === 0 ? 'disabled' : ''}>↑ Subir</button>
        <button class="quiet" type="button" data-action="move-down" ${attrs} ${index + 1 === count ? 'disabled' : ''}>↓ Descer</button>
        <button class="quiet danger" type="button" data-action="remove-set" ${attrs} ${count === 1 ? 'disabled' : ''}>Remover série</button>
      </div>
    </fieldset>`
}

function exerciseFields(exercise: Exercise, count: number, expanded: boolean, labels: string[]) {
  const key = `e-${exercise.id}`
  const attrs = `data-exercise="${html(exercise.id)}"`
  return `<details class="panel edit-exercise" data-edit-exercise="${html(exercise.id)}" ${expanded ? 'open' : ''}>
    <summary><strong>${html(exercise.name || 'Novo exercício')}</strong><small>${exercise.sets.length} série${exercise.sets.length === 1 ? '' : 's'}</small></summary>
    <div class="edit-body">
      <label>Nome do exercício<input name="${key}-name" value="${html(exercise.name)}" required maxlength="100"></label>
      <h3>Equipamento e carga</h3>
      ${exercise.equipment.map((equipment, index) => {
        const equipmentKey = `${key}-equipment-${index}`
        return `<div class="equipment-row">
          <label>Equipamento<input name="${equipmentKey}-name" value="${html(equipment.name)}" required maxlength="100"></label>
          <label>Unidade<select name="${equipmentKey}-unit" data-equipment-unit="${html(equipment.id)}">${loadUnits.map(unit =>
            option(unit, unitText(unit), equipment.unit === unit)).join('')}</select></label>
          ${exercise.equipment.length > 1 ? `<button class="quiet danger" type="button" data-action="remove-equipment" ${attrs} data-index="${index}">Remover opção</button>` : ''}
        </div>`
      }).join('')}
      <button class="quiet" type="button" data-action="add-equipment" ${attrs}>+ Opção de equipamento</button>
      <label>Equipamento usado<select name="${key}-equipment">${exercise.equipment.map((item, index) =>
        option(item.id, item.name || `Equipamento ${index + 1}`, item.id === exercise.selectedEquipment)).join('')}</select></label>
      <h3>Cadência</h3>
      <label class="check"><input type="checkbox" name="${key}-enabled" ${exercise.cadence.enabled ? 'checked' : ''}>Ativar guia visual e sonoro</label>
      <div class="fields">
        ${numeric(`${key}-concentrica`, 'Concêntrica (s)', exercise.cadence.concentrica, 'step="0.1" min="0.1" max="30" required')}
        ${numeric(`${key}-excentrica`, 'Excêntrica (s)', exercise.cadence.excentrica, 'step="0.1" min="0.1" max="30" required')}
      </div>
      <div class="fields">
        <label>Primeira fase<select name="${key}-first">${option('concentrica', 'Concêntrica', exercise.cadence.first === 'concentrica')}${option('excentrica', 'Excêntrica', exercise.cadence.first === 'excentrica')}</select></label>
        <label>Contagem antes da série<select name="${key}-countdown">
          ${option('', `Padrão (${defaultCountdown} s)`, exercise.countdown === undefined)}
          ${countdownOptions.map(value => option(value, `${value} s`, exercise.countdown === value)).join('')}
        </select></label>
      </div>
      <h3>Séries</h3>
      <p class="field-help">Preencha só o mínimo para um alvo fixo. Deixe os dois campos de RIR vazios se preferir.</p>
      ${exercise.sets.map((set, index) => seriesFields(exercise, set, index, labels[index])).join('')}
      <div class="actions">
        <button class="secondary" type="button" data-action="add-set" ${attrs}>+ Série</button>
        <button class="quiet danger" type="button" data-action="remove-exercise" ${attrs} ${count === 1 ? 'disabled' : ''}>Remover exercício</button>
      </div>
    </div>
  </details>`
}

export function editor(workout: Workout, expanded: Set<string>) {
  const labels = new Map(steps(workout).map(step => [step.set.id, step.label]))
  return `
    <header class="page-heading">
      <button class="quiet back" data-action="nav" data-view="training">← Treinos</button>
      <h1>Editar ficha</h1>
    </header>
    <form data-form="editor">
      <section class="panel editor-header">
        <label>Nome do treino<input name="workout" value="${html(workout.name)}" required maxlength="100"></label>
        <label>Dia habitual<select name="day">${option('', 'Qualquer dia', workout.day === null)}
          ${weekdays.map((label, day) => option(day, label, day === workout.day)).join('')}</select></label>
      </section>
      ${workout.exercises.map(exercise => exerciseFields(exercise, workout.exercises.length, expanded.has(exercise.id),
        exercise.sets.map(set => labels.get(set.id)!))).join('')}
      <div class="actions editor-actions">
        <button class="secondary" type="button" data-action="add-exercise">+ Exercício</button>
        <button class="primary" type="submit">Salvar ficha</button>
      </div>
    </form>`
}

export function updateEditorUnit(event: Event) {
  const select = event.target
  if (!(select instanceof HTMLSelectElement) || !select.dataset.equipmentUnit) return
  const exercise = select.closest('[data-edit-exercise]')
  for (const label of exercise?.querySelectorAll<HTMLElement>('[data-load-unit]') ?? []) {
    if (label.dataset.loadUnit === select.dataset.equipmentUnit) label.textContent = unitText(select.value as Unit)
  }
}

export function readEditor(form: HTMLFormElement, workout: Workout) {
  const data = new FormData(form)
  const value = (key: string) => (data.get(key) as string).trim()
  const number = (key: string, fallback = NaN) => value(key) === '' ? fallback : Number(value(key))
  workout.name = value('workout')
  workout.day = value('day') === '' ? null : number('day')

  for (const exercise of workout.exercises) {
    const key = `e-${exercise.id}`
    exercise.name = value(`${key}-name`)
    exercise.selectedEquipment = value(`${key}-equipment`)
    exercise.countdown = value(`${key}-countdown`) === '' ? undefined : number(`${key}-countdown`) as Countdown
    exercise.cadence = {
      enabled: data.has(`${key}-enabled`), first: value(`${key}-first`) as Phase,
      concentrica: number(`${key}-concentrica`), excentrica: number(`${key}-excentrica`),
    }
    for (const [index, equipment] of exercise.equipment.entries()) {
      equipment.name = value(`${key}-equipment-${index}-name`)
      equipment.unit = value(`${key}-equipment-${index}-unit`) as Unit
    }
    for (const set of exercise.sets) {
      const prefix = `s-${set.id}`
      const reps = number(`${prefix}-reps-min`)
      const rirMin = value(`${prefix}-rir-min`)
      const rirMax = value(`${prefix}-rir-max`)
      const minimum = number(`${prefix}-rest-min`)
      const target = number(`${prefix}-rest-target`, minimum)
      set.kind = value(`${prefix}-kind`) as SetPlan['kind']
      set.reps = { min: reps, max: number(`${prefix}-reps-max`, reps) }
      set.rir = !rirMin && !rirMax ? null : { min: number(`${prefix}-rir-min`), max: number(`${prefix}-rir-max`, Number(rirMin)) }
      set.rest = { min: minimum, target, max: number(`${prefix}-rest-max`, target) }
      set.hint = value(`${prefix}-hint`)
      const loads = exercise.equipment.flatMap(item => {
        const entered = value(`${prefix}-load-${item.id}`)
        return entered === '' ? [] : [{ equipmentId: item.id, load: parseLoad(entered) }]
      })
      if (loads.length) set.loads = loads
      else delete set.loads
    }
  }
}
