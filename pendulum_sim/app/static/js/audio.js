// Sound from motion and energy, off by default. A musical reading of the data:
// a real pendulum makes none of these sounds.
//
//   two voices  ← the two masses (upper: low register, lower: high register)
//   pitch       ← how fast that arm turns, |ω| (in a pentatonic scale, or gliding)
//   loudness    ← the kinetic energy that mass has now, so an energy swap is
//                 heard as one voice handing over to the other
//   brightness  ← total kinetic energy
//   left/right  ← horizontal position of each mass
//   bell        ← an arm goes over the top

import { lerpAt, state } from "./state.js";

const PENTATONIC = [0, 3, 5, 7, 10]; // A minor pentatonic, semitones
const BASE = [110, 220]; // Hz: lowest note of each voice

let ac = null, master = null, voices = [], lastFi = null;

/** What should be heard at sample position fi. Pure, so it can be tested. */
export function soundAt(s, fi, tuned = true) {
  const p = s.p, L = (a) => lerpAt(a, fi);
  const w = [Math.abs(L(s.w1)), Math.abs(L(s.w2))];
  const ke = [0.5 * p.m1 * (p.L1 * w[0]) ** 2, 0.5 * p.m2 * L(s.speed2) ** 2];
  const R = p.L1 + p.L2, x = [L(s.x1), L(s.x2)], max = s.maxT || 1;
  const unit = Math.sqrt(p.L1 / p.g); // angular speeds in units of the pendulum's own pace
  return {
    voices: [0, 1].map((i) => {
      const u = Math.min(1, Math.log1p(w[i] * unit) / Math.log1p(4)); // 0 … 1 over two octaves
      let semi = 24 * u;
      if (tuned) { const k = Math.round(u * 10); semi = 12 * Math.floor(k / 5) + PENTATONIC[k % 5]; }
      return { freq: BASE[i] * 2 ** (semi / 12), gain: Math.sqrt(Math.min(1, ke[i] / max)), pan: Math.max(-1, Math.min(1, x[i] / R)) };
    }),
    bright: Math.min(1, (ke[0] + ke[1]) / max),
  };
}

function init() {
  ac = new (window.AudioContext || window.webkitAudioContext)();
  master = ac.createGain(); master.gain.value = 0;
  const limit = ac.createDynamicsCompressor();
  master.connect(limit); limit.connect(ac.destination);
  voices = ["triangle", "sine"].map((type) => {
    const osc = ac.createOscillator(), over = ac.createOscillator(), mix = ac.createGain();
    const filt = ac.createBiquadFilter(), gain = ac.createGain(), pan = ac.createStereoPanner ? ac.createStereoPanner() : null;
    osc.type = type; over.type = "sawtooth"; mix.gain.value = 0.12; filt.type = "lowpass"; filt.Q.value = 1.5; gain.gain.value = 0;
    osc.connect(filt); over.connect(mix); mix.connect(filt); filt.connect(gain);
    if (pan) { gain.connect(pan); pan.connect(master); } else gain.connect(master);
    osc.start(); over.start();
    return { osc, over, filt, gain, pan };
  });
}

export function setSound(on) {
  if (on && !ac) init();
  if (!ac) return;
  if (on) ac.resume();
  master.gain.setTargetAtTime(on ? state.prefs.volume : 0, ac.currentTime, 0.05);
}

export function setVolume(v) {
  if (ac && state.prefs.sound) master.gain.setTargetAtTime(v, ac.currentTime, 0.05);
}

function bell(freq, strength) {
  const now = ac.currentTime;
  for (const [ratio, level, decay] of [[1, 0.35, 0.9], [2.76, 0.12, 0.45], [5.4, 0.05, 0.2]]) { // partials of a struck bar
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = freq * ratio;
    g.gain.setValueAtTime(level * strength, now); g.gain.exponentialRampToValueAtTime(1e-4, now + decay);
    o.connect(g); g.connect(master); o.start(now); o.stop(now + decay);
  }
}

/** Update the sound for the current playback position (fractional sample index). */
export function sonify(fi, playing) {
  const s = state.sim;
  if (!ac || !state.prefs.sound || !s) return;
  const now = ac.currentTime;
  if (!playing) { voices.forEach((v) => v.gain.gain.setTargetAtTime(0, now, 0.05)); lastFi = fi; return; }
  const a = soundAt(s, fi, state.prefs.tuned !== false);
  voices.forEach((v, i) => {
    const q = a.voices[i];
    v.osc.frequency.setTargetAtTime(q.freq, now, 0.02); v.over.frequency.setTargetAtTime(q.freq, now, 0.02);
    v.gain.gain.setTargetAtTime(0.3 * q.gain, now, 0.04);
    v.filt.frequency.setTargetAtTime(350 + 4200 * a.bright, now, 0.05);
    if (v.pan) v.pan.pan.setTargetAtTime(0.8 * q.pan, now, 0.05);
  });
  if (lastFi !== null && Math.abs(fi - lastFi) < 400) { // not after a seek
    const turn = (arr, at) => Math.floor((lerpAt(arr, at) + Math.PI) / (2 * Math.PI));
    if (turn(s.th1, lastFi) !== turn(s.th1, fi)) bell(440, 1);
    if (turn(s.th2, lastFi) !== turn(s.th2, fi)) bell(880, 0.7);
  }
  lastFi = fi;
}
