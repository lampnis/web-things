const WORLD_GRID_W = 160;
const WORLD_GRID_H = 80;
const TILE_SIZE = 10;
const MAX_WALKERS = 20000;
const SPATIAL_CELL = 10;

const OVERLAY_MODES = ["archetypes", "ideologies", "resources", "aura"];
const OVERLAY_LABELS = ["Archetypes", "Ideologies", "Resources", "Culture & Aura"];

let params;
let stats;
let terrain;
let plants;
let animals;
let pool;
let spatialGrid;
let walkerSystem;
let planetMesh;
let batchRenderer;
let cameraLOD;

let worldSeed = 42;
let overlayIdx = 0;
let isPaused = false;

let btnMode;
let btnOverlay;
let btnPause;

let archeBarItems = [];
let ideoBarItems = [];

function setup() {
  const cnv = createCanvas(windowWidth, windowHeight, WEBGL);
  pixelDensity(Math.min(2, window.devicePixelRatio || 1));

  // 1. Sliders Control Panel (groups: world, genetics, civilization, ecology)
  params = new SliderTree("Civilization Simulator");
  params.create_group("world", true);
  params.add_slider("world", "init_pop", 500, 12000, 4000, 100, "initial population");
  params.add_slider("world", "max_pop", 1000, MAX_WALKERS, 15000, 500, "pool cap");
  params.add_slider("world", "step_size", 0.5, 4.0, 1.8, 0.1, "movement speed");
  params.add_slider("world", "sim_speed", 1, 6, 1, 1, "ticks / frame");

  params.add_slider("genetics", "mutation_rate", 0.0, 0.15, 0.035, 0.005, "genome drift");
  params.add_slider("genetics", "repro_dist", 3.0, 16.0, 8.0, 0.5, "mating radius");
  params.add_slider("genetics", "aging_rate", 0.2, 2.0, 0.75, 0.05, "aging speed");

  params.add_slider("civilization", "build_rate", 0.2, 3.0, 1.2, 0.1, "construction rate");
  params.add_slider("civilization", "war_aggression", 0.0, 2.0, 0.8, 0.1, "conflict intensity");
  params.add_slider("civilization", "aura_strength", 0.0, 2.5, 1.0, 0.1, "spiritual aura");

  params.add_slider("ecology", "plant_growth", 0, 30, 10, 1, "flora growth / tick");
  params.add_slider("ecology", "animal_cap", 100, 1400, 650, 50, "wild herd cap");

  // 2. Statistics Pane & Pre-allocated Bar Descriptors
  stats = new Statistics();
  stats.init_stats();

  for (let k = 0; k < TRAIT_COUNT; k++) {
    archeBarItems.push({
      label: TRAIT_NAMES[k],
      count: 0,
      maxCount: 1,
      colorHex: TRAIT_COLORS[k].hex,
    });
  }
  for (let k = 1; k <= 4; k++) {
    ideoBarItems.push({
      label: IDEOLOGY_NAMES[k],
      count: 0,
      maxCount: 1,
      colorHex: IDEOLOGY_COLORS[k].hex,
    });
  }

  // 3. Core Simulation & Rendering Architecture
  terrain = new TerrainGrid(WORLD_GRID_W, WORLD_GRID_H, TILE_SIZE);
  plants = new PlantPool(3200, terrain.numTiles);
  animals = new AnimalPool(1500, terrain.numTiles);
  pool = new WalkerPool(MAX_WALKERS);
  spatialGrid = new SpatialGrid(terrain.worldW, terrain.worldH, SPATIAL_CELL, MAX_WALKERS);
  walkerSystem = new WalkerSystem(pool, terrain, plants, animals, spatialGrid);

  planetMesh = new PlanetMesh(terrain);
  batchRenderer = new BatchRenderer(28000);
  cameraLOD = new CameraLOD(terrain);
  cameraLOD.attach(cnv.elt);

  // 4. Generate World & Seed Initial Life
  terrain.generate(worldSeed);
  planetMesh.init();
  resetPopulation();

  // 5. Top-Right HUD Buttons & Bottom-Left Legend
  buildHUD();
  buildLegend();
  refreshTelemetry();
}

