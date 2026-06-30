// Block definitions + a procedurally drawn texture atlas (no external assets).
(function (global) {
  'use strict';

  // Atlas tile indices
  var T = {
    GRASS_TOP: 0,
    GRASS_SIDE: 1,
    DIRT: 2,
    STONE: 3,
    SAND: 4,
    WOOD_TOP: 5,
    WOOD_SIDE: 6,
    LEAVES: 7,
    PLANKS: 8,
    COBBLE: 9,
    WATER: 10,
    BRICK: 11
  };
  var TILE_COUNT = 12;

  // Block ids
  var BLOCKS = {
    AIR: 0,
    GRASS: 1,
    DIRT: 2,
    STONE: 3,
    SAND: 4,
    WOOD: 5,
    LEAVES: 6,
    PLANKS: 7,
    COBBLE: 8,
    WATER: 9,
    BRICK: 10
  };

  // Per-block face tiles: [top, bottom, side]
  var FACES = {};
  FACES[BLOCKS.GRASS]  = [T.GRASS_TOP, T.DIRT, T.GRASS_SIDE];
  FACES[BLOCKS.DIRT]   = [T.DIRT, T.DIRT, T.DIRT];
  FACES[BLOCKS.STONE]  = [T.STONE, T.STONE, T.STONE];
  FACES[BLOCKS.SAND]   = [T.SAND, T.SAND, T.SAND];
  FACES[BLOCKS.WOOD]   = [T.WOOD_TOP, T.WOOD_TOP, T.WOOD_SIDE];
  FACES[BLOCKS.LEAVES] = [T.LEAVES, T.LEAVES, T.LEAVES];
  FACES[BLOCKS.PLANKS] = [T.PLANKS, T.PLANKS, T.PLANKS];
  FACES[BLOCKS.COBBLE] = [T.COBBLE, T.COBBLE, T.COBBLE];
  FACES[BLOCKS.WATER]  = [T.WATER, T.WATER, T.WATER];
  FACES[BLOCKS.BRICK]  = [T.BRICK, T.BRICK, T.BRICK];

  // Blocks the player can place, in hotbar order.
  var HOTBAR = [
    { id: BLOCKS.GRASS,  name: 'Grass' },
    { id: BLOCKS.DIRT,   name: 'Dirt' },
    { id: BLOCKS.STONE,  name: 'Stone' },
    { id: BLOCKS.COBBLE, name: 'Cobblestone' },
    { id: BLOCKS.SAND,   name: 'Sand' },
    { id: BLOCKS.WOOD,   name: 'Wood' },
    { id: BLOCKS.PLANKS, name: 'Planks' },
    { id: BLOCKS.BRICK,  name: 'Brick' }
  ];

  function isTransparent(id) {
    return id === BLOCKS.AIR || id === BLOCKS.WATER;
  }
  function isSolid(id) {
    return id !== BLOCKS.AIR && id !== BLOCKS.WATER;
  }

  // ---- Texture atlas ----
  var TILE = 16; // px per tile

  // tiny deterministic RNG so textures look the same every run
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function fill(ctx, x0, y0, color) {
    ctx.fillStyle = color;
    ctx.fillRect(x0, y0, TILE, TILE);
  }

  // shade each pixel a bit for a noisy retro look
  function speckle(ctx, x0, y0, baseRGB, amount, seed) {
    var r = rng(seed);
    var img = ctx.getImageData(x0, y0, TILE, TILE);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var n = (r() - 0.5) * 2 * amount;
      d[i]     = clamp(baseRGB[0] + n);
      d[i + 1] = clamp(baseRGB[1] + n);
      d[i + 2] = clamp(baseRGB[2] + n);
      d[i + 3] = 255;
    }
    ctx.putImageData(img, x0, y0);
  }
  function clamp(v) { return v < 0 ? 0 : v > 255 ? 255 : v | 0; }

  function drawAtlas() {
    var canvas = document.createElement('canvas');
    canvas.width = TILE * TILE_COUNT;
    canvas.height = TILE;
    var ctx = canvas.getContext('2d');

    // GRASS_TOP
    speckle(ctx, T.GRASS_TOP * TILE, 0, [96, 168, 73], 22, 11);
    // DIRT
    speckle(ctx, T.DIRT * TILE, 0, [122, 82, 48], 24, 22);
    // GRASS_SIDE = dirt with a green lip on top
    speckle(ctx, T.GRASS_SIDE * TILE, 0, [122, 82, 48], 24, 33);
    var gx = T.GRASS_SIDE * TILE;
    for (var x = 0; x < TILE; x++) {
      var h = 3 + ((x * 2654435761) % 3);
      for (var y = 0; y < h; y++) {
        ctx.fillStyle = (x % 2) ? '#5fa849' : '#54993f';
        ctx.fillRect(gx + x, y, 1, 1);
      }
    }
    // STONE
    speckle(ctx, T.STONE * TILE, 0, [136, 136, 136], 20, 44);
    // SAND
    speckle(ctx, T.SAND * TILE, 0, [224, 214, 160], 16, 55);
    // WOOD_TOP (rings)
    fill(ctx, T.WOOD_TOP * TILE, 0, '#9c7038');
    var wtx = T.WOOD_TOP * TILE;
    ctx.strokeStyle = '#6e4d28';
    ctx.lineWidth = 1;
    for (var rr = 2; rr < 8; rr += 2) {
      ctx.beginPath();
      ctx.arc(wtx + 8, 8, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // WOOD_SIDE (vertical bark)
    speckle(ctx, T.WOOD_SIDE * TILE, 0, [110, 77, 40], 16, 66);
    var wsx = T.WOOD_SIDE * TILE;
    ctx.fillStyle = 'rgba(60,40,20,0.6)';
    for (var c = 1; c < TILE; c += 3) ctx.fillRect(wsx + c, 0, 1, TILE);
    // LEAVES
    speckle(ctx, T.LEAVES * TILE, 0, [63, 122, 50], 30, 77);
    // PLANKS
    speckle(ctx, T.PLANKS * TILE, 0, [176, 138, 79], 14, 88);
    var px = T.PLANKS * TILE;
    ctx.fillStyle = 'rgba(80,55,25,0.6)';
    for (var py = 3; py < TILE; py += 4) ctx.fillRect(px, py, TILE, 1);
    ctx.fillRect(px + 7, 0, 1, 4);
    ctx.fillRect(px + 3, 4, 1, 4);
    // COBBLE
    speckle(ctx, T.COBBLE * TILE, 0, [119, 119, 119], 26, 99);
    var cx = T.COBBLE * TILE;
    ctx.strokeStyle = 'rgba(40,40,40,0.7)';
    ctx.strokeRect(cx + 0.5, 0.5, 7, 7);
    ctx.strokeRect(cx + 8.5, 0.5, 6, 6);
    ctx.strokeRect(cx + 0.5, 8.5, 6, 6);
    ctx.strokeRect(cx + 7.5, 7.5, 7, 7);
    // WATER
    speckle(ctx, T.WATER * TILE, 0, [54, 110, 200], 14, 111);
    // BRICK
    fill(ctx, T.BRICK * TILE, 0, '#9a3b2e');
    var bx = T.BRICK * TILE;
    ctx.fillStyle = 'rgba(230,210,200,0.85)';
    for (var by = 0; by < TILE; by += 4) {
      ctx.fillRect(bx, by, TILE, 1);
      var off = (by % 8 === 0) ? 0 : 4;
      for (var mx = off; mx < TILE; mx += 8) ctx.fillRect(bx + mx, by, 1, 4);
    }

    var texture = new THREE.CanvasTexture(canvas);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    return { texture: texture, canvas: canvas };
  }

  // UV rectangle for a tile, with a tiny inset to avoid edge bleeding.
  function tileUV(tileIndex) {
    var pad = 0.5 / (TILE * TILE_COUNT);
    var u0 = tileIndex / TILE_COUNT + pad;
    var u1 = (tileIndex + 1) / TILE_COUNT - pad;
    return { u0: u0, u1: u1, v0: pad, v1: 1 - pad };
  }

  // Build a small data-URL swatch for a hotbar slot (top face tile).
  function tileSwatch(tileIndex, atlasCanvas) {
    var c = document.createElement('canvas');
    c.width = TILE; c.height = TILE;
    var x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(atlasCanvas, tileIndex * TILE, 0, TILE, TILE, 0, 0, TILE, TILE);
    return c.toDataURL();
  }

  global.GAME = global.GAME || {};
  global.GAME.BLOCKS = BLOCKS;
  global.GAME.FACES = FACES;
  global.GAME.HOTBAR = HOTBAR;
  global.GAME.TILE_COUNT = TILE_COUNT;
  global.GAME.isTransparent = isTransparent;
  global.GAME.isSolid = isSolid;
  global.GAME.drawAtlas = drawAtlas;
  global.GAME.tileUV = tileUV;
  global.GAME.tileSwatch = tileSwatch;
})(window);
