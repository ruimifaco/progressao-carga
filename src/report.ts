import { equipmentFor, firstReview, steps } from './model.ts'
import type { AppData } from './model.ts'

export function trainingReport(data: AppData, from: string, through: string, includeNotes: boolean) {
  const inPeriod = (date: string) => (!from || date >= from) && (!through || date <= through)
  const sessions = data.history.filter(session => inPeriod(session.date)).sort((a, b) => a.startedAt - b.startedAt)
  return {
    formato: 'progressao-de-carga/analise-v1',
    periodo: { de: from || null, ate: through || null },
    primeiraReavaliacao: firstReview,
    treinos: sessions.map(session => {
      const planned = steps(session.workout)
      const review = session.review
      return {
        data: session.date, ficha: session.workout.name,
        ciclo: session.date <= firstReview.through ? firstReview.title : null,
        status: planned.length === session.logs.length ? 'completo' : 'encurtado',
        academia: session.gym ?? null, appleWatchIniciado: session.watchStarted ?? null,
        duracaoSegundos: session.endedAt === null ? null : (session.endedAt - session.startedAt) / 1000,
        avaliacao: review ? {
          dorDesconfortoOuLimitacao: review.discomfort, serie: review.affectedSet ?? null, chatice: review.boredom,
          ...(includeNotes ? { detalhe: review.detail, diaSeguinte: review.nextDay, motivoChatice: review.boredomNote } : {}),
        } : null,
        series: session.logs.map(log => {
          const { exercise, set } = planned.find(step => step.set.id === log.setId)!
          const equipment = log.equipment ?? equipmentFor(exercise)
          return {
            id: log.setId, exercicio: exercise.name, exercicioId: exercise.key, tipo: set.kind === 'warmup' ? 'aquecimento' : 'trabalho',
            equipamento: equipment.name, equipamentoId: equipment.id, aparelho: equipment.machine ?? null, regulagem: equipment.setup ?? null,
            carga: log.metrics?.load ?? null, unidade: equipment.unit, reps: log.metrics?.reps ?? null,
            alvoReps: set.reps, alvoRIR: set.rir, rir: log.metrics?.rir ?? null,
            execucaoSegundos: (log.endedAt - log.startedAt) / 1000,
            descansoIncluindoPreparoSegundos: log.restMs === null ? null : log.restMs / 1000,
            preparoSegundos: log.preparationMs === undefined ? null : log.preparationMs / 1000,
            descansoSemPreparoSegundos: log.restMs === null || log.preparationMs === undefined ? null :
              (log.restMs - log.preparationMs) / 1000,
            descansoPrevistoSegundos: set.rest,
            ...(includeNotes && log.metrics?.note ? { nota: log.metrics.note } : {}),
          }
        }),
      }
    }),
    ocorrencias: (data.occurrences ?? []).filter(item => inPeriod(item.date)).map(item => ({
      data: item.date, treino: item.workout, tipo: item.kind,
      ...(includeNotes ? { motivo: item.reason, mudancaDePreferencia: item.preference } : {}),
    })),
  }
}
