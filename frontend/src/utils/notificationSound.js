const SOUND_PREF_KEY = 'notificationSoundEnabled'

let sharedAudioCtx = null
let unlockInstalled = false

function getAudioContext() {
  if (typeof window === 'undefined') return null
  const AudioCtx = window.AudioContext || window.webkitAudioContext
  if (!AudioCtx) return null
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new AudioCtx()
    } catch {
      return null
    }
  }
  return sharedAudioCtx
}

function tryUnlockAudio() {
  const ctx = getAudioContext()
  if (!ctx) return
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {})
  }
}

export function installNotificationSoundUnlock() {
  if (unlockInstalled || typeof window === 'undefined') return
  unlockInstalled = true
  const unlock = () => {
    tryUnlockAudio()
    if (sharedAudioCtx?.state === 'running') {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }
  window.addEventListener('pointerdown', unlock, { passive: true })
  window.addEventListener('keydown', unlock, { passive: true })
}

export function isNotificationSoundEnabled() {
  try {
    const stored = localStorage.getItem(SOUND_PREF_KEY)
    return stored === null ? true : stored === 'true'
  } catch {
    return true
  }
}

export function setNotificationSoundEnabled(enabled) {
  try {
    localStorage.setItem(SOUND_PREF_KEY, String(Boolean(enabled)))
  } catch {
    // Ignore storage errors in restricted browsers
  }
}

function scheduleTone(ctx, masterGain, { freq, startOffset, duration, peakGain = 0.14, harmonicGain = 0.035 }) {
  const start = ctx.currentTime + startOffset
  const osc = ctx.createOscillator()
  const harmonic = ctx.createOscillator()
  const env = ctx.createGain()
  const harmEnv = ctx.createGain()

  osc.type = 'sine'
  osc.frequency.setValueAtTime(freq, start)

  harmonic.type = 'triangle'
  harmonic.frequency.setValueAtTime(freq * 2, start)

  env.gain.setValueAtTime(0.0001, start)
  env.gain.linearRampToValueAtTime(peakGain, start + 0.015)
  env.gain.exponentialRampToValueAtTime(0.0001, start + duration)

  harmEnv.gain.setValueAtTime(0.0001, start)
  harmEnv.gain.linearRampToValueAtTime(harmonicGain, start + 0.01)
  harmEnv.gain.exponentialRampToValueAtTime(0.0001, start + duration * 0.65)

  osc.connect(env)
  harmonic.connect(harmEnv)
  env.connect(masterGain)
  harmEnv.connect(masterGain)

  osc.start(start)
  harmonic.start(start)
  osc.stop(start + duration + 0.02)
  harmonic.stop(start + duration + 0.02)
}

/**
 * Play a soft, professional notification chime using the Web Audio API.
 * @param {'email' | 'alert'} kind
 * @param {{ force?: boolean }} [options]
 */
export async function playNotificationSound(kind = 'email', { force = false } = {}) {
  if (!force && !isNotificationSoundEnabled()) return false
  const ctx = getAudioContext()
  if (!ctx) return false

  try {
    if (ctx.state === 'suspended') {
      await ctx.resume()
    }
    if (ctx.state !== 'running') return false

    const masterGain = ctx.createGain()
    masterGain.gain.setValueAtTime(0.85, ctx.currentTime)
    masterGain.connect(ctx.destination)

    if (kind === 'alert') {
      // Crisp 3-note ascending chime for overdue / SLA alert notifications
      scheduleTone(ctx, masterGain, { freq: 783.99, startOffset: 0.0, duration: 0.24, peakGain: 0.13 })
      scheduleTone(ctx, masterGain, { freq: 987.77, startOffset: 0.11, duration: 0.26, peakGain: 0.14 })
      scheduleTone(ctx, masterGain, { freq: 1174.66, startOffset: 0.22, duration: 0.42, peakGain: 0.15 })
    } else {
      // Warm 2-note chime for incoming email / general notifications
      scheduleTone(ctx, masterGain, { freq: 659.25, startOffset: 0.0, duration: 0.28, peakGain: 0.12 })
      scheduleTone(ctx, masterGain, { freq: 987.77, startOffset: 0.12, duration: 0.46, peakGain: 0.14 })
    }
    return true
  } catch {
    return false
  }
}
