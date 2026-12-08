/**
 * 3D Planet Sphere + Planetary Texture Generator & Overlay Renderer.
 * Handles both Orbit View (rotating 3D globe with glowing settlements)
 * and Surface View (seamlessly wrapped 2D terrain backdrop).
 */
class PlanetMesh {
  constructor(terrain) {
    this.terrain = terrain;
    this.texW = terrain.gridW * 2; // 320
    this.texH = terrain.gridH * 2; // 160
    this.radius = 220;

    this.img = null;
    this.basePixels = new Uint8ClampedArray(this.texW * this.texH * 4);

    // Subtle 3D background starfield for Orbit View
    this.numStars = 360;
    this.starPos = new Float32Array(this.numStars * 3);
    for (let i = 0; i < this.numStars; i++) {
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      const r = 1350 + Math.random() * 650;
      this.starPos[i * 3 + 0] = r * s * Math.cos(theta);
      this.starPos[i * 3 + 1] = r * u;
      this.starPos[i * 3 + 2] = r * s * Math.sin(theta);
    }
  }

  init() {
    this.img = createImage(this.texW, this.texH);
    this.rebuildBaseTexture();
    this.updateOverlay("archetypes", true);
  }

  rebuildBaseTexture() {
    const terrain = this.terrain;
    const W = terrain.gridW;
    const H = terrain.gridH;
    const tw = this.texW;
    const base = this.basePixels;

    for (let ty = 0; ty < H; ty++) {
      const latNorm = Math.abs((ty + 0.5) / H - 0.5) * 2.0;

      for (let tx = 0; tx < W; tx++) {
        const idx = ty * W + tx;
        const elev = terrain.elevation[idx];
        const desert = terrain.desert[idx];
        const fert = terrain.fertility[idx];

        // Simple directional hillshading from NW neighbor
        const nx = tx === 0 ? W - 1 : tx - 1;
        const ny = ty === 0 ? 0 : ty - 1;
        const eNW = terrain.elevation[ny * W + nx];
        const shade = Math.max(0.75, Math.min(1.22, 1.0 + (elev - eNW) * 3.8));

        let r, g, b;

        if (terrain.isWater[idx]) {
          const depth = elev / 0.4; // 0..1
          r = 10 + depth * 26;
          g = 26 + depth * 64;
          b = 62 + depth * 88;
          if (latNorm > 0.88 && depth < 0.7) {
            // Polar sea ice hint
            r = 155;
            g = 185;
            b = 205;
          }
        } else if (latNorm > 0.84 || elev > 0.84) {
          // Polar tundra / snow peaks
          r = 195 * shade;
          g = 205 * shade;
          b = 215 * shade;
        } else if (elev > 0.72) {
          // Highland mountains
          r = (105 + (elev - 0.72) * 260) * shade;
          g = (96 + (elev - 0.72) * 240) * shade;
          b = (90 + (elev - 0.72) * 220) * shade;
        } else {
          // Blend lush fertile plains/forest with desert sand
          const lushR = 26 + (1.0 - fert) * 34;
          const lushG = 72 + fert * 64;
          const lushB = 34 + fert * 22;

          const desR = 178;
          const desG = 144;
          const desB = 92;

          const dMix = Math.min(1.0, desert * 1.15);
          r = (lushR * (1 - dMix) + desR * dMix) * shade;
          g = (lushG * (1 - dMix) + desG * dMix) * shade;
          b = (lushB * (1 - dMix) + desB * dMix) * shade;
        }

        const cr = Math.max(0, Math.min(255, r | 0));
        const cg = Math.max(0, Math.min(255, g | 0));
        const cb = Math.max(0, Math.min(255, b | 0));

        // Fill 2x2 texel block per terrain tile
        const px = tx * 2;
        const py = ty * 2;
        for (let oy = 0; oy < 2; oy++) {
          const rowBase = ((py + oy) * tw + px) * 4;
          for (let ox = 0; ox < 2; ox++) {
            const p = rowBase + ox * 4;
            base[p + 0] = cr;
            base[p + 1] = cg;
            base[p + 2] = cb;
            base[p + 3] = 255;
          }
        }
      }
    }
  }

