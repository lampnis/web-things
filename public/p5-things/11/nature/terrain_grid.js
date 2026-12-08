const STRUCT = {
  NONE: 0,
  HUT: 1,
  GRANARY: 2,
  PORT: 3,
  CASTLE: 4,
  SANCTUARY: 5,
};

const STRUCT_NAMES = [
  "None",
  "Hut",
  "Granary",
  "Port",
  "Castle",
  "Sanctuary",
];

/**
 * Deterministic seeded 3D Perlin-style gradient FBM noise
 * sampled on the unit sphere so longitude wraps seamlessly.
 */
class SeededNoise3D {
  constructor(seed = 42) {
    this.perm = new Uint8Array(512);
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;

    let s = (seed | 0) || 1337;
    for (let i = 255; i > 0; i--) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      const j = ((s >>> 0) % (i + 1));
      const tmp = p[i];
      p[i] = p[j];
      p[j] = tmp;
    }
    for (let i = 0; i < 512; i++) {
      this.perm[i] = p[i & 255];
    }
  }

  _fade(t) {
    return t * t * t * (t * (t * 6 - 15) + 10);
  }

  _lerp(a, b, t) {
    return a + t * (b - a);
  }

  _grad(hash, x, y, z) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  }

  noise(x, y, z) {
    const X = Math.floor(x) & 255;
    const Y = Math.floor(y) & 255;
    const Z = Math.floor(z) & 255;

    x -= Math.floor(x);
    y -= Math.floor(y);
    z -= Math.floor(z);

    const u = this._fade(x);
    const v = this._fade(y);
    const w = this._fade(z);

    const p = this.perm;
    const A = p[X] + Y;
    const AA = p[A] + Z;
    const AB = p[A + 1] + Z;
    const B = p[X + 1] + Y;
    const BA = p[B] + Z;
    const BB = p[B + 1] + Z;

    return this._lerp(
      this._lerp(
        this._lerp(this._grad(p[AA], x, y, z), this._grad(p[BA], x - 1, y, z), u),
        this._lerp(this._grad(p[AB], x, y - 1, z), this._grad(p[BB], x - 1, y - 1, z), u),
        v
      ),
      this._lerp(
        this._lerp(this._grad(p[AA + 1], x, y, z - 1), this._grad(p[BA + 1], x - 1, y, z - 1), u),
        this._lerp(this._grad(p[AB + 1], x, y - 1, z - 1), this._grad(p[BB + 1], x - 1, y - 1, z - 1), u),
        v
      ),
      w
    );
  }

  fbm(x, y, z, octaves = 5) {
    let val = 0;
    let amp = 0.5;
    let freq = 1.0;
    let norm = 0;
    for (let i = 0; i < octaves; i++) {
      val += amp * this.noise(x * freq, y * freq, z * freq);
      norm += amp;
      amp *= 0.5;
      freq *= 2.05;
    }
    // Map roughly [-1, 1] -> [0, 1] with balanced ocean/continent distribution
    return Math.max(0, Math.min(1, 0.44 + 0.5 * (val / norm) * 1.65));
  }
}

/**
 * Planetary Macro-Grid storing terrain elevation, water/coast/desert fields,
 * resources, structures, population aggregations, and emergent ideologies.
 */
