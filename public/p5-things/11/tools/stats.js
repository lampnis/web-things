class Statistics {
  constructor() {
    this.stats = null;
    this.elements = {};
    this.barSections = {};
    this.inspectorEl = null;
  }

  init_stats() {
    this.stats = createDiv();
    this.stats.id("info_pane");
    this.stats.style("position", "absolute");
    this.stats.style("bottom", "10px");
    this.stats.style("right", "10px");
    this.stats.style("max-height", "72vh");
    this.stats.style("overflow-y", "auto");
    this.stats.style("background", "rgba(16, 18, 24, 0.86)");
    this.stats.style("color", "#e8edf5");
    this.stats.style("font-family", "'Fira Sans Condensed', sans-serif");
    this.stats.style("padding", "10px 12px");
    this.stats.style("border-radius", "8px");
    this.stats.style("border", "1px solid rgba(255,255,255,0.12)");
    this.stats.style("box-shadow", "0 4px 14px rgba(0,0,0,0.55)");
    this.stats.style("width", "310px");
    this.stats.style("z-index", "1000");

    this.stats.elt.addEventListener("mousedown", (e) => e.stopPropagation());
    this.stats.elt.addEventListener("wheel", (e) => e.stopPropagation());
  }

  update_stat(info_text, variable) {
    const stats_title_text = `<span style="color:#9eb3c8">${info_text}:</span> <span style="color:#fff;font-weight:700">${variable}</span>`;

    if (!this.elements[info_text]) {
      const row = createDiv();
      row.parent(this.stats);
      row.style("margin", "0 0 4px 0");
      row.style("font-size", "13px");
      row.style("line-height", "1.3");
      this.elements[info_text] = row;
    }

    this.elements[info_text].html(stats_title_text);
  }

  /**
   * Updates compact horizontal distribution bars in-place (zero DOM recreation).
   * items = [{ label, count, maxCount, colorHex }]
   */
  update_bars(sectionTitle, items) {
    let section = this.barSections[sectionTitle];
    if (!section) {
      const wrapper = createDiv();
      wrapper.parent(this.stats);
      wrapper.style("margin-top", "8px");
      wrapper.style("padding-top", "6px");
      wrapper.style("border-top", "1px solid rgba(255,255,255,0.12)");

      const header = createDiv(sectionTitle);
      header.parent(wrapper);
      header.style("font-size", "12px");
      header.style("font-weight", "bold");
      header.style("color", "#AEE");
      header.style("margin-bottom", "4px");

      const rows = [];
      for (let i = 0; i < items.length; i++) {
        const row = createDiv();
        row.parent(wrapper);
        row.style("display", "flex");
        row.style("align-items", "center");
        row.style("gap", "6px");
        row.style("margin", "2px 0");
        row.style("font-size", "11px");

        const lbl = createSpan(items[i].label);
        lbl.parent(row);
        lbl.style("width", "106px");
        lbl.style("flex-shrink", "0");
        lbl.style("white-space", "nowrap");
        lbl.style("overflow", "hidden");
        lbl.style("text-overflow", "ellipsis");

        const track = createDiv();
        track.parent(row);
        track.style("flex-grow", "1");
        track.style("height", "7px");
        track.style("background", "rgba(255,255,255,0.08)");
        track.style("border-radius", "3px");
        track.style("overflow", "hidden");

        const fill = createDiv();
        fill.parent(track);
        fill.style("height", "100%");
        fill.style("width", "0%");
        fill.style("background", items[i].colorHex);
        fill.style("transition", "width 120ms linear");

        const val = createSpan("0");
        val.parent(row);
        val.style("width", "40px");
        val.style("text-align", "right");
        val.style("color", "#cfe0f0");
        val.style("font-variant-numeric", "tabular-nums");

        rows.push({ fill, val });
      }

      section = { wrapper, rows };
      this.barSections[sectionTitle] = section;
    }

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const pct = it.maxCount > 0 ? Math.min(100, (it.count / it.maxCount) * 100) : 0;
      section.rows[i].fill.style("width", `${pct.toFixed(1)}%`);
      section.rows[i].val.html(`${it.count}`);
    }
  }

  update_inspector(htmlText) {
    if (!this.inspectorEl) {
      const box = createDiv();
      box.parent(this.stats);
      box.style("margin-top", "8px");
      box.style("padding-top", "6px");
      box.style("border-top", "1px solid rgba(255,255,255,0.12)");
      box.style("font-size", "11px");
      box.style("line-height", "1.35");
      box.style("color", "#b8cde0");
      this.inspectorEl = box;
    }
    this.inspectorEl.html(htmlText);
  }
}
