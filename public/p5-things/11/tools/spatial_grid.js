/**
 * Zero-GC Intrusive Linked-List Uniform Spatial Grid.
 * Wraps horizontally across the planetary longitude seam.
 */
class SpatialGrid {
  constructor(worldW, worldH, cellSize, maxEntities) {
    this.worldW = worldW;
    this.worldH = worldH;
    this.cellSize = cellSize;
    this.invCell = 1.0 / cellSize;
    this.cols = Math.max(1, Math.ceil(worldW / cellSize));
    this.rows = Math.max(1, Math.ceil(worldH / cellSize));
    this.numCells = this.cols * this.rows;
    this.head = new Int32Array(this.numCells);
    this.next = new Int32Array(maxEntities);
    this.clear();
  }

  clear() {
    this.head.fill(-1);
  }

  insert(id, x, y) {
    let cx = Math.floor(x * this.invCell) % this.cols;
    if (cx < 0) cx += this.cols;
    let cy = Math.floor(y * this.invCell);
    if (cy < 0) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;

    const cell = cy * this.cols + cx;
    this.next[id] = this.head[cell];
    this.head[cell] = id;
  }

  queryInto(x, y, outArray, maxResults) {
    let cx = Math.floor(x * this.invCell) % this.cols;
    if (cx < 0) cx += this.cols;
    let cy = Math.floor(y * this.invCell);
    if (cy < 0) cy = 0;
    else if (cy >= this.rows) cy = this.rows - 1;

    let count = 0;
    const cols = this.cols;
    const rows = this.rows;
    const head = this.head;
    const next = this.next;

    for (let dy = -1; dy <= 1; dy++) {
      const ny = cy + dy;
      if (ny < 0 || ny >= rows) continue;
      const rowOff = ny * cols;

      for (let dx = -1; dx <= 1; dx++) {
        let nx = cx + dx;
        if (nx < 0) nx += cols;
        else if (nx >= cols) nx -= cols;

        let curr = head[rowOff + nx];
        while (curr !== -1) {
          outArray[count++] = curr;
          if (count >= maxResults) return count;
          curr = next[curr];
        }
      }
    }
    return count;
  }
}
