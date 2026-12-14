/* =========================================================
   VIRGINIA'S BLUE SHIFT — ZOOMING POSTER
   Only loaded by projects/virginia-blue-shift.html.
   1. Shows the whole poster, then zooms into Sections 1-4 as the
      page scrolls (one invisible .ps-step per camera stop), then back out.
      On a tall phone screen a wide section gets a few side-by-side stops.
   2. Lays a sharp crop of each section over the poster.
   3. Makes the maps in the section on screen interactive: every
      precinct / county is an invisible SVG shape traced in poster
      coordinates (data/overlay.json, made by 12_export_overlay.py),
      so hovering or tapping outlines it and shows its numbers.
   Wrapped in a function so nothing clashes with script.js globals.
   ========================================================= */
(function () {
  "use strict";

  /* === Settings === */
  var DATA_URL = "../assets/projects/virginia-blue-shift/data/overlay.json";
  var SVG_NS = "http://www.w3.org/2000/svg";
  // Each view as [x, y, width, height] in poster units (100 per inch, from the top-left).
  // 0 = whole poster; 1-4 = the four sections (same boxes as the img/s1-s4.webp crops).
  var VIEWS = {
    0: [0, 0, 4800, 3200],
    1: [50, 340, 3375, 1635],
    2: [3425, 340, 1325, 1635],
    3: [50, 1975, 1690, 1175],
    4: [1740, 1975, 3010, 1175]
  };
  var YEARS = [2004, 2008, 2012, 2016, 2020, 2024];

  /* === Page elements and state === */
  var stage = document.getElementById("psStage");
  var poster = document.getElementById("psPoster");
  var tip = document.getElementById("psTip");
  var hint = document.getElementById("psHint");
  var dots = document.querySelectorAll(".ps-dots button");
  if (!stage || !poster) return;

  var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // soft veil over everything except the section in view (a box with a huge shadow)
  var dim = document.createElement("div");
  dim.className = "ps-dim";
  poster.appendChild(dim);
  var data = null;     // overlay.json once loaded
  var frames = [];     // one entry per interactive map: {section, mode, source, svg, hlHalo, hlLine}
  var stops = [];      // every camera stop in scroll order: {sec, rect}
  var stopNow = -1;    // index of the stop on screen
  var portrait = null; // true when the stops are cut for a tall, narrow screen
  var observer = null;
  var hover = null;    // {frame, index} under the mouse

  /* ======================= CAMERA ======================= */

  /* Space kept clear around the poster: room for the section buttons */
  function padding() {
    var w = stage.clientWidth;
    if (w <= 700) return { top: 12, right: 12, bottom: 64, left: 12 };
    return { top: 20, right: 64, bottom: 52, left: 64 };  // bottom: room for the scroll cue
  }

  /* Scale and move the poster so a box [x, y, w, h] fills the stage */
  function fit(r, animate) {
    var p = padding();
    var w = stage.clientWidth - p.left - p.right;
    var h = stage.clientHeight - p.top - p.bottom;
    var s = Math.min(w / r[2], h / r[3]);
    var tx = p.left + (w - r[2] * s) / 2 - r[0] * s;
    var ty = p.top + (h - r[3] * s) / 2 - r[1] * s;
    if (!animate) poster.style.transition = "none";
    poster.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + s + ")";
    if (!animate) {
      void poster.offsetWidth; // apply the jump before turning the glide back on
      poster.style.transition = "";
    }
  }

  /* Camera stops: whole poster, each section, whole poster again.
     On a tall, narrow screen a wide section is cut into side-by-side stops
     (full section height each) so the poster stays big enough to read. */
  function buildStops() {
    var p = padding();
    var w = stage.clientWidth - p.left - p.right;
    var h = stage.clientHeight - p.top - p.bottom;
    portrait = w / h < 0.9;
    stops = [{ sec: 0, rect: VIEWS[0] }];
    [1, 2, 3, 4].forEach(function (sec) {
      var r = VIEWS[sec];
      var tileW = r[2];
      if (portrait) tileW = Math.min(r[2], w / (h / r[3]));   // width that fits at full height
      var n = Math.max(1, Math.ceil(r[2] / tileW - 0.15));
      tileW = Math.max(tileW, r[2] / n);
      for (var k = 0; k < n; k++) {
        var x = n === 1 ? r[0] : r[0] + (r[2] - tileW) * k / (n - 1);
        stops.push({ sec: sec, rect: [x, r[1], tileW, r[3]] });
      }
    });
    stops.push({ sec: 0, rect: VIEWS[0] });
  }

  /* Switch to stop i: move the camera, light its button, turn its maps on */
  function setStop(i, force) {
    if (i === stopNow && !force) return;
    var first = stopNow === -1;
    var prevSec = first ? -1 : stops[stopNow] ? stops[stopNow].sec : -1;
    stopNow = i;
    var st = stops[i];
    fit(st.rect, !first && !reduce && !force);
    var r = VIEWS[st.sec];
    dim.style.left = r[0] + "px";
    dim.style.top = r[1] + "px";
    dim.style.width = r[2] + "px";
    dim.style.height = r[3] + "px";
    dim.classList.toggle("is-on", st.sec !== 0);
    dots.forEach(function (b) {
      var on = Number(b.getAttribute("data-go")) === st.sec;
      b.classList.toggle("is-active", on);
      if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
    });
    frames.forEach(function (f) { f.svg.classList.toggle("is-live", f.section === st.sec); });
    if (st.sec !== prevSec || force) clearHover();
    if (hint) hint.classList.toggle("is-hidden", i !== 0);
  }

  /* ======================= SCROLL STEPS ======================= */

  /* One invisible, screen-tall step per stop; the step crossing the middle of the screen wins */
  function buildSteps() {
    var box = document.querySelector(".ps-steps");
    if (observer) observer.disconnect();
    box.innerHTML = "";
    stops.forEach(function (st, i) {
      var d = document.createElement("div");
      d.className = "ps-step" + (i === stops.length - 1 ? " ps-step--last" : "");
      d.setAttribute("data-stop", i);
      d.setAttribute("data-sec", st.sec);
      box.appendChild(d);
    });
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) setStop(Number(en.target.getAttribute("data-stop")));
      });
    }, { rootMargin: "-50% 0px -50% 0px", threshold: 0 });
    box.querySelectorAll(".ps-step").forEach(function (d) { observer.observe(d); });
  }

  /* Section buttons scroll the page to that section's first step (the camera follows) */
  function wireButtons() {
    dots.forEach(function (b) {
      b.addEventListener("click", function () {
        var target = document.querySelector('.ps-step[data-sec="' + b.getAttribute("data-go") + '"]');
        if (!target) return;
        var y = target.getBoundingClientRect().top + window.scrollY - 61;
        window.scrollTo({ top: y, behavior: reduce ? "auto" : "smooth" });
      });
    });
  }

  /* ======================= SHARP SECTION CROPS ======================= */

  /* Put each crop on its section box, then load it */
  function loadCrops() {
    document.querySelectorAll(".ps-hi").forEach(function (img) {
      var r = VIEWS[img.getAttribute("data-sec")];
      img.style.left = r[0] + "px";
      img.style.top = r[1] + "px";
      img.style.width = r[2] + "px";
      img.style.height = r[3] + "px";
      img.decoding = "async";
      img.addEventListener("load", function () { img.classList.add("is-loaded"); });
      img.src = img.getAttribute("data-src");
    });
  }

  /* ======================= MAP SHAPES ======================= */

  /* Make an SVG element with attributes */
  function svgEl(tag, attrs, parent) {
    var n = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(n);
    return n;
  }

  /* One invisible SVG per map frame, in poster units so it lines up with the image */
  function buildFrames() {
    data.frames.forEach(function (f) {
      var r = f.rect;
      var svg = svgEl("svg", { class: "ps-frame", viewBox: "0 0 4800 3200", "aria-hidden": "true" });
      var clip = svgEl("clipPath", { id: "clip-" + f.id }, svgEl("defs", {}, svg));
      svgEl("rect", { x: r[0], y: r[1], width: r[2], height: r[3] }, clip);
      var g = svgEl("g", { "clip-path": "url(#clip-" + f.id + ")" }, svg);
      // backdrop: catches the mouse over water / neighbors so an inset hides the map under it
      svgEl("rect", { class: "ps-mask", x: r[0], y: r[1], width: r[2], height: r[3] }, g);
      var frag = document.createDocumentFragment();
      f.paths.forEach(function (p) {
        var path = document.createElementNS(SVG_NS, "path");
        path.setAttribute("d", p[1]);
        path.setAttribute("data-i", p[0]);
        frag.appendChild(path);
      });
      g.appendChild(frag);
      // cards, legends and labels printed on the map: hovering them shows nothing
      f.masks.forEach(function (m) {
        svgEl("rect", { class: "ps-mask", x: m[0], y: m[1], width: m[2], height: m[3] }, g);
      });
      // outline drawn on top of the hovered shape
      var hl = svgEl("g", {}, g);
      var halo = svgEl("path", { class: "ps-hl-halo", d: "" }, hl);
      var line = svgEl("path", { class: "ps-hl-line", d: "" }, hl);
      poster.insertBefore(svg, dim);
      var frame = { id: f.id, section: f.section, mode: f.mode, source: f.source, svg: svg, hlHalo: halo, hlLine: line };
      frames.push(frame);
      wireFrame(frame);
    });
    frames.forEach(function (f) { f.svg.classList.toggle("is-live", stops[stopNow] && f.section === stops[stopNow].sec); });
  }

  /* Mouse: hover follows the pointer. Touch / pen: a tap picks a shape. */
  function wireFrame(f) {
    f.svg.addEventListener("pointermove", function (e) {
      if (e.pointerType === "mouse") pick(f, e);
    });
    f.svg.addEventListener("pointerleave", function (e) {
      if (e.pointerType === "mouse") clearHover();
    });
    f.svg.addEventListener("click", function (e) { pick(f, e); });
  }

  /* Outline + popup for the shape under the pointer (or clear it over a card / water) */
  function pick(f, e) {
    if (!f.svg.classList.contains("is-live")) return;
    var t = e.target;
    var i = t.tagName === "path" && t.hasAttribute("data-i") ? Number(t.getAttribute("data-i")) : -1;
    if (i < 0) { clearHover(); return; }
    if (!hover || hover.frame !== f || hover.index !== i) {
      clearHover();
      hover = { frame: f, index: i };
      var d = t.getAttribute("d");
      f.hlHalo.setAttribute("d", d);
      f.hlLine.setAttribute("d", d);
      tip.innerHTML = popupHtml(f.mode, data[f.source][i]);
      tip.hidden = false;
    }
    placeTip(e);
  }

  /* Hide the outline and the popup */
  function clearHover() {
    if (hover) {
      hover.frame.hlHalo.setAttribute("d", "");
      hover.frame.hlLine.setAttribute("d", "");
    }
    hover = null;
    if (tip) tip.hidden = true;
  }

  /* Keep the popup next to the pointer and inside the stage */
  function placeTip(e) {
    var r = stage.getBoundingClientRect();
    var x = e.clientX - r.left + 16, y = e.clientY - r.top + 16;
    var w = tip.offsetWidth, h = tip.offsetHeight;
    if (x + w > r.width - 8) x = e.clientX - r.left - w - 16;
    if (y + h > r.height - 8) y = e.clientY - r.top - h - 16;
    tip.style.left = Math.max(8, x) + "px";
    tip.style.top = Math.max(8, y) + "px";
  }

  /* ======================= POPUP TEXT ======================= */

  /* Margin as D+x / R+x in party color (positive = Democratic) */
  function margin(m) {
    if (m === null || m === undefined) return "–";
    if (Math.abs(m) < 0.05) return "Even";
    return '<span class="' + (m > 0 ? "is-d" : "is-r") + '">' + (m > 0 ? "D+" : "R+") + Math.abs(m).toFixed(1) + "</span>";
  }

  /* Points moved toward a party, in that party's color */
  function toward(v) {
    if (v === null || v === undefined) return "–";
    var d = v >= 0;
    return '<span class="' + (d ? "is-d" : "is-r") + '">' + (d ? "+" : "") + v.toFixed(1) + " toward " + (d ? "D" : "R") + "</span>";
  }

  /* Whole numbers with commas, and with a sign for changes */
  function num(n) { return Number(n).toLocaleString("en-US"); }
  function signed(n) { return (n > 0 ? "+" : n < 0 ? "−" : "") + num(Math.abs(n)); }

  /* One label / value row */
  function row(label, value) {
    return '<div class="tip-row"><span>' + label + "</span><b>" + value + "</b></div>";
  }

  /* Tiny line of a county's lean, 2004-2024 (dashed line = even with the nation) */
  function sparkline(lean) {
    var W = 200, H = 40, pad = 4;
    var vals = lean.filter(function (v) { return v !== null; });
    var lim = Math.max(10, Math.max.apply(null, vals.map(Math.abs)));
    function X(i) { return pad + i * (W - 2 * pad) / (lean.length - 1); }
    function Y(v) { return H / 2 - (v / lim) * (H / 2 - pad); }
    var pts = lean.map(function (v, i) { return v === null ? null : X(i).toFixed(1) + "," + Y(v).toFixed(1); }).filter(Boolean);
    var out = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">';
    out += '<line x1="' + pad + '" x2="' + (W - pad) + '" y1="' + H / 2 + '" y2="' + H / 2 + '" stroke="#9aa39e" stroke-dasharray="3 3"/>';
    out += '<polyline points="' + pts.join(" ") + '" fill="none" stroke="#1c2622" stroke-width="1.5"/>';
    lean.forEach(function (v, i) {
      if (v === null) return;
      out += '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(v).toFixed(1) + '" r="2.6" fill="' + (v >= 0 ? "#2f5f9e" : "#c0403a") + '"/>';
    });
    return out + "</svg>";
  }

  /* Popup HTML for each kind of map */
  function popupHtml(mode, p) {
    var h = '<div class="tip-title">' + p.n + "</div>";
    if (mode === "swing") {
      h += '<div class="tip-sub">' + p.loc + "</div>";
      h += row("2021 margin", margin(p.m21));
      h += row("2025 margin", margin(p.m25));
      h += row("Swing", toward(p.sw));
      h += row('<span class="is-d">Democratic votes</span>', signed(p.dD));
      h += row('<span class="is-r">Republican votes</span>', signed(p.dR));
      h += row("Votes cast", num(p.t21) + " → " + num(p.t25));
      h += row("Votes per sq mi", num(p.dens));
    } else if (mode === "drift") {
      h += '<div class="tip-sub">Presidential lean vs. the nation, ' + YEARS[0] + "–" + YEARS[5] + "</div>";
      h += sparkline(p.lean);
      h += row("2004 lean", margin(p.lean[0]));
      h += row("2024 lean", margin(p.lean[5]));
      h += row("Change", toward(p.chg));
      h += row("Votes, 2024", num(p.v24));
    } else {
      h += '<div class="tip-sub">Diversity 2000–2020, lean 2004–2024</div>';
      h += row("People of color, 2000", p.nw00.toFixed(1) + "%");
      h += row("People of color, 2020", p.nw20.toFixed(1) + "%");
      h += row("Change", (p.nwc >= 0 ? "+" : "") + p.nwc.toFixed(1) + " pts");
      h += row("Shift in lean", toward(p.chg));
    }
    return h;
  }

  /* ======================= START ======================= */

  // tap anywhere off a shape closes the popup on touch screens
  stage.addEventListener("click", function (e) {
    if (!e.target.closest || !e.target.closest(".ps-frame")) clearHover();
  });

  // keep the current view filling the stage when the window changes size
  var resizeTimer;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      var sec = stops[stopNow] ? stops[stopNow].sec : 0, wasPortrait = portrait;
      buildStops();
      if (portrait !== wasPortrait) {
        buildSteps();                     // a different number of stops: start that section over
        for (var i = 0; i < stops.length; i++) if (stops[i].sec === sec) { setStop(i, true); return; }
      }
      setStop(Math.min(stopNow, stops.length - 1), true);
    }, 150);
  });

  buildStops();
  buildSteps();
  setStop(0);
  wireButtons();
  loadCrops();

  // the shapes load in the background; the poster works without them
  fetch(DATA_URL)
    .then(function (r) { return r.json(); })
    .then(function (d) { data = d; buildFrames(); })
    .catch(function () { /* poster still shows; maps just aren't interactive */ });
})();
