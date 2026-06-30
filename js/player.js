// Player: movement physics + axis-resolved AABB collision against voxels.
(function (global) {
  'use strict';

  var isSolid = global.GAME.isSolid;

  var WIDTH = 0.6;      // player box width/depth
  var HEIGHT = 1.8;     // player box height
  var EYE = 1.62;       // camera height above feet
  var HALF = WIDTH / 2;
  var GRAVITY = -28;
  var JUMP_VEL = 9.2;
  var SPEED = 5.2;      // horizontal walk speed
  var EPS = 0.001;

  function Player(world, spawn) {
    this.world = world;
    this.pos = { x: spawn.x, y: spawn.y, z: spawn.z }; // feet position
    this.vel = { x: 0, y: 0, z: 0 };
    this.yaw = 0;    // rotation around Y
    this.pitch = 0;  // look up/down
    this.onGround = false;
    this.wantJump = false;
  }

  Player.prototype.solidAt = function (x, y, z) {
    return isSolid(this.world.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)));
  };

  // Does the player's AABB (at the current pos) intersect any solid voxel?
  Player.prototype.collides = function () {
    var p = this.pos;
    var minX = Math.floor(p.x - HALF), maxX = Math.floor(p.x + HALF);
    var minY = Math.floor(p.y), maxY = Math.floor(p.y + HEIGHT);
    var minZ = Math.floor(p.z - HALF), maxZ = Math.floor(p.z + HALF);
    for (var y = minY; y <= maxY; y++)
      for (var x = minX; x <= maxX; x++)
        for (var z = minZ; z <= maxZ; z++)
          if (isSolid(this.world.getBlock(x, y, z))) return true;
    return false;
  };

  // Move one axis and resolve penetration by snapping to the block face.
  Player.prototype.moveAxis = function (axis, amount) {
    if (amount === 0) return;
    this.pos[axis] += amount;
    if (!this.collides()) return;

    // Binary back-off to the contact surface, then clear residual velocity.
    var back = -amount;
    var step = back;
    // step back fully, then nudge forward until just before contact
    this.pos[axis] += back;
    var tries = 0;
    step = amount;
    while (Math.abs(step) > EPS && tries++ < 40) {
      step *= 0.5;
      this.pos[axis] += step;
      if (this.collides()) this.pos[axis] -= step;
    }
    if (axis === 'y') {
      if (amount < 0) this.onGround = true;
      this.vel.y = 0;
    } else {
      this.vel[axis] = 0;
    }
  };

  // moveDir: {forward, strafe} in [-1,1]; dt in seconds.
  Player.prototype.update = function (dt, moveDir) {
    // clamp dt for stability
    if (dt > 0.05) dt = 0.05;

    // horizontal velocity from input, aligned to yaw
    var sin = Math.sin(this.yaw), cos = Math.cos(this.yaw);
    var fwd = moveDir.forward, str = moveDir.strafe;
    var len = Math.hypot(fwd, str);
    if (len > 1) { fwd /= len; str /= len; }
    // forward is -Z when yaw=0
    var vx = (str * cos - fwd * sin) * SPEED;
    var vz = (str * sin + fwd * cos) * SPEED;
    this.vel.x = vx;
    this.vel.z = vz;

    // jumping
    if (this.wantJump && this.onGround) {
      this.vel.y = JUMP_VEL;
      this.onGround = false;
    }
    this.wantJump = false;

    // gravity
    this.vel.y += GRAVITY * dt;
    if (this.vel.y < -55) this.vel.y = -55;

    this.onGround = false;
    // resolve per-axis (Y last so onGround reflects the final state)
    this.moveAxis('x', this.vel.x * dt);
    this.moveAxis('z', this.vel.z * dt);
    this.moveAxis('y', this.vel.y * dt);
  };

  Player.prototype.eyePosition = function () {
    return { x: this.pos.x, y: this.pos.y + EYE, z: this.pos.z };
  };

  // forward unit vector from yaw/pitch
  Player.prototype.lookDir = function () {
    var cp = Math.cos(this.pitch);
    return {
      x: -Math.sin(this.yaw) * cp,
      y: Math.sin(this.pitch),
      z: -Math.cos(this.yaw) * cp
    };
  };

  Player.WIDTH = WIDTH;
  Player.HEIGHT = HEIGHT;
  Player.EYE = EYE;

  global.GAME.Player = Player;
})(window);
