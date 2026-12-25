(function (global) {
  'use strict';

  var API = {};
  var active = null;
  var prefersReduced = false;
  try {
    prefersReduced = !!(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (_) {}

  var palette = {
    clay: ['#d97757', '#e08a6d', '#f0b09b', '#b85f43'],
    blue: ['#64a7d9', '#8bc4ee', '#b9def7', '#397cae'],
    green: ['#66bd82', '#91d6a4', '#bee9c8', '#378d55'],
    amber: ['#d9a13b', '#e8bd68', '#f4d99b', '#a97519']
  };

  function emit(name, detail) {
    try {
      global.dispatchEvent(new CustomEvent(name, { detail: detail }));
    } catch (_) {}
  }

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function random(a, b) { return a + Math.random() * (b - a); }
  function distance(a, b) {
    var dx = a.x - b.x, dy = a.y - b.y, dz = (a.z || 0) - (b.z || 0);
    return Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
  }

  function createState(container, options) {
    var reduced = prefersReduced || !!options.reducedMotion;
    var state = {
      container: container,
      options: options,
      mode: reduced ? 'static' : (options.mode || 'interactive'),
      scene: options.scene || 'roundtable',
      theme: options.theme || 'clay',
      paused: false,
      hidden: false,
      destroyed: false,
      raf: 0,
      last: 0,
      width: 0,
      height: 0,
      dpr: Math.min(global.devicePixelRatio || 1, 2),
      canvas: null,
      ctx: null,
      renderer: null,
      camera: null,
      world: null,
      nodes: [],
      pulses: [],
      listeners: [],
      drag: null,
      is3d: false
    };

    var names = options.agents || ['作者', '审查员', '执行员', '定稿人'];
    for (var i = 0; i < names.length; i++) {
      state.nodes.push({
        id: String(i), name: names[i],
        x: random(-.65, .65), y: random(-.42, .42), z: random(-.22, .22),
        vx: random(-.08, .08), vy: random(-.08, .08), vz: random(-.04, .04),
        r: .105, color: i, selected: false
      });
    }
    return state;
  }

  function setup2d(s) {
    var c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    c.style.display = 'block';
    c.style.width = '100%';
    c.style.height = '100%';
    c.style.touchAction = 'pan-y';
    s.canvas = c;
    s.ctx = c.getContext('2d', { alpha: true });
    s.container.appendChild(c);
    s.is3d = false;
  }

  function setup3d(s) {
    var THREE = global.THREE;
    if (!THREE || !global.WebGLRenderingContext) return false;
    try {
      s.world = new THREE.Scene();
      s.camera = new THREE.PerspectiveCamera(36, 1, .1, 100);
      s.camera.position.set(0, 0, 3.2);
      s.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      s.renderer.setPixelRatio(s.dpr);
      s.renderer.setClearColor(0x000000, 0);
      s.container.appendChild(s.renderer.domElement);
      s.canvas = s.renderer.domElement;
      s.is3d = true;
      s.nodes.forEach(function (n) {
        n.mesh = new THREE.Mesh(
          new THREE.SphereGeometry(n.r, 16, 12),
          new THREE.MeshBasicMaterial({ color: palette[s.theme][n.color % 4], transparent: true, opacity: .92 })
        );
        s.world.add(n.mesh);
      });
      return true;
    } catch (_) {
      if (s.renderer && s.renderer.dispose) s.renderer.dispose();
      s.renderer = null;
      return false;
    }
  }

  function resize(s) {
    if (!s || s.destroyed) return;
    var rect = s.container.getBoundingClientRect();
    s.width = Math.max(1, rect.width || s.container.clientWidth || 1);
    s.height = Math.max(1, rect.height || s.container.clientHeight || 1);
    if (s.is3d && s.renderer) {
      s.renderer.setSize(s.width, s.height, false);
      s.camera.aspect = s.width / s.height;
      s.camera.updateProjectionMatrix();
    } else if (s.canvas) {
      s.canvas.width = Math.round(s.width * s.dpr);
      s.canvas.height = Math.round(s.height * s.dpr);
    }
  }

  function step(s, dt) {
    if (s.paused || s.mode === 'static') return;
    var gravity = s.scene === 'gravity' ? -.12 : 0;
    s.nodes.forEach(function (n, i) {
      var ax = 0, ay = gravity, az = 0;
      s.nodes.forEach(function (m, j) {
        if (i === j) return;
        var dx = m.x - n.x, dy = m.y - n.y, dz = m.z - n.z;
        var d = Math.sqrt(dx * dx + dy * dy + dz * dz) || .01;
        var force = (d - .42) * .24;
        ax += dx / d * force; ay += dy / d * force; az += dz / d * force;
      });
      n.vx = (n.vx + ax * dt) * .995;
      n.vy = (n.vy + ay * dt) * .995;
      n.vz = (n.vz + az * dt) * .995;
      n.x += n.vx * dt; n.y += n.vy * dt; n.z += n.vz * dt;
      if (Math.abs(n.x) > .86) { n.x = clamp(n.x, -.86, .86); n.vx *= -.82; }
      if (Math.abs(n.y) > .62) { n.y = clamp(n.y, -.62, .62); n.vy *= -.82; }
      if (Math.abs(n.z) > .34) { n.z = clamp(n.z, -.34, .34); n.vz *= -.82; }
      if (n.mesh) n.mesh.position.set(n.x, n.y, n.z);
    });
    s.pulses = s.pulses.filter(function (p) { p.life -= dt; return p.life > 0; });
  }

  function draw2d(s, now) {
    var c = s.ctx, w = s.width, h = s.height;
    c.clearRect(0, 0, w, h);
    var colors = palette[s.theme] || palette.clay;
    s.pulses.forEach(function (p) {
      var a = s.nodes[p.from], b = s.nodes[p.to];
      if (!a || !b) return;
      var t = 1 - p.life / p.max, ax = (a.x * .42 + .5) * w, ay = (-a.y * .42 + .5) * h;
      var bx = (b.x * .42 + .5) * w, by = (-b.y * .42 + .5) * h;
      c.strokeStyle = colors[1]; c.globalAlpha = Math.max(0, p.life / p.max); c.lineWidth = 2;
      c.beginPath(); c.moveTo(ax, ay); c.lineTo(ax + (bx - ax) * t, ay + (by - ay) * t); c.stroke();
    });
    s.nodes.forEach(function (n, i) {
      var x = (n.x * .42 + .5) * w, y = (-n.y * .42 + .5) * h, r = Math.max(10, Math.min(w, h) * .055);
      c.globalAlpha = .16; c.fillStyle = colors[i % 4]; c.beginPath(); c.arc(x, y, r * 1.8, 0, Math.PI * 2); c.fill();
      c.globalAlpha = 1; c.fillStyle = colors[i % 4]; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#ffffff'; c.font = '12px sans-serif'; c.textAlign = 'center'; c.fillText(n.name, x, y + r + 17);
    });
    c.globalAlpha = 1;
  }

  function render(s, now) {
    if (s.destroyed) return;
    if (!s.last) s.last = now;
    var dt = Math.min(.05, (now - s.last) / 1000); s.last = now;
    step(s, dt * (s.hidden ? .2 : 1));
    if (s.is3d && s.renderer) s.renderer.render(s.world, s.camera); else draw2d(s, now);
    if (!s.paused) s.raf = global.requestAnimationFrame(render.bind(null, s));
  }

  function bind(s) {
    var onResize = function () { resize(s); };
    var onVisibility = function () { s.hidden = document.hidden; };
    global.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibility);
    s.listeners.push([global, 'resize', onResize], [document, 'visibilitychange', onVisibility]);
  }

  API.init = function (container, options) {
    if (active) active.destroyed ? (active = null) : active.destroy();
    if (!container || !container.appendChild) return null;
    var s = createState(container, options || {});
    active = s;
    if (!setup3d(s)) setup2d(s);
    bind(s); resize(s);
    emit('agentschat:physics-ready', { mode: s.is3d ? 'three' : 'canvas', reducedMotion: prefersReduced || !!s.options.reducedMotion });
    s.raf = global.requestAnimationFrame(render.bind(null, s));
    return API;
  };

  API.setScene = function (key) { if (active) active.scene = key || 'roundtable'; };
  API.setMode = function (key) { if (active) { active.mode = key || 'interactive'; if (!active.raf) active.raf = global.requestAnimationFrame(render.bind(null, active)); } };
  API.triggerPulse = function (payload) {
    if (!active) return;
    payload = payload || {};
    active.pulses.push({ from: +payload.from || 0, to: +payload.to || 1, life: 1, max: 1 });
    emit('agentschat:physics-state', { type: 'pulse', payload: payload });
  };
  API.setPaused = function (paused) {
    if (!active) return;
    active.paused = !!paused;
    if (!active.paused && !active.raf) active.raf = global.requestAnimationFrame(render.bind(null, active));
  };
  API.resize = function () { if (active) resize(active); };
  API.destroy = function () {
    if (!active) return;
    var s = active; s.destroyed = true;
    if (s.raf) global.cancelAnimationFrame(s.raf);
    s.listeners.forEach(function (x) { x[0].removeEventListener(x[1], x[2]); });
    if (s.renderer) { s.world && s.world.traverse(function (o) { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); }); s.renderer.dispose(); }
    if (s.canvas && s.canvas.parentNode) s.canvas.parentNode.removeChild(s.canvas);
    active = null;
    emit('agentschat:physics-state', { type: 'destroyed' });
  };

  global.AgentsChatPhysics = API;
}(window));
