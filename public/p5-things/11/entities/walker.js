/**
 * Unified Genome-Driven Walker Simulation System.
 * Executes all 8 archetypes, emergent ideologies, plant toxins/hallucinogens,
 * animal hunting/domestication, structures, boats, and combat with zero GC churn.
 */
class WalkerSystem {
  constructor(pool, terrain, plants, animals, spatialGrid) {
    this.pool = pool;
    this.terrain = terrain;
    this.plants = plants;
    this.animals = animals;
    this.spatialGrid = spatialGrid;

    // Pre-allocated neighbor buffer (zero heap allocations per tick)
    this.neighborBuf = new Int32Array(24);
  }

  _pickLandTileForArchetype(traitIdx) {
    const terrain = this.terrain;
    const N = terrain.numTiles;
    let bestTile = -1;

    for (let attempt = 0; attempt < 40; attempt++) {
      const t = (Math.random() * N) | 0;
      if (terrain.isWater[t]) continue;

      if (traitIdx === TRAIT.TRADER && terrain.isCoast[t]) return t;
      if (traitIdx === TRAIT.FARMER && terrain.fertility[t] > 0.55) return t;
      if (traitIdx === TRAIT.HUNTER && terrain.fertility[t] > 0.35) return t;
      if (traitIdx === TRAIT.RELIGER && (terrain.desert[t] > 0.25 || terrain.fertility[t] > 0.6)) return t;
      if (bestTile === -1) bestTile = t;
      if (attempt > 20) return t;
    }
    return bestTile !== -1 ? bestTile : 0;
  }

  seedPopulation(count) {
    const pool = this.pool;
    const terrain = this.terrain;
    const W = terrain.gridW;
    const ts = terrain.tileSize;

    pool.reset();

    // Weighted initial archetype distribution to seed varied early settlements
    const weights = [
      TRAIT.HUNTER, TRAIT.HUNTER, TRAIT.HUNTER,
      TRAIT.FARMER, TRAIT.FARMER, TRAIT.FARMER,
      TRAIT.BUILDER, TRAIT.BUILDER,
      TRAIT.TRADER, TRAIT.TRADER,
      TRAIT.BOHEMIAN, TRAIT.BOHEMIAN,
      TRAIT.WARRIOR, TRAIT.WARRIOR,
      TRAIT.ROYAL,
      TRAIT.RELIGER,
    ];

    // Cluster into ~28 regional tribes so early settlements form naturally
    const tribeCenters = [];
    for (let k = 0; k < 28; k++) {
      const arche = weights[k % weights.length];
      const t = this._pickLandTileForArchetype(arche);
      tribeCenters.push({
        x: ((t % W) + 0.5) * ts,
        y: (((t / W) | 0) + 0.5) * ts,
        arche,
        faction: k + 1,
      });
    }

    for (let i = 0; i < count; i++) {
      let wx, wy, trait, faction = 0;
      if (i < count * 0.72) {
        const c = tribeCenters[i % tribeCenters.length];
        wx = terrain.wrapX(c.x + (Math.random() - 0.5) * 44);
        wy = terrain.clampY(c.y + (Math.random() - 0.5) * 44);
        // Mix complementary archetypes into clusters while preserving regional flavor
        trait = Math.random() < 0.55 ? c.arche : weights[(Math.random() * weights.length) | 0];
        if (trait === TRAIT.ROYAL || trait === TRAIT.WARRIOR) faction = c.faction;
      } else {
        trait = weights[(Math.random() * weights.length) | 0];
        const t = this._pickLandTileForArchetype(trait);
        wx = ((t % W) + Math.random()) * ts;
        wy = (((t / W) | 0) + Math.random()) * ts;
      }

      const nt = terrain.worldToTile(wx, wy);
      if (terrain.isWater[nt] && trait !== TRAIT.TRADER) {
        // Snap onto nearest fallback land tile
        const lt = this._pickLandTileForArchetype(trait);
        wx = ((lt % W) + Math.random()) * ts;
        wy = (((lt / W) | 0) + Math.random()) * ts;
      }

      pool.spawn(wx, wy, (genes, off) => {
        GenomeMath.initPure(genes, off, trait, 0.14);
      }, faction, 85 + Math.random() * 25);
    }
  }

