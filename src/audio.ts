import type { Phase } from './model.ts'

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext }

type Component = { hz: number; wave: OscillatorType; weight: number; endHz?: number }
type Signal = { duration: number; peak: number; components: readonly Component[] }

// Durations and offsets use seconds. Peak gains apply to the sum of the components.
const acoustics = {
  envelope: { attack: 0.012, release: 0.035 },
  start: {
    notes: [
      { offset: 0, duration: 0.065, peak: 0.25, components: [{ hz: 1800, wave: 'sine', weight: 1 }] },
      { offset: 0.075, duration: 0.085, peak: 0.23, components: [{ hz: 3000, wave: 'sine', weight: 1 }] },
    ] satisfies (Signal & { offset: number })[],
    executionDelayMs: 180,
  },
  excentrica: { duration: 0.1, peak: 0.22, components: [
    { hz: 1800, wave: 'triangle', weight: 0.82 },
    { hz: 2250, wave: 'sine', weight: 0.18 },
  ] } satisfies Signal,
  concentrica: { duration: 0.1, peak: 0.19, components: [
    { hz: 3000, wave: 'sine', weight: 0.85 },
    { hz: 3600, wave: 'sine', weight: 0.15 },
  ] } satisfies Signal,
  restWarning: { duration: 0.2, peak: 0.25, components: [
    { hz: 2200, endHz: 2800, wave: 'sine', weight: 1 },
  ] } satisfies Signal,
  countdown: { duration: 0.12, peak: 0.21, components: [{ hz: 2500, wave: 'sine', weight: 1 }] } satisfies Signal,
}

export const defaultCueVolume = 70

export class Cues {
  private context?: AudioContext
  private master?: GainNode
  private volume = defaultCueVolume
  private voices = new Set<OscillatorNode>()

  setVolume(percent: number) {
    this.volume = Math.min(100, Math.max(0, percent))
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(this.volume / 100, this.context.currentTime, 0.015)
    }
  }

  get running() {
    return this.context?.state === 'running'
  }

  async unlock() {
    try {
      const Context = window.AudioContext ?? (window as AudioWindow).webkitAudioContext
      if (!Context) return false
      if (!this.context) {
        this.context = new Context()
        this.master = this.context.createGain()
        this.master.gain.value = this.volume / 100
        this.master.connect(this.context.destination)
      }
      if (!this.running) {
        let timeout = 0
        try {
          await Promise.race([
            this.context.resume(),
            new Promise<void>(resolve => { timeout = window.setTimeout(resolve, 500) }),
          ])
        } finally {
          window.clearTimeout(timeout)
        }
      }
      return this.running
    } catch {
      return false
    }
  }

  restart() {
    this.stop()
    const previous = this.context
    this.context = undefined
    this.master = undefined
    if (previous && previous.state !== 'closed') void previous.close().catch(() => {})
    return this.unlock()
  }

  private play(signal: Signal, delay: number, length = signal.duration) {
    const { context, master } = this
    if (!context || !master || !this.running) return
    const start = context.currentTime + delay
    const end = start + length
    const envelope = context.createGain()
    const attack = Math.min(acoustics.envelope.attack, length * 0.25)
    const release = Math.min(acoustics.envelope.release, length * 0.45)
    envelope.gain.value = 0
    envelope.gain.setValueAtTime(0, start)
    envelope.gain.linearRampToValueAtTime(signal.peak, start + attack)
    envelope.gain.setValueAtTime(signal.peak, end - release)
    envelope.gain.linearRampToValueAtTime(0, end)
    envelope.connect(master)

    const totalWeight = signal.components.reduce((sum, component) => sum + component.weight, 0)
    let remaining = signal.components.length
    for (const component of signal.components) {
      const oscillator = context.createOscillator()
      const mix = context.createGain()
      mix.gain.value = component.weight / totalWeight
      oscillator.type = component.wave
      oscillator.frequency.value = component.hz
      if (component.endHz !== undefined) {
        oscillator.frequency.setValueAtTime(component.hz, start)
        oscillator.frequency.linearRampToValueAtTime(component.endHz, end)
      }
      oscillator.connect(mix).connect(envelope)
      oscillator.onended = () => {
        this.voices.delete(oscillator)
        oscillator.disconnect()
        mix.disconnect()
        if (--remaining === 0) envelope.disconnect()
      }
      this.voices.add(oscillator)
      oscillator.start(start)
      oscillator.stop(end)
    }
  }

  start() {
    if (!this.running) return 0
    for (const note of acoustics.start.notes) this.play(note, note.offset)
    const outputLatency = this.context?.outputLatency ?? 0
    return acoustics.start.executionDelayMs + Math.ceil(outputLatency * 1000)
  }

  phase(phase: Phase, duration: number, elapsed = 0, delay = 0) {
    if (phase === 'concentrica') {
      this.play(acoustics.concentrica, delay)
    } else {
      for (const at of [0, duration / 2]) {
        // Allow a slightly late tick without replaying cues missed before resuming.
        if (at < elapsed - 100) continue
        const length = Math.min(acoustics.excentrica.duration, (duration - Math.max(at, elapsed)) / 1000)
        if (length > 0.012) this.play(acoustics.excentrica, delay + Math.max(0, at - elapsed) / 1000, length)
      }
    }
  }

  restWarning() {
    this.play(acoustics.restWarning, 0)
  }

  countdown(delay = 0) {
    this.play(acoustics.countdown, delay)
  }

  stop() {
    for (const voice of this.voices) voice.stop()
    this.voices.clear()
  }
}