  updateOverlay(overlayMode = "archetypes", drawBeacons = true) {
    if (!this.img) return;
    this.img.loadPixels();
    const pixels = this.img.pixels;
    pixels.set(this.basePixels);

    const terrain = this.terrain;
    const W = terrain.gridW;
    const H = terrain.gridH;
    const tw = this.texW;

    for (let ty = 0; ty < H; ty++) {
      for (let tx = 0; tx < W; tx++) {
        const idx = ty * W + tx;
        const pop = terrain.tilePop[idx];
        const struct = terrain.structure[idx];

        let or = 0, og = 0, ob = 0, alpha = 0;

        if (overlayMode === "archetypes") {
          if (pop > 0 || struct !== STRUCT.NONE) {
            const c = TRAIT_COLORS[terrain.tileDomTrait[idx]];
            const intensity = Math.min(1.0, Math.log1p(pop) * 0.28 + (struct !== STRUCT.NONE ? 0.35 : 0));
            or = c.r * 255;
            og = c.g * 255;
            ob = c.b * 255;
            alpha = intensity;
          }
        } else if (overlayMode === "ideologies") {
          const ideo = terrain.tileIdeology[idx];
          if (ideo > 0) {
            const c = IDEOLOGY_COLORS[ideo];
            or = c.r * 255;
            og = c.g * 255;
            ob = c.b * 255;
            alpha = Math.min(0.85, 0.35 + Math.log1p(pop) * 0.16);
          } else if (pop > 0) {
            or = 160;
            og = 160;
            ob = 160;
            alpha = 0.22;
          }
        } else if (overlayMode === "resources") {
          const f = terrain.food[idx];
          const g = terrain.gold[idx];
          if (f > 2 || g > 0.5) {
            or = Math.min(255, g * 9);
            og = Math.min(255, f * 7 + g * 5);
            ob = Math.min(255, g * 12);
            alpha = Math.min(0.82, f * 0.018 + g * 0.03);
          }
        } else if (overlayMode === "aura") {
          const cul = terrain.culture[idx];
          const spi = terrain.spirituality[idx];
          if (cul > 0.4 || spi > 0.4) {
            or = Math.min(255, cul * 22 + spi * 8);
            og = Math.min(255, spi * 18 + cul * 6);
            ob = Math.min(255, spi * 28 + cul * 18);
            alpha = Math.min(0.85, (cul + spi) * 0.045);
          }
        }

        if (alpha > 0.01) {
          const px = tx * 2;
          const py = ty * 2;
          const invA = 1.0 - alpha;

          for (let oy = 0; oy < 2; oy++) {
            const rowBase = ((py + oy) * tw + px) * 4;
            for (let ox = 0; ox < 2; ox++) {
              const p = rowBase + ox * 4;
              pixels[p + 0] = Math.min(255, pixels[p + 0] * invA + or * alpha) | 0;
              pixels[p + 1] = Math.min(255, pixels[p + 1] * invA + og * alpha) | 0;
              pixels[p + 2] = Math.min(255, pixels[p + 2] * invA + ob * alpha) | 0;
            }
          }
        }

        // Bright city/structure beacon pixel in the center of the tile (Orbit View)
        if (drawBeacons && struct !== STRUCT.NONE) {
          const p = ((ty * 2) * tw + (tx * 2)) * 4;
          pixels[p + 0] = 255;
          pixels[p + 1] = 248;
          pixels[p + 2] = 210;
        }
      }
    }

    this.img.updatePixels();
  }

  renderOrbit(cameraLOD) {
    resetMatrix();
    perspective(Math.PI / 3.0, width / Math.max(1, height), 10, 5000);

    const cosP = Math.cos(cameraLOD.orbitPitch);
    const eyeX = cameraLOD.orbitDist * cosP * Math.sin(cameraLOD.orbitYaw);
    const eyeY = cameraLOD.orbitDist * Math.sin(cameraLOD.orbitPitch);
    const eyeZ = cameraLOD.orbitDist * cosP * Math.cos(cameraLOD.orbitYaw);
    camera(eyeX, eyeY, eyeZ, 0, 0, 0, 0, 1, 0);

    // Distant starfield
    noLights();
    stroke(200, 220, 255, 145);
    strokeWeight(1.5);
    beginShape(POINTS);
    for (let i = 0; i < this.numStars; i++) {
      vertex(this.starPos[i * 3], this.starPos[i * 3 + 1], this.starPos[i * 3 + 2]);
    }
    endShape();

    // Lit 3D Planet Sphere
    ambientLight(125);
    directionalLight(255, 248, 232, 0.65, -0.3, -0.8);

    push();
    rotateY(cameraLOD.planetRotY);
    noStroke();
    texture(this.img);
    sphere(this.radius, 64, 48);
    pop();

    // Translucent atmosphere rim
    noLights();
    push();
    noStroke();
    fill(75, 165, 255, 26);
    sphere(this.radius * 1.036, 36, 24);
    pop();
  }

  renderSurfaceTerrain(cameraLOD, terrain) {
    noLights();
    resetMatrix();
    ortho(-width / 2, width / 2, height / 2, -height / 2, -1000, 1000);
    camera(0, 0, 500, 0, 0, 0, 0, 1, 0);

    push();
    scale(cameraLOD.surfZoom);
    translate(-cameraLOD.surfX, -cameraLOD.surfY, 0);

    noStroke();
    texture(this.img);

    // Draw 3 horizontally wrapped copies so the longitude seam is invisible
    const w = terrain.worldW;
    const h = terrain.worldH;
    const cy = h * 0.5;

    for (let copy = -1; copy <= 1; copy++) {
      push();
      translate((copy + 0.5) * w, cy, -2);
      plane(w, h);
      pop();
    }
    pop();
  }
}
