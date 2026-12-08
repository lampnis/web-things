/**
 * Zero-GC Animal Pool supporting wild wandering herds and
 * Farmer + Structure domestication for continuous passive food generation.
 */
class AnimalPool {
  constructor(maxAnimals = 1500, numTiles = 12800) {
    this.capacity = maxAnimals;
    this.numTiles = numTiles;

    this.active = new Uint8Array(maxAnimals);
    this.domesticated = new Uint8Array(maxAnimals);
    this.x = new Float32Array(maxAnimals);
    this.y = new Float32Array(maxAnimals);
    this.vx = new Float32Array(maxAnimals);
    this.vy = new Float32Array(maxAnimals);
    this.energy = new Float32Array(maxAnimals);
    this.homeTile = new Int32Array(maxAnimals);
    this.tileIdx = new Int32Array(maxAnimals);

    this.freeList = new Int32Array(maxAnimals);
    this.freeTop = maxAnimals;
    for (let i = 0; i < maxAnimals; i++) {
      this.freeList[i] = maxAnimals - 1 - i;
    }

    this.tileHead = new Int32Array(numTiles);
    this.tileNext = new Int32Array(maxAnimals);
    this.tileHead.fill(-1);
    this.tileNext.fill(-1);

    this.activeCount = 0;
    this.highestActive = -1;
    this.wildCount = 0;
    this.domesticatedCount = 0;
  }

  reset() {
    this.active.fill(0);
    this.domesticated.fill(0);
    this.tileHead.fill(-1);
    this.tileNext.fill(-1);
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeList[i] = this.capacity - 1 - i;
    }
    this.activeCount = 0;
    this.highestActive = -1;
    this.wildCount = 0;
    this.domesticatedCount = 0;
  }

  spawn(x, y, tileIdx, domesticated = 0) {
    if (this.freeTop <= 0) return -1;
    const id = this.freeList[--this.freeTop];

    this.active[id] = 1;
    this.domesticated[id] = domesticated;
    this.x[id] = x;
    this.y[id] = y;
    const ang = Math.random() * Math.PI * 2;
    this.vx[id] = Math.cos(ang) * 0.45;
    this.vy[id] = Math.sin(ang) * 0.45;
    this.energy[id] = 40;
    this.homeTile[id] = tileIdx;
    this.tileIdx[id] = tileIdx;

    this.activeCount++;
    if (domesticated) this.domesticatedCount++;
    else this.wildCount++;
    if (id > this.highestActive) this.highestActive = id;
    return id;
  }

  kill(id) {
    if (!this.active[id]) return;
    this.active[id] = 0;
    if (this.domesticated[id]) this.domesticatedCount--;
    else this.wildCount--;
    this.activeCount--;
    this.freeList[this.freeTop++] = id;
  }

  seedInitial(terrain, count = 500) {
    this.reset();
    const W = terrain.gridW;
    const ts = terrain.tileSize;
    let attempts = 0;

    while (this.activeCount < count && attempts < count * 8) {
      attempts++;
      const t = (Math.random() * terrain.numTiles) | 0;
      if (terrain.isWater[t]) continue;
      if (terrain.desert[t] > 0.72) continue;

      const tx = t % W;
      const ty = (t / W) | 0;
      this.spawn((tx + Math.random()) * ts, (ty + Math.random()) * ts, t, 0);
    }
  }

  tryDomesticateOnTile(tileIdx) {
    let curr = this.tileHead[tileIdx];
    while (curr !== -1) {
      if (this.active[curr] && !this.domesticated[curr]) {
        this.domesticated[curr] = 1;
        this.homeTile[curr] = tileIdx;
        this.wildCount--;
        this.domesticatedCount++;
        return true;
      }
      curr = this.tileNext[curr];
    }
    return false;
  }

  huntOnTile(tileIdx) {
    let curr = this.tileHead[tileIdx];
    while (curr !== -1) {
      if (this.active[curr] && !this.domesticated[curr]) {
        this.kill(curr);
        return 28;
      }
      curr = this.tileNext[curr];
    }
    return 0;
  }

  step(terrain, wildCap = 700) {
    this.tileHead.fill(-1);
    const W = terrain.gridW;
    const ts = terrain.tileSize;

    for (let i = 0; i <= this.highestActive; i++) {
      if (!this.active[i]) continue;

      if (this.domesticated[i]) {
        const ht = this.homeTile[i];
        // Continuous passive food production for settled tile
        terrain.food[ht] = Math.min(55.0, terrain.food[ht] + 0.045);

        const hcx = ((ht % W) + 0.5) * ts;
        const hcy = (((ht / W) | 0) + 0.5) * ts;
        const dx = terrain.shortestDx(this.x[i], hcx);
        const dy = hcy - this.y[i];

        this.vx[i] = (this.vx[i] + dx * 0.06 + (Math.random() - 0.5) * 0.25) * 0.85;
        this.vy[i] = (this.vy[i] + dy * 0.06 + (Math.random() - 0.5) * 0.25) * 0.85;

        const nx = terrain.wrapX(this.x[i] + this.vx[i]);
        const ny = terrain.clampY(this.y[i] + this.vy[i]);
        const nt = terrain.worldToTile(nx, ny);
        if (!terrain.isWater[nt]) {
          this.x[i] = nx;
          this.y[i] = ny;
          this.tileIdx[i] = nt;
        }
        // Revert to wild if structure is gone and tile is abandoned
        if (terrain.structure[ht] === STRUCT.NONE && terrain.tilePop[ht] === 0 && Math.random() < 0.005) {
          this.domesticated[i] = 0;
          this.domesticatedCount--;
          this.wildCount++;
        }
      } else {
        // Wild herd movement: wander on land, steer clear of water
        this.vx[i] = (this.vx[i] + (Math.random() - 0.5) * 0.45) * 0.92;
        this.vy[i] = (this.vy[i] + (Math.random() - 0.5) * 0.45) * 0.92;
        const nx = terrain.wrapX(this.x[i] + this.vx[i]);
        const ny = terrain.clampY(this.y[i] + this.vy[i]);
        const nt = terrain.worldToTile(nx, ny);

        if (terrain.isWater[nt]) {
          this.vx[i] *= -0.8;
          this.vy[i] *= -0.8;
        } else {
          this.x[i] = nx;
          this.y[i] = ny;
          this.tileIdx[i] = nt;
        }

        // Occasional natural wild reproduction
        if (this.wildCount < wildCap && this.activeCount < this.capacity - 4 && Math.random() < 0.0012) {
          this.spawn(this.x[i], this.y[i], this.tileIdx[i], 0);
        }
      }

      const t = this.tileIdx[i];
      this.tileNext[i] = this.tileHead[t];
      this.tileHead[t] = i;
    }
  }
}
