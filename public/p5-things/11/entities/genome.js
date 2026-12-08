const TRAIT = {
  HUNTER: 0,
  WARRIOR: 1,
  FARMER: 2,
  TRADER: 3,
  BOHEMIAN: 4,
  BUILDER: 5,
  ROYAL: 6,
  RELIGER: 7,
};

const TRAIT_COUNT = 8;

const TRAIT_NAMES = [
  "Hunter",
  "Warrior",
  "Farmer",
  "Trader",
  "Bohemian",
  "Builder",
  "Royal",
  "Religer",
];

// Normalized 0..1 RGB triples + CSS hex for UI consistency
const TRAIT_COLORS = [
  { r: 0.180, g: 0.800, b: 0.443, hex: "#2ecc71" }, // Hunter (Emerald)
  { r: 0.906, g: 0.298, b: 0.235, hex: "#e74c3c" }, // Warrior (Crimson)
  { r: 0.945, g: 0.769, b: 0.059, hex: "#f1c40f" }, // Farmer (Goldenrod)
  { r: 0.000, g: 0.824, b: 0.827, hex: "#00d2d3" }, // Trader (Cyan)
  { r: 1.000, g: 0.420, b: 0.796, hex: "#ff6bcb" }, // Bohemian (Magenta)
  { r: 0.902, g: 0.494, b: 0.133, hex: "#e67e22" }, // Builder (Amber)
  { r: 0.608, g: 0.349, b: 1.000, hex: "#9b59ff" }, // Royal (Violet)
  { r: 0.706, g: 0.902, b: 1.000, hex: "#b4e6ff" }, // Religer (Ice Aura)
];

const IDEOLOGY = {
  NONE: 0,
  CAPITALIST: 1,
  SOCIALIST: 2,
  FEUDAL: 3,
  THEOCRATIC: 4,
};

const IDEOLOGY_NAMES = [
  "Nomadic",
  "Capitalist Maritime",
  "Socialist Agrarian",
  "Imperial Feudal",
  "Theocratic Cult",
];

const IDEOLOGY_COLORS = [
  { r: 0.400, g: 0.400, b: 0.400, hex: "#666666" }, // Nomadic
  { r: 0.000, g: 0.898, b: 1.000, hex: "#00e5ff" }, // Capitalist Maritime
  { r: 1.000, g: 0.878, b: 0.251, hex: "#ffe040" }, // Socialist Agrarian
  { r: 0.710, g: 0.420, b: 1.000, hex: "#b56bff" }, // Imperial Feudal
  { r: 1.000, g: 0.522, b: 0.816, hex: "#ff85d0" }, // Theocratic Cult
];

/**
 * Zero-allocation 8-trait genome operations over flat Float32Array buffers.
 * Each entity occupies 8 consecutive floats starting at offset `off = id * 8`.
 */
const GenomeMath = {
  normalize(genes, off) {
    let sum = 0;
    for (let k = 0; k < 8; k++) {
      let v = genes[off + k];
      if (v < 0 || !Number.isFinite(v)) v = 0;
      genes[off + k] = v;
      sum += v;
    }
    if (sum <= 1e-7) {
      for (let k = 0; k < 8; k++) genes[off + k] = 0.125;
      return;
    }
    const inv = 1.0 / sum;
    for (let k = 0; k < 8; k++) {
      genes[off + k] *= inv;
    }
  },

  initPure(genes, off, traitIdx, jitter = 0.08) {
    for (let k = 0; k < 8; k++) {
      genes[off + k] = Math.random() * jitter;
    }
    genes[off + traitIdx] = 1.0;
    this.normalize(genes, off);
  },

  inherit(genes, childOff, aOff, bOff, mutationRate) {
    for (let k = 0; k < 8; k++) {
      const avg = 0.5 * (genes[aOff + k] + genes[bOff + k]);
      const mut = (Math.random() * 2.0 - 1.0) * mutationRate;
      const val = avg + mut;
      genes[childOff + k] = val > 0 ? val : 0;
    }
    this.normalize(genes, childOff);
  },

  shiftTrait(genes, off, traitIdx, delta) {
    const val = genes[off + traitIdx] + delta;
    genes[off + traitIdx] = val > 0 ? val : 0;
    this.normalize(genes, off);
  },

  dominantTrait(genes, off) {
    let bestIdx = 0;
    let bestVal = genes[off];
    for (let k = 1; k < 8; k++) {
      const v = genes[off + k];
      if (v > bestVal) {
        bestVal = v;
        bestIdx = k;
      }
    }
    return bestIdx;
  },

  bloodlineDistance(genes, aOff, bOff) {
    let dist = 0;
    for (let k = 0; k < 8; k++) {
      const d = genes[aOff + k] - genes[bOff + k];
      dist += d < 0 ? -d : d;
    }
    return dist;
  },

  computeColor(genes, off, outR, outG, outB, idx) {
    let r = 0;
    let g = 0;
    let b = 0;
    let dom = 0;
    let maxV = genes[off];
    for (let k = 0; k < 8; k++) {
      const v = genes[off + k];
      if (v > maxV) {
        maxV = v;
        dom = k;
      }
      const c = TRAIT_COLORS[k];
      r += v * c.r;
      g += v * c.g;
      b += v * c.b;
    }
    // Sharpen toward dominant archetype so hybrids blend while staying readable
    const dc = TRAIT_COLORS[dom];
    outR[idx] = r * 0.55 + dc.r * 0.45;
    outG[idx] = g * 0.55 + dc.g * 0.45;
    outB[idx] = b * 0.55 + dc.b * 0.45;
    return dom;
  },
};
