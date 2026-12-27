const SOUND_STORAGE_KEY = 'deems_todo_sound_enabled';
export const PEN_SOUND_URL = '/sounds/pen-cross-out.mp3';

let inMemorySoundEnabled: boolean | null = null;
let sharedAudio: HTMLAudioElement | null = null;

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

/**
 * Plays the bundled real ballpoint-pen-on-paper cross-out recording.
 * Called synchronously inside the click handler so iOS Safari / Chrome allow playback.
 */
export function playPenCrossOutSound(force = false): boolean {
  if (!force && !getSoundEnabled()) return false;
  if (typeof window === 'undefined' || typeof window.Audio !== 'function') {
    return false;
  }

  try {
    if (!sharedAudio) {
      sharedAudio = new window.Audio(PEN_SOUND_URL);
      sharedAudio.preload = 'auto';
      sharedAudio.volume = 0.85;
    }
    sharedAudio.currentTime = 0;
    const playPromise = sharedAudio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export function resetAudioForTest(): void {
  sharedAudio = null;
}
