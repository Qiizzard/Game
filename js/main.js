// Entry point: scene setup, voxel ray-picking, hotbar UI, and the game loop.
(function (global) {
  'use strict';

  var G = global.GAME;
  var BLOCKS = G.BLOCKS;
  var isSolid = G.isSolid;

  var isTouch = ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
  var RENDER_RADIUS = isTouch ? 3 : 4;
  var REACH = 6;

  var canvas = document.getElementById('game');
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: !isTouch });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isTouch ? 1.5 : 2));

  var SKY = 0x9fd2f2;
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  var far = RENDER_RADIUS * G.CHUNK + G.CHUNK;
  scene.fog = new THREE.Fog(SKY, far * 0.45, far);

  var camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 1000);

  // Lighting
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6688aa, 0.9));
  var sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(0.5, 1, 0.3);
  scene.add(sun);

  // World + spawn
  var seed = (Date.now() & 0xffffff) >>> 0;
  var world = new G.World(scene, seed);
  var spawnH = world.heightAt(0, 0);
  var player = new G.Player(world, { x: 0.5, y: spawnH + 2, z: 0.5 });

  // Block-highlight wireframe
  var hl = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.002, 1.002, 1.002)),
    new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.4 })
  );
  hl.visible = false;
  scene.add(hl);

  // ---- Voxel ray pick (Amanatides & Woo DDA) ----
  function raycast() {
    var o = player.eyePosition();
    var d = player.lookDir();
    var x = Math.floor(o.x), y = Math.floor(o.y), z = Math.floor(o.z);
    var stepX = d.x > 0 ? 1 : -1, stepY = d.y > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
    var tDX = d.x === 0 ? Infinity : Math.abs(1 / d.x);
    var tDY = d.y === 0 ? Infinity : Math.abs(1 / d.y);
    var tDZ = d.z === 0 ? Infinity : Math.abs(1 / d.z);
    var tMX = d.x === 0 ? Infinity : (stepX > 0 ? (x + 1 - o.x) : (o.x - x)) / Math.abs(d.x);
    var tMY = d.y === 0 ? Infinity : (stepY > 0 ? (y + 1 - o.y) : (o.y - y)) / Math.abs(d.y);
    var tMZ = d.z === 0 ? Infinity : (stepZ > 0 ? (z + 1 - o.z) : (o.z - z)) / Math.abs(d.z);
    var prev = null, t = 0;
    while (t <= REACH) {
      if (isSolid(world.getBlock(x, y, z))) return { x: x, y: y, z: z, prev: prev };
      prev = { x: x, y: y, z: z };
      if (tMX < tMY && tMX < tMZ) { x += stepX; t = tMX; tMX += tDX; }
      else if (tMY < tMZ) { y += stepY; t = tMY; tMY += tDY; }
      else { z += stepZ; t = tMZ; tMZ += tDZ; }
    }
    return null;
  }

  function breakBlock() {
    var hit = raycast();
    if (hit) world.setBlock(hit.x, hit.y, hit.z, BLOCKS.AIR);
  }

  function placeBlock() {
    var hit = raycast();
    if (!hit || !hit.prev) return;
    var p = hit.prev;
    if (overlapsPlayer(p.x, p.y, p.z)) return;
    world.setBlock(p.x, p.y, p.z, currentBlock());
  }

  // Don't let the player wall themselves inside a block.
  function overlapsPlayer(cx, cy, cz) {
    var P = G.Player, half = P.WIDTH / 2;
    var minX = player.pos.x - half, maxX = player.pos.x + half;
    var minY = player.pos.y, maxY = player.pos.y + P.HEIGHT;
    var minZ = player.pos.z - half, maxZ = player.pos.z + half;
    return (minX < cx + 1 && maxX > cx &&
            minY < cy + 1 && maxY > cy &&
            minZ < cz + 1 && maxZ > cz);
  }

  // ---- Hotbar ----
  var selected = 0;
  function currentBlock() { return G.HOTBAR[selected].id; }

  function buildHotbar() {
    var bar = document.getElementById('hotbar');
    bar.innerHTML = '';
    G.HOTBAR.forEach(function (item, i) {
      var slot = document.createElement('div');
      slot.className = 'slot' + (i === selected ? ' selected' : '');
      var tile = G.FACES[item.id][2]; // side tile as the swatch
      slot.style.backgroundImage = 'url(' + G.tileSwatch(tile, world.atlas.canvas) + ')';
      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = (i + 1);
      slot.appendChild(num);
      slot.addEventListener('touchstart', function (e) { e.preventDefault(); select(i); }, { passive: false });
      slot.addEventListener('click', function () { select(i); });
      bar.appendChild(slot);
    });
  }
  function select(i) {
    selected = i;
    var slots = document.querySelectorAll('#hotbar .slot');
    for (var s = 0; s < slots.length; s++) slots[s].classList.toggle('selected', s === i);
  }

  // ---- Controls ----
  var controls = new G.Controls(player, {
    onBreak: breakBlock,
    onPlace: placeBlock,
    onSelect: select
  });

  buildHotbar();

  // ---- Resize ----
  function resize() {
    var w = window.innerWidth, h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', function () { setTimeout(resize, 200); });
  resize();

  // ---- HUD ----
  var hud = document.getElementById('hud');
  var hudTimer = 0;
  function updateHud() {
    hud.textContent =
      'XYZ ' + player.pos.x.toFixed(1) + ' ' + player.pos.y.toFixed(1) + ' ' + player.pos.z.toFixed(1);
  }

  // ---- Initial chunk build with progress bar ----
  var loadingBar = document.getElementById('loading-bar');
  var loadingEl = document.getElementById('loading');

  function neededChunks() {
    var pcx = Math.floor(player.pos.x / G.CHUNK), pcz = Math.floor(player.pos.z / G.CHUNK);
    var list = [];
    for (var dx = -RENDER_RADIUS; dx <= RENDER_RADIUS; dx++)
      for (var dz = -RENDER_RADIUS; dz <= RENDER_RADIUS; dz++) {
        if (dx * dx + dz * dz > (RENDER_RADIUS + 0.5) * (RENDER_RADIUS + 0.5)) continue;
        list.push([dx * dx + dz * dz, pcx + dx, pcz + dz]);
      }
    list.sort(function (a, b) { return a[0] - b[0]; });
    return list;
  }

  function prebuild(done) {
    var list = neededChunks();
    var i = 0;
    function step() {
      var per = 4;
      while (per-- > 0 && i < list.length) {
        world.rebuild(list[i][1], list[i][2]);
        var c = world.chunks.get(world.key(list[i][1], list[i][2]));
        if (c) c.built = true;
        i++;
      }
      loadingBar.style.width = Math.round((i / list.length) * 100) + '%';
      if (i < list.length) requestAnimationFrame(step);
      else done();
    }
    step();
  }

  // ---- Game loop ----
  var last = performance.now();
  function loop(now) {
    var dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;

    player.update(dt, controls.move);
    world.update(player.pos.x, player.pos.z, RENDER_RADIUS);

    var eye = player.eyePosition();
    camera.position.set(eye.x, eye.y, eye.z);
    var dir = player.lookDir();
    camera.lookAt(eye.x + dir.x, eye.y + dir.y, eye.z + dir.z);

    // highlight targeted block
    var hit = raycast();
    if (hit) {
      hl.visible = true;
      hl.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      hl.visible = false;
    }

    hudTimer += dt;
    if (hudTimer > 0.2) { updateHud(); hudTimer = 0; }

    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }

  prebuild(function () {
    loadingEl.classList.add('hidden');
    last = performance.now();
    requestAnimationFrame(loop);
  });
})(window);
