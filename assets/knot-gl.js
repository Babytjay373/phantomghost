/* Phantom Ghost — live 3D tile: a chrome-glass torus knot, drag to rotate.
   Raw WebGL, no dependencies. Falls back to the still image if WebGL is unavailable. */
(function () {
  "use strict";
  var tile = document.querySelector("[data-knot]");
  if (!tile) return;
  var cv = tile.querySelector("canvas");
  var gl = cv && (cv.getContext("webgl", { antialias: true, alpha: true, premultipliedAlpha: true }) || null);
  if (!gl) return;

  /* ── geometry: (2,3) torus knot tube ── */
  var P = 2, Q = 3, SEG = 260, RAD = 30, TUBE = 0.3, SCALE = 0.42;
  function curve(u) { var r = Math.cos(Q * u) + 2; return [r * Math.cos(P * u) * SCALE, r * Math.sin(P * u) * SCALE, -Math.sin(Q * u) * SCALE]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function norm(a) { var l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
  var pos = [], nor = [], idx = [];
  for (var i = 0; i <= SEG; i++) {
    var u = (i / SEG) * Math.PI * 2, p1 = curve(u), p2 = curve(u + 0.01);
    var T = norm(sub(p2, p1)), B = norm(cross(T, add(p2, p1))), N = norm(cross(B, T));
    for (var j = 0; j <= RAD; j++) {
      var v = (j / RAD) * Math.PI * 2, c = Math.cos(v), s = Math.sin(v);
      var n = [c * N[0] + s * B[0], c * N[1] + s * B[1], c * N[2] + s * B[2]];
      pos.push(p1[0] + TUBE * SCALE * 2.2 * n[0], p1[1] + TUBE * SCALE * 2.2 * n[1], p1[2] + TUBE * SCALE * 2.2 * n[2]);
      nor.push(n[0], n[1], n[2]);
    }
  }
  for (var a = 0; a < SEG; a++) for (var b = 0; b < RAD; b++) {
    var k = a * (RAD + 1) + b, k2 = k + RAD + 1;
    idx.push(k, k2, k + 1, k + 1, k2, k2 + 1);
  }

  /* ── shaders ── */
  var VS = "attribute vec3 aP;attribute vec3 aN;uniform mat4 uM;uniform mat4 uR;varying vec3 vN;varying float vU;" +
           "void main(){vN=(uR*vec4(aN,0.)).xyz;vU=aP.x;gl_Position=uM*vec4(aP,1.);}";
  var FS = "precision mediump float;varying vec3 vN;uniform float uT;" +
    "vec3 env(vec3 r){float h=r.y*.5+.5;" +
    "vec3 c=mix(vec3(.015,.02,.035),vec3(.78,.88,.98),smoothstep(.38,.92,h));" +
    "c+=vec3(.86,.26,.38)*pow(max(dot(r,normalize(vec3(-.7,.25,.65))),0.),7.)*1.2;" +
    "c+=vec3(.96,.72,.28)*pow(max(dot(r,normalize(vec3(.75,-.15,.6))),0.),9.)*1.1;" +
    "c+=vec3(.5,.75,1.)*pow(max(dot(r,normalize(vec3(.1,.9,.3))),0.),14.)*.9;" +
    "c*=.78+.22*smoothstep(.88,1.,sin(r.x*7.+r.y*5.+uT*.3));return c;}" +
    "void main(){vec3 n=normalize(vN);vec3 v=vec3(0.,0.,1.);vec3 r=reflect(-v,n);" +
    "float f=pow(1.-max(dot(n,v),0.),3.);" +
    "vec3 col=env(r)*(.62+.55*f)+vec3(.55,.78,.95)*f*.5;" +
    "col=pow(col,vec3(.92));gl_FragColor=vec4(col,1.);}";
  function sh(t, src) { var s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; }
  var vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return;
  var prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
  gl.useProgram(prog);

  function buf(type, data, arr) { var b = gl.createBuffer(); gl.bindBuffer(type, b); gl.bufferData(type, data, gl.STATIC_DRAW); return b; }
  buf(gl.ARRAY_BUFFER, new Float32Array(pos));
  var aP = gl.getAttribLocation(prog, "aP"); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
  buf(gl.ARRAY_BUFFER, new Float32Array(nor));
  var aN = gl.getAttribLocation(prog, "aN"); gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 0, 0);
  buf(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx));
  var uM = gl.getUniformLocation(prog, "uM"), uR = gl.getUniformLocation(prog, "uR"), uT = gl.getUniformLocation(prog, "uT");
  gl.enable(gl.DEPTH_TEST); gl.clearColor(0, 0, 0, 0);

  /* ── tiny matrix helpers (column-major) ── */
  function rotXY(ax, ay) {
    var cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay);
    return [cy, sx * sy, -cx * sy, 0, 0, cx, sx, 0, sy, -sx * cy, cx * cy, 0, 0, 0, 0, 1];
  }
  function mul(a, b) { var o = new Array(16); for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) { var s = 0; for (var k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }
  function persp(fov, asp, n, f) { var t = 1 / Math.tan(fov / 2); return [t / asp, 0, 0, 0, 0, t, 0, 0, 0, 0, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]; }

  /* ── state + interaction ── */
  var yaw = 0.6, pitch = 0.35, vy = 0.004, vp = 0, drag = false, lx = 0, ly = 0, visible = true, t0 = performance.now();
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  cv.addEventListener("pointerdown", function (e) { drag = true; lx = e.clientX; ly = e.clientY; cv.setPointerCapture(e.pointerId); tile.classList.add("grabbing"); });
  cv.addEventListener("pointermove", function (e) {
    if (!drag) return;
    vy = (e.clientX - lx) * 0.008; vp = (e.clientY - ly) * 0.006;
    yaw += vy; pitch = Math.max(-1.2, Math.min(1.2, pitch + vp)); lx = e.clientX; ly = e.clientY;
    if (reduce) draw();
  });
  function up() { drag = false; tile.classList.remove("grabbing"); }
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);

  function resize() {
    var r = cv.getBoundingClientRect(), d = Math.min(window.devicePixelRatio || 1, 2);
    var w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
  }
  function draw() {
    resize();
    var asp = cv.width / cv.height, dist = 5.9 / Math.min(1, asp * 0.85);
    var view = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -dist, 1];
    var rot = rotXY(pitch, yaw);
    gl.uniformMatrix4fv(uR, false, new Float32Array(rot));
    gl.uniformMatrix4fv(uM, false, new Float32Array(mul(persp(0.62, asp, 0.1, 30), mul(view, rot))));
    gl.uniform1f(uT, (performance.now() - t0) / 1000);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
  }
  function frame() {
    if (visible) {
      if (!drag) { yaw += vy; vy += (0.004 - vy) * 0.03; vp *= 0.9; pitch += vp; }
      draw();
    }
    requestAnimationFrame(frame);
  }
  if ("IntersectionObserver" in window) new IntersectionObserver(function (en) { visible = en[0].isIntersecting; }, { threshold: 0.05 }).observe(tile);
  tile.classList.add("gl-on");
  draw();
  if (!reduce) requestAnimationFrame(frame);
  window.addEventListener("resize", function () { if (reduce) draw(); });
})();
