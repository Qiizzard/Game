# Cubeworld 🟩🟫

A **Minecraft-like voxel sandbox** that runs right in your iPhone's browser — no
App Store, no Xcode, no Mac required. It's built with plain HTML + JavaScript and
[three.js](https://threejs.org), so you just open a web page and start digging.

![grass block](icon-192.png)

## Features

- ♾️ **Infinite procedural terrain** — hills, beaches, oceans, and trees generated
  from a random seed each time you load.
- ⛏️ **Break & place blocks** — 8 block types in the hotbar (grass, dirt, stone,
  cobblestone, sand, wood, planks, brick).
- 📱 **Full touch controls** — left thumb joystick to walk, drag the screen to look
  around, and big JUMP / BREAK / PLACE buttons.
- 🖥️ **Desktop too** — WASD + mouse-look, left-click to mine, right-click to build,
  number keys `1`–`8` to pick a block.
- 🌊 Water, day-lighting, fog, and chunk streaming so it stays smooth on a phone.
- 📦 **Add to Home Screen** to play fullscreen like a native app.

## Play on your iPhone

There are three easy ways to get it onto your phone.

### Option A — GitHub Pages (recommended, just a URL)

This repo ships a workflow that publishes the game to GitHub Pages automatically.

1. On GitHub, go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Push to the branch (or re-run the **Deploy to GitHub Pages** workflow from the
   **Actions** tab). When it finishes, it prints a URL like
   `https://<your-username>.github.io/<repo>/`.
4. Open that URL in **Safari** on your iPhone.
5. Tap the **Share** button → **Add to Home Screen** to play fullscreen.

### Option B — Run a local server and open it over Wi‑Fi

From the project folder on your computer (phone and computer on the same Wi‑Fi):

```bash
python3 -m http.server 8000
```

Find your computer's local IP (e.g. `192.168.1.42`) and open
`http://192.168.1.42:8000` in Safari on your iPhone.

> A web **server** is needed (not opening the file directly) because the game
> loads three.js and several scripts. Any static server works.

### Option C — Quick desktop test

```bash
python3 -m http.server 8000
# then open http://localhost:8000 in any browser
```

## Controls

| Action        | Touch                         | Desktop                |
|---------------|-------------------------------|------------------------|
| Move          | Left joystick                 | `W` `A` `S` `D`        |
| Look around   | Drag anywhere on the world    | Move mouse (click to lock) |
| Jump          | **JUMP** button               | `Space`                |
| Break block   | **BREAK** button (center aim) | Left click             |
| Place block   | **PLACE** button (center aim) | Right click            |
| Pick block    | Tap a hotbar slot             | `1`–`8`                |

Aim with the **crosshair** in the center of the screen — BREAK removes the block
you're looking at, PLACE puts your selected block on the face you're aiming at.

## How it works

| File             | Role                                                         |
|------------------|-------------------------------------------------------------|
| `index.html`     | Page, PWA meta tags, on-screen control layout               |
| `style.css`      | Touch UI, hotbar, HUD, safe-area handling for the notch     |
| `js/noise.js`    | Seedable 2D simplex / fractal noise for terrain             |
| `js/blocks.js`   | Block definitions + a procedurally drawn texture atlas      |
| `js/world.js`    | Chunked voxel storage, terrain gen, face-culled meshing     |
| `js/player.js`   | Movement physics + AABB voxel collision                     |
| `js/controls.js` | Touch joystick / drag-look / buttons + keyboard & mouse     |
| `js/main.js`     | Scene, camera, ray-picking for break/place, the game loop   |

The world is divided into 16×16 chunks (64 blocks tall). Each chunk is meshed with
neighbour-aware face culling — only block faces touching air/water are drawn — and
chunks stream in and out as you walk, so the phone never renders the whole world at
once.

No build step and no dependencies to install: three.js is vendored in
`js/three.min.js` (so the game also works **offline** once loaded), and all block
textures are drawn at runtime on a `<canvas>`.