class TerrainGrid {
  constructor(gridW = 160, gridH = 80, tileSize = 10) {
    this.gridW = gridW;
    this.gridH = gridH;
    this.tileSize = tileSize;
    this.invTile = 1.0 / tileSize;
    this.worldW = gridW * tileSize;
    this.worldH = gridH * tileSize;
    this.numTiles = gridW * gridH;

    // Static terrain attributes
    this.elevation = new Float32Array(this.numTiles);
    this.desert = new Float32Array(this.numTiles);
    this.fertility = new Float32Array(this.numTiles);
    this.isWater = new Uint8Array(this.numTiles);
    this.isCoast = new Uint8Array(this.numTiles);

    // Dynamic tile state
    this.food = new Float32Array(this.numTiles);
    this.materials = new Float32Array(this.numTiles);
    this.gold = new Float32Array(this.numTiles);
    this.culture = new Float32Array(this.numTiles);
    this.spirituality = new Float32Array(this.numTiles);
    this.structureProgress = new Float32Array(this.numTiles);

    this.structure = new Uint8Array(this.numTiles);
    this.tileDomTrait = new Uint8Array(this.numTiles);
    this.tileIdeology = new Uint8Array(this.numTiles);
    this.tilePop = new Uint16Array(this.numTiles);
    this.factionId = new Int16Array(this.numTiles);
    this.tileGeneSum = new Float32Array(this.numTiles * 8);

    // Aggregated global counts
    this.ideologyTileCounts = new Int32Array(5);
    this.structureCounts = new Int32Array(6);
    this.waterTileCount = 0;
    this.landTileCount = 0;
    this.seed = 42;

    // Pre-allocated BFS scratch buffers for desert distance field
    this._bfsQueue = new Int32Array(this.numTiles);
    this._waterDist = new Int16Array(this.numTiles);
  }

  wrapX(x) {
    let rx = x % this.worldW;
    if (rx < 0) rx += this.worldW;
    return rx;
  }

  clampY(y) {
    if (y < 1) return 1;
    if (y > this.worldH - 1) return this.worldH - 1;
    return y;
  }

  shortestDx(fromX, toX) {
    let dx = toX - fromX;
    const halfW = this.worldW * 0.5;
    if (dx > halfW) dx -= this.worldW;
    else if (dx < -halfW) dx += this.worldW;
    return dx;
  }

  worldToTile(x, y) {
    let tx = Math.floor(x * this.invTile) % this.gridW;
    if (tx < 0) tx += this.gridW;
    let ty = Math.floor(y * this.invTile);
    if (ty < 0) ty = 0;
    else if (ty >= this.gridH) ty = this.gridH - 1;
    return ty * this.gridW + tx;
  }

