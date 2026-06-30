// Input handling: touch (virtual joystick, drag-look, action buttons) on
// iPhone/iPad, plus keyboard + mouse / pointer-lock on desktop.
(function (global) {
  'use strict';

  var PITCH_LIMIT = Math.PI / 2 - 0.02;

  function Controls(player, opts) {
    this.player = player;
    this.onBreak = opts.onBreak;
    this.onPlace = opts.onPlace;
    this.onSelect = opts.onSelect;

    this.move = { forward: 0, strafe: 0 };
    this.keys = {};
    this.isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;

    this.lookTouchId = null;
    this.lookLast = null;
    this.joyTouchId = null;
    this.joyOrigin = null;

    if (this.isTouch) this.setupTouch();
    this.setupKeyboard();
    this.setupMouse();
  }

  Controls.prototype.clampPitch = function () {
    var p = this.player;
    if (p.pitch > PITCH_LIMIT) p.pitch = PITCH_LIMIT;
    if (p.pitch < -PITCH_LIMIT) p.pitch = -PITCH_LIMIT;
  };

  // ---------------- Touch ----------------
  Controls.prototype.setupTouch = function () {
    var self = this;
    document.getElementById('touch-ui').classList.remove('hidden');

    var joystick = document.getElementById('joystick');
    var knob = document.getElementById('joystick-knob');
    var JOY_R = 50;

    function joyStart(e) {
      var t = e.changedTouches[0];
      self.joyTouchId = t.identifier;
      var r = joystick.getBoundingClientRect();
      self.joyOrigin = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      e.preventDefault();
    }
    joystick.addEventListener('touchstart', joyStart, { passive: false });

    function setKnob(dx, dy) {
      knob.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    }
    function resetKnob() { setKnob(0, 0); }

    // Global move/end so a finger can slide outside the elements.
    document.addEventListener('touchmove', function (e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === self.joyTouchId && self.joyOrigin) {
          var dx = t.clientX - self.joyOrigin.x;
          var dy = t.clientY - self.joyOrigin.y;
          var len = Math.hypot(dx, dy);
          if (len > JOY_R) { dx = dx / len * JOY_R; dy = dy / len * JOY_R; }
          setKnob(dx, dy);
          self.move.strafe = dx / JOY_R;
          self.move.forward = -dy / JOY_R;
          e.preventDefault();
        } else if (t.identifier === self.lookTouchId && self.lookLast) {
          var ldx = t.clientX - self.lookLast.x;
          var ldy = t.clientY - self.lookLast.y;
          self.lookLast = { x: t.clientX, y: t.clientY };
          self.player.yaw -= ldx * 0.0045;
          self.player.pitch -= ldy * 0.0045;
          self.clampPitch();
          e.preventDefault();
        }
      }
    }, { passive: false });

    function endTouch(e) {
      for (var i = 0; i < e.changedTouches.length; i++) {
        var t = e.changedTouches[i];
        if (t.identifier === self.joyTouchId) {
          self.joyTouchId = null;
          self.move.forward = 0; self.move.strafe = 0;
          resetKnob();
        } else if (t.identifier === self.lookTouchId) {
          self.lookTouchId = null; self.lookLast = null;
        }
      }
    }
    document.addEventListener('touchend', endTouch, { passive: false });
    document.addEventListener('touchcancel', endTouch, { passive: false });

    // Look: any touch starting on the bare canvas becomes the look finger.
    var canvas = document.getElementById('game');
    canvas.addEventListener('touchstart', function (e) {
      if (self.lookTouchId !== null) return;
      var t = e.changedTouches[0];
      self.lookTouchId = t.identifier;
      self.lookLast = { x: t.clientX, y: t.clientY };
      e.preventDefault();
    }, { passive: false });

    // Action buttons
    bindButton('btn-jump', function () { self.player.wantJump = true; });
    bindButton('btn-break', function () { if (self.onBreak) self.onBreak(); });
    bindButton('btn-place', function () { if (self.onPlace) self.onPlace(); });

    function bindButton(id, fn) {
      var el = document.getElementById(id);
      el.addEventListener('touchstart', function (e) {
        e.preventDefault();
        e.stopPropagation();
        fn();
      }, { passive: false });
    }
  };

  // ---------------- Keyboard ----------------
  Controls.prototype.setupKeyboard = function () {
    var self = this;
    window.addEventListener('keydown', function (e) {
      self.keys[e.code] = true;
      if (e.code === 'Space') { self.player.wantJump = true; e.preventDefault(); }
      // hotbar 1-8
      if (e.code.indexOf('Digit') === 0) {
        var n = parseInt(e.code.slice(5), 10);
        if (n >= 1 && n <= 8 && self.onSelect) self.onSelect(n - 1);
      }
      self.applyKeyMove();
    });
    window.addEventListener('keyup', function (e) {
      self.keys[e.code] = false;
      self.applyKeyMove();
    });
  };

  Controls.prototype.applyKeyMove = function () {
    if (this.isTouch && this.joyTouchId !== null) return; // joystick wins
    var f = 0, s = 0;
    if (this.keys['KeyW'] || this.keys['ArrowUp']) f += 1;
    if (this.keys['KeyS'] || this.keys['ArrowDown']) f -= 1;
    if (this.keys['KeyD'] || this.keys['ArrowRight']) s += 1;
    if (this.keys['KeyA'] || this.keys['ArrowLeft']) s -= 1;
    this.move.forward = f;
    this.move.strafe = s;
  };

  // ---------------- Mouse / pointer lock ----------------
  Controls.prototype.setupMouse = function () {
    var self = this;
    var canvas = document.getElementById('game');
    var startEl = document.getElementById('start');

    if (!this.isTouch) startEl.classList.remove('hidden');

    function lock() { canvas.requestPointerLock && canvas.requestPointerLock(); }
    startEl.addEventListener('click', lock);
    canvas.addEventListener('click', function () {
      if (!self.isTouch && document.pointerLockElement !== canvas) lock();
    });

    document.addEventListener('pointerlockchange', function () {
      var locked = document.pointerLockElement === canvas;
      startEl.classList.toggle('hidden', locked);
    });

    document.addEventListener('mousemove', function (e) {
      if (document.pointerLockElement !== canvas) return;
      self.player.yaw -= e.movementX * 0.0025;
      self.player.pitch -= e.movementY * 0.0025;
      self.clampPitch();
    });

    canvas.addEventListener('mousedown', function (e) {
      if (self.isTouch) return;
      if (document.pointerLockElement !== canvas) return;
      if (e.button === 0 && self.onBreak) self.onBreak();
      else if (e.button === 2 && self.onPlace) self.onPlace();
    });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  };

  global.GAME.Controls = Controls;
})(window);
