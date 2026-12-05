import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { preview } from 'vite'

async function setup(t) {
  const server = await preview({ preview: { port: 0, host: '127.0.0.1' } })
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`
  const browser = await chromium.launch()
  t.after(async () => {
    await browser.close()
    await server.close()
  })
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, acceptDownloads: true,
  })
  context.setDefaultTimeout(8000)
  await context.addInitScript(() => {
    const now = Date.now.bind(Date)
    Date.now = () => Number(sessionStorage.getItem('test-clock-fixed') ??
      now() + Number(sessionStorage.getItem('test-clock-offset') ?? 0))
    window.audioEvents = []
    window.cueMasters = []
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (destination) {
      if (this instanceof GainNode && destination instanceof AudioDestinationNode) window.cueMasters.push(this.gain)
      return connect.apply(this, arguments)
    }
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (when) {
      window.audioEvents.push({ frequency: this.frequency.value, wave: this.type, at: performance.now(), when,
        execution: Boolean(document.querySelector('[data-action="finish-set"]')) })
      return start.apply(this, arguments)
    }
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.goto(url)
  await page.getByText('Disponível offline', { exact: true }).waitFor()
  return { page, context, url, server }
}

async function advance(page, milliseconds) {
  await page.evaluate(amount => {
    sessionStorage.setItem('test-clock-offset',
      String(Number(sessionStorage.getItem('test-clock-offset') ?? 0) + amount))
  }, milliseconds)
}

async function chooseCountdown(page, name) {
  await page.getByRole('button', { name, exact: true }).click()
  await page.getByText('Preferência salva para este exercício.', { exact: true }).waitFor()
}

async function record(page, load, reps) {
  const form = page.locator('.record form')
  await form.getByLabel('Carga').fill(load)
  await form.getByLabel('Reps feitas').fill(reps)
  await form.getByRole('button', { name: 'Salvar registro' }).click()
  await form.waitFor({ state: 'detached' })
}

async function finishTwice(page) {
  await page.getByRole('button', { name: 'Terminei a série' }).evaluate(element => {
    element.click()
    element.click()
  })
  await page.getByRole('heading', { name: 'Registrar série' }).waitFor()
}

test('a ficha de terça toca o sinal antes da execução, retoma a fase e lembra a contagem por exercício', { timeout: 45000 }, async t => {
  const { page } = await setup(t)
  const tuesday = page.locator('.workout').filter({ has: page.getByRole('heading', { name: 'Terça', exact: true }) })
  await tuesday.getByRole('button', { name: 'Iniciar treino' }).click()
  assert.equal(await page.getByRole('button', { name: '10 s', exact: true }).getAttribute('aria-pressed'), 'true')
  await chooseCountdown(page, '0 s · sem espera')
  await page.getByRole('button', { name: 'Iniciar série', exact: true }).click()
  await page.getByText('Em execução', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.audioEvents.some(event => event.frequency === 2500)), false)
  await finishTwice(page)
  await record(page, '15,5', '8')

  await advance(page, 95000)
  await page.reload()
  await page.waitForFunction(() => {
    const [minutes, seconds] = (document.querySelector('[data-clock]')?.textContent ?? '').split(':').map(Number)
    return minutes * 60 + seconds >= 95
  })
  assert.equal(await page.locator('.progress-row span').textContent(), '1/13 séries')
  for (let index = 0; index < 3; index++) {
    await page.getByRole('button', { name: 'Iniciar próxima série' }).click()
    await finishTwice(page)
    await record(page, '20', '11')
    await advance(page, 91000)
  }

  await chooseCountdown(page, '5 s')
  await page.evaluate(() => { window.audioEvents = [] })
  await page.getByRole('button', { name: 'Iniciar próxima série' }).click()
  await page.getByText('Prepare-se', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'Terminei a série' }).count(), 0)
  await page.getByText('Em execução', { exact: true }).waitFor({ timeout: 8000 })
  await page.getByText('Excêntrica', { exact: true }).waitFor()
  const events = await page.evaluate(() => window.audioEvents)
  assert.deepEqual(events.slice(0, 5).map(event => [event.frequency, event.execution]), Array(5).fill([2500, false]))
  const [first, second, phase] = events.slice(5)
  assert.deepEqual([first.frequency, second.frequency, phase.frequency], [1800, 3000, 1800])
  assert.deepEqual([first.execution, second.execution, phase.execution], [false, false, true])
  assert.ok(phase.at - second.at >= 150)
  await page.waitForFunction(() => window.audioEvents.some(event => event.frequency === 3600))
  const motion = await page.evaluate(() => window.audioEvents.filter(event => event.execution))
  assert.deepEqual(motion.map(({ frequency, wave }) => [frequency, wave]), [
    [1800, 'triangle'], [2250, 'sine'], [1800, 'triangle'], [2250, 'sine'], [3000, 'sine'], [3600, 'sine'],
  ])
  for (const index of [0, 2, 4]) assert.equal(motion[index].when, motion[index + 1].when)
  assert.ok(Math.abs(motion[2].when - motion[0].when - 1.5) < 0.1)
  assert.ok(Math.abs(motion[4].when - motion[0].when - 3) < 0.1)

  await page.reload()
  await page.getByRole('button', { name: 'Retomar guia sonoro' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.audioEvents), [])
  await page.getByRole('button', { name: 'Retomar guia sonoro' }).click()
  await page.waitForFunction(() => window.audioEvents.length > 0)
  await finishTwice(page)
  await record(page, '12', '6')
  await page.getByRole('button', { name: 'Treinos', exact: true }).click()
  await tuesday.getByRole('button', { name: 'Editar ficha' }).click()
  const supino = page.locator('details.edit-exercise').filter({ hasText: 'Supino reto com halteres' })
  await supino.locator('summary').click()
  assert.equal(await supino.getByLabel('Contagem antes da série').inputValue(), '5')
  await supino.getByLabel('Contagem antes da série').selectOption('10')
  await page.getByRole('button', { name: 'Salvar ficha' }).click()
  await page.getByText('Ficha salva.', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Sessão', exact: true }).click()
  await advance(page, 61000)
  await page.evaluate(() => { window.audioEvents = [] })
  await page.getByRole('button', { name: 'Iniciar próxima série' }).click()
  await page.getByText('Prepare-se', { exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.audioEvents), [])
  await advance(page, 5000)
  await page.waitForFunction(() => window.audioEvents.some(event => event.frequency === 2500))
  await page.reload()
  await advance(page, 11000)
  await page.getByRole('button', { name: 'Dar sinal e iniciar' }).click()
  await page.getByText('Em execução', { exact: true }).waitFor()
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Encerrar sessão parcial' }).click()
  await page.getByText('Parcial', { exact: true }).waitFor()

})

test('conclui um treino offline, restaura o backup e apaga somente a sessão selecionada', { timeout: 35000 }, async t => {
  const { page, context, url, server } = await setup(t)
  await page.getByRole('button', { name: '+ Novo treino' }).click()
  await page.getByLabel('Nome do treino').fill('Treino offline')
  await page.getByLabel('Nome do exercício').fill('Agachamento livre')
  await page.getByLabel('Unidade').selectOption('lado')
  await page.getByLabel('Primeira fase').selectOption('excentrica')
  await page.getByLabel('Concêntrica (s)').fill('0.8')
  await page.getByRole('button', { name: '+ Série', exact: true }).click()
  const added = page.locator('.edit-set').last()
  await added.getByLabel('Tipo').selectOption('warmup')
  await added.getByLabel('Reps (mín. ou fixas)').fill('6')
  await added.getByLabel('Reps máximas').fill('')
  await added.getByLabel('Descanso (s) mín. ou fixo').fill('0')
  await added.getByLabel('Orientação de carga').fill('Carga leve')
  await added.getByLabel(/Carga planejada.*kg por lado/).fill('7,5')
  await added.getByRole('button', { name: 'Subir' }).click()
  assert.equal(await page.locator('.edit-set').first().getByLabel('Orientação de carga').inputValue(), 'Carga leve')
  assert.equal(await page.locator('.edit-set').first().getByLabel('Carga planejada').inputValue(), '7,5')
  await page.locator('.edit-set').last().getByLabel('Carga planejada').fill('12.25')
  await page.getByRole('button', { name: 'Salvar ficha' }).click()
  await page.getByText('Ficha salva.', { exact: true }).waitFor()

  await server.close()
  await context.setOffline(true)
  await page.reload()
  await page.getByText('Disponível offline', { exact: true }).waitFor()
  const workout = page.locator('.workout').filter({ has: page.getByRole('heading', { name: 'Treino offline' }) })
  await workout.getByRole('button', { name: 'Iniciar treino' }).click()
  await page.getByText('Aquecimento', { exact: false }).first().waitFor()
  await page.getByText('Carga planejada · 7,5 kg por lado', { exact: true }).waitFor()
  assert.equal(await page.getByText('kg totais').count(), 0)
  await chooseCountdown(page, '0 s · sem espera')
  await page.getByRole('button', { name: 'Iniciar série', exact: true }).click()
  await finishTwice(page)
  assert.equal(await page.locator('.record form').getByLabel('Carga (kg por lado)').inputValue(), '7,5')
  await record(page, '0', '6')
  await page.getByText('Série 1 de 1', { exact: false }).first().waitFor()
  await page.getByRole('button', { name: 'Iniciar próxima série' }).click()
  await finishTwice(page)
  assert.equal(await page.locator('.record form').getByLabel('Carga (kg por lado)').inputValue(), '12,25')
  await record(page, '22,75', '14')
  await page.getByRole('button', { name: 'Concluir sessão' }).click()
  await page.getByText('Completa', { exact: true }).waitFor()
  await page.close()

  const reopened = await context.newPage()
  await reopened.goto(url)
  await reopened.getByRole('button', { name: 'Histórico' }).click()
  await reopened.locator('.history-item > summary').click()
  await reopened.getByText('22,75 kg por lado · 14 reps', { exact: true }).waitFor()
  const pendingDownload = reopened.waitForEvent('download')
  await reopened.getByRole('button', { name: 'Exportar JSON' }).click()
  const download = await pendingDownload
  const exported = await download.path()
  await reopened.locator('#backup-file').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"version":1}'),
  })
  await reopened.getByText('O arquivo não corresponde a um backup válido do app.').waitFor()

  reopened.once('dialog', dialog => dialog.accept())
  await reopened.locator('#backup-file').setInputFiles(exported)
  await reopened.getByText('Backup importado.').waitFor()
  await reopened.getByText('Completa', { exact: true }).waitFor()

  await reopened.getByRole('button', { name: 'Treinos', exact: true }).click()
  const tuesday = reopened.locator('.workout').filter({ has: reopened.getByRole('heading', { name: 'Terça', exact: true }) })
  await tuesday.getByRole('button', { name: 'Iniciar treino' }).click()
  await chooseCountdown(reopened, '0 s · sem espera')
  await reopened.getByRole('button', { name: 'Iniciar série', exact: true }).click()
  await finishTwice(reopened)
  await record(reopened, '10', '8')
  reopened.once('dialog', dialog => dialog.accept())
  await reopened.getByRole('button', { name: 'Encerrar sessão parcial' }).click()
  const partial = reopened.locator('.history-item').filter({ hasText: 'Parcial' })
  await partial.locator('summary').first().click()
  reopened.once('dialog', dialog => dialog.dismiss())
  await partial.getByRole('button', { name: 'Apagar sessão' }).click()
  assert.equal(await partial.count(), 1)
  reopened.once('dialog', dialog => dialog.accept())
  await partial.getByRole('button', { name: 'Apagar sessão' }).click()
  await reopened.getByText('Sessão apagada do histórico.').waitFor()
  await reopened.reload()
  await reopened.getByRole('button', { name: 'Histórico' }).click()
  await reopened.getByText('Completa', { exact: true }).waitFor()
  assert.equal(await partial.count(), 0)
})

test('toca uma vez a 10 s de cada marco do descanso e descarta avisos anteriores ao recarregamento', { timeout: 25000 }, async t => {
  const { page } = await setup(t)
  const tuesday = page.locator('.workout').filter({ has: page.getByRole('heading', { name: 'Terça', exact: true }) })
  await tuesday.getByRole('button', { name: 'Editar ficha' }).click()
  const first = page.locator('.edit-set').first()
  await first.getByLabel('Descanso (s) mín. ou fixo').fill('60')
  await first.getByLabel('Padrão (s)').fill('75')
  await first.getByLabel('Máximo (s)').fill('90')
  await page.getByRole('button', { name: 'Salvar ficha' }).click()
  await page.getByText('Ficha salva.', { exact: true }).waitFor()
  await tuesday.getByRole('button', { name: 'Iniciar treino' }).click()
  await chooseCountdown(page, '0 s · sem espera')
  await page.getByRole('button', { name: 'Iniciar série', exact: true }).click()
  const endedAt = await page.getByRole('button', { name: 'Terminei a série' }).evaluate(button => {
    const time = Date.now()
    button.click()
    return time
  })
  await page.getByRole('heading', { name: 'Registrar série' }).waitFor()

  async function atRestTime(milliseconds, clock) {
    await page.evaluate(time => sessionStorage.setItem('test-clock-fixed', String(time)), endedAt + milliseconds)
    await page.locator('[data-clock]').getByText(clock, { exact: true }).waitFor()
  }
  const warnings = () => page.evaluate(() => window.audioEvents.filter(event => event.frequency === 2200).length)
  await atRestTime(49100, '0:49')
  assert.equal(await warnings(), 0)
  await atRestTime(50100, '0:50')
  assert.equal(await warnings(), 1)
  await atRestTime(50500, '0:50')
  assert.equal(await warnings(), 1)

  await page.reload()
  await page.getByRole('button', { name: 'Ativar avisos sonoros' }).click()
  assert.equal(await warnings(), 0)
  await atRestTime(65100, '1:05')
  assert.equal(await warnings(), 1)
  await atRestTime(70100, '1:10')
  await page.getByText('Faltam 5 s').waitFor()
  const maximum = page.getByRole('button', { name: 'Máximo 90 s' })
  await maximum.click()
  await page.waitForFunction(() => document.querySelector('[data-rest-mark="90"]')?.getAttribute('aria-pressed') === 'true')
  await atRestTime(80100, '1:20')
  assert.equal(await warnings(), 2)
  await atRestTime(85100, '1:25')
  await page.getByText('Faltam 5 s').waitFor()
  assert.equal(await page.evaluate(() => window.audioEvents.filter(event => event.frequency === 2500).length), 2)
})

test('troca a ordem dos exercícios, preenche a carga do mesmo exercício e mantém as reps editáveis', { timeout: 25000 }, async t => {
  const { page } = await setup(t)
  const saturday = page.locator('.workout').filter({ has: page.getByRole('heading', { name: 'Sábado', exact: true }) })
  await saturday.getByRole('button', { name: 'Iniciar treino' }).click()
  const navigation = page.getByRole('group', { name: 'Exercícios do treino' })
  await navigation.getByRole('button', { name: 'Elevação lateral' }).click()
  await page.getByRole('heading', { name: 'Elevação lateral' }).waitFor()
  await chooseCountdown(page, '0 s · sem espera')
  await page.getByRole('button', { name: 'Iniciar série', exact: true }).click()
  await page.getByRole('button', { name: 'Reiniciar guia sonoro' }).click()
  await page.getByRole('button', { name: 'Reiniciar guia sonoro' }).waitFor()
  await advance(page, 8500)
  await page.getByText('2 reps no ritmo').waitFor()
  await finishTwice(page)
  const form = page.locator('.record form')
  assert.equal(await form.getByLabel('Reps feitas').inputValue(), '')
  await form.getByRole('button', { name: 'Usar estimativa de 2 reps' }).click()
  assert.equal(await form.getByLabel('Reps feitas').inputValue(), '2')
  await record(page, '12', '1')

  await advance(page, 61000)
  await page.getByRole('button', { name: 'Iniciar próxima série' }).click()
  await finishTwice(page)
  assert.equal(await form.getByLabel('Carga').inputValue(), '12')
  await record(page, '14', '13')
  await navigation.getByRole('button', { name: 'Supino inclinado' }).click()
  await page.getByRole('heading', { name: 'Supino inclinado' }).waitFor()
  await page.getByText('Último registro · Sem registro comparável').waitFor()
  assert.equal(await page.getByText('Registros de Elevação lateral', { exact: true }).count(), 0)
  await page.reload()
  await page.getByRole('heading', { name: 'Supino inclinado' }).waitFor()
  await navigation.getByRole('button', { name: 'Elevação lateral' }).click()
  await page.getByText('Registros de Elevação lateral', { exact: true }).click()
  await page.getByText('14 kg por halter · 13 reps', { exact: true }).waitFor()
})

test('ajusta e guarda o volume dos sinais offline, com os mesmos sons na prévia', { timeout: 25000 }, async t => {
  const { page, context, server } = await setup(t)
  await server.close()
  await context.setOffline(true)
  await page.reload()

  const openSoundSettings = () => page.getByText('Sons', { exact: true }).click()
  const slider = page.getByRole('slider', { name: 'Volume dos sinais' })
  await openSoundSettings()
  assert.equal(await slider.inputValue(), '70')
  await slider.fill('35')
  await page.getByText('35%', { exact: true }).waitFor()
  await page.reload()
  await openSoundSettings()
  assert.equal(await slider.inputValue(), '35')
  await openSoundSettings()

  const tuesday = page.locator('.workout').filter({ has: page.getByRole('heading', { name: 'Terça', exact: true }) })
  await tuesday.getByRole('button', { name: 'Iniciar treino' }).click()
  await page.getByRole('button', { name: 'Ouvir cadência' }).click()
  await page.waitForFunction(() => window.audioEvents.length >= 2)
  const first = await page.evaluate(() => ({
    frequencies: window.audioEvents.slice(0, 2).map(event => event.frequency),
    gain: window.cueMasters[0].value,
  }))
  assert.deepEqual(first.frequencies, [3000, 3600])
  assert.ok(Math.abs(first.gain - 0.35) < 0.001)
  await openSoundSettings()
  await slider.fill('0')
  await page.waitForFunction(() => window.cueMasters[0].value < 0.001)
})