  step(params) {
    const pool = this.pool;
    const terrain = this.terrain;
    const plants = this.plants;
    const animals = this.animals;
    const grid = this.spatialGrid;

    const maxPop = params.get("world", "max_pop");
    const stepSize = params.get("world", "step_size");
    const mutationRate = params.get("genetics", "mutation_rate");
    const reproDist = params.get("genetics", "repro_dist");
    const agingRate = params.get("genetics", "aging_rate");
    const buildRate = params.get("civilization", "build_rate");
    const warAggro = params.get("civilization", "war_aggression");
    const auraStrength = params.get("civilization", "aura_strength");
    const plantGrowth = params.get("ecology", "plant_growth");
    const animalCap = params.get("ecology", "animal_cap");

    const accidentRate = 0.00035;
    const reproDistSqBase = reproDist * reproDist;
    const W = terrain.gridW;
    const H = terrain.gridH;
    const ts = terrain.tileSize;
    const genes = pool.genes;

    // 1. Rebuild spatial grid & per-tile demographic aggregations
    grid.clear();
    terrain.clearDynamicCounts();

    let newHighest = -1;
    for (let i = 0; i <= pool.highestActive; i++) {
      if (!pool.active[i]) continue;
      newHighest = i;

      const wx = pool.x[i];
      const wy = pool.y[i];
      grid.insert(i, wx, wy);

      const t = terrain.worldToTile(wx, wy);
      terrain.tilePop[t]++;
      const gOff = i * TRAIT_COUNT;
      const tOff = t * TRAIT_COUNT;
      for (let k = 0; k < TRAIT_COUNT; k++) {
        terrain.tileGeneSum[tOff + k] += genes[gOff + k];
      }
    }
    pool.highestActive = newHighest;

    // 2. Step macro-world, flora, and fauna
    terrain.stepMacro(1.0);
    plants.step(terrain, plantGrowth);
    animals.step(terrain, animalCap);

    // 3. Micro-agent simulation loop (zero allocations)
    const neighborBuf = this.neighborBuf;

    for (let i = 0; i <= pool.highestActive; i++) {
      if (!pool.active[i]) continue;

      const off = i * TRAIT_COUNT;
      const gHunter = genes[off + TRAIT.HUNTER];
      const gWarrior = genes[off + TRAIT.WARRIOR];
      const gFarmer = genes[off + TRAIT.FARMER];
      const gTrader = genes[off + TRAIT.TRADER];
      const gBohemian = genes[off + TRAIT.BOHEMIAN];
      const gBuilder = genes[off + TRAIT.BUILDER];
      const gRoyal = genes[off + TRAIT.ROYAL];
      const gReliger = genes[off + TRAIT.RELIGER];

      let x = pool.x[i];
      let y = pool.y[i];
      let vx = pool.vx[i];
      let vy = pool.vy[i];
      let tile = terrain.worldToTile(x, y);

      // --- Movement & Steering ---
      const speed = stepSize * (0.65 + gHunter * 0.7 + gTrader * 0.35);
      vx = vx * 0.86 + (Math.random() - 0.5) * speed * 0.72;
      vy = vy * 0.86 + (Math.random() - 0.5) * speed * 0.72;

      // Subtle environmental gradient steering (sample one random neighbor tile)
      const tx = tile % W;
      const ty = (tile / W) | 0;
      const dtx = ((Math.random() * 3) | 0) - 1;
      const dty = ((Math.random() * 3) | 0) - 1;
      const ntx = (tx + dtx + W) % W;
      const nty = Math.max(0, Math.min(H - 1, ty + dty));
      const nTile = nty * W + ntx;

      if (gFarmer > 0.3 && !terrain.isWater[nTile]) {
        if (terrain.fertility[nTile] > terrain.fertility[tile] || terrain.structure[nTile] === STRUCT.GRANARY) {
          vx += dtx * 0.16;
          vy += dty * 0.16;
        }
      } else if (gBohemian > 0.3 && !terrain.isWater[nTile]) {
        if (terrain.tilePop[nTile] > terrain.tilePop[tile]) {
          vx += dtx * 0.2;
          vy += dty * 0.2;
        }
      } else if (gTrader > 0.32) {
        if (terrain.isCoast[nTile] || terrain.structure[nTile] === STRUCT.PORT || terrain.tilePop[nTile] > terrain.tilePop[tile]) {
          vx += dtx * 0.18;
          vy += dty * 0.18;
        }
      } else if (gReliger > 0.32 && !terrain.isWater[nTile]) {
        if (terrain.spirituality[nTile] > terrain.spirituality[tile]) {
          vx += dtx * 0.15;
          vy += dty * 0.15;
        }
      }

      // Clamp velocity magnitude
      const vMagSq = vx * vx + vy * vy;
      const maxSpeed = speed * 1.45;
      if (vMagSq > maxSpeed * maxSpeed) {
        const inv = maxSpeed / Math.sqrt(vMagSq);
        vx *= inv;
        vy *= inv;
      }

      let nextX = terrain.wrapX(x + vx);
      let nextY = terrain.clampY(y + vy);
      let nextTile = terrain.worldToTile(nextX, nextY);

      const canSail = gTrader > 0.3;
      if (terrain.isWater[nextTile]) {
        if (canSail) {
          if (!pool.inBoat[i]) {
            pool.inBoat[i] = 1;
            pool.boatCount++;
          }
          x = nextX;
          y = nextY;
          tile = nextTile;
        } else {
          // Bounce off water onto shore
          vx = -vx * 0.9 + (Math.random() - 0.5) * 0.6;
          vy = -vy * 0.9 + (Math.random() - 0.5) * 0.6;
          if (terrain.isWater[tile]) {
            // If stranded in water after mutation, drift toward nearest land
            x = nextX;
            y = nextY;
            tile = nextTile;
          }
        }
      } else {
        if (pool.inBoat[i]) {
          pool.inBoat[i] = 0;
          pool.boatCount--;
        }
        x = nextX;
        y = nextY;
        tile = nextTile;
      }

      pool.x[i] = x;
      pool.y[i] = y;
      pool.vx[i] = vx;
      pool.vy[i] = vy;

      // --- Energy Drain & Foraging ---
      let energy = pool.energy[i];
      const metabolicCost = 0.08 + gWarrior * 0.075 + (pool.inBoat[i] ? 0.02 : 0);
      energy -= metabolicCost;

      // Eat from local tile food supply
      if (energy < 78 && terrain.food[tile] > 0.35) {
        const bite = Math.min(terrain.food[tile], 1.8);
        terrain.food[tile] -= bite;
        energy += bite * 6.5;
      }

      // Consume plants on tile (Edible / Poisonous / Hallucinogenic)
      if ((energy < 80 || gHunter > 0.3 || gReliger > 0.25) && plants.tileHead[tile] !== -1) {
        const pType = plants.consumeOnTile(tile);
        if (pType === PLANT_TYPE.EDIBLE) {
          energy += 20;
        } else if (pType === PLANT_TYPE.POISONOUS) {
          if (gHunter > 0.4) {
            energy += 18; // Hunters are immune to wild plant toxins
          } else {
            pool.health[i] = 0;
            pool.kill(i);
            continue;
          }
        } else if (pType === PLANT_TYPE.HALLUCINOGENIC) {
          energy += 10;
          GenomeMath.shiftTrait(genes, off, TRAIT.RELIGER, 0.05);
          pool.refreshTraitAndColor(i);
          terrain.spirituality[tile] = Math.min(35, terrain.spirituality[tile] + 1.5);
        }
      }

      // --- Archetype Tile Mechanics ---
      const onLand = !terrain.isWater[tile];

      // Hunter: hunts wild animals and seeds early settlement food
      if (gHunter > 0.25 && onLand && animals.tileHead[tile] !== -1 && energy < 95) {
        const meat = animals.huntOnTile(tile);
        if (meat > 0) {
          energy += meat * 0.65;
          terrain.food[tile] = Math.min(50, terrain.food[tile] + 3.5);
        }
      }

      // Farmer: cultivates crops on land & domesticates animals near structures
      if (gFarmer > 0.25 && onLand) {
        const harvest = terrain.fertility[tile] * gFarmer * 0.19;
        terrain.food[tile] = Math.min(55, terrain.food[tile] + harvest);

        if (terrain.structure[tile] >= STRUCT.HUT && animals.tileHead[tile] !== -1 && Math.random() < 0.12) {
          animals.tryDomesticateOnTile(tile);
        }
      }

      // Builder: converts raw materials into Huts -> Granaries / Ports / Castles / Sanctuaries
      if (gBuilder > 0.25 && onLand && terrain.materials[tile] > 0.2) {
        const matUsed = Math.min(terrain.materials[tile], 0.08 * gBuilder * buildRate);
        terrain.materials[tile] -= matUsed;
        terrain.structureProgress[tile] += matUsed * (1.0 + Math.min(3, terrain.tilePop[tile] * 0.15));

        const curStruct = terrain.structure[tile];
        if (curStruct === STRUCT.NONE && terrain.structureProgress[tile] >= 5.0) {
          terrain.structure[tile] = STRUCT.HUT;
          terrain.structureProgress[tile] = 0;
        } else if (curStruct === STRUCT.HUT && terrain.structureProgress[tile] >= 10.0) {
          // Upgrade according to dominant local character
          const tOff = tile * TRAIT_COUNT;
          const popInv = 1.0 / Math.max(1, terrain.tilePop[tile]);
          const avgTrader = terrain.tileGeneSum[tOff + TRAIT.TRADER] * popInv;
          const avgRoyal = terrain.tileGeneSum[tOff + TRAIT.ROYAL] * popInv;
          const avgWarrior = terrain.tileGeneSum[tOff + TRAIT.WARRIOR] * popInv;
          const avgReliger = terrain.tileGeneSum[tOff + TRAIT.RELIGER] * popInv;

          if (terrain.isCoast[tile] && avgTrader > 0.16) {
            terrain.structure[tile] = STRUCT.PORT;
          } else if ((avgRoyal > 0.10 || avgWarrior > 0.22) && terrain.tilePop[tile] >= 2) {
            terrain.structure[tile] = STRUCT.CASTLE;
          } else if (avgReliger > 0.16) {
            terrain.structure[tile] = STRUCT.SANCTUARY;
          } else {
            terrain.structure[tile] = STRUCT.GRANARY;
          }
          terrain.structureProgress[tile] = 0;
        }
      }

      // Trader: buys low, sells high across tiles & builds maritime wealth
      if (gTrader > 0.25) {
        if (pool.inBoat[i]) {
          pool.gold[i] += 0.06 * gTrader;
        } else if (terrain.tilePop[tile] >= 2) {
          const tradeGain = (0.04 + Math.min(0.18, terrain.tilePop[tile] * 0.015)) * gTrader;
          pool.gold[i] += tradeGain;
          terrain.gold[tile] = Math.min(80, terrain.gold[tile] + tradeGain * 0.5);
        }
        // Buy food with gold if hungry
        if (energy < 55 && pool.gold[i] >= 1.5) {
          pool.gold[i] -= 1.5;
          energy += 14;
        }
      }

      // Bohemian: produces Culture / Morale
      if (gBohemian > 0.25 && onLand) {
        terrain.culture[tile] = Math.min(35, terrain.culture[tile] + 0.14 * gBohemian);
      }

      // Religer: emits Spiritual Aura
      if (gReliger > 0.25 && onLand) {
        terrain.spirituality[tile] = Math.min(35, terrain.spirituality[tile] + 0.18 * gReliger * auraStrength);
      }

      // Royal: collects taxes in gold/food & marks territory faction
      if (gRoyal > 0.25 && onLand) {
        if (pool.faction[i] === 0) {
          pool.faction[i] = pool.nextFactionId++;
          if (pool.nextFactionId > 30000) pool.nextFactionId = 1;
        }
        terrain.factionId[tile] = pool.faction[i];
        if (terrain.gold[tile] > 0.2) {
          const taxG = Math.min(terrain.gold[tile], 0.12 * gRoyal);
          terrain.gold[tile] -= taxG;
          pool.gold[i] += taxG;
        }
        if (energy < 70 && terrain.food[tile] > 1.0) {
          const taxF = Math.min(terrain.food[tile] * 0.2, 0.8);
          terrain.food[tile] -= taxF;
          energy += taxF * 4.0;
        }
      }

      // Warrior: uses paid gold or tile food
      if (gWarrior > 0.28 && energy < 60 && pool.gold[i] >= 1.2) {
        pool.gold[i] -= 1.2;
        energy += 12;
      }

      // --- Neighbor Interactions (Aura, Command, Mercenary Bribe, Combat, Reproduction) ---
      const nCount = grid.queryInto(x, y, neighborBuf, 16);
      const localCulture = terrain.culture[tile];
      const localSpirit = terrain.spirituality[tile];

      const effectiveReproDist = reproDist * (1.0 + gBohemian * 0.8 + Math.min(1.5, localCulture * 0.12));
      const effectiveReproDistSq = effectiveReproDist * effectiveReproDist;
      const canMate =
        pool.reproCooldown[i] === 0 &&
        pool.children[i] < pool.maxChildren[i] &&
        energy > (gFarmer > 0.35 && terrain.food[tile] > 6 ? 34 : 44) &&
        pool.activeCount < maxPop &&
        !(pool.domTrait[i] === TRAIT.RELIGER && localCulture < 1.8); // Religer celibacy unless Bohemian culture present

      let mated = false;

      for (let n = 0; n < nCount; n++) {
        const j = neighborBuf[n];
        if (j === i || !pool.active[j]) continue;

        const dx = terrain.shortestDx(x, pool.x[j]);
        const dy = pool.y[j] - y;
        const distSq = dx * dx + dy * dy;

        const jOff = j * TRAIT_COUNT;
        const jDom = pool.domTrait[j];

        // 1) Religer Spiritual Aura calms Warriors/Hunters & converts nearby entities
        if (gReliger > 0.35 && distSq < 64) {
          if (jDom === TRAIT.WARRIOR || jDom === TRAIT.HUNTER) {
            pool.calmTimer[j] = Math.max(pool.calmTimer[j], 90);
          }
          if (jDom !== TRAIT.RELIGER && Math.random() < 0.04 * auraStrength) {
            GenomeMath.shiftTrait(genes, jOff, TRAIT.RELIGER, 0.008 * auraStrength);
            pool.refreshTraitAndColor(j);
          }
        }

        // 2) Royal commands & pays nearby Warriors
        if (gRoyal > 0.32 && genes[jOff + TRAIT.WARRIOR] > 0.25 && distSq < 100) {
          if (pool.faction[j] === 0) {
            pool.faction[j] = pool.faction[i];
          }
          if (pool.faction[j] === pool.faction[i] && pool.gold[i] >= 1.0 && pool.paidTimer[j] < 30) {
            pool.gold[i] -= 1.0;
            pool.gold[j] += 1.0;
            pool.paidTimer[j] = 120;
          }
        }

        // 3) Warrior combat or Trader mercenary bribe
        if (gWarrior > 0.35 && pool.calmTimer[i] === 0 && warAggro > 0.01 && distSq < 25) {
          const sameFaction = pool.faction[i] !== 0 && pool.faction[i] === pool.faction[j];
          if (!sameFaction) {
            // Trader buys immunity from Warrior if wealthy
            if (genes[jOff + TRAIT.TRADER] > 0.3 && pool.gold[j] >= 4.0) {
              pool.gold[j] -= 4.0;
              pool.gold[i] += 4.0;
              pool.paidTimer[i] = 140;
              pool.faction[i] = pool.faction[j];
            } else if (
              (pool.faction[j] !== 0 && pool.faction[i] !== 0) ||
              (pool.paidTimer[i] === 0 && energy < 48 && Math.random() < 0.12 * warAggro)
            ) {
              // Skirmish
              const atk = (14 + gWarrior * 22) * warAggro;
              const def = 8 + genes[jOff + TRAIT.WARRIOR] * 18;
              pool.health[j] -= atk;
              pool.health[i] -= def * 0.45;
              if (pool.health[j] <= 0) {
                energy += 18;
                pool.gold[i] += pool.gold[j] * 0.7;
                pool.kill(j);
                continue;
              }
            }
          }
        }

        // 4) Reproduction
        if (
          canMate &&
          !mated &&
          distSq <= effectiveReproDistSq &&
          pool.reproCooldown[j] === 0 &&
          pool.children[j] < pool.maxChildren[j] &&
          pool.energy[j] > 38 &&
          !(jDom === TRAIT.RELIGER && localCulture < 1.8)
        ) {
          // Royal strict bloodline purity filter
          if (pool.domTrait[i] === TRAIT.ROYAL || jDom === TRAIT.ROYAL) {
            const bloodDist = GenomeMath.bloodlineDistance(genes, off, jOff);
            if (bloodDist > 0.65 && genes[jOff + TRAIT.ROYAL] < 0.25) {
              continue;
            }
          }

          const localMut = mutationRate * (1.0 + (gBohemian + genes[jOff + TRAIT.BOHEMIAN]) * 0.9 + Math.min(1.0, localCulture * 0.08));
          const childFaction = pool.faction[i] !== 0 ? pool.faction[i] : pool.faction[j];
          const cx = terrain.wrapX(x + (Math.random() - 0.5) * 3.0);
          const cy = terrain.clampY(y + (Math.random() - 0.5) * 3.0);
          const cTile = terrain.worldToTile(cx, cy);

          if (!terrain.isWater[cTile] || (gTrader + genes[jOff + TRAIT.TRADER]) > 0.6) {
            const childId = pool.spawn(cx, cy, (cGenes, cOff) => {
              GenomeMath.inherit(cGenes, cOff, off, jOff, localMut);
            }, childFaction, 58);

            if (childId !== -1) {
              const cd = gFarmer > 0.35 && terrain.food[tile] > 6 ? 70 : 115;
              pool.reproCooldown[i] = cd;
              pool.reproCooldown[j] = cd;
              pool.children[i]++;
              pool.children[j]++;
              energy -= 16;
              pool.energy[j] -= 14;
              mated = true;
            }
          }
        }
      }

      // --- Timers, Aging, Starvation & Accidental Death ---
      if (pool.reproCooldown[i] > 0) pool.reproCooldown[i]--;
      if (pool.calmTimer[i] > 0) pool.calmTimer[i]--;
      if (pool.paidTimer[i] > 0) pool.paidTimer[i]--;

      // Spiritual tiles gradually calm nearby aggression
      if (localSpirit > 4.0 && pool.calmTimer[i] === 0 && (gWarrior > 0.3 || gHunter > 0.3)) {
        pool.calmTimer[i] = 30;
      }

      pool.energy[i] = Math.min(130, energy);

      let health = pool.health[i];
      health -= agingRate * (0.6 + Math.random() * 0.8);
      if (energy <= 0) {
        health -= 3.2;
      }
      if (Math.random() < accidentRate) {
        health = 0;
      }

      pool.health[i] = health;
      if (health <= 0) {
        pool.kill(i);
      }
    }
  }
}
