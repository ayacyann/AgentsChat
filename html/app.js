(function (global) {
  'use strict';

  if (global.__PROMO_APP_LOADED__) { return; }
  global.__PROMO_APP_LOADED__ = true;

  var doc = global.document;
  if (!doc) { return; }

  var DATA = global.PROMO_DATA || {};
  var HTML = doc.documentElement;
  var state = {
    booted: false,
    theme: 'dark',
    reduced: false,
    gravity: true,
    scene: '',
    sceneLabel: '',
    paused: false,
    renderer: '',
    physicsReady: false,
    physicsStage: null,
    physicsEventsBound: false,
    steps: [],
    stepButtons: [],
    stepPanels: [],
    roundtableRoot: null,
    currentStep: 0,
    playing: false,
    drawerOpen: false,
    lastFocus: null,
    activeSection: '',
    featureCategory: 'all',
    featureCards: [],
    faqItems: [],
    copyLive: null,
    copyAnnounceTimer: null,
    revealObserver: null
  };
  var els = {};
  var timers = {};
  var featuresById = {};

  function toArray(list) {
    return Array.prototype.slice.call(list || []);
  }

  function qsa(selector, root) {
    try {
      return toArray((root || doc).querySelectorAll(selector));
    } catch (err) {
      return [];
    }
  }

  function qs(selector, root) {
    try {
      return (root || doc).querySelector(selector);
    } catch (err) {
      return null;
    }
  }

  function first(selectors, root) {
    for (var i = 0; i < selectors.length; i++) {
      var node = qs(selectors[i], root);
      if (node) { return node; }
    }
    return null;
  }

  function all(selectors, root) {
    var out = [];
    for (var i = 0; i < selectors.length; i++) {
      var nodes = qsa(selectors[i], root);
      for (var j = 0; j < nodes.length; j++) {
        if (out.indexOf(nodes[j]) === -1) { out.push(nodes[j]); }
      }
    }
    return out;
  }

  function byId(id) {
    try { return doc.getElementById(id); } catch (err) { return null; }
  }

  function closest(node, selector) {
    if (!node || node.nodeType !== 1) { return null; }
    if (node.closest) {
      try { return node.closest(selector); } catch (err) { return null; }
    }
    var cur = node;
    while (cur) {
      try {
        if (cur.matches && cur.matches(selector)) { return cur; }
      } catch (err) {}
      cur = cur.parentElement;
    }
    return null;
  }

  function isControl(node) {
    if (!node || node.nodeType !== 1) { return false; }
    if (node === HTML || node === doc.body) { return false; }
    var tag = node.tagName;
    if (tag === 'BUTTON' || tag === 'A' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'LABEL' || tag === 'SUMMARY') { return true; }
    var role = node.getAttribute('role');
    if (role === 'button' || role === 'switch' || role === 'tab' || role === 'checkbox') { return true; }
    if (node.hasAttribute('tabindex')) { return true; }
    if (node.classList && (node.classList.contains('hud-btn') || node.classList.contains('scene-btn') || node.classList.contains('toggle-btn') || node.classList.contains('filter-btn'))) { return true; }
    return false;
  }

  function filterControls(nodes) {
    return nodes.filter(function (node) { return isControl(node); });
  }

  function bindActivate(node, handler) {
    if (!node) { return; }
    node.addEventListener('click', handler);
    var tag = node.tagName;
    if (tag !== 'BUTTON' && tag !== 'A' && tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'SUMMARY') {
      node.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
          event.preventDefault();
          handler(event);
        }
      });
    }
  }

  function firstAttr(node, names) {
    if (!node || !node.getAttribute) { return null; }
    for (var i = 0; i < names.length; i++) {
      if (node.hasAttribute(names[i])) {
        var value = node.getAttribute(names[i]);
        return value === null ? '' : value;
      }
    }
    return null;
  }

  function getNodeValue(node, names) {
    var raw = firstAttr(node, names);
    if (raw !== null) {
      raw = String(raw).trim();
      if (raw !== '' && raw !== 'true') { return raw; }
    }
    if (node && node.value !== undefined && node.value !== null) {
      var value = String(node.value).trim();
      if (value !== '') { return value; }
    }
    return raw === null ? '' : raw;
  }

  function setText(node, text) {
    if (!node || text === null || text === undefined) { return; }
    if (node.nodeType !== 1) { return; }
    var tag = node.tagName;
    if (tag === 'CANVAS' || tag === 'IMG' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') { return; }
    if (state.physicsStage && (node === state.physicsStage || node.contains(state.physicsStage))) { return; }
    var next = String(text);
    if (node.textContent !== next) { node.textContent = next; }
  }

  function storageGet(key) {
    try {
      if (global.localStorage) { return global.localStorage.getItem(key); }
    } catch (err) {}
    return null;
  }

  function storageSet(key, value) {
    try {
      if (global.localStorage) { global.localStorage.setItem(key, value); }
    } catch (err) {}
  }

  function safe(label, fn) {
    try {
      return fn();
    } catch (err) {
      if (global.console && typeof global.console.warn === 'function') {
        try { global.console.warn('[PROMO_APP] ' + label + ':', err); } catch (ignore) {}
      }
      return null;
    }
  }

  function padNumber(number) {
    return (number < 10 ? '0' : '') + number;
  }

  function parseGravityValue(raw) {
    var value = String(raw === null || raw === undefined ? '' : raw).trim().toLowerCase();
    if (value === '' || value === 'toggle' || value === 'auto') { return null; }
    if (value === 'zero' || value === 'off' || value === '0' || value === 'false' || value === 'none' || value === '零重力' || value === '无重力') { return false; }
    return true;
  }

  function normalizeRenderer(raw) {
    if (raw === null || raw === undefined) { return ''; }
    var value = String(raw).trim().toLowerCase();
    if (value === '') { return ''; }
    if (value.indexOf('webgl') !== -1 || value.indexOf('three') !== -1) { return 'WebGL 3D'; }
    if (value.indexOf('canvas') !== -1 || value.indexOf('2d') !== -1) { return 'Canvas 2D 降级'; }
    if (value.indexOf('static') !== -1 || value.indexOf('fallback') !== -1 || value.indexOf('降级') !== -1) { return '静态低频'; }
    if (value.indexOf('init') !== -1 || value.indexOf('准备') !== -1) { return '初始化中'; }
    return '';
  }

  function callPhysics(method, args) {
    var api = global.AgentsChatPhysics;
    if (!api || typeof api[method] !== 'function') { return false; }
    try {
      api[method].apply(api, args || []);
      return true;
    } catch (err) {
      return false;
    }
  }

  function readReducedPreference() {
    var stored = storageGet('crewvela-reduced-motion');
    if (stored === '1') { return true; }
    if (stored === '0') { return false; }
    try {
      if (global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches) { return true; }
    } catch (err) {}
    return false;
  }

  function applyReducedRoot() {
    var on = !!state.reduced;
    HTML.setAttribute('data-reduced-motion', on ? 'true' : 'false');
    HTML.classList.toggle('reduce-motion', on);
    HTML.classList.toggle('reduced-motion', on);
    if (doc.body) {
      doc.body.classList.toggle('reduce-motion', on);
      doc.body.classList.toggle('reduced-motion', on);
    }
  }

  function getMotionControls() {
    return filterControls(all(['[data-reduced-motion]', '[data-reduce-motion]', '[data-motion-toggle]', '#reduced-motion-toggle', '#reduce-motion', '[data-motion-preference]']));
  }

  function syncMotionControls() {
    var controls = getMotionControls();
    controls.forEach(function (control) {
      if (control.tagName === 'INPUT' && control.type === 'checkbox') {
        control.checked = state.reduced;
      } else if (control.getAttribute('role') === 'switch') {
        control.setAttribute('aria-checked', state.reduced ? 'true' : 'false');
      } else {
        control.setAttribute('aria-pressed', state.reduced ? 'true' : 'false');
      }
      control.classList.toggle('is-active', state.reduced);
    });
    all(['[data-reduced-label]', '[data-motion-label]', '[data-reduced-state]']).forEach(function (node) {
      setText(node, state.reduced ? '减少动效' : '标准动效');
    });
  }

  function setReduced(on, persist) {
    state.reduced = !!on;
    if (persist) { storageSet('crewvela-reduced-motion', state.reduced ? '1' : '0'); }
    applyReducedRoot();
    syncMotionControls();
    if (state.reduced) {
      stopRoundtablePlay();
      revealAll();
    }
    if (state.physicsReady) { applyPhysicsReduced(state.reduced); }
    syncPhysicsStatus();
  }

  function initMotionControls() {
    var controls = getMotionControls();
    controls.forEach(function (control) {
      bindActivate(control, function () { setReduced(!state.reduced, true); });
    });
    syncMotionControls();
  }

  function applyTheme(theme, persist) {
    state.theme = theme === 'light' ? 'light' : 'dark';
    HTML.setAttribute('data-theme', state.theme);
    try { HTML.style.colorScheme = state.theme; } catch (err) {}
    if (persist) { storageSet('crewvela-theme', state.theme); }

    var nextLabel = state.theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    var toggles = all(['[data-theme-toggle]', '#theme-toggle', '.theme-toggle']);
    toggles.forEach(function (toggle) {
      toggle.setAttribute('aria-label', nextLabel);
      toggle.setAttribute('title', nextLabel);
      toggle.setAttribute('aria-pressed', state.theme === 'light' ? 'true' : 'false');
      if (toggle.getAttribute('role') === 'switch') { toggle.setAttribute('aria-checked', state.theme === 'light' ? 'true' : 'false'); }
      if (toggle.tagName === 'INPUT' && toggle.type === 'checkbox') { toggle.checked = state.theme === 'light'; }
    });
    all(['[data-theme-label]', '[data-theme-current]']).forEach(function (node) {
      setText(node, state.theme === 'dark' ? '深色' : '浅色');
    });
    all(['[data-theme-next]']).forEach(function (node) {
      setText(node, state.theme === 'dark' ? '浅色' : '深色');
    });
    if (state.physicsReady) { callPhysics('setTheme', [state.theme]); }
  }

  function initTheme() {
    var stored = storageGet('crewvela-theme');
    var initial = (stored === 'light' || stored === 'dark') ? stored : (HTML.getAttribute('data-theme') || 'dark');
    applyTheme(initial, false);
    var toggles = all(['[data-theme-toggle]', '#theme-toggle', '.theme-toggle']);
    toggles.forEach(function (toggle) {
      bindActivate(toggle, function () { applyTheme(state.theme === 'dark' ? 'light' : 'dark', true); });
    });
  }

  function bindPhysicsEvents() {
    if (state.physicsEventsBound) { return; }
    state.physicsEventsBound = true;
    var names = [
      'agentschat:physics-ready',
      'agentschat:physics-state',
      'agentschat:physics-status',
      'agentschat:physics-mode',
      'agentschat:physics-render',
      'agentschat:physics-renderer',
      'agentschat:physics-paused',
      'agentschat:physics-gravity',
      'agentschat:physics-scene',
      'physics:ready',
      'physics:state'
    ];
    names.forEach(function (name) {
      global.addEventListener(name, handlePhysicsEvent);
    });
  }

  function absorbPhysicsState(info) {
    if (!info) { return; }
    if (typeof info === 'string') {
      var normalized = normalizeRenderer(info);
      if (normalized) { state.renderer = normalized; }
      return;
    }
    if (typeof info === 'boolean' || typeof info === 'number') { return; }
    if (typeof info !== 'object') { return; }

    var rawRenderer = info.renderer || info.renderMode || info.render || info.backend || info.engine || info.mode;
    if (rawRenderer) {
      var renderer = normalizeRenderer(rawRenderer);
      if (renderer) { state.renderer = renderer; }
    }
    if (typeof info.scene === 'string' && info.scene.trim() !== '') {
      state.scene = info.scene;
      state.sceneLabel = getSceneLabel(state.scene);
    }
    var gravity = info.gravity;
    if (gravity === undefined) { gravity = info.gravityMode; }
    if (typeof gravity === 'boolean') {
      state.gravity = gravity;
    } else if (gravity !== undefined && gravity !== null) {
      var parsed = parseGravityValue(gravity);
      if (parsed !== null) { state.gravity = parsed; }
    }
    var paused = info.paused;
    if (paused === undefined) { paused = info.pause; }
    if (typeof paused === 'boolean') {
      state.paused = paused;
    } else if (paused === 'true' || paused === 'false') {
      state.paused = paused === 'true';
    }
  }

  function handlePhysicsEvent(event) {
    state.physicsReady = true;
    var detail = event.detail;
    var type = event.type || '';
    if (typeof detail === 'boolean') {
      if (type.indexOf('pause') !== -1) { state.paused = detail; }
      if (type.indexOf('gravity') !== -1) { state.gravity = detail; }
    } else if (typeof detail === 'string') {
      if (type.indexOf('scene') !== -1) {
        state.scene = detail;
        state.sceneLabel = getSceneLabel(detail);
      } else {
        var renderer = normalizeRenderer(detail);
        if (renderer) { state.renderer = renderer; }
      }
    } else if (detail) {
      absorbPhysicsState(detail);
    }
    detectRendererFromDom();
    syncHudControls();
    syncPhysicsStatus();
  }

  function detectRendererFromDom() {
    var nodes = [];
    if (state.physicsStage) {
      nodes.push(state.physicsStage);
      var canvas = qs('canvas', state.physicsStage);
      if (canvas) { nodes.push(canvas); }
    }
    var attrs = ['data-renderer', 'data-render-mode', 'data-physics-renderer', 'data-backend', 'data-engine'];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      for (var j = 0; j < attrs.length; j++) {
        if (node.hasAttribute(attrs[j])) {
          var renderer = normalizeRenderer(node.getAttribute(attrs[j]));
          if (renderer) { state.renderer = renderer; return; }
        }
      }
      if (node.classList) {
        if (node.classList.contains('webgl') || node.classList.contains('three')) { state.renderer = 'WebGL 3D'; return; }
        if (node.classList.contains('canvas-2d') || node.classList.contains('fallback-2d')) { state.renderer = 'Canvas 2D 降级'; return; }
      }
    }
  }

  function pollPhysicsState() {
    var api = global.AgentsChatPhysics;
    if (api) {
      var info = null;
      try {
        if (typeof api.getState === 'function') { info = api.getState(); }
        else if (typeof api.getStatus === 'function') { info = api.getStatus(); }
      } catch (err) { info = null; }
      if (info) { absorbPhysicsState(info); }
    }
    detectRendererFromDom();
    syncHudControls();
    syncPhysicsStatus();
  }

  function startPhysicsPolling() {
    if (timers.physicsPoll) { return; }
    timers.physicsPoll = global.setInterval(function () { safe('physicsPoll', pollPhysicsState); }, 900);
  }

  function getSceneValue(node) {
    return getNodeValue(node, ['data-scene', 'data-physics-scene', 'data-scene-switch', 'data-value']);
  }

  function getSceneLabel(scene) {
    if (!scene) { return '默认场景'; }
    var buttons = els.sceneBtns || [];
    for (var i = 0; i < buttons.length; i++) {
      if (getSceneValue(buttons[i]) === scene) {
        var label = buttons[i].textContent ? buttons[i].textContent.replace(/\s+/g, ' ').trim() : '';
        if (label) { return label; }
      }
    }
    return scene;
  }

  function applyPhysicsGravity(on) {
    if (callPhysics('setGravity', [on])) { return true; }
    if (callPhysics('setGravityMode', [on ? 'gravity' : 'zero'])) { return true; }
    return false;
  }

  function applyPhysicsReduced(on) {
    if (!state.physicsReady) { return; }
    if (callPhysics('setReducedMotion', [on])) { return; }
    if (callPhysics('setReduced', [on])) { return; }
    var api = global.AgentsChatPhysics;
    if (api && state.physicsStage && typeof api.destroy === 'function' && typeof api.init === 'function') {
      callPhysics('destroy', []);
      state.physicsReady = false;
      initPhysicsStage();
      syncHudControls();
      syncPhysicsStatus();
    }
  }

  function pulsePhysics(tone) {
    var value = tone === null || tone === undefined ? 'clay' : String(tone).trim();
    if (value === '' || value === 'true' || value === '1') { value = 'clay'; }
    if (callPhysics('pulse', [value])) { return true; }
    if (callPhysics('pulse', [{ type: value, tone: value, strength: 1 }])) { return true; }
    return false;
  }

  function initPhysicsStage() {
    var api = global.AgentsChatPhysics;
    var stage = state.physicsStage;
    if (!stage) {
      state.physicsReady = false;
      state.renderer = '舞台不可用';
      return;
    }
    if (!api || typeof api.init !== 'function') {
      state.physicsReady = false;
      if (!state.renderer) { state.renderer = '静态低频'; }
      return;
    }
    var options = {
      theme: state.theme,
      reducedMotion: state.reduced,
      gravity: state.gravity,
      paused: state.paused
    };
    if (state.scene) { options.scene = state.scene; }
    var result = null;
    try {
      result = api.init(stage, options);
    } catch (err) {
      state.physicsReady = false;
      state.renderer = '静态低频';
      return;
    }
    state.physicsReady = true;
    if (result) { absorbPhysicsState(result); }
    detectRendererFromDom();
    if (state.theme) { callPhysics('setTheme', [state.theme]); }
    if (state.scene) { callPhysics('setScene', [state.scene]); }
    applyPhysicsGravity(state.gravity);
    callPhysics('setPaused', [state.paused]);
  }

  function syncHudControls() {
    (els.gravityBtns || []).forEach(function (btn) {
      var raw = firstAttr(btn, ['data-gravity-mode', 'data-physics-gravity', 'data-gravity']);
      var active;
      if (raw === null || String(raw).trim() === '' || raw === 'toggle') {
        active = state.gravity;
      } else {
        var parsed = parseGravityValue(raw);
        active = parsed === null ? state.gravity : parsed === state.gravity;
      }
      if (btn.tagName === 'INPUT' && btn.type === 'checkbox') {
        btn.checked = state.gravity;
      } else {
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      }
      btn.classList.toggle('is-active', active);
    });

    (els.sceneBtns || []).forEach(function (btn) {
      var value = getSceneValue(btn);
      if (!value) { return; }
      var active = value === state.scene;
      if (btn.tagName === 'INPUT') {
        btn.checked = active;
      } else {
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        btn.setAttribute('aria-current', active ? 'true' : 'false');
      }
      btn.classList.toggle('is-active', active);
    });

    (els.pauseBtns || []).forEach(function (btn) {
      if (btn.tagName === 'INPUT' && btn.type === 'checkbox') {
        btn.checked = state.paused;
      } else {
        btn.setAttribute('aria-pressed', state.paused ? 'true' : 'false');
      }
      btn.classList.toggle('is-active', state.paused);
    });

    syncMotionControls();
  }

  function syncPhysicsStatus() {
    var renderer = state.renderer;
    if (!renderer) {
      if (!state.physicsStage) { renderer = '舞台不可用'; }
      else if (!global.AgentsChatPhysics) { renderer = '物理引擎未加载'; }
      else if (state.physicsReady) { renderer = '运行中'; }
      else { renderer = '未启动'; }
    }
    var sceneLabel = state.scene ? (state.sceneLabel || state.scene) : '默认场景';
    var full = renderer + ' · ' + sceneLabel + ' · ' + (state.gravity ? '重力开启' : '零重力') + ' · ' + (state.paused ? '已暂停' : '运行中') + ' · ' + (state.reduced ? '减少动效' : '标准动效');
    all(['[data-physics-status]', '[data-physics-state]', '[data-render-status]', '[data-physics-render-status]']).forEach(function (node) { setText(node, full); });
    all(['[data-render-mode]', '[data-physics-renderer]', '[data-renderer-label]']).forEach(function (node) { setText(node, renderer); });
    all(['[data-scene-label]', '[data-current-scene]']).forEach(function (node) { setText(node, sceneLabel); });
    all(['[data-gravity-label]', '[data-gravity-state]']).forEach(function (node) { setText(node, state.gravity ? '重力开启' : '零重力'); });
    all(['[data-pause-label]']).forEach(function (node) { setText(node, state.paused ? '恢复' : '暂停'); });
    all(['[data-pause-state]']).forEach(function (node) { setText(node, state.paused ? '已暂停' : '运行中'); });
    all(['[data-reduced-label]', '[data-reduced-state]']).forEach(function (node) { setText(node, state.reduced ? '减少动效' : '标准动效'); });
  }

  function setGravityMode(on, applyPhysics) {
    state.gravity = !!on;
    if (applyPhysics) { applyPhysicsGravity(state.gravity); }
    syncHudControls();
    syncPhysicsStatus();
  }

  function setPausedMode(paused) {
    state.paused = !!paused;
    callPhysics('setPaused', [state.paused]);
    syncHudControls();
    syncPhysicsStatus();
  }

  function setSceneMode(scene, label) {
    if (!scene) { return; }
    state.scene = scene;
    state.sceneLabel = label || getSceneLabel(scene);
    callPhysics('setScene', [scene]);
    syncHudControls();
    syncPhysicsStatus();
  }

  function initPhysicsHud() {
    state.physicsStage = first(['[data-physics-stage]', '#physics-stage', '#physics', '[data-physics-root]', '.physics-stage']);
    els.sceneBtns = filterControls(all(['[data-scene]', '[data-physics-scene]', '[data-scene-switch]', '.scene-btn']));
    els.gravityBtns = filterControls(all(['[data-gravity-mode]', '[data-physics-gravity]', '[data-gravity]', '#gravity-toggle', '#gravity-mode-toggle']));
    els.pulseBtns = filterControls(all(['[data-physics-pulse]', '[data-pulse]', '#pulse-btn', '#physics-pulse']));
    els.pauseBtns = filterControls(all(['[data-physics-pause]', '[data-pause]', '[data-pause-toggle]', '#pause-toggle', '#physics-pause']));

    var activeScene = null;
    (els.sceneBtns || []).forEach(function (btn) {
      if (!activeScene && (btn.classList.contains('is-active') || btn.getAttribute('aria-pressed') === 'true' || btn.getAttribute('aria-current') === 'true')) { activeScene = btn; }
    });
    if (activeScene) {
      var activeSceneValue = getSceneValue(activeScene);
      if (activeSceneValue) {
        state.scene = activeSceneValue;
        state.sceneLabel = getSceneLabel(activeSceneValue);
      }
    }
    if (!state.scene && state.physicsStage) {
      state.scene = state.physicsStage.getAttribute('data-scene') || state.physicsStage.getAttribute('data-physics-scene') || '';
    }
    if (!state.scene && els.sceneBtns && els.sceneBtns.length) {
      var firstScene = getSceneValue(els.sceneBtns[0]);
      if (firstScene) { state.scene = firstScene; state.sceneLabel = getSceneLabel(firstScene); }
    }

    var activeGravity = null;
    (els.gravityBtns || []).forEach(function (btn) {
      if (!activeGravity && (btn.classList.contains('is-active') || btn.getAttribute('aria-pressed') === 'true')) { activeGravity = btn; }
    });
    if (activeGravity) {
      var rawGravity = firstAttr(activeGravity, ['data-gravity-mode', 'data-physics-gravity', 'data-gravity']);
      if (rawGravity !== null && String(rawGravity).trim() !== '') {
        var parsedGravity = parseGravityValue(rawGravity);
        if (parsedGravity !== null) { state.gravity = parsedGravity; }
      }
    }

    (els.gravityBtns || []).forEach(function (btn) {
      bindActivate(btn, function () {
        var raw = firstAttr(btn, ['data-gravity-mode', 'data-physics-gravity', 'data-gravity']);
        var next;
        if ((els.gravityBtns || []).length === 1) {
          next = !state.gravity;
        } else if (raw === null || String(raw).trim() === '' || raw === 'toggle') {
          next = !state.gravity;
        } else {
          var parsed = parseGravityValue(raw);
          next = parsed === null ? !state.gravity : parsed;
        }
        setGravityMode(next, true);
      });
    });

    (els.sceneBtns || []).forEach(function (btn) {
      bindActivate(btn, function (event) {
        if (event && event.preventDefault && btn.tagName === 'A') { event.preventDefault(); }
        var value = getSceneValue(btn);
        if (value) {
          var label = btn.textContent ? btn.textContent.replace(/\s+/g, ' ').trim() : '';
          setSceneMode(value, label);
        }
      });
    });

    (els.pulseBtns || []).forEach(function (btn) {
      bindActivate(btn, function () {
        var tone = firstAttr(btn, ['data-physics-pulse', 'data-pulse', 'data-tone']);
        pulsePhysics(tone === null ? 'clay' : tone);
      });
    });

    (els.pauseBtns || []).forEach(function (btn) {
      bindActivate(btn, function () { setPausedMode(!state.paused); });
    });

    initPhysicsStage();
    bindPhysicsEvents();
    syncHudControls();
    syncPhysicsStatus();
    startPhysicsPolling();
  }

  function renderFeatures() {
    var grid = first(['[data-feature-grid]', '#feature-grid', '.feature-grid']);
    if (!grid) { return; }
    if (qs('[data-feature-card], .feature-card', grid)) { return; }
    var features = DATA.features || [];
    if (!features.length) { return; }
    features.forEach(function (feature) {
      var card = doc.createElement('article');
      card.className = 'feature-card';
      card.setAttribute('data-feature-card', feature.id || '');
      card.setAttribute('data-category', feature.category || 'all');
      if (feature.tag) {
        var tag = doc.createElement('span');
        tag.className = 'feature-tag';
        tag.textContent = feature.tag;
        card.appendChild(tag);
      }
      var title = doc.createElement('h3');
      title.className = 'feature-title';
      title.textContent = feature.title || '';
      card.appendChild(title);
      var summary = doc.createElement('p');
      summary.className = 'feature-summary';
      summary.textContent = feature.summary || '';
      card.appendChild(summary);
      if (feature.points && feature.points.length) {
        var list = doc.createElement('ul');
        list.className = 'feature-points';
        feature.points.forEach(function (point) {
          var item = doc.createElement('li');
          item.textContent = point;
          list.appendChild(item);
        });
        card.appendChild(list);
      }
      if (feature.source) {
        var source = doc.createElement('small');
        source.className = 'feature-source';
        source.textContent = '来源：' + feature.source;
        card.appendChild(source);
      }
      grid.appendChild(card);
    });
  }

  function renderFeatureFilters() {
    var wrap = first(['[data-feature-filters]', '[data-feature-filter-list]', '#feature-filters', '.feature-filters']);
    if (!wrap) { return; }
    if (qs('button, [data-feature-filter]', wrap)) { return; }
    var categories = DATA.categories || [];
    categories.forEach(function (category) {
      var button = doc.createElement('button');
      button.type = 'button';
      button.className = 'filter-btn';
      button.setAttribute('data-feature-filter', category.id);
      button.setAttribute('aria-pressed', category.id === 'all' ? 'true' : 'false');
      if (category.id === 'all') { button.classList.add('is-active'); }
      button.textContent = category.label || category.id;
      wrap.appendChild(button);
    });
  }

  function renderFamilies() {
    var grid = first(['[data-family-grid]', '[data-families]', '#family-grid', '.family-grid', '.families-grid']);
    if (!grid) { return; }
    if (qs('[data-family-card], .family-card', grid)) { return; }
    var families = DATA.families || [];
    if (!families.length) { return; }
    families.forEach(function (family, index) {
      var card = doc.createElement('article');
      card.className = 'family-card';
      card.setAttribute('data-family-card', family.id || '');
      var number = doc.createElement('span');
      number.className = 'family-index';
      number.textContent = padNumber(index + 1);
      card.appendChild(number);
      var name = doc.createElement('h3');
      name.className = 'family-name';
      name.textContent = family.name || '';
      card.appendChild(name);
      var meta = doc.createElement('div');
      meta.className = 'family-meta';
      if (family.protocol) {
        var protocol = doc.createElement('span');
        protocol.className = 'family-protocol';
        protocol.textContent = '协议：' + family.protocol;
        meta.appendChild(protocol);
      }
      if (family.engine) {
        var engine = doc.createElement('span');
        engine.className = 'family-engine';
        engine.textContent = '引擎：' + family.engine;
        meta.appendChild(engine);
      }
      card.appendChild(meta);
      grid.appendChild(card);
    });
  }

  function renderRoles() {
    var grid = first(['[data-role-grid]', '[data-roles]', '#role-grid', '.role-grid']);
    if (!grid) { return; }
    if (qs('[data-role-card], .role-card', grid)) { return; }
    var roles = DATA.roles || [];
    if (!roles.length) { return; }
    roles.forEach(function (role, index) {
      var card = doc.createElement('article');
      card.className = 'role-card';
      card.setAttribute('data-role-card', '');
      var number = doc.createElement('span');
      number.className = 'role-index';
      number.textContent = padNumber(index + 1);
      card.appendChild(number);
      var name = doc.createElement('h3');
      name.textContent = role.name || '';
      card.appendChild(name);
      var duty = doc.createElement('p');
      duty.textContent = role.duty || '';
      card.appendChild(duty);
      grid.appendChild(card);
    });
  }

  function renderCommands() {
    var wrap = first(['[data-command-list]', '[data-commands]', '#command-list', '.command-list']);
    if (!wrap) { return; }
    if (qs('[data-command-card], .command-card', wrap)) { return; }
    var commands = DATA.commands || [];
    if (!commands.length) { return; }
    commands.forEach(function (item) {
      var id = item.id || ('command-' + Math.random().toString(36).slice(2));
      var codeId = 'command-' + id;
      var card = doc.createElement('div');
      card.className = 'command-card';
      card.setAttribute('data-command-card', id);
      var head = doc.createElement('div');
      head.className = 'command-head';
      var label = doc.createElement('span');
      label.className = 'command-label';
      label.textContent = item.label || '';
      head.appendChild(label);
      var copy = doc.createElement('button');
      copy.type = 'button';
      copy.className = 'copy-button';
      copy.setAttribute('data-copy-target', codeId);
      copy.setAttribute('data-copy-command', item.command || '');
      copy.setAttribute('aria-label', '复制命令：' + (item.label || item.command || ''));
      copy.textContent = '复制';
      head.appendChild(copy);
      card.appendChild(head);
      var pre = doc.createElement('pre');
      pre.className = 'command-code';
      var code = doc.createElement('code');
      code.id = codeId;
      code.textContent = item.command || '';
      pre.appendChild(code);
      card.appendChild(pre);
      if (item.note) {
        var note = doc.createElement('p');
        note.className = 'command-note';
        note.textContent = item.note;
        card.appendChild(note);
      }
      wrap.appendChild(card);
    });
  }

  function renderFaq() {
    var wrap = first(['[data-faq-list]', '[data-faq-items]', '#faq-list', '.faq-list']);
    if (!wrap) { return; }
    if (qs('[data-faq-item], .faq-item', wrap)) { return; }
    var faq = DATA.faq || [];
    if (!faq.length) { return; }
    faq.forEach(function (entry, index) {
      var item = doc.createElement('div');
      item.className = 'faq-item';
      item.id = 'faq-item-' + index;
      item.setAttribute('data-faq-item', '');
      var trigger = doc.createElement('button');
      trigger.type = 'button';
      trigger.className = 'faq-question';
      trigger.id = 'faq-trigger-' + index;
      trigger.setAttribute('data-faq-trigger', '');
      trigger.setAttribute('aria-expanded', index === 0 ? 'true' : 'false');
      trigger.setAttribute('aria-controls', 'faq-panel-' + index);
      var title = doc.createElement('span');
      title.textContent = entry.q || '';
      trigger.appendChild(title);
      var icon = doc.createElement('span');
      icon.className = 'faq-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '+';
      trigger.appendChild(icon);
      item.appendChild(trigger);
      var panel = doc.createElement('div');
      panel.className = 'faq-panel';
      panel.id = 'faq-panel-' + index;
      panel.setAttribute('data-faq-panel', '');
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-labelledby', 'faq-trigger-' + index);
      panel.hidden = index !== 0;
      var answer = doc.createElement('p');
      answer.textContent = entry.a || '';
      panel.appendChild(answer);
      if (entry.source) {
        var source = doc.createElement('small');
        source.className = 'faq-source';
        source.textContent = '来源：' + entry.source;
        panel.appendChild(source);
      }
      item.appendChild(panel);
      if (index === 0) {
        item.classList.add('is-open');
        panel.classList.add('is-open');
      }
      wrap.appendChild(item);
    });
  }

  function renderRoundtableSteps() {
    var wrap = first(['[data-roundtable-steps]', '[data-roundtable-step-list]', '#roundtable-steps', '.roundtable-steps']);
    if (!wrap) { return; }
    if (qs('[data-roundtable-step], .roundtable-step, [data-roundtable-step-button]', wrap)) { return; }
    var steps = (DATA.roundtable && DATA.roundtable.steps) || [];
    if (!steps.length) { return; }
    steps.forEach(function (step, index) {
      var button = doc.createElement('button');
      button.type = 'button';
      button.className = 'roundtable-step';
      button.setAttribute('data-roundtable-step', String(index));
      button.setAttribute('data-step-id', step.id || '');
      var number = doc.createElement('span');
      number.className = 'roundtable-step-index';
      number.textContent = padNumber(index + 1);
      button.appendChild(number);
      var label = doc.createElement('span');
      label.className = 'roundtable-step-label';
      label.textContent = step.stage || step.title || '';
      button.appendChild(label);
      wrap.appendChild(button);
    });
  }

  function fillMeta() {
    var meta = DATA.meta || {};
    all(['[data-promo-version]']).forEach(function (node) { setText(node, meta.version || '0.5.6'); });
    all(['[data-promo-brand]']).forEach(function (node) { setText(node, meta.brand || 'CrewVela'); });
    all(['[data-promo-channel]']).forEach(function (node) { setText(node, meta.channel || ''); });
    all(['[data-demo-notice]', '[data-promo-notice]']).forEach(function (node) {
      if (!node.textContent || node.textContent.trim() === '') { setText(node, meta.demoNotice || (DATA.notices && DATA.notices.demo) || ''); }
    });
  }

  function renderAll() {
    featuresById = {};
    (DATA.features || []).forEach(function (feature) { if (feature && feature.id) { featuresById[feature.id] = feature; } });
    renderFeatures();
    renderFeatureFilters();
    renderFamilies();
    renderRoles();
    renderCommands();
    renderFaq();
    renderRoundtableSteps();
    fillMeta();
  }

  function resolveCategory(raw) {
    var value = String(raw === null || raw === undefined ? '' : raw).trim();
    if (value === '' || value === 'all' || value === '全部' || value === 'all-features') { return 'all'; }
    var categories = DATA.categories || [];
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === value || categories[i].label === value) { return categories[i].id; }
    }
    return value;
  }

  function getFilterValue(button) {
    var raw = firstAttr(button, ['data-feature-filter', 'data-feature-category-filter', 'data-filter', 'data-category']);
    if (raw === null || String(raw).trim() === '') { raw = button.textContent || ''; }
    return resolveCategory(raw);
  }

  function getCardCategories(card, index) {
    var raw = firstAttr(card, ['data-feature-category', 'data-category', 'data-categories', 'data-features']);
    var cats = [];
    if (raw !== null && String(raw).trim() !== '') {
      String(raw).split(',').forEach(function (part) {
        var value = resolveCategory(part);
        if (value && cats.indexOf(value) === -1) { cats.push(value); }
      });
    }
    var id = card.getAttribute('data-feature-card') || card.getAttribute('data-feature');
    if (!cats.length && id && featuresById[id]) {
      cats.push(resolveCategory(featuresById[id].category));
    }
    if (!cats.length) {
      var titleNode = qs('h3, .feature-title, .card-title', card);
      var title = titleNode ? titleNode.textContent.trim() : '';
      var features = DATA.features || [];
      for (var i = 0; i < features.length; i++) {
        if (features[i].title === title) { cats.push(resolveCategory(features[i].category)); break; }
      }
    }
    var features = DATA.features || [];
    if (!cats.length && features.length && state.featureCards.length === features.length && features[index]) {
      cats.push(resolveCategory(features[index].category));
    }
    if (!cats.length) { cats.push('all'); }
    return cats;
  }

  function applyFeatureFilter(category, activeButton) {
    var filter = resolveCategory(category);
    state.featureCategory = filter;
    var cards = state.featureCards || [];
    var shown = 0;
    cards.forEach(function (card, index) {
      var cats = getCardCategories(card, index);
      var visible = filter === 'all' || cats.indexOf(filter) !== -1 || cats.indexOf('all') !== -1;
      if (visible) { shown++; }
      card.hidden = !visible;
      card.style.display = visible ? '' : 'none';
      card.classList.toggle('is-filtered-out', !visible);
      card.classList.toggle('is-filter-visible', visible);
      if (visible && card.hasAttribute('data-reveal')) { revealNode(card); }
    });
    all(['[data-feature-count]']).forEach(function (node) {
      setText(node, '显示 ' + shown + ' / ' + cards.length + ' 项');
    });
    all(['[data-feature-empty]']).forEach(function (node) { node.hidden = shown !== 0; });
    var buttons = els.filterButtons || [];
    buttons.forEach(function (button) {
      var value = getFilterValue(button);
      var active = value === filter;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
    if (activeButton) { activeButton.classList.add('is-active'); }
  }

  function initFeatureFilter() {
    state.featureCards = all(['[data-feature-card]', '.feature-card']);
    var buttons = all(['[data-feature-filter]', '[data-feature-category-filter]', '.feature-filter']);
    if (!buttons.length) { buttons = all(['[data-feature-filters] button', '.feature-filters button', '.filter-bar button']); }
    els.filterButtons = filterControls(buttons);
    els.filterButtons.forEach(function (button) {
      bindActivate(button, function (event) {
        if (event && event.preventDefault && button.tagName === 'A') { event.preventDefault(); }
        applyFeatureFilter(getFilterValue(button), button);
      });
    });
    var initial = 'all';
    for (var i = 0; i < els.filterButtons.length; i++) {
      if (els.filterButtons[i].classList.contains('is-active') || els.filterButtons[i].getAttribute('aria-pressed') === 'true') {
        initial = getFilterValue(els.filterButtons[i]);
        break;
      }
    }
    applyFeatureFilter(initial, null);
  }

  function resolveFaqPanel(item, trigger) {
    var id = trigger.getAttribute('aria-controls');
    if (id) {
      var byIdentifier = byId(id);
      if (byIdentifier) { return byIdentifier; }
    }
    return qs('[data-faq-panel], .faq-answer, .faq-panel, .faq-content', item);
  }

  function setFaqOpen(item, open) {
    if (!item) { return; }
    if (item.tagName === 'DETAILS') {
      item.open = !!open;
      return;
    }
    var triggers = all(['[data-faq-trigger]', '.faq-question', '.faq-trigger'], item);
    if (!triggers.length) {
      var single = first(['[aria-expanded]'], item);
      if (single) { triggers.push(single); }
    }
    item.classList.toggle('is-open', !!open);
    item.setAttribute('data-open', open ? 'true' : 'false');
    triggers.forEach(function (trigger) {
      trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      var panel = resolveFaqPanel(item, trigger);
      if (panel) {
        panel.hidden = !open;
        panel.classList.toggle('is-open', !!open);
        panel.setAttribute('aria-hidden', open ? 'false' : 'true');
      }
    });
  }

  function toggleFaqItem(item, trigger) {
    var isOpen = trigger.getAttribute('aria-expanded') === 'true' || item.classList.contains('is-open');
    var next = !isOpen;
    (state.faqItems || []).forEach(function (other) {
      if (other !== item) { setFaqOpen(other, false); }
    });
    setFaqOpen(item, next);
  }

  function initFaq() {
    state.faqItems = all(['[data-faq-item]', '.faq-item']);
    if (!state.faqItems.length) { return; }
    state.faqItems.forEach(function (item) {
      if (item.tagName === 'DETAILS') {
        item.addEventListener('toggle', function () {
          if (!item.open) { return; }
          state.faqItems.forEach(function (other) {
            if (other !== item) { setFaqOpen(other, false); }
          });
        });
      }
    });
    doc.addEventListener('click', function (event) {
      var trigger = closest(event.target, '[data-faq-trigger], .faq-question, .faq-trigger');
      if (!trigger) { return; }
      var item = closest(trigger, '[data-faq-item], .faq-item');
      if (!item || item.tagName === 'DETAILS') { return; }
      event.preventDefault();
      toggleFaqItem(item, trigger);
    });
  }

  function getCopyText(trigger) {
    var names = ['data-copy-command', 'data-command', 'data-copy-text', 'data-copy'];
    for (var i = 0; i < names.length; i++) {
      if (trigger.hasAttribute(names[i])) {
        var raw = trigger.getAttribute(names[i]);
        if (raw !== null) {
          raw = String(raw).trim();
          if (raw !== '' && raw !== 'true' && raw !== '1') { return raw; }
        }
      }
    }
    var targetId = trigger.getAttribute('data-copy-target') || trigger.getAttribute('aria-controls');
    if (targetId) {
      var target = targetId.charAt(0) === '#' ? qs(targetId) : byId(targetId);
      if (target) {
        var targetText = (target.textContent || '').trim();
        if (targetText) { return targetText; }
      }
    }
    var card = closest(trigger, '[data-command-card], .command-card');
    if (card) {
      var code = qs('code, pre, [data-command-text]', card);
      if (code) {
        var cardText = (code.textContent || '').trim();
        if (cardText) { return cardText; }
      }
    }
    var parent = trigger.parentElement;
    if (parent) {
      var nearCode = qs('code, pre', parent);
      if (nearCode) {
        var nearText = (nearCode.textContent || '').trim();
        if (nearText) { return nearText; }
      }
    }
    return (trigger.textContent || '').trim();
  }

  function copyToClipboard(text) {
    return new Promise(function (resolve, reject) {
      var done = false;
      function ok() {
        if (done) { return; }
        done = true;
        resolve();
      }
      function fail() {
        if (done) { return; }
        done = true;
        reject(new Error('copy_failed'));
      }
      function fallback() {
        if (!doc.body) { fail(); return; }
        var previous = doc.activeElement;
        var area = doc.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
        doc.body.appendChild(area);
        var copied = false;
        try {
          area.focus();
          area.select();
          if (area.setSelectionRange) { area.setSelectionRange(0, text.length); }
          copied = doc.execCommand('copy');
        } catch (err) {
          copied = false;
        }
        try { doc.body.removeChild(area); } catch (err) {}
        if (previous && previous.focus) {
          try { previous.focus(); } catch (err) {}
        }
        if (copied) { ok(); } else { fail(); }
      }
      var nav = global.navigator;
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        var result;
        try { result = nav.clipboard.writeText(text); } catch (err) { fallback(); return; }
        if (result && typeof result.then === 'function') {
          result.then(ok, fallback);
        } else {
          ok();
        }
        return;
      }
      fallback();
    });
  }

  function announceCopy(message, isError) {
    var live = state.copyLive;
    if (live) {
      live.classList.toggle('is-error', !!isError);
      if (state.copyAnnounceTimer) { global.clearTimeout(state.copyAnnounceTimer); }
      live.textContent = '';
      state.copyAnnounceTimer = global.setTimeout(function () {
        if (state.copyLive) { state.copyLive.textContent = message; }
        state.copyAnnounceTimer = null;
      }, 20);
    }
    all(['[data-copy-feedback]', '[data-copy-status]']).forEach(function (node) {
      if (node !== live) { setText(node, message); }
      node.classList.toggle('is-error', !!isError);
      node.classList.toggle('is-success', !isError);
    });
  }

  function restoreCopyUi(trigger) {
    trigger.classList.remove('is-copied', 'is-copy-error');
    trigger.removeAttribute('data-copied');
    if (trigger._promoCopyLabelNode) {
      trigger._promoCopyLabelNode.textContent = trigger._promoCopyLabelText || '复制';
      trigger._promoCopyLabelNode = null;
      trigger._promoCopyLabelText = '';
    } else if (trigger._promoCopyPlainText !== null && trigger._promoCopyPlainText !== undefined) {
      trigger.textContent = trigger._promoCopyPlainText;
      trigger._promoCopyPlainText = null;
    }
    if (trigger._promoCopyAria === null || trigger._promoCopyAria === undefined) {
      trigger.removeAttribute('aria-label');
    } else {
      trigger.setAttribute('aria-label', trigger._promoCopyAria);
    }
    trigger._promoCopyAria = null;
    trigger._promoCopyTimer = null;
  }

  function markCopySuccess(trigger, text) {
    if (trigger._promoCopyTimer) { global.clearTimeout(trigger._promoCopyTimer); }
    trigger.classList.add('is-copied');
    trigger.setAttribute('data-copied', 'true');
    trigger._promoCopyAria = trigger.getAttribute('aria-label');
    trigger._promoCopyLabelNode = null;
    trigger._promoCopyLabelText = '';
    trigger._promoCopyPlainText = null;
    var labelNode = qs('[data-copy-label]', trigger);
    var buttonish = trigger.tagName === 'BUTTON' || trigger.tagName === 'A' || trigger.getAttribute('role') === 'button' || trigger.classList.contains('copy-button') || trigger.classList.contains('copy-btn');
    if (labelNode) {
      trigger._promoCopyLabelNode = labelNode;
      trigger._promoCopyLabelText = labelNode.textContent;
      labelNode.textContent = '已复制';
    } else if (buttonish && trigger.children.length === 0) {
      trigger._promoCopyPlainText = trigger.textContent;
      trigger.textContent = '已复制';
    }
    trigger.setAttribute('aria-label', '已复制');
    announceCopy('已复制：' + text, false);
    trigger._promoCopyTimer = global.setTimeout(function () { restoreCopyUi(trigger); }, 1800);
  }

  function markCopyError(trigger) {
    if (trigger._promoCopyTimer) { global.clearTimeout(trigger._promoCopyTimer); }
    trigger.classList.add('is-copy-error');
    trigger._promoCopyAria = trigger._promoCopyAria === undefined ? trigger.getAttribute('aria-label') : trigger._promoCopyAria;
    announceCopy('复制失败，请手动选择命令文本后复制', true);
    trigger._promoCopyTimer = global.setTimeout(function () { restoreCopyUi(trigger); }, 2200);
  }

  function initCopy() {
    var live = first(['[data-copy-live]', '[data-copy-status]', '#copy-status', '[data-copy-feedback]']);
    if (!live) {
      live = doc.createElement('div');
      live.className = 'sr-only';
      live.setAttribute('data-copy-live', '');
      live.style.cssText = 'position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0;';
      if (doc.body) { doc.body.appendChild(live); }
    }
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    state.copyLive = live;

    doc.addEventListener('click', function (event) {
      var trigger = closest(event.target, '[data-copy-command], [data-copy-target], [data-copy-text], .copy-button, .copy-btn, [data-copy]');
      if (!trigger) { return; }
      if (trigger.disabled) { return; }
      var text = getCopyText(trigger);
      if (!text) {
        event.preventDefault();
        announceCopy('未找到可复制的命令', true);
        return;
      }
      event.preventDefault();
      copyToClipboard(text).then(function () {
        markCopySuccess(trigger, text);
      }, function () {
        markCopyError(trigger);
      });
    });
  }

  function revealNode(node) {
    if (!node || node.nodeType !== 1) { return; }
    node.classList.add('is-visible');
    node.classList.add('is-revealed');
    node.setAttribute('data-revealed', 'true');
  }

  function revealAll() {
    all(['[data-reveal]']).forEach(revealNode);
    if (state.revealObserver) {
      try { state.revealObserver.disconnect(); } catch (err) {}
      state.revealObserver = null;
    }
  }

  function initReveal() {
    var nodes = all(['[data-reveal]']);
    if (!nodes.length) { return; }
    if (state.reduced || !('IntersectionObserver' in global)) {
      revealAll();
      return;
    }
    var observer = new global.IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          revealNode(entry.target);
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.06 });
    state.revealObserver = observer;
    var viewport = global.innerHeight || HTML.clientHeight || 0;
    nodes.forEach(function (node) {
      var rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      if (rect && rect.top < viewport * 0.96 && rect.bottom > 0) {
        revealNode(node);
      } else {
        observer.observe(node);
      }
    });
  }

  function initYear() {
    var year = String(new Date().getFullYear());
    all(['[data-current-year]', '[data-promo-year]']).forEach(function (node) { setText(node, year); });
  }

  function getFocusable(root) {
    if (!root) { return []; }
    var nodes = qsa('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', root);
    return nodes.filter(function (node) {
      return node.offsetParent !== null || (node.getClientRects && node.getClientRects().length > 0);
    });
  }

  function setDrawerOpen(open, restoreFocus) {
    var drawer = els.navDrawer;
    var toggle = els.navToggle;
    if (!drawer && !toggle) { return; }
    open = !!open;
    if (open === state.drawerOpen) {
      if (!open && restoreFocus && state.lastFocus && state.lastFocus.focus) {
        try { state.lastFocus.focus(); } catch (err) {}
      }
      return;
    }
    if (open) {
      state.lastFocus = doc.activeElement || toggle;
    }
    state.drawerOpen = open;
    if (timers.drawerClose) { global.clearTimeout(timers.drawerClose); timers.drawerClose = null; }
    if (drawer) {
      if (open) {
        drawer.hidden = false;
        drawer.removeAttribute('hidden');
      }
      drawer.setAttribute('data-open', open ? 'true' : 'false');
      drawer.setAttribute('aria-hidden', open ? 'false' : 'true');
      if (open) {
        var raf = global.requestAnimationFrame || function (fn) { return global.setTimeout(fn, 0); };
        raf(function () { if (drawer) { drawer.classList.add('is-open'); } });
      } else {
        drawer.classList.remove('is-open');
        var delay = state.reduced ? 0 : 260;
        timers.drawerClose = global.setTimeout(function () {
          if (!state.drawerOpen && drawer) { drawer.hidden = true; }
          timers.drawerClose = null;
        }, delay);
      }
    }
    if (doc.body) { doc.body.classList.toggle('nav-open', open); }
    if (els.header) { els.header.classList.toggle('nav-open', open); }
    if (toggle) {
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      toggle.classList.toggle('is-active', open);
    }
    if (els.navBackdrop) {
      if (open) {
        els.navBackdrop.hidden = false;
        els.navBackdrop.classList.add('is-open');
      } else {
        els.navBackdrop.classList.remove('is-open');
        els.navBackdrop.hidden = true;
      }
    }
    if (open && drawer) {
      global.setTimeout(function () {
        if (!state.drawerOpen) { return; }
        var focusables = getFocusable(drawer);
        var target = focusables[0] || drawer;
        if (target && target.focus) {
          try { target.focus({ preventScroll: true }); } catch (err) { try { target.focus(); } catch (ignore) {} }
        }
      }, 40);
    } else if (!open && restoreFocus) {
      var back = state.lastFocus;
      if (!back || back === doc.body || !doc.contains(back)) { back = toggle; }
      if (back && back.focus) {
        try { back.focus({ preventScroll: true }); } catch (err) { try { back.focus(); } catch (ignore) {} }
      }
      state.lastFocus = null;
    }
  }

  function initNav() {
    els.header = first(['[data-site-header]', '#site-header', '.site-header']);
    els.navToggle = first(['[data-nav-toggle]', '[data-menu-toggle]', '#nav-toggle', '#menu-toggle', '.nav-toggle', '.menu-toggle']);
    els.navDrawer = first(['[data-nav-drawer]', '[data-mobile-nav]', '#nav-drawer', '#mobile-nav', '#mobile-menu', '.nav-drawer', '.mobile-nav']);
    els.navBackdrop = first(['[data-nav-backdrop]', '#nav-backdrop', '.nav-backdrop']);

    var links = all(['[data-nav-link]', '.site-nav a[href^="#"]', '.nav-links a[href^="#"]', '.nav-menu a[href^="#"]', '.nav-drawer a[href^="#"]', '#nav-drawer a[href^="#"]', '#mobile-nav a[href^="#"]']);
    var validLinks = [];
    var sections = [];
    var seen = {};
    links.forEach(function (link) {
      var href = link.getAttribute('href') || '';
      if (href.charAt(0) !== '#' || href.length < 2) { return; }
      var id = href.slice(1);
      var section = byId(id);
      if (!section) { return; }
      validLinks.push(link);
      if (!seen[id]) {
        seen[id] = true;
        sections.push({ id: id, el: section });
      }
    });
    sections.sort(function (a, b) {
      var aTop = a.el.getBoundingClientRect ? a.el.getBoundingClientRect().top : a.el.offsetTop;
      var bTop = b.el.getBoundingClientRect ? b.el.getBoundingClientRect().top : b.el.offsetTop;
      return aTop - bTop;
    });
    els.navLinks = validLinks;
    els.navSections = sections;

    function setActive(id) {
      state.activeSection = id || '';
      validLinks.forEach(function (link) {
        var href = link.getAttribute('href') || '';
        var active = href === '#' + id;
        link.classList.toggle('is-active', active);
        if (active) {
          link.setAttribute('aria-current', 'location');
        } else if (link.getAttribute('aria-current') === 'location') {
          link.removeAttribute('aria-current');
        }
      });
    }

    function update() {
      var scrollTop = global.pageYOffset || HTML.scrollTop || 0;
      if (els.header) {
        var scrolled = scrollTop > 12;
        els.header.classList.toggle('is-scrolled', scrolled);
        els.header.setAttribute('data-scrolled', scrolled ? 'true' : 'false');
      }
      if (!sections.length) { return; }
      var headerOffset = (els.header ? els.header.offsetHeight : 0) + 28;
      var activeId = sections[0].id;
      for (var i = 0; i < sections.length; i++) {
        var top = sections[i].el.getBoundingClientRect().top;
        if (top - headerOffset <= 0) { activeId = sections[i].id; } else { break; }
      }
      if (scrollTop + global.innerHeight >= HTML.scrollHeight - 8) {
        activeId = sections[sections.length - 1].id;
      }
      if (activeId !== state.activeSection) { setActive(activeId); }
    }

    var ticking = false;
    function onScroll() {
      if (ticking) { return; }
      ticking = true;
      var raf = global.requestAnimationFrame || function (fn) { return global.setTimeout(fn, 16); };
      raf(function () { ticking = false; update(); });
    }
    try { global.addEventListener('scroll', onScroll, { passive: true }); } catch (err) { global.addEventListener('scroll', onScroll, false); }
    global.addEventListener('resize', function () {
      if (global.innerWidth >= 900 && state.drawerOpen) { setDrawerOpen(false, false); }
      onScroll();
    });

    if (els.navToggle) {
      bindActivate(els.navToggle, function () { setDrawerOpen(!state.drawerOpen, false); });
    }
    if (els.navBackdrop) {
      bindActivate(els.navBackdrop, function () { setDrawerOpen(false, true); });
    }
    if (els.navDrawer) {
      els.navDrawer.addEventListener('click', function (event) {
        var link = closest(event.target, 'a[href]');
        if (link && els.navDrawer.contains(link)) { setDrawerOpen(false, false); }
      });
    }
    doc.addEventListener('click', function (event) {
      if (!state.drawerOpen) { return; }
      if (els.navDrawer && els.navDrawer.contains(event.target)) { return; }
      if (els.navToggle && els.navToggle.contains(event.target)) { return; }
      if (els.navBackdrop && els.navBackdrop.contains(event.target)) { return; }
      setDrawerOpen(false, false);
    });
    doc.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && state.drawerOpen) {
        event.preventDefault();
        setDrawerOpen(false, true);
        return;
      }
      if (event.key === 'Tab' && state.drawerOpen && els.navDrawer) {
        var focusables = getFocusable(els.navDrawer);
        if (!focusables.length) { event.preventDefault(); return; }
        var firstNode = focusables[0];
        var lastNode = focusables[focusables.length - 1];
        var active = doc.activeElement;
        if (event.shiftKey) {
          if (active === firstNode || !els.navDrawer.contains(active)) {
            event.preventDefault();
            try { lastNode.focus(); } catch (err) {}
          }
        } else if (active === lastNode) {
          event.preventDefault();
          try { firstNode.focus(); } catch (err) {}
        }
      }
    });
    update();
  }

  function getRoundtableTotal() {
    return state.steps.length || state.stepButtons.length || state.stepPanels.length || 0;
  }

  function detectOneBased(nodes, attrs, total) {
    if (!nodes.length || !total) { return false; }
    var hasZero = false;
    var hasTotal = false;
    var numericCount = 0;
    for (var i = 0; i < nodes.length; i++) {
      var raw = firstAttr(nodes[i], attrs);
      if (raw === null) { return false; }
      raw = String(raw).trim();
      if (raw === '' || raw === 'true') { continue; }
      var number = Number(raw);
      if (isNaN(number) || !isFinite(number)) { return false; }
      numericCount++;
      if (number === 0) { hasZero = true; }
      if (number === total) { hasTotal = true; }
    }
    return numericCount === nodes.length && !hasZero && hasTotal;
  }

  function resolveStepNodeIndex(node, order, oneBased, attrs, total) {
    var raw = firstAttr(node, attrs);
    var fallback = Math.max(0, Math.min(Math.max(0, total - 1), order));
    if (raw === null) { return fallback; }
    raw = String(raw).trim();
    if (raw === '' || raw === 'true') { return fallback; }
    for (var i = 0; i < state.steps.length; i++) {
      if (state.steps[i] && state.steps[i].id === raw) { return i; }
    }
    var number = Number(raw);
    if (!isNaN(number) && isFinite(number)) {
      var value = oneBased ? number - 1 : number;
      if (value >= 0 && value < total) { return value; }
    }
    return fallback;
  }

  function setStepField(selector, value, activePanel) {
    if (value === null || value === undefined) { return; }
    qsa(selector).forEach(function (node) {
      var panel = closest(node, '[data-roundtable-panel]');
      if (panel && panel !== activePanel) { return; }
      setText(node, value);
    });
  }

  function eachStepList(selector, activePanel, callback) {
    qsa(selector).forEach(function (node) {
      var panel = closest(node, '[data-roundtable-panel]');
      if (panel && panel !== activePanel) { return; }
      callback(node);
    });
  }

  function renderStepList(container, items) {
    if (!container || !items) { return; }
    container.textContent = '';
    if (!items.length) { return; }
    var tag = container.tagName;
    if (tag === 'P' || tag === 'SPAN') {
      container.textContent = items.join('；');
      return;
    }
    var useList = tag === 'UL' || tag === 'OL';
    items.forEach(function (item) {
      var text = typeof item === 'string' ? item : (item && item.text ? item.text : String(item));
      var node = doc.createElement(useList ? 'li' : 'div');
      node.className = 'roundtable-point';
      node.textContent = text;
      container.appendChild(node);
    });
  }

  function renderStepMessages(container, messages) {
    if (!container || !messages) { return; }
    container.textContent = '';
    if (!messages.length) { return; }
    var useList = container.tagName === 'UL' || container.tagName === 'OL';
    messages.forEach(function (message) {
      if (!message) { return; }
      var side = message.side === 'right' || message.side === 'user' || message.side === 'main' ? 'right' : 'left';
      var row = doc.createElement(useList ? 'li' : 'div');
      row.className = 'roundtable-message roundtable-message--' + side + ' is-' + side;
      var author = doc.createElement('span');
      author.className = 'roundtable-message-author';
      author.textContent = message.from || '';
      row.appendChild(author);
      var text = doc.createElement('p');
      text.className = 'roundtable-message-text';
      text.textContent = message.text || '';
      row.appendChild(text);
      container.appendChild(row);
    });
  }

  function updateRoundtableFields(step, index, activePanel, total) {
    var counter = (index + 1) + ' / ' + total;
    setStepField('[data-roundtable-current]', counter, activePanel);
    setStepField('[data-roundtable-step-current]', counter, activePanel);
    setStepField('[data-roundtable-index]', padNumber(index + 1), activePanel);
    setStepField('[data-roundtable-notice]', (DATA.roundtable && DATA.roundtable.notice) || (DATA.notices && DATA.notices.roundtable) || '', activePanel);
    if (!step) { return; }
    setStepField('[data-roundtable-title]', step.title || '', activePanel);
    setStepField('[data-roundtable-step-title]', step.title || '', activePanel);
    setStepField('[data-roundtable-stage]', step.stage || '', activePanel);
    setStepField('[data-roundtable-step-stage]', step.stage || '', activePanel);
    setStepField('[data-roundtable-actor]', step.actor || '', activePanel);
    setStepField('[data-roundtable-actor-name]', step.actor || '', activePanel);
    setStepField('[data-roundtable-status]', step.status || '', activePanel);
    setStepField('[data-roundtable-step-status]', step.status || '', activePanel);
    setStepField('[data-roundtable-summary]', step.summary || '', activePanel);
    setStepField('[data-roundtable-description]', step.summary || '', activePanel);
    setStepField('[data-roundtable-note]', step.note || (DATA.roundtable && DATA.roundtable.notice) || '', activePanel);

    if (step.details && step.details.length) {
      eachStepList('[data-roundtable-points], [data-roundtable-details]', activePanel, function (node) {
        renderStepList(node, step.details);
      });
    }
    if (step.lenses && step.lenses.length) {
      eachStepList('[data-roundtable-lenses]', activePanel, function (node) {
        renderStepList(node, step.lenses);
      });
    }
    if (step.messages) {
      eachStepList('[data-roundtable-messages], [data-roundtable-chat]', activePanel, function (node) {
        renderStepMessages(node, step.messages);
      });
    }
  }

  function updateRoundtableProgress(index, total) {
    var percent = total > 0 ? Math.round(((index + 1) / total) * 100) : 0;
    all(['[data-roundtable-progress]']).forEach(function (node) {
      node.setAttribute('aria-valuemin', '0');
      node.setAttribute('aria-valuemax', String(total));
      node.setAttribute('aria-valuenow', String(index + 1));
      node.setAttribute('data-progress', String(percent));
      try { node.style.setProperty('--progress', String(percent / 100)); } catch (err) {}
      if (node.children.length === 0) { node.style.width = percent + '%'; }
    });
  }

  function showRoundtableStep(index, options) {
    var total = getRoundtableTotal();
    if (!total) { return; }
    var next = Number(index);
    if (isNaN(next) || !isFinite(next)) { next = 0; }
    next = Math.max(0, Math.min(total - 1, Math.round(next)));
    state.currentStep = next;
    var step = state.steps[next] || null;
    (state.stepButtons || []).forEach(function (button) {
      var active = button._promoStepIndex === next;
      button.classList.toggle('is-active', active);
      if (active) { button.setAttribute('aria-current', 'step'); } else if (button.getAttribute('aria-current') === 'step') { button.removeAttribute('aria-current'); }
    });
    var activePanel = null;
    (state.stepPanels || []).forEach(function (panel) {
      var active = panel._promoStepIndex === next;
      if (active) { activePanel = panel; }
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
      panel.setAttribute('aria-hidden', active ? 'false' : 'true');
    });
    updateRoundtableFields(step, next, activePanel, total);
    updateRoundtableProgress(next, total);
    var shouldPulse = options && options.pulse !== undefined ? options.pulse : true;
    if (shouldPulse) { pulsePhysics(step && step.tone ? step.tone : 'clay'); }
  }

  function updatePlayUi() {
    var buttons = all(['[data-roundtable-play]', '#roundtable-play', '.roundtable-play']);
    buttons.forEach(function (button) {
      var label = state.playing ? '暂停演练' : '播放演练';
      button.classList.toggle('is-playing', state.playing);
      button.setAttribute('aria-pressed', state.playing ? 'true' : 'false');
      button.setAttribute('aria-label', label);
      var labelNode = qs('[data-roundtable-play-label]', button);
      if (labelNode) {
        setText(labelNode, label);
      } else if (button.children.length === 0) {
        setText(button, label);
      }
    });
  }

  function stopRoundtablePlay() {
    if (timers.roundtablePlay) {
      global.clearInterval(timers.roundtablePlay);
      timers.roundtablePlay = null;
    }
    if (state.playing) {
      state.playing = false;
      updatePlayUi();
    }
  }

  function toggleRoundtablePlay() {
    if (state.playing) { stopRoundtablePlay(); return; }
    var total = getRoundtableTotal();
    if (!total) { return; }
    if (state.currentStep >= total - 1) { showRoundtableStep(0, { pulse: true }); }
    state.playing = true;
    updatePlayUi();
    if (timers.roundtablePlay) { global.clearInterval(timers.roundtablePlay); }
    timers.roundtablePlay = global.setInterval(function () {
      if (!state.playing) { return; }
      var count = getRoundtableTotal();
      if (!count || state.currentStep >= count - 1) { stopRoundtablePlay(); return; }
      showRoundtableStep(state.currentStep + 1, { pulse: true });
    }, state.reduced ? 4200 : 2800);
  }

  function initRoundtable() {
    state.steps = (DATA.roundtable && DATA.roundtable.steps) || [];
    var root = first(['[data-roundtable]', '#roundtable-demo', '#roundtable', '.roundtable-demo']);
    state.roundtableRoot = root || doc;
    var stepSelectors = ['[data-roundtable-step]', '.roundtable-step', '[data-roundtable-step-button]'];
    var panelSelectors = ['[data-roundtable-panel]', '.roundtable-panel'];
    var buttons = all(stepSelectors, state.roundtableRoot);
    if (!buttons.length && state.roundtableRoot !== doc) { buttons = all(stepSelectors, doc); }
    var panels = all(panelSelectors, state.roundtableRoot);
    if (!panels.length && state.roundtableRoot !== doc) { panels = all(panelSelectors, doc); }
    var total = state.steps.length || buttons.length || panels.length;
    state.stepButtons = buttons;
    state.stepPanels = panels;

    var buttonAttrs = ['data-roundtable-step', 'data-step', 'data-roundtable-step-button'];
    var panelAttrs = ['data-roundtable-panel', 'data-step'];
    var buttonsOneBased = detectOneBased(buttons, buttonAttrs, total);
    var panelsOneBased = detectOneBased(panels, panelAttrs, total);

    buttons.forEach(function (button, index) {
      var idx = resolveStepNodeIndex(button, index, buttonsOneBased, buttonAttrs, total);
      button._promoStepIndex = idx;
      bindActivate(button, function (event) {
        if (event && event.preventDefault && button.tagName === 'A') { event.preventDefault(); }
        stopRoundtablePlay();
        showRoundtableStep(idx, { pulse: true });
      });
    });
    panels.forEach(function (panel, index) {
      panel._promoStepIndex = resolveStepNodeIndex(panel, index, panelsOneBased, panelAttrs, total);
    });

    var prev = first(['[data-roundtable-prev]', '#roundtable-prev', '.roundtable-prev'], state.roundtableRoot) || first(['[data-roundtable-prev]', '#roundtable-prev', '.roundtable-prev']);
    var next = first(['[data-roundtable-next]', '#roundtable-next', '.roundtable-next'], state.roundtableRoot) || first(['[data-roundtable-next]', '#roundtable-next', '.roundtable-next']);
    var play = first(['[data-roundtable-play]', '#roundtable-play', '.roundtable-play'], state.roundtableRoot) || first(['[data-roundtable-play]', '#roundtable-play', '.roundtable-play']);
    var reset = first(['[data-roundtable-reset]', '#roundtable-reset', '.roundtable-reset'], state.roundtableRoot) || first(['[data-roundtable-reset]', '#roundtable-reset', '.roundtable-reset']);

    if (prev) {
      bindActivate(prev, function () {
        stopRoundtablePlay();
        showRoundtableStep(state.currentStep - 1, { pulse: true });
      });
    }
    if (next) {
      bindActivate(next, function () {
        stopRoundtablePlay();
        showRoundtableStep(state.currentStep + 1, { pulse: true });
      });
    }
    if (play) {
      bindActivate(play, function () { toggleRoundtablePlay(); });
    }
    if (reset) {
      bindActivate(reset, function () {
        stopRoundtablePlay();
        showRoundtableStep(0, { pulse: false });
      });
    }

    var stepsWrap = first(['[data-roundtable-steps]', '[data-roundtable-step-list]', '#roundtable-steps', '.roundtable-steps'], state.roundtableRoot);
    if (!stepsWrap) { stepsWrap = first(['[data-roundtable-steps]', '[data-roundtable-step-list]', '#roundtable-steps', '.roundtable-steps']); }
    if (stepsWrap) {
      stepsWrap.addEventListener('keydown', function (event) {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') { return; }
        if (event.target && (event.target.tagName === 'INPUT' || event.target.tagName === 'TEXTAREA')) { return; }
        stopRoundtablePlay();
        var delta = event.key === 'ArrowRight' ? 1 : -1;
        showRoundtableStep(state.currentStep + delta, { pulse: true });
      });
    }

    var initial = 0;
    for (var i = 0; i < buttons.length; i++) {
      if (buttons[i].classList.contains('is-active') || buttons[i].getAttribute('aria-current') === 'step') {
        initial = buttons[i]._promoStepIndex;
        break;
      }
    }
    updatePlayUi();
    showRoundtableStep(initial, { pulse: false });
  }

  function boot() {
    if (state.booted) { return; }
    state.booted = true;
    state.reduced = readReducedPreference();
    applyReducedRoot();
    safe('renderAll', renderAll);
    safe('initNav', initNav);
    safe('initTheme', initTheme);
    safe('initMotionControls', initMotionControls);
    safe('initPhysicsHud', initPhysicsHud);
    safe('initRoundtable', initRoundtable);
    safe('initFeatureFilter', initFeatureFilter);
    safe('initFaq', initFaq);
    safe('initCopy', initCopy);
    safe('initReveal', initReveal);
    safe('initYear', initYear);
  }

  var APP = {
    version: (DATA.meta && DATA.meta.version) || '0.5.6',
    __booted: false,
    boot: boot,
    showStep: function (index, pulse) {
      stopRoundtablePlay();
      showRoundtableStep(index, { pulse: pulse !== false });
    },
    setTheme: function (theme) { applyTheme(theme, true); },
    refreshPhysics: function () { pollPhysicsState(); },
    getState: function () {
      return {
        theme: state.theme,
        reducedMotion: state.reduced,
        gravity: state.gravity,
        scene: state.scene,
        paused: state.paused,
        renderer: state.renderer,
        physicsReady: state.physicsReady,
        roundtableStep: state.currentStep,
        playing: state.playing,
        featureCategory: state.featureCategory,
        drawerOpen: state.drawerOpen
      };
    },
    destroy: function () {
      if (timers.physicsPoll) { global.clearInterval(timers.physicsPoll); timers.physicsPoll = null; }
      stopRoundtablePlay();
      if (state.revealObserver) {
        try { state.revealObserver.disconnect(); } catch (err) {}
        state.revealObserver = null;
      }
      callPhysics('destroy', []);
      state.physicsReady = false;
    }
  };
  global.PROMO_APP = APP;

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', function () { APP.__booted = true; boot(); });
  } else {
    APP.__booted = true;
    boot();
  }
})(typeof window !== 'undefined' ? window : this);
