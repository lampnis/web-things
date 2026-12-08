const PLANT_TYPE = {
  EDIBLE: 0,
  POISONOUS: 1,
  HALLUCINOGENIC: 2,
};

/**
 * Zero-GC Plant Pool with O(1) per-tile intrusive linked list.
 * Supports Edible, Poisonous (lethal unless Hunter > 0.4), and
 * Hallucinogenic (shifts consumer genome toward Religer +0.05).
 */
class PlantPool {
  constructor(maxPlants = 3200, numTiles = 12800) {
    this.capacity = maxPlants;
    this.numTiles = numTiles;

    this.active = new Uint8Array(maxPlants);
    this.type = new Uint8Array(maxPlants);
    this.x = new Float32Array(maxPlants);
    this.y = new Float32Array(maxPlants);
    this.energy = new Float32Array(maxPlants);
    this.tileIdx = new Int32Array(maxPlants);

    this.freeList = new Int32Array(maxPlants);
    this.freeTop = maxPlants;
    for (let i = 0; i < maxPlants; i++) {
      this.freeList[i] = maxPlants - 1 - i;
    }

    this.tileHead = new Int32Array(numTiles);
    this.tileNext = new Int32Array(maxPlants);
    this.tileHead.fill(-1);
    this.tileNext.fill(-1);

    this.activeCount = 0;
    this.highestActive = -1;
    this.typeCounts = new Int32Array(3);
  }

  reset() {
    this.active.fill(0);
    this.tileHead.fill(-1);
    this.tileNext.fill(-1);
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeList[i] = this.capacity - 1 - i;
    }
    this.activeCount = 0;
    this.highestActive = -1;
    this.typeCounts.fill(0);
  }

  spawn(x, y, type, tileIdx, energy = 22) {
    if (this.freeTop <= 0) return -1;
    const id = this.freeList[--this.freeTop];

    this.active[id] = 1;
    this.type[id] = type;
    this.x[id] = x;
    this.y[id] = y;
    this.energy[id] = energy;
    this.tileIdx[id] = tileIdx;

    this.tileNext[id] = this.tileHead[tileIdx];
    this.tileHead[tileIdx] = id;

    this.activeCount++;
    this.typeCounts[type]++;
    if (id > this.highestActive) this.highestActive = id;
    return id;
  }

  _removeFromTileList(id, tileIdx) {
    let curr = this.tileHead[tileIdx];
    let prev = -1;
    while (curr !== -1) {
      if (curr === id) {
        if (prev === -1) this.tileHead[tileIdx] = this.tileNext[curr];
        else this.tileNext[prev] = this.tileNext[curr];
        this.tileNext[curr] = -1;
        return;
      }
      prev = curr;
      curr = this.tileNext[curr];
    }
  }

  kill(id) {
    if (!this.active[id]) return;
    this.active[id] = 0;
    this.typeCounts[this.type[id]]--;
    this.activeCount--;
    this._removeFromTileList(id, this.tileIdx[id]);
    this.freeList[this.freeTop++] = id;
  }

  consumeOnTile(tileIdx) {
    const id = this.tileHead[tileIdx];
    if (id === -1) return -1;
    const t = this.type[id];
    this.kill(id);
    return t;
  }

  _pickTypeForTile(terrain, tileIdx) {
    const fert = terrain.fertility[tileIdx];
    const desert = terrain.desert[tileIdx];
    const r = Math.random();

    // Deep forest or desert fringes foster hallucinogenic flora
    if ((desert > 0.35 && r < 0.35) || (fert > 0.72 && r < 0.16)) {
      return PLANT_TYPE.HALLUCINOGENIC;
    }
    // Wild dense vegetation has poisonous flora
    if (fert > 0.45 && r < 0.38) {
      return PLANT_TYPE.POISONOUS;
    }
    return PLANT_TYPE.EDIBLE;
  }

  seedInitial(terrain, count = 1800) {
    this.reset();
    const W = terrain.gridW;
    const ts = terrain.tileSize;
    let attempts = 0;
    const maxAttempts = count * 8;

    while (this.activeCount < count && attempts < maxAttempts) {
      attempts++;
      const t = (Math.random() * terrain.numTiles) | 0;
      if (terrain.isWater[t]) continue;
      if (Math.random() > terrain.fertility[t] * 1.15) continue;

      const tx = t % W;
      const ty = (t / W) | 0;
      const px = (tx + Math.random()) * ts;
      const py = (ty + Math.random()) * ts;
      const pType = this._pickTypeForTile(terrain, t);
      this.spawn(px, py, pType, t, 24);
    }
  }

  step(terrain, growthAttempts = 10) {
    const W = terrain.gridW;
    const ts = terrain.tileSize;
    const targetCap = Math.min(this.capacity - 8, 2600);

    if (this.activeCount >= targetCap) return;

    for (let i = 0; i < growthAttempts; i++) {
      if (this.activeCount >= targetCap) break;
      const t = (Math.random() * terrain.numTiles) | 0;
      if (terrain.isWater[t]) continue;
      if (terrain.structure[t] >= STRUCT.GRANARY) continue;
      if (Math.random() > terrain.fertility[t] * 0.9) continue;

      const tx = t % W;
      const ty = (t / W) | 0;
      const px = (tx + Math.random()) * ts;
      const py = (ty + Math.random()) * ts;
      const pType = this._pickTypeForTile(terrain, t);
      this.spawn(px, py, pType, t, 24);
    }
  }
}