  generate(seed = 42) {
    this.seed = seed;
    const noiseElev = new SeededNoise3D(seed);
    const noiseMoist = new SeededNoise3D(seed + 1013);
    const W = this.gridW;
    const H = this.gridH;

    this.waterTileCount = 0;
    this.landTileCount = 0;

    // 1. Sample 3D sphere elevation (elevation < 0.4 => Water, >= 0.4 => Land)
    for (let ty = 0; ty < H; ty++) {
      const v = (ty + 0.5) / H;
      const lat = (v - 0.5) * Math.PI;
      const cosLat = Math.cos(lat);
      const sinLat = Math.sin(lat);

      for (let tx = 0; tx < W; tx++) {
        const lon = ((tx + 0.5) / W) * Math.PI * 2.0;
        const sx = cosLat * Math.cos(lon);
        const sy = sinLat;
        const sz = cosLat * Math.sin(lon);

        // Multi-scale continents + subtle ridge modulation
        const continent = noiseElev.fbm(sx * 1.65 + 3.1, sy * 1.65 + 1.7, sz * 1.65 - 2.3, 5);
        const detail = noiseMoist.fbm(sx * 4.2 - 1.4, sy * 4.2 + 2.5, sz * 4.2 + 0.9, 3);
        const e = Math.max(0, Math.min(1, continent * 0.82 + detail * 0.18));

        const idx = ty * W + tx;
        this.elevation[idx] = e;
        const water = e < 0.4 ? 1 : 0;
        this.isWater[idx] = water;
        if (water) this.waterTileCount++;
        else this.landTileCount++;
      }
    }

    // 2. Multi-source BFS from Water tiles for desert distance field + coast flag
    const dist = this._waterDist;
    const queue = this._bfsQueue;
    dist.fill(-1);
    let qHead = 0;
    let qTail = 0;

    for (let i = 0; i < this.numTiles; i++) {
      if (this.isWater[i]) {
        dist[i] = 0;
        queue[qTail++] = i;
      }
      this.isCoast[i] = 0;
    }

    while (qHead < qTail) {
      const curr = queue[qHead++];
      const d = dist[curr];
      const cx = curr % W;
      const cy = (curr / W) | 0;

      // 4-neighbor BFS with horizontal wrap
      const left = cy * W + (cx === 0 ? W - 1 : cx - 1);
      const right = cy * W + (cx === W - 1 ? 0 : cx + 1);
      if (dist[left] === -1) {
        dist[left] = d + 1;
        queue[qTail++] = left;
      }
      if (dist[right] === -1) {
        dist[right] = d + 1;
        queue[qTail++] = right;
      }
      if (cy > 0) {
        const up = (cy - 1) * W + cx;
        if (dist[up] === -1) {
          dist[up] = d + 1;
          queue[qTail++] = up;
        }
      }
      if (cy < H - 1) {
        const down = (cy + 1) * W + cx;
        if (dist[down] === -1) {
          dist[down] = d + 1;
          queue[qTail++] = down;
        }
      }
    }

    // Fallback if rare seed produces 100% land
    const maxDistFallback = qTail === 0 ? 12 : 0;

    // 3. Compute coast, desert_trait, fertility, and initial resource fields
    for (let ty = 0; ty < H; ty++) {
      const latNorm = Math.abs((ty + 0.5) / H - 0.5) * 2.0; // 0 equator -> 1 pole
      const tropicFactor = Math.max(0.15, 1.0 - Math.max(0, latNorm - 0.35) * 1.15);

      for (let tx = 0; tx < W; tx++) {
        const idx = ty * W + tx;
        this.structure[idx] = STRUCT.NONE;
        this.structureProgress[idx] = 0;
        this.gold[idx] = 0;
        this.culture[idx] = 0;
        this.spirituality[idx] = 0;
        this.tileDomTrait[idx] = 0;
        this.tileIdeology[idx] = 0;
        this.tilePop[idx] = 0;
        this.factionId[idx] = 0;

        if (this.isWater[idx]) {
          this.desert[idx] = 0;
          this.fertility[idx] = 0;
          this.food[idx] = 0;
          this.materials[idx] = 0;
          continue;
        }

        const wd = maxDistFallback > 0 ? maxDistFallback : dist[idx];
        if (wd === 1) {
          this.isCoast[idx] = 1;
        }

        // Desert increases with distance from water tiles
        const rawDesert = Math.min(1.0, Math.max(0.0, (wd - 1.5) / 9.5) * tropicFactor);
        this.desert[idx] = rawDesert;

        const elev = this.elevation[idx];
        const mountainPenalty = elev > 0.78 ? Math.max(0.05, 1.0 - (elev - 0.78) * 4.0) : 1.0;
        const polarPenalty = latNorm > 0.75 ? Math.max(0.1, 1.0 - (latNorm - 0.75) * 3.0) : 1.0;
        const fert = Math.max(0.02, (1.0 - rawDesert * 0.88) * mountainPenalty * polarPenalty);
        this.fertility[idx] = fert;

        this.food[idx] = fert * 6.0 + (this.isCoast[idx] ? 1.5 : 0);
        this.materials[idx] = 4.0 + elev * 8.0;
      }
    }

    this.ideologyTileCounts.fill(0);
    this.structureCounts.fill(0);
  }

  clearDynamicCounts() {
    this.tilePop.fill(0);
    this.tileGeneSum.fill(0);
  }

