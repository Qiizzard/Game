// Voxel world: chunked storage, procedural terrain, and face-culled meshing.
(function (global) {
  'use strict';

  var BLOCKS = global.GAME.BLOCKS;
  var FACES = global.GAME.FACES;
  var isTransparent = global.GAME.isTransparent;
  var isSolid = global.GAME.isSolid;
  var tileUV = global.GAME.tileUV;

  var CHUNK = 16;          // chunk width/depth in blocks
  var HEIGHT = 64;         // world height in blocks
  var WATER_LEVEL = 22;

  // Face geometry: for each of the 6 directions, the 4 corner offsets (CCW),
  // the normal, and the face category (0=top,1=bottom,2=side) for tile lookup.
  var DIRS = [
    { // +X
      n: [1, 0, 0], cat: 2,
      corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]]
    },
    { // -X
      n: [-1, 0, 0], cat: 2,
      corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]
    },
    { // +Y (top)
      n: [0, 1, 0], cat: 0,
      corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]]
    },
    { // -Y (bottom)
      n: [0, -1, 0], cat: 1,
      corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]
    },
    { // +Z
      n: [0, 0, 1], cat: 2,
      corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]
    },
    { // -Z
      n: [0, 0, -1], cat: 2,
      corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]]
    }
  ];

  function World(scene, seed) {
    this.scene = scene;
    this.seed = seed >>> 0;
    this.noise = makeNoise(this.seed);
    this.chunks = new Map(); // key -> { blocks, mesh, waterMesh }
    var atlas = global.GAME.drawAtlas();
    this.atlas = atlas;
    this.solidMat = new THREE.MeshLambertMaterial({ map: atlas.texture });
    this.waterMat = new THREE.MeshLambertMaterial({
      map: atlas.texture, transparent: true, opacity: 0.72, depthWrite: false
    });
  }

  World.prototype.key = function (cx, cz) { return cx + ',' + cz; };

  // 32-bit hash for deterministic per-column features (trees).
  World.prototype.hash = function (x, z) {
    var h = (x * 374761393 + z * 668265263 + this.seed * 2147483647) >>> 0;
    h = (h ^ (h >>> 13)) >>> 0;
    h = (h * 1274126177) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  };

  World.prototype.heightAt = function (x, z) {
    var n = this.noise.fractal2D(x * 0.012, z * 0.012, 4, 2, 0.5); // [-1,1]
    var detail = this.noise.noise2D(x * 0.06, z * 0.06) * 0.5;
    var h = WATER_LEVEL + 2 + n * 16 + detail * 3;
    return Math.max(1, Math.min(HEIGHT - 1, Math.floor(h)));
  };

  // Generate (but do not mesh) a chunk's block data.
  World.prototype.getOrCreateChunk = function (cx, cz) {
    var k = this.key(cx, cz);
    var c = this.chunks.get(k);
    if (c) return c;
    c = { blocks: new Uint8Array(CHUNK * CHUNK * HEIGHT), mesh: null, waterMesh: null };
    this.chunks.set(k, c);
    this.generate(cx, cz, c.blocks);
    return c;
  };

  World.prototype.generate = function (cx, cz, blocks) {
    var baseX = cx * CHUNK, baseZ = cz * CHUNK;
    for (var lx = 0; lx < CHUNK; lx++) {
      for (var lz = 0; lz < CHUNK; lz++) {
        var wx = baseX + lx, wz = baseZ + lz;
        var h = this.heightAt(wx, wz);
        for (var y = 0; y <= h; y++) {
          var id;
          if (y === 0) id = BLOCKS.STONE;
          else if (y < h - 3) id = BLOCKS.STONE;
          else if (y < h) id = BLOCKS.DIRT;
          else { // surface
            if (h <= WATER_LEVEL + 1) id = BLOCKS.SAND;
            else id = BLOCKS.GRASS;
          }
          blocks[this.idx(lx, y, lz)] = id;
        }
        // water fill
        for (var wy = h + 1; wy <= WATER_LEVEL; wy++) {
          blocks[this.idx(lx, wy, lz)] = BLOCKS.WATER;
        }
        // trees on grass above water, with margin so they fit in-chunk
        if (h > WATER_LEVEL + 1 && lx > 1 && lx < CHUNK - 2 && lz > 1 && lz < CHUNK - 2) {
          if ((this.hash(wx, wz) % 100) < 2) {
            this.plantTree(blocks, lx, h + 1, lz);
          }
        }
      }
    }
  };

  World.prototype.plantTree = function (blocks, lx, baseY, lz) {
    var trunk = 4 + (this.hash(lx, lz) % 2);
    for (var t = 0; t < trunk; t++) {
      var yy = baseY + t;
      if (yy < HEIGHT) blocks[this.idx(lx, yy, lz)] = BLOCKS.WOOD;
    }
    var topY = baseY + trunk;
    for (var dy = -2; dy <= 1; dy++) {
      var rad = dy <= -1 ? 2 : 1;
      var ly = topY + dy;
      if (ly < 0 || ly >= HEIGHT) continue;
      for (var ox = -rad; ox <= rad; ox++) {
        for (var oz = -rad; oz <= rad; oz++) {
          if (ox === 0 && oz === 0 && dy < 0) continue; // keep trunk visible
          var ax = lx + ox, az = lz + oz;
          if (ax < 0 || ax >= CHUNK || az < 0 || az >= CHUNK) continue;
          var i = this.idx(ax, ly, az);
          if (blocks[i] === BLOCKS.AIR) blocks[i] = BLOCKS.LEAVES;
        }
      }
    }
  };

  World.prototype.idx = function (lx, y, lz) {
    return lx + lz * CHUNK + y * CHUNK * CHUNK;
  };

  // World-space block accessor (auto-generates the containing chunk).
  World.prototype.getBlock = function (wx, wy, wz) {
    if (wy < 0 || wy >= HEIGHT) return BLOCKS.AIR;
    var cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK);
    var c = this.getOrCreateChunk(cx, cz);
    var lx = wx - cx * CHUNK, lz = wz - cz * CHUNK;
    return c.blocks[this.idx(lx, wy, lz)];
  };

  World.prototype.setBlock = function (wx, wy, wz, id) {
    if (wy < 0 || wy >= HEIGHT) return;
    var cx = Math.floor(wx / CHUNK), cz = Math.floor(wz / CHUNK);
    var c = this.getOrCreateChunk(cx, cz);
    var lx = wx - cx * CHUNK, lz = wz - cz * CHUNK;
    c.blocks[this.idx(lx, wy, lz)] = id;
    this.rebuild(cx, cz);
    // Rebuild neighbours if the edit touched a chunk border.
    if (lx === 0) this.rebuildIfLoaded(cx - 1, cz);
    if (lx === CHUNK - 1) this.rebuildIfLoaded(cx + 1, cz);
    if (lz === 0) this.rebuildIfLoaded(cx, cz - 1);
    if (lz === CHUNK - 1) this.rebuildIfLoaded(cx, cz + 1);
  };

  World.prototype.rebuildIfLoaded = function (cx, cz) {
    if (this.chunks.has(this.key(cx, cz))) this.rebuild(cx, cz);
  };

  // Build (or rebuild) the meshes for one chunk.
  World.prototype.rebuild = function (cx, cz) {
    var c = this.getOrCreateChunk(cx, cz);
    var baseX = cx * CHUNK, baseZ = cz * CHUNK;

    var solid = { pos: [], norm: [], uv: [], idx: [] };
    var water = { pos: [], norm: [], uv: [], idx: [] };

    for (var ly = 0; ly < HEIGHT; ly++) {
      for (var lz = 0; lz < CHUNK; lz++) {
        for (var lx = 0; lx < CHUNK; lx++) {
          var id = c.blocks[this.idx(lx, ly, lz)];
          if (id === BLOCKS.AIR) continue;
          var wx = baseX + lx, wy = ly, wz = baseZ + lz;
          var isWater = id === BLOCKS.WATER;
          var target = isWater ? water : solid;
          var faceTiles = FACES[id];

          for (var d = 0; d < 6; d++) {
            var dir = DIRS[d];
            var nb = this.getBlock(wx + dir.n[0], wy + dir.n[1], wz + dir.n[2]);
            // Solid blocks: draw face when neighbour is transparent.
            // Water blocks: draw face only against air (so we get a surface).
            var draw = isWater ? (nb === BLOCKS.AIR) : isTransparent(nb);
            if (!draw) continue;

            var tile = faceTiles[dir.cat];
            var uv = tileUV(tile);
            var start = target.pos.length / 3;
            for (var v = 0; v < 4; v++) {
              var cc = dir.corners[v];
              target.pos.push(wx + cc[0], wy + cc[1], wz + cc[2]);
              target.norm.push(dir.n[0], dir.n[1], dir.n[2]);
            }
            // map corners -> uv (bl, br, tr, tl)
            target.uv.push(uv.u0, uv.v0, uv.u1, uv.v0, uv.u1, uv.v1, uv.u0, uv.v1);
            target.idx.push(start, start + 1, start + 2, start, start + 2, start + 3);
          }
        }
      }
    }

    c.mesh = this.swapMesh(c.mesh, solid, this.solidMat);
    c.waterMesh = this.swapMesh(c.waterMesh, water, this.waterMat);
  };

  World.prototype.swapMesh = function (old, data, material) {
    if (old) {
      this.scene.remove(old);
      old.geometry.dispose();
    }
    if (data.pos.length === 0) return null;
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(data.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(data.norm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(data.uv, 2));
    g.setIndex(data.idx);
    var mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = true;
    this.scene.add(mesh);
    return mesh;
  };

  // Keep chunks within `radius` of (px,pz) meshed; drop the rest.
  World.prototype.update = function (px, pz, radius) {
    var pcx = Math.floor(px / CHUNK), pcz = Math.floor(pz / CHUNK);
    // ensure / build needed chunks (nearest first)
    var needed = new Set();
    var ring = [];
    for (var dx = -radius; dx <= radius; dx++) {
      for (var dz = -radius; dz <= radius; dz++) {
        if (dx * dx + dz * dz > (radius + 0.5) * (radius + 0.5)) continue;
        ring.push([dx * dx + dz * dz, pcx + dx, pcz + dz]);
        needed.add(this.key(pcx + dx, pcz + dz));
      }
    }
    ring.sort(function (a, b) { return a[0] - b[0]; });
    // build at most a few new meshes per frame to avoid hitches
    var budget = 2;
    for (var i = 0; i < ring.length; i++) {
      var cx = ring[i][1], cz = ring[i][2];
      var c = this.chunks.get(this.key(cx, cz));
      if (!c || (c.mesh === null && c.waterMesh === null && !c.built)) {
        this.rebuild(cx, cz);
        var built = this.chunks.get(this.key(cx, cz));
        built.built = true;
        if (--budget <= 0) break;
      }
    }
    // unload far chunks
    var self = this;
    this.chunks.forEach(function (c, k) {
      if (!needed.has(k)) {
        if (c.mesh) { self.scene.remove(c.mesh); c.mesh.geometry.dispose(); }
        if (c.waterMesh) { self.scene.remove(c.waterMesh); c.waterMesh.geometry.dispose(); }
        self.chunks.delete(k);
      }
    });
  };

  World.prototype.CHUNK = CHUNK;
  World.prototype.HEIGHT = HEIGHT;
  World.prototype.WATER_LEVEL = WATER_LEVEL;

  global.GAME.World = World;
  global.GAME.CHUNK = CHUNK;
  global.GAME.HEIGHT = HEIGHT;
  global.GAME.WATER_LEVEL = WATER_LEVEL;
})(window);
