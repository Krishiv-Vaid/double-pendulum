// Initial-condition maps on the GPU: a fast preview of the Python engine's maps.
//
// The same RK4 scheme with the same step runs in a fragment shader, one pendulum
// per pixel, but in 32-bit floats where Python uses 64-bit. Near fractal
// boundaries single pixels can therefore differ, and deep zooms run out of
// digits. The view labels the result as a preview and renders finals in Python;
// `compare` measures how well the two agree.

const VERT = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

const INIT = `#version 300 es
precision highp float;
uniform vec2 centre, size, res, omega;
layout(location = 0) out vec4 y; layout(location = 1) out vec4 aux;
void main() { y = vec4(centre + (gl_FragCoord.xy / res - 0.5) * size, omega); aux = vec4(-1.0, 0.0, max(abs(omega.x), abs(omega.y)), 0.0); }`;

// The equations are those of pendulum_sim/core/physics.py, term by term.
const STEP = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D Y, A;
uniform vec4 body;  // m1, m2, L1, L2
uniform float grav, dt; uniform vec2 damp; uniform vec3 drive; // amplitude, frequency, phase
uniform int first, steps;
layout(location = 0) out vec4 y; layout(location = 1) out vec4 aux;
const float PI = 3.14159265358979;
vec4 f(float t, vec4 s) {
  float m1 = body.x, m2 = body.y, L1 = body.z, L2 = body.w, d = s.x - s.y, c = cos(d), sn = sin(d);
  float rel = s.w - s.z, q1 = -damp.x * s.z + damp.y * rel + drive.x * cos(drive.y * t + drive.z), q2 = -damp.y * rel;
  float a = (m1 + m2) * L1, b = m2 * L2 * c, cc = L1 * c;
  float r1 = -m2 * L2 * s.w * s.w * sn - (m1 + m2) * grav * sin(s.x) + q1 / L1;
  float r2 = L1 * s.z * s.z * sn - grav * sin(s.y) + q2 / (m2 * L2);
  float det = a * L2 - b * cc;
  return vec4(s.z, s.w, (r1 * L2 - b * r2) / det, (a * r2 - cc * r1) / det);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  y = texelFetch(Y, p, 0); aux = texelFetch(A, p, 0);
  for (int i = 0; i < steps; i++) {
    float t = float(first + i) * dt;
    vec2 k0 = floor((y.xy + PI) / (2.0 * PI));
    vec4 k1 = f(t, y), k2 = f(t + 0.5 * dt, y + 0.5 * dt * k1), k3 = f(t + 0.5 * dt, y + 0.5 * dt * k2), k4 = f(t + dt, y + dt * k3);
    y += dt / 6.0 * (k1 + 2.0 * k2 + 2.0 * k3 + k4);
    if (aux.x < 0.0 && (abs(y.x) > PI || abs(y.y) > PI)) aux.x = float(first + i + 1) * dt;
    vec2 k = abs(floor((y.xy + PI) / (2.0 * PI)) - k0);
    aux.y += k.x + k.y;
    aux.z = max(aux.z, max(abs(y.z), abs(y.w)));
  }
}`;

export const GPU_OBSERVABLES = ["first_flip", "rotations", "max_omega"];
/** Below this pixel width (rad) neighbouring pixels start to share a 32-bit angle. */
export const MIN_PIXEL = 2e-6;

export class GpuMap {
  /** A GpuMap, or null when WebGL2 float rendering is missing. */
  static create() {
    try {
      const gl = document.createElement("canvas").getContext("webgl2", { antialias: false, depth: false, powerPreference: "high-performance" });
      if (!gl || !gl.getExtension("EXT_color_buffer_float")) return null;
      return new GpuMap(gl);
    } catch { return null; }
  }

  constructor(gl) {
    this.gl = gl;
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    this.name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    /** Drawn by the processor, so slower than the Python engine. */
    this.software = /swiftshader|llvmpipe|software|basic render/i.test(this.name);
    this.init = this.program(INIT); this.step = this.program(STEP);
    this.sets = [0, 1].map(() => ({ y: gl.createTexture(), a: gl.createTexture(), fb: gl.createFramebuffer() }));
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    this.n = 0; this.perPass = 8; this.job = 0;
  }

  program(frag) {
    const { gl } = this, pr = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(pr, s);
    }
    gl.linkProgram(pr);
    if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(pr, i); u[name] = gl.getUniformLocation(pr, name); }
    return { pr, u };
  }

  resize(nx, ny) {
    if (this.nx === nx && this.ny === ny) return;
    const { gl } = this;
    this.nx = nx; this.ny = ny;
    for (const s of this.sets) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.fb);
      [s.y, s.a].forEach((tex, i) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, nx, ny, 0, gl.RGBA, gl.FLOAT, null);
        for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
      });
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("this GPU cannot render to 32-bit float textures");
    }
  }

  read(observable) {
    const { gl, nx, ny } = this, raw = new Float32Array(4 * nx * ny), out = new Float32Array(nx * ny);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sets[this.n].fb);
    gl.readBuffer(gl.COLOR_ATTACHMENT1);
    gl.readPixels(0, 0, nx, ny, gl.RGBA, gl.FLOAT, raw); // bottom row first, like the maps
    const k = GPU_OBSERVABLES.indexOf(observable);
    for (let i = 0; i < out.length; i++) { const v = raw[4 * i + k]; out[i] = k === 0 && v < 0 ? NaN : v; }
    return out;
  }

  /** Compute a map. `spec` is the body of a Python map job. onFrame(data, done
   *  fraction) shows it filling in. A newer call supersedes this one (null). */
  async map(spec, onFrame = null) {
    const { gl } = this, my = ++this.job, D = Math.PI / 180, { nx, ny, dt } = spec, ph = spec.config.physical;
    const total = Math.round(spec.t_max / dt), [xr, yr] = [spec.theta1_range, spec.theta2_range];
    this.resize(nx, ny);
    gl.viewport(0, 0, nx, ny);
    gl.useProgram(this.init.pr);
    const I = this.init.u, U = this.step.u;
    gl.uniform2f(I.centre, ((xr[0] + xr[1]) / 2) * D, ((yr[0] + yr[1]) / 2) * D);
    gl.uniform2f(I.size, (xr[1] - xr[0]) * D, (yr[1] - yr[0]) * D);
    gl.uniform2f(I.res, nx, ny); gl.uniform2f(I.omega, spec.omega1 || 0, spec.omega2 || 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sets[0].fb); this.n = 0;
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.useProgram(this.step.pr);
    gl.uniform1i(U.Y, 0); gl.uniform1i(U.A, 1);
    gl.uniform4f(U.body, ph.m1, ph.m2, ph.L1, ph.L2); gl.uniform1f(U.grav, ph.g); gl.uniform1f(U.dt, dt);
    gl.uniform2f(U.damp, ph.damping1, ph.damping2); gl.uniform3f(U.drive, ph.drive_amplitude, ph.drive_frequency, ph.drive_phase);
    const px = new Float32Array(4);
    let done = 0, shown = performance.now();
    while (done < total) {
      const frame = performance.now();
      do { // short passes, so a slow GPU never blocks the page or trips its watchdog
        const steps = Math.min(this.perPass, total - done), from = this.sets[this.n], to = this.sets[1 - this.n], tick = performance.now();
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, from.y); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, from.a);
        gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
        gl.uniform1i(U.first, done); gl.uniform1i(U.steps, steps);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.readBuffer(gl.COLOR_ATTACHMENT0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, px); // wait for this pass
        const ms = performance.now() - tick;
        this.n = 1 - this.n; done += steps;
        this.perPass = Math.max(1, Math.min(400, Math.round(this.perPass * Math.max(0.3, Math.min(2, 5 / Math.max(ms, 0.2))))));
      } while (done < total && performance.now() - frame < 10);
      if (done < total && onFrame && performance.now() - shown > 90) { onFrame(this.read(spec.observable), done / total); shown = performance.now(); }
      await new Promise((r) => requestAnimationFrame(r));
      if (my !== this.job) return null;
      if (gl.isContextLost()) throw new Error("the GPU was reset");
    }
    return this.read(spec.observable);
  }

  stop() { this.job++; }
  destroy() { this.stop(); this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}

/** How well a preview matches the Python map of the same grid. Flip times count
 *  as equal within one integration step; other values within 1%. */
export function compare(gpu, ref, observable, dt) {
  let same = 0;
  for (let i = 0; i < ref.length; i++) {
    const a = gpu[i], b = ref[i], na = !Number.isFinite(a), nb = !Number.isFinite(b);
    if (na || nb) same += na && nb ? 1 : 0;
    else if (observable === "first_flip") same += Math.abs(a - b) <= 1.5 * dt ? 1 : 0;
    else if (observable === "rotations") same += a === b ? 1 : 0;
    else same += Math.abs(a - b) <= 0.01 * Math.max(1e-6, Math.abs(b)) ? 1 : 0;
  }
  return same / ref.length;
}