  stepMacro(dtScale = 1.0) {
    const N = this.numTiles;
    const W = this.gridW;

    this.ideologyTileCounts.fill(0);
    this.structureCounts.fill(0);

    for (let t = 0; t < N; t++) {
      // Decay social/aura fields gently
      this.culture[t] *= 0.985;
      this.spirituality[t] *= 0.988;

      if (this.isWater[t]) {
        this.gold[t] *= 0.992;
        this.tileIdeology[t] = 0;
        this.tileDomTrait[t] = 0;
        continue;
      }

      // Regenerate base food & raw materials on land
      const fert = this.fertility[t];
      const maxFood = 10.0 + fert * 25.0;
      if (this.food[t] < maxFood) {
        this.food[t] += fert * 0.035 * dtScale;
      }
      const maxMat = 6.0 + this.elevation[t] * 12.0;
      if (this.materials[t] < maxMat) {
        this.materials[t] += 0.02 * dtScale;
      }

      // Passive structure effects
      const s = this.structure[t];
      if (s !== STRUCT.NONE) {
        this.structureCounts[s]++;
        if (s === STRUCT.GRANARY) {
          this.food[t] = Math.min(50.0, this.food[t] + 0.08 * dtScale);
          // Share surplus food to immediate neighbors (Socialist Agrarian synergy)
          if (this.food[t] > 18.0) {
            const tx = t % W;
            const left = t - (tx === 0 ? -(W - 1) : 1);
            const right = t + (tx === W - 1 ? -(W - 1) : 1);
            if (!this.isWater[left]) this.food[left] += 0.03 * dtScale;
            if (!this.isWater[right]) this.food[right] += 0.03 * dtScale;
          }
        } else if (s === STRUCT.PORT) {
          this.gold[t] = Math.min(80.0, this.gold[t] + 0.06 * dtScale);
        } else if (s === STRUCT.SANCTUARY) {
          this.spirituality[t] = Math.min(30.0, this.spirituality[t] + 0.14 * dtScale);
        } else if (s === STRUCT.CASTLE) {
          this.gold[t] = Math.min(80.0, this.gold[t] + 0.02 * dtScale);
        }
      }

      // Aggregate dominant trait & emergent ideology on settled tiles
      const pop = this.tilePop[t];
      if (pop === 0) {
        this.tileIdeology[t] = 0;
        this.tileDomTrait[t] = 0;
        continue;
      }

      const gOff = t * 8;
      const invPop = 1.0 / pop;
      const gH = this.tileGeneSum[gOff + 0] * invPop;
      const gW = this.tileGeneSum[gOff + 1] * invPop;
      const gF = this.tileGeneSum[gOff + 2] * invPop;
      const gT = this.tileGeneSum[gOff + 3] * invPop;
      const gBo = this.tileGeneSum[gOff + 4] * invPop;
      const gBu = this.tileGeneSum[gOff + 5] * invPop;
      const gR = this.tileGeneSum[gOff + 6] * invPop;
      const gRe = this.tileGeneSum[gOff + 7] * invPop;

      let dom = 0;
      let maxV = this.tileGeneSum[gOff];
      for (let k = 1; k < 8; k++) {
        const v = this.tileGeneSum[gOff + k];
        if (v > maxV) {
          maxV = v;
          dom = k;
        }
      }
      this.tileDomTrait[t] = dom;

      if (pop < 2) {
        this.tileIdeology[t] = 0;
        continue;
      }

      // Emergent Ideology scoring (from notes.md Section 3C)
      const capScore = (gT + gBo * 0.75) + (this.isCoast[t] ? 0.12 : 0) + (s === STRUCT.PORT ? 0.18 : 0);
      const socScore = (gF + gBu * 0.85) + (fert > 0.55 ? 0.08 : 0) + (s === STRUCT.GRANARY ? 0.18 : 0);
      const feuScore = (gR * 1.35 + gW * 0.9 + gBu * 0.45) + (s === STRUCT.CASTLE ? 0.22 : 0);
      const theoScore = (gRe * 1.25 + gBo * 0.55 + gH * 0.65) + (s === STRUCT.SANCTUARY ? 0.22 : 0) + (this.spirituality[t] > 4.0 ? 0.1 : 0);

      let bestIdeo = 0;
      let bestScore = 0.44;
      if (capScore > bestScore && gT > 0.16) {
        bestScore = capScore;
        bestIdeo = 1;
      }
      if (socScore > bestScore && gF > 0.16) {
        bestScore = socScore;
        bestIdeo = 2;
      }
      if (feuScore > bestScore && (gR > 0.12 || gW > 0.22)) {
        bestScore = feuScore;
        bestIdeo = 3;
      }
      if (theoScore > bestScore && gRe > 0.15) {
        bestScore = theoScore;
        bestIdeo = 4;
      }

      this.tileIdeology[t] = bestIdeo;
      if (bestIdeo > 0) {
        this.ideologyTileCounts[bestIdeo]++;
      }
    }
  }
}