function buildHUD() {
  const hud = createDiv();
  hud.id("hud-toolbar");
  hud.elt.addEventListener("mousedown", (e) => e.stopPropagation());
  hud.elt.addEventListener("wheel", (e) => e.stopPropagation());

  btnMode = createButton("View: Orbit [V]");
  btnMode.parent(hud);
  btnMode.mousePressed(() => {
    cameraLOD.toggleMode();
    planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
    syncHudLabels();
  });

  btnOverlay = createButton("Overlay: Archetypes [M]");
  btnOverlay.parent(hud);
  btnOverlay.mousePressed(() => {
    overlayIdx = (overlayIdx + 1) % OVERLAY_MODES.length;
    planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
    syncHudLabels();
  });

  btnPause = createButton("Pause [Space]");
  btnPause.parent(hud);
  btnPause.mousePressed(() => {
    isPaused = !isPaused;
    syncHudLabels();
  });

  const btnReset = createButton("Reset Pop [R]");
  btnReset.parent(hud);
  btnReset.mousePressed(() => resetPopulation());

  const btnSeed = createButton("New World [N]");
  btnSeed.parent(hud);
  btnSeed.mousePressed(() => generateNewWorld());

  syncHudLabels();
}

function buildLegend() {
  const legend = createDiv();
  legend.id("hud-legend");
  legend.elt.addEventListener("mousedown", (e) => e.stopPropagation());
  legend.elt.addEventListener("wheel", (e) => e.stopPropagation());

  let html = `<div class="legend-title">Archetypes &amp; Shapes</div><div class="legend-grid">`;
  for (let k = 0; k < TRAIT_COUNT; k++) {
    html += `<span class="legend-item"><i class="dot" style="background:${TRAIT_COLORS[k].hex}"></i>${TRAIT_NAMES[k]}</span>`;
  }
  html += `</div><div class="legend-shapes">`;
  html += `<span>&#9679; Walker</span><span>&#9650; Boat</span><span>&#9632; Structure</span><span>&#9670; Animal</span><span>&#10010; Plant</span>`;
  html += `</div><div class="legend-hint">Drag: Rotate/Pan &bull; Scroll: Zoom &amp; Auto-LOD &bull; Double-Click / V: Toggle Orbit&#8596;Surface</div>`;
  legend.html(html);
}

function syncHudLabels() {
  if (btnMode) {
    btnMode.html(cameraLOD.mode === "ORBIT" ? "View: Orbit [V]" : "View: Surface [V]");
  }
  if (btnOverlay) {
    btnOverlay.html(`Overlay: ${OVERLAY_LABELS[overlayIdx]} [M]`);
  }
  if (btnPause) {
    btnPause.html(isPaused ? "Resume [Space]" : "Pause [Space]");
  }
}

function resetPopulation() {
  plants.seedInitial(terrain, 1800);
  animals.seedInitial(terrain, 500);
  walkerSystem.seedPopulation(params.get("world", "init_pop"));
  planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
}

function generateNewWorld() {
  worldSeed = ((Math.random() * 999999) | 0) + 1;
  terrain.generate(worldSeed);
  planetMesh.rebuildBaseTexture();
  resetPopulation();
}

function draw() {
  background(4, 6, 12);

  // 1. Simulation Stepping
  if (!isPaused) {
    const ticks = params.get("world", "sim_speed") | 0;
    for (let s = 0; s < ticks; s++) {
      walkerSystem.step(params);
    }
  }

  // 2. Camera LOD & Planetary Texture Sync
  cameraLOD.update(isPaused);
  if (frameCount % 2 === 0) {
    planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
  }

  // 3. Render Active LOD Mode
  if (cameraLOD.mode === "ORBIT") {
    planetMesh.renderOrbit(cameraLOD);
  } else {
    batchRenderer.renderSurface(cameraLOD, terrain, planetMesh, pool, plants, animals);
  }

  // 4. Throttled Telemetry & Tile Inspector (every 8 frames, zero DOM churn)
  if (frameCount % 8 === 0) {
    syncHudLabels();
    refreshTelemetry();
  }
}

