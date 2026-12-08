/**
 * Zero-GC Structure-of-Arrays (SoA) Object Pool for Walkers.
 * Pre-allocates all memory upfront so spawning and death incur zero heap allocations.
 */
class WalkerPool {
  constructor(capacity = 20000) {
    this.capacity = capacity;

    this.active = new Uint8Array(capacity);
    this.domTrait = new Uint8Array(capacity);
    this.children = new Uint8Array(capacity);
    this.maxChildren = new Uint8Array(capacity);
    this.inBoat = new Uint8Array(capacity);

    this.x = new Float32Array(capacity);
    this.y = new Float32Array(capacity);
    this.vx = new Float32Array(capacity);
    this.vy = new Float32Array(capacity);
    this.r = new Float32Array(capacity);
    this.g = new Float32Array(capacity);
    this.b = new Float32Array(capacity);

    this.health = new Float32Array(capacity);
    this.energy = new Float32Array(capacity);
    this.gold = new Float32Array(capacity);

    this.genes = new Float32Array(capacity * TRAIT_COUNT);

    this.reproCooldown = new Uint16Array(capacity);
    this.faction = new Int16Array(capacity);
    this.calmTimer = new Uint16Array(capacity);
    this.paidTimer = new Uint16Array(capacity);

    this.freeList = new Int32Array(capacity);
    this.freeTop = capacity;
    for (let i = 0; i < capacity; i++) {
      this.freeList[i] = capacity - 1 - i;
    }

    this.activeCount = 0;
    this.highestActive = -1;
    this.traitCounts = new Int32Array(TRAIT_COUNT);
    this.boatCount = 0;
    this.nextFactionId = 1;
  }

  reset() {
    this.active.fill(0);
    this.inBoat.fill(0);
    this.freeTop = this.capacity;
    for (let i = 0; i < this.capacity; i++) {
      this.freeList[i] = this.capacity - 1 - i;
    }
    this.activeCount = 0;
    this.highestActive = -1;
    this.traitCounts.fill(0);
    this.boatCount = 0;
    this.nextFactionId = 1;
  }

  spawn(x, y, initGenomeFn, faction = 0, initEnergy = 85) {
    if (this.freeTop <= 0) return -1;
    const id = this.freeList[--this.freeTop];
    const off = id * TRAIT_COUNT;

    this.active[id] = 1;
    this.x[id] = x;
    this.y[id] = y;
    const ang = Math.random() * Math.PI * 2;
    this.vx[id] = Math.cos(ang) * 0.4;
    this.vy[id] = Math.sin(ang) * 0.4;

    this.health[id] = 420 + Math.random() * 160;
    this.energy[id] = initEnergy;
    this.gold[id] = 0;
    this.children[id] = 0;
    this.inBoat[id] = 0;
    this.reproCooldown[id] = 80 + ((Math.random() * 60) | 0);
    this.calmTimer[id] = 0;
    this.paidTimer[id] = 0;

    if (initGenomeFn) {
      initGenomeFn(this.genes, off);
    }

    const dom = GenomeMath.computeColor(this.genes, off, this.r, this.g, this.b, id);
    this.domTrait[id] = dom;

    // Royals establish/carry a bloodline faction; Bohemians have higher fertility cap
    const gBo = this.genes[off + TRAIT.BOHEMIAN];
    const gFa = this.genes[off + TRAIT.FARMER];
    const gRo = this.genes[off + TRAIT.ROYAL];
    this.maxChildren[id] = Math.min(8, Math.max(2, Math.round(3 + gBo * 4 + gFa * 2 - gRo * 1.5)));

    if (faction === 0 && dom === TRAIT.ROYAL) {
      this.faction[id] = this.nextFactionId++;
      if (this.nextFactionId > 30000) this.nextFactionId = 1;
    } else {
      this.faction[id] = faction;
    }

    this.traitCounts[dom]++;
    this.activeCount++;
    if (id > this.highestActive) this.highestActive = id;
    return id;
  }

  refreshTraitAndColor(id) {
    const oldDom = this.domTrait[id];
    const newDom = GenomeMath.computeColor(this.genes, id * TRAIT_COUNT, this.r, this.g, this.b, id);
    if (newDom !== oldDom) {
      this.traitCounts[oldDom]--;
      this.traitCounts[newDom]++;
      this.domTrait[id] = newDom;
    }
  }

  kill(id) {
    if (!this.active[id]) return;
    this.active[id] = 0;
    this.traitCounts[this.domTrait[id]]--;
    if (this.inBoat[id]) {
      this.inBoat[id] = 0;
      this.boatCount--;
    }
    this.activeCount--;
    this.freeList[this.freeTop++] = id;
  }
}
