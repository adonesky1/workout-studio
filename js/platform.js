// Sound cues and screen wake lock. Both are optional and fail quietly.

let ctx = null;

export const sound = {
  enabled: true,
  // Must be called from a user gesture (e.g. tapping Start) to unlock iOS audio.
  unlock() {
    try {
      // "ambient" mixes with the user's music and follows the silent switch.
      if (navigator.audioSession) navigator.audioSession.type = 'ambient';
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      if (!ctx) ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume();
      return true;
    } catch { return false; }
  },
  get available() { return !!(window.AudioContext || window.webkitAudioContext); },
  tone(freq, dur = 0.12, when = 0, gain = 0.18) {
    if (!this.enabled || !ctx) return;
    try {
      const t = ctx.currentTime + when;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(gain, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + dur + 0.02);
    } catch { /* ignore */ }
  },
  tick() { this.tone(660, 0.08); },
  go() { this.tone(880, 0.14); this.tone(1175, 0.2, 0.12); },
  rest() { this.tone(523, 0.18); this.tone(392, 0.24, 0.14); },
  finish() { [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, i * 0.13)); },
};

let sentinel = null;
let wanted = false;

export const wakeLock = {
  get supported() { return 'wakeLock' in navigator; },
  get active() { return !!sentinel && !sentinel.released; },
  async request() {
    wanted = true;
    if (!this.supported) return false;
    try {
      if (sentinel && !sentinel.released) return true;
      sentinel = await navigator.wakeLock.request('screen');
      return true;
    } catch { return false; }
  },
  async release() {
    wanted = false;
    try { if (sentinel) await sentinel.release(); } catch { /* ignore */ }
    sentinel = null;
  },
  // Wake locks drop when the page is hidden; re-acquire when visible again.
  async reacquire() { if (wanted && document.visibilityState === 'visible') return this.request(); return false; },
};