function refreshTelemetry() {
  const fps = Math.round(frameRate());
  stats.update_stat("FPS / LOD Mode", `${fps} fps &bull; ${cameraLOD.mode}`);
  stats.update_stat("Population", `${pool.activeCount} (${pool.boatCount} at sea)`);

  if (cameraLOD.mode === "SURFACE") {
    stats.update_stat(
      "Culled Visible",
      `${batchRenderer.lastRenderedWalkers} / ${pool.activeCount} walkers (${batchRenderer.lastRenderedCount} sprites)`
    );
  } else {
    stats.update_stat("Culled Visible", "Macro Planet Texture (Orbit LOD)");
  }

  const totalStructs =
    terrain.structureCounts[1] +
    terrain.structureCounts[2] +
    terrain.structureCounts[3] +
    terrain.structureCounts[4] +
    terrain.structureCounts[5];
  stats.update_stat(
    "Structures",
    `${totalStructs} (H:${terrain.structureCounts[1]} G:${terrain.structureCounts[2]} P:${terrain.structureCounts[3]} C:${terrain.structureCounts[4]} S:${terrain.structureCounts[5]})`
  );
  stats.update_stat(
    "Ecology",
    `Plants ${plants.activeCount} &bull; Animals ${animals.wildCount}w / ${animals.domesticatedCount}d`
  );

  // Archetype population distribution
  const popDenom = Math.max(1, pool.activeCount);
  for (let k = 0; k < TRAIT_COUNT; k++) {
    archeBarItems[k].count = pool.traitCounts[k];
    archeBarItems[k].maxCount = popDenom;
  }
  stats.update_bars("Archetype Demographics", archeBarItems);

  // Emergent ideology distribution across settled tiles
  let ideoTotal = 0;
  for (let k = 1; k <= 4; k++) ideoTotal += terrain.ideologyTileCounts[k];
  const ideoDenom = Math.max(1, ideoTotal);
  for (let k = 1; k <= 4; k++) {
    ideoBarItems[k - 1].count = terrain.ideologyTileCounts[k];
    ideoBarItems[k - 1].maxCount = ideoDenom;
  }
  stats.update_bars("Emergent Ideologies (Tiles)", ideoBarItems);

  // Live Tile Inspector
  if (cameraLOD.mode === "SURFACE") {
    const wPos = cameraLOD.screenToWorld(mouseX, mouseY);
    const t = terrain.worldToTile(wPos.x, wPos.y);
    const biome = terrain.isWater[t]
      ? "Ocean"
      : terrain.desert[t] > 0.45
        ? "Desert"
        : terrain.elevation[t] > 0.72
          ? "Highlands"
          : terrain.isCoast[t]
            ? "Coast"
            : "Fertile Land";
    const ideoName = IDEOLOGY_NAMES[terrain.tileIdeology[t]];
    const structName = STRUCT_NAMES[terrain.structure[t]];
    stats.update_inspector(
      `<b style="color:#AEE">Tile Inspector:</b> ${biome} &bull; Pop: <b>${terrain.tilePop[t]}</b> &bull; Struct: <b>${structName}</b><br>` +
      `Ideology: <b>${ideoName}</b><br>` +
      `Food: ${terrain.food[t].toFixed(1)} &bull; Mat: ${terrain.materials[t].toFixed(1)} &bull; Gold: ${terrain.gold[t].toFixed(1)}<br>` +
      `Culture: ${terrain.culture[t].toFixed(1)} &bull; Spirit: ${terrain.spirituality[t].toFixed(1)}`
    );
  } else {
    stats.update_inspector(
      `<b style="color:#AEE">Orbit Mode:</b> Zoom in or press <b>[V]</b> / double-click to inspect live agents on the surface.`
    );
  }
}

function keyPressed() {
  const tag = document.activeElement ? document.activeElement.tagName : "";
  if (tag === "INPUT" || tag === "TEXTAREA") return;

  if (key === "v" || key === "V") {
    cameraLOD.toggleMode();
    planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
    syncHudLabels();
  } else if (key === "m" || key === "M") {
    overlayIdx = (overlayIdx + 1) % OVERLAY_MODES.length;
    planetMesh.updateOverlay(OVERLAY_MODES[overlayIdx], cameraLOD.mode === "ORBIT");
    syncHudLabels();
  } else if (key === " ") {
    isPaused = !isPaused;
    syncHudLabels();
    return false;
  } else if (key === "r" || key === "R") {
    resetPopulation();
  } else if (key === "n" || key === "N") {
    generateNewWorld();
  }
}

function windowResized() {
  resizeCanvas(windowWidth, windowHeight);
}
