const SOUND_STORAGE_KEY = 'deems_todo_sound_enabled';

let sharedCtx: AudioContext | null = null;
let inMemorySoundEnabled: boolean | null = null;

export function getSoundEnabled(): boolean {
  if (inMemorySoundEnabled !== null) return inMemorySoundEnabled;
  try {
    const raw = window.localStorage?.getItem?.(SOUND_STORAGE_KEY);
    if (raw === 'false' || raw === '0') {
      inMemorySoundEnabled = false;
      return false;
    }
  } catch {
    // ignore storage restrictions
  }
  return true;
}

export function setSoundEnabled(enabled: boolean): void {
  inMemorySoundEnabled = enabled;
  try {
    window.localStorage?.setItem?.(SOUND_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore storage restrictions
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

/**
 * Synthesizes the crisp, dry foley sound of a pen crossing out an item on paper.
 * Called synchronously inside the click handler so iOS Safari / Chrome allow playback.
 */
export function playPenCrossOutSound(force = false): boolean {
  if (!force && !getSoundEnabled()) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;

  try {
    const now = ctx.currentTime;
    const pitchJitter = 0.94 + Math.random() * 0.12; // subtle human variation
    const duration = 0.215 * (0.95 + Math.random() * 0.1);
    const sampleRate = ctx.sampleRate || 44100;
    const frameCount = Math.max(1, Math.floor(sampleRate * duration));

    // 1. Textured paper-grain noise buffer (nib gliding across paper fibers)
    const buffer = ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);
    let prev = 0;
    for (let i = 0; i < frameCount; i++) {
      const t = i / frameCount;
      // Paper fiber grain modulation + slight directional hand speed curve
      const grain =
        0.65 +
        0.22 * Math.sin(i * 0.043 * pitchJitter) +
        0.13 * Math.sin(i * 0.17 * pitchJitter);
      const white = Math.random() * 2 - 1;
      // Slight high-pass differencing makes it feel dry & papery instead of hissy
      const papery = white - 0.35 * prev;
      prev = white;
      // Two subtle pressure swells (crossing through a word + slight tail flick)
      const strokeShape =
        t < 0.78
          ? Math.sin((t / 0.78) * Math.PI)
          : 0.42 * Math.sin(((t - 0.78) / 0.22) * Math.PI);
      data[i] = papery * grain * Math.max(0, strokeShape);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    // Dry high-pass to eliminate low-end rumble
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1050, now);

    // Main paper-friction bandpass sweeping down slightly as hand finishes the stroke
    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.Q.setValueAtTime(1.7, now);
    bodyFilter.frequency.setValueAtTime(3400 * pitchJitter, now);
    bodyFilter.frequency.exponentialRampToValueAtTime(
      1950 * pitchJitter,
      now + duration
    );

    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(0.42, now + 0.014);
    bodyGain.gain.exponentialRampToValueAtTime(0.28, now + duration * 0.68);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    // Fine crisp nib-tip scratch overtone layer
    const scratchFilter = ctx.createBiquadFilter();
    scratchFilter.type = 'bandpass';
    scratchFilter.Q.setValueAtTime(2.8, now);
    scratchFilter.frequency.setValueAtTime(5600 * pitchJitter, now);
    scratchFilter.frequency.exponentialRampToValueAtTime(
      4100 * pitchJitter,
      now + duration
    );

    const scratchGain = ctx.createGain();
    scratchGain.gain.setValueAtTime(0.001, now);
    scratchGain.gain.linearRampToValueAtTime(0.18, now + 0.01);
    scratchGain.gain.exponentialRampToValueAtTime(0.001, now + duration * 0.92);

    // Subtle soft nib-touch transient right as pen hits paper
    const tapOsc = ctx.createOscillator();
    tapOsc.type = 'triangle';
    tapOsc.frequency.setValueAtTime(1350 * pitchJitter, now);
    tapOsc.frequency.exponentialRampToValueAtTime(520, now + 0.016);

    const tapGain = ctx.createGain();
    tapGain.gain.setValueAtTime(0.08, now);
    tapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);

    // Wire graph
    noise.connect(hp);
    hp.connect(bodyFilter);
    bodyFilter.connect(bodyGain);
    bodyGain.connect(ctx.destination);

    hp.connect(scratchFilter);
    scratchFilter.connect(scratchGain);
    scratchGain.connect(ctx.destination);

    tapOsc.connect(tapGain);
    tapGain.connect(ctx.destination);

    noise.start(now);
    noise.stop(now + duration + 0.01);
    tapOsc.start(now);
    tapOsc.stop(now + 0.02);

    return true;
  } catch {
    return false;
  }
}
