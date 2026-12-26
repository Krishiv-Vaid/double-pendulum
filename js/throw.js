// Grab and throw: turns pointer movement into a pose and a release velocity.
// Only geometry and measurement live here. The motion after release is always
// integrated by the Python engine from the measured initial state.

const TAU = 2 * Math.PI;
export const MAX_OMEGA = 30; // rad/s; faster flicks are pointer glitches
const WINDOW = 90; // ms of movement that count towards the release velocity
const STILL = 70; // ms without movement before release counts as holding still

const near = (a, ref) => a + TAU * Math.round((ref - a) / TAU); // the turn of a closest to ref
export const wrapDeg = (a) => { const d = ((((a * 180) / Math.PI + 180) % 360) + 360) % 360 - 180; return d === -180 ? 180 : d; };

/** Pose with the grabbed mass at (or as near as the rods allow to) world point
 *  (x, y). The lower mass moves both arms, bending the elbow the way it is bent
 *  now; with `only` it swings the lower arm alone. Angles stay continuous. */
export function reach(p, pose, grabbed, x, y, only = false) {
  if (grabbed === "bob1") return { th1: near(Math.atan2(x, -y), pose.th1), th2: pose.th2 };
  if (only) {
    const ex = p.L1 * Math.sin(pose.th1), ey = -p.L1 * Math.cos(pose.th1);
    return { th1: pose.th1, th2: near(Math.atan2(x - ex, -(y - ey)), pose.th2) };
  }
  const min = Math.abs(p.L1 - p.L2), max = p.L1 + p.L2, r = Math.hypot(x, y);
  const d = Math.max(min + 1e-9, Math.min(max - 1e-9, r)), dir = r > 1e-9 ? Math.atan2(x, -y) : pose.th1;
  const side = Math.sin(pose.th2 - pose.th1) >= 0 ? 1 : -1;
  const inner = Math.acos(Math.max(-1, Math.min(1, (p.L1 ** 2 + d * d - p.L2 ** 2) / (2 * p.L1 * d))));
  const th1 = near(dir - side * inner, pose.th1);
  const ex = p.L1 * Math.sin(th1), ey = -p.L1 * Math.cos(th1), tx = d * Math.sin(dir), ty = -d * Math.cos(dir);
  return { th1, th2: near(Math.atan2(tx - ex, -(ty - ey)), pose.th2) };
}

/** Angular velocities at release: least-squares slopes over the last moments of
 *  the drag, per second of simulated time (`speed` simulated seconds per second). */
export function releaseVelocity(samples, now, speed = 1) {
  const rest = { w1: 0, w2: 0, capped: false };
  const last = samples[samples.length - 1];
  if (!last || now - last.t > STILL) return rest;
  const s = samples.filter((q) => last.t - q.t <= WINDOW);
  if (s.length < 3 || last.t - s[0].t < 12) return rest;
  const mean = (k) => s.reduce((m, q) => m + q[k], 0) / s.length, t0 = mean("t");
  const den = s.reduce((m, q) => m + (q.t - t0) ** 2, 0);
  const slope = (k) => { const m = mean(k); return (1000 * s.reduce((a, q) => a + (q.t - t0) * (q[k] - m), 0)) / den / speed; };
  const cap = (w) => Math.max(-MAX_OMEGA, Math.min(MAX_OMEGA, w));
  const w1 = slope("th1"), w2 = slope("th2");
  return { w1: cap(w1), w2: cap(w2), capped: Math.abs(w1) > MAX_OMEGA || Math.abs(w2) > MAX_OMEGA };
}
