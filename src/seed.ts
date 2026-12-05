import type { AppData, Equipment, Exercise, Phase, Range, Rest, SetPlan, Unit } from './model.ts'

const range = (min: number, max = min): Range => ({ min, max })
const rest = (min: number, target = min, max = target): Rest => ({ min, target, max })

const half = 'Aproximadamente 50% da carga de trabalho do dia.'
const sixty = 'Aproximadamente 60% da carga de trabalho do dia.'
const light = 'Use uma carga leve.'

function warmup(reps: number, seconds: number, hint: string): Omit<SetPlan, 'id'> {
  return { kind: 'warmup', reps: range(reps), rir: null, rest: rest(seconds), hint }
}

function equipment(id: string, name: string, unit: Unit = 'total'): Equipment {
  return { id, name, unit }
}

function exercise(
  day: string, key: string, name: string, options: Equipment[], reps: Range,
  rirs: (number | Range)[], pause: Rest, warmups: Omit<SetPlan, 'id'>[] = [], first: Phase = 'concentrica',
): Exercise {
  const id = `${day}-${key}`
  const work = rirs.map(rir => ({
    kind: 'work' as const, reps, rir: typeof rir === 'number' ? range(rir) : rir, rest: pause, hint: '',
  }))
  return {
    id, key, name, equipment: options, selectedEquipment: options[0].id,
    cadence: { enabled: true, first, concentrica: 1, excentrica: 3 },
    sets: [...warmups, ...work].map((set, index) => ({ ...structuredClone(set), id: `${id}-${index + 1}` })),
  }
}

export function seed(): AppData {
  const flexora = (day: string) => exercise(
    day, 'flexora', 'Cadeira flexora', [equipment('maquina', 'Máquina')],
    range(10, 15), [2, 2, range(1, 2)], rest(90), [warmup(8, 45, half)],
  )

  return {
    version: 1,
    active: null,
    history: [],
    workouts: [
      {
        id: 'terca', day: 2, name: 'Terça', exercises: [
          exercise('terca', 'extensora', 'Cadeira extensora', [equipment('maquina', 'Máquina')],
            range(10, 15), [3, 2, 2], rest(90), [warmup(8, 45, half)]),
          exercise('terca', 'supino-reto', 'Supino reto com halteres', [equipment('halteres', 'Halteres', 'halter')],
            range(8, 12), [3, 2, 2, 2], rest(120), [warmup(6, 60, sixty)], 'excentrica'),
          exercise('terca', 'remada', 'Remada baixa na polia com triângulo', [equipment('polia-triangulo', 'Polia com triângulo')],
            range(8, 12), [2, 2, 2], rest(90, 90, 120), [warmup(6, 60, sixty)]),
        ],
      },
      {
        id: 'quinta', day: 4, name: 'Quinta', exercises: [
          flexora('quinta'),
          exercise('quinta', 'panturrilha', 'Panturrilha em pé', [equipment('maquina-em-pe', 'Máquina em pé')],
            range(10, 15), [2, 2, 2, range(1, 2)], rest(60, 75, 90), [warmup(8, 45, light)]),
          exercise('quinta', 'triceps', 'Tríceps na polia com corda', [equipment('polia-corda', 'Polia com corda')],
            range(10, 15), [2, 2, range(1, 2)], rest(60, 75, 90), [warmup(8, 45, light)]),
        ],
      },
      {
        id: 'sabado', day: 6, name: 'Sábado', exercises: [
          exercise('sabado', 'smith', 'Agachamento no Smith', [equipment('smith', 'Smith')],
            range(8, 12), [3, 2, 2], rest(120),
            [warmup(8, 45, 'Use a barra ou uma carga bem leve.'), warmup(4, 90, 'Aproximadamente 70% da carga de trabalho do dia.')],
            'excentrica'),
          exercise('sabado', 'supino-inclinado', 'Supino inclinado', [
            equipment('maquina', 'Máquina'), equipment('halteres', 'Halteres', 'halter'),
          ], range(8, 12), [3, 2, 2], rest(120), [warmup(6, 60, sixty)], 'excentrica'),
          exercise('sabado', 'elevacao', 'Elevação lateral', [equipment('halteres', 'Halteres', 'halter')],
            range(12, 20), [2, 2, range(1, 2)], rest(60, 75, 90)),
        ],
      },
      {
        id: 'domingo', day: 0, name: 'Domingo', exercises: [
          flexora('domingo'),
          exercise('domingo', 'puxada', 'Puxada alta pronada', [equipment('polia-pronada', 'Polia com barra')],
            range(8, 12), [2, 2, 2, 2], rest(90, 90, 120), [warmup(6, 60, sixty)]),
          exercise('domingo', 'rosca', 'Rosca supinada com halteres', [equipment('halteres', 'Halteres', 'halter')],
            range(10, 15), [2, 2, range(1, 2)], rest(60, 75, 90)),
        ],
      },
    ],
  }
}
