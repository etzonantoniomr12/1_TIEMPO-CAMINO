/**
 * chart.js — Motor de Renderizado Canvas para Diagrama Tiempo-Camino
 * Implementa zoom, paneo, hit-testing y renderizado a 60 FPS.
 */

'use strict';

import { formatProgresiva, calcularRendimiento } from './parser.js';

// ─── Constantes de Diseño ────────────────────────────────────────────────────
const PADDING = { top: 24, right: 24, bottom: 56, left: 88 };
const LINE_WIDTH_NORMAL  = 2.5;
const LINE_WIDTH_HOVER   = 4.5;
const NODE_RADIUS_NORMAL = 4;
const NODE_RADIUS_HOVER  = 7;
const HIT_DISTANCE_PX    = 12; // Distancia máxima en píxeles para hit-testing
const GRID_COLOR_DARK    = 'rgba(148,163,184,0.12)';
const GRID_COLOR_LIGHT   = 'rgba(71,85,105,0.15)';
const AXIS_LABEL_FONT    = '11px Inter, system-ui, sans-serif';
const AXIS_TITLE_FONT    = 'bold 12px Inter, system-ui, sans-serif';

// ─── Utilidades de Fecha ──────────────────────────────────────────────────────
function msTodays(ms) { return ms / (1000 * 60 * 60 * 24); }
function daysToMs(d) { return d * 1000 * 60 * 60 * 24; }

/**
 * Calcula un intervalo "bonito" para las líneas de cuadrícula del eje de tiempo.
 * @param {number} rangeDays - Rango visible en días
 * @param {number} maxTicks  - Número máximo de líneas deseado
 * @returns {number} - Intervalo en días
 */
function niceTimeInterval(rangeDays, maxTicks) {
  const intervals = [1, 2, 3, 5, 7, 10, 14, 30, 60, 90, 120, 180, 365];
  for (const d of intervals) {
    if (rangeDays / d <= maxTicks) return d;
  }
  return Math.ceil(rangeDays / maxTicks);
}

/**
 * Calcula un intervalo "bonito" para las líneas de cuadrícula del eje espacial.
 * @param {number} rangeM   - Rango visible en metros
 * @param {number} maxTicks - Número máximo de líneas deseado
 * @returns {number} - Intervalo en metros
 */
function niceSpaceInterval(rangeM, maxTicks) {
  const raw = rangeM / maxTicks;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const candidates = [1, 2, 2.5, 5, 10].map((c) => c * magnitude);
  for (const c of candidates) {
    if (rangeM / c <= maxTicks) return c;
  }
  return candidates[candidates.length - 1];
}

/** Formatea una fecha como etiqueta legible según el rango visible. */
function formatDateLabel(date, rangeDays) {
  if (rangeDays <= 14) {
    return date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
  } else if (rangeDays <= 90) {
    return date.toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
  } else {
    return date.toLocaleDateString('es-MX', { month: 'short', year: '2-digit' });
  }
}

/**
 * Clase principal del gráfico Tiempo-Camino.
 * Maneja todo el ciclo de vida del Canvas: renderizado, zoom, paneo e interactividad.
 */
export class TiempoCaminoChart {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {Object} options
   * @param {boolean} [options.darkMode=true]
   * @param {boolean} [options.timeFlowsUp=true]   - Fechas más recientes arriba
   * @param {Function} [options.onHover]            - Callback al hacer hover sobre un segmento
   * @param {Function} [options.onLeave]            - Callback al salir de un segmento
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.darkMode = options.darkMode !== false;
    this.onHover = options.onHover || (() => {});
    this.onLeave = options.onLeave || (() => {});
    this.onMouseMove = options.onMouseMove || (() => {});

    // Dimensiones lógicas por defecto (serán actualizadas por resize())
    this.width = canvas.clientWidth || 800;
    this.height = canvas.clientHeight || 600;

    /** @type {import('./parser.js').Actividad[]} */
    this.actividades = [];

    // ── Estado de Vista (coordenadas del mundo) ──
    // minProg/maxProg en metros, minTs/maxTs en timestamps ms
    this.minProg = 0;
    this.maxProg = 10000;
    this.minTs = Date.now();
    this.maxTs = Date.now() + daysToMs(90);

    // ── Estado de Interacción ──
    this.hoveredSegment = null; // { actIdx, segIdx, punto }
    this.isPanning = false;
    this.panStart = null;
    this.panViewStart = null;

    // ── Pinch-to-zoom ──
    this.lastPinchDist = null;
    this.lastPinchCenter = null;

    // ── RAF ──
    this._rafId = null;
    this._dirty = true;

    this._setupEvents();
    this._setupResizeObserver();
    this.resize();
    this._scheduleRender();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // API PÚBLICA
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Carga un nuevo dataset de actividades y ajusta la vista.
   * @param {import('./parser.js').Actividad[]} actividades
   */
  loadData(actividades) {
    this.actividades = actividades;
    this.fitView();
    this._dirty = true;
  }

  /** Ajusta la vista para mostrar todos los datos con un margen del 5%. */
  fitView() {
    if (!this.actividades.length) return;

    let minP = Infinity, maxP = -Infinity;
    let minT = Infinity, maxT = -Infinity;

    for (const act of this.actividades) {
      for (const h of act.hitos) {
        if (h.prog < minP) minP = h.prog;
        if (h.prog > maxP) maxP = h.prog;
        if (h.ts < minT) minT = h.ts;
        if (h.ts > maxT) maxT = h.ts;
      }
    }

    const pPad = (maxP - minP) * 0.05;
    const tPad = (maxT - minT) * 0.05;

    this.minProg = minP - pPad;
    this.maxProg = maxP + pPad;
    this.minTs   = minT - tPad;
    this.maxTs   = maxT + tPad;

    this._dirty = true;
  }

  /** Alterna modo oscuro/claro. */
  setDarkMode(dark) {
    this.darkMode = dark;
    this._dirty = true;
  }

  /** Alterna la dirección del flujo del tiempo. */
  setTimeFlowsUp(up) {
    this.timeFlowsUp = up;
    this._dirty = true;
  }

  /** Actualiza la visibilidad de actividades y solicita redibujado. */
  updateVisibility() {
    this._dirty = true;
  }

  /** Zoom centrado en un punto de la pantalla. */
  zoom(factor, screenX, screenY) {
    const { minProg, maxProg, minTs, maxTs } = this;

    // Convertir punto de pantalla a coordenadas del mundo
    const worldP = this._screenXtoWorld(screenX);
    const worldT = this._screenYtoWorld(screenY);

    // Escalar los rangos
    const newRangeP = (maxProg - minProg) * factor;
    const newRangeT = (maxTs   - minTs)   * factor;

    // Mantener el punto bajo el cursor fijo
    const ratioP = (worldP - minProg) / (maxProg - minProg);
    const ratioT = (worldT - minTs)   / (maxTs   - minTs);

    this.minProg = worldP - ratioP * newRangeP;
    this.maxProg = this.minProg + newRangeP;
    this.minTs   = worldT - ratioT * newRangeT;
    this.maxTs   = this.minTs + newRangeT;

    this._dirty = true;
  }

  /** Resetea la vista al encuadre inicial de todos los datos. */
  resetView() {
    this.fitView();
  }

  /** Destruye el componente y libera eventos. */
  destroy() {
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this._removeEvents();
    if (this._resizeObserver) this._resizeObserver.disconnect();
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PROYECCIONES (Mundo → Pantalla)
  // ═══════════════════════════════════════════════════════════════════════════

  get _plotLeft()   { return PADDING.left; }
  get _plotTop()    { return PADDING.top; }
  get _plotRight()  { return this.width - PADDING.right; }
  get _plotBottom() { return this.height - PADDING.bottom; }
  get _plotWidth()  { return this._plotRight - this._plotLeft; }
  get _plotHeight() { return this._plotBottom - this._plotTop; }

  /** Progresiva (metros) → píxel X */
  _worldXtoScreen(prog) {
    const ratio = (prog - this.minProg) / (this.maxProg - this.minProg);
    return this._plotLeft + ratio * this._plotWidth;
  }

  /** Píxel X → Progresiva (metros) */
  _screenXtoWorld(px) {
    const ratio = (px - this._plotLeft) / this._plotWidth;
    return this.minProg + ratio * (this.maxProg - this.minProg);
  }

  /** Timestamp (ms) → píxel Y */
  _worldYtoScreen(ts) {
    const ratio = (ts - this.minTs) / (this.maxTs - this.minTs);
    // timeFlowsUp: ts mayor (más reciente) → Y menor (arriba en pantalla)
    if (this.timeFlowsUp) {
      return this._plotBottom - ratio * this._plotHeight;
    } else {
      return this._plotTop + ratio * this._plotHeight;
    }
  }

  /** Píxel Y → Timestamp (ms) */
  _screenYtoWorld(py) {
    if (this.timeFlowsUp) {
      const ratio = (this._plotBottom - py) / this._plotHeight;
      return this.minTs + ratio * (this.maxTs - this.minTs);
    } else {
      const ratio = (py - this._plotTop) / this._plotHeight;
      return this.minTs + ratio * (this.maxTs - this.minTs);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDERIZADO PRINCIPAL
  // ═══════════════════════════════════════════════════════════════════════════

  _scheduleRender() {
    this._rafId = requestAnimationFrame(() => {
      if (this._dirty) {
        this._render();
        this._dirty = false;
      }
      this._scheduleRender();
    });
  }

  _render() {
    const ctx = this.ctx;
    const w = this.width;
    const h = this.height;
    const dm = this.darkMode;

    // ── Colores de tema ──
    const bg         = dm ? '#0F172A' : '#F8FAFC';
    const plotBg     = dm ? '#111827' : '#FFFFFF';
    const gridColor  = dm ? GRID_COLOR_DARK : GRID_COLOR_LIGHT;
    const axisColor  = dm ? 'rgba(148,163,184,0.9)' : 'rgba(71,85,105,0.9)';
    const labelColor = dm ? '#94A3B8' : '#64748B';
    const borderColor= dm ? 'rgba(148,163,184,0.2)' : 'rgba(71,85,105,0.2)';

    // ── 1. Fondo global ──
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // ── 2. Área de trazado ──
    ctx.fillStyle = plotBg;
    ctx.beginPath();
    ctx.roundRect(this._plotLeft, this._plotTop, this._plotWidth, this._plotHeight, 8);
    ctx.fill();

    // ── Clip al área de trazado ──
    ctx.save();
    ctx.beginPath();
    ctx.rect(this._plotLeft, this._plotTop, this._plotWidth, this._plotHeight);
    ctx.clip();

    // ── 3. Cuadrícula y ejes internos ──
    this._drawGrid(ctx, gridColor, labelColor);

    // ── 4. Líneas de actividades ──
    this._drawActividades(ctx);

    ctx.restore(); // Fin del clip

    // ── 5. Etiquetas de ejes (fuera del clip) ──
    this._drawAxisLabels(ctx, labelColor, axisColor);

    // ── 6. Borde del área de trazado ──
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(this._plotLeft, this._plotTop, this._plotWidth, this._plotHeight, 8);
    ctx.stroke();
  }

  _drawGrid(ctx, gridColor, labelColor) {
    const rangeDays  = msTodays(this.maxTs - this.minTs);
    const rangeM     = this.maxProg - this.minProg;
    const maxTicksX  = Math.max(3, Math.floor(this._plotWidth / 100));
    const maxTicksY  = Math.max(3, Math.floor(this._plotHeight / 60));

    // ── Cuadrícula X (progresivas) ──
    const intervalM = niceSpaceInterval(rangeM, maxTicksX);
    const startM = Math.ceil(this.minProg / intervalM) * intervalM;
    for (let m = startM; m <= this.maxProg; m += intervalM) {
      const x = this._worldXtoScreen(m);
      if (x < this._plotLeft || x > this._plotRight) continue;
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(x, this._plotTop);
      ctx.lineTo(x, this._plotBottom);
      ctx.stroke();
    }

    // ── Cuadrícula Y (fechas) ──
    const intervalDays = niceTimeInterval(rangeDays, maxTicksY);
    const startDate = new Date(this.minTs);
    startDate.setHours(0, 0, 0, 0);
    // Avanzar al primer múltiplo del intervalo
    const startDayNum = Math.ceil(msTodays(startDate.getTime()) / intervalDays) * intervalDays;
    let currentTs = daysToMs(startDayNum);
    while (currentTs <= this.maxTs) {
      const y = this._worldYtoScreen(currentTs);
      if (y >= this._plotTop && y <= this._plotBottom) {
        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(this._plotLeft, y);
        ctx.lineTo(this._plotRight, y);
        ctx.stroke();
      }
      currentTs += daysToMs(intervalDays);
    }

    ctx.setLineDash([]);
  }

  _drawAxisLabels(ctx, labelColor, axisColor) {
    const rangeDays  = msTodays(this.maxTs - this.minTs);
    const rangeM     = this.maxProg - this.minProg;
    const maxTicksX  = Math.max(3, Math.floor(this._plotWidth / 100));
    const maxTicksY  = Math.max(3, Math.floor(this._plotHeight / 60));

    ctx.fillStyle = labelColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.font = AXIS_LABEL_FONT;

    // ── Etiquetas X (progresivas) ──
    const intervalM = niceSpaceInterval(rangeM, maxTicksX);
    const startM = Math.ceil(this.minProg / intervalM) * intervalM;
    for (let m = startM; m <= this.maxProg; m += intervalM) {
      const x = this._worldXtoScreen(m);
      if (x < this._plotLeft - 2 || x > this._plotRight + 2) continue;
      ctx.fillStyle = labelColor;
      ctx.fillText(formatProgresiva(m), x, this._plotBottom + 8);

      // Tick mark
      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(x, this._plotBottom);
      ctx.lineTo(x, this._plotBottom + 4);
      ctx.stroke();
    }

    // ── Etiquetas Y (fechas) ──
    const intervalDays = niceTimeInterval(rangeDays, maxTicksY);
    const startDayNum = Math.ceil(msTodays(this.minTs) / intervalDays) * intervalDays;
    let currentTs = daysToMs(startDayNum);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    while (currentTs <= this.maxTs) {
      const y = this._worldYtoScreen(currentTs);
      if (y < this._plotTop - 2 || y > this._plotBottom + 2) {
        currentTs += daysToMs(intervalDays);
        continue;
      }
      const label = formatDateLabel(new Date(currentTs), rangeDays);
      ctx.fillStyle = labelColor;
      ctx.fillText(label, this._plotLeft - 8, y);

      // Tick mark
      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.moveTo(this._plotLeft - 4, y);
      ctx.lineTo(this._plotLeft, y);
      ctx.stroke();

      currentTs += daysToMs(intervalDays);
    }

    // ── Título Eje X ──
    ctx.fillStyle = labelColor;
    ctx.font = AXIS_TITLE_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('Progresiva (eje vial)', (this._plotLeft + this._plotRight) / 2, this.height - 4);

    // ── Título Eje Y (rotado) ──
    ctx.save();
    ctx.translate(14, (this._plotTop + this._plotBottom) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Tiempo (Calendario)', 0, 0);
    ctx.restore();
  }

  _drawActividades(ctx) {
    for (let aIdx = 0; aIdx < this.actividades.length; aIdx++) {
      const act = this.actividades[aIdx];
      if (!act.visible) continue;
      if (act.hitos.length < 2) continue;

      const isHoveredAct = this.hoveredSegment && this.hoveredSegment.actIdx === aIdx;

      // Dibujar sombra suave en hover
      if (isHoveredAct) {
        ctx.shadowColor = act.color + '88';
        ctx.shadowBlur = 12;
      } else {
        ctx.shadowBlur = 0;
      }

      // ── Dibujar la poligonal principal ──
      ctx.strokeStyle = act.color;
      ctx.lineWidth = isHoveredAct ? LINE_WIDTH_HOVER : LINE_WIDTH_NORMAL;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.setLineDash([]);

      ctx.beginPath();
      const h0 = act.hitos[0];
      ctx.moveTo(this._worldXtoScreen(h0.prog), this._worldYtoScreen(h0.ts));

      for (let i = 1; i < act.hitos.length; i++) {
        const h = act.hitos[i];
        ctx.lineTo(this._worldXtoScreen(h.prog), this._worldYtoScreen(h.ts));
      }
      ctx.stroke();

      ctx.shadowBlur = 0;

      // ── Dibujar nodos (hitos) ──
      for (let sIdx = 0; sIdx < act.hitos.length; sIdx++) {
        const h = act.hitos[sIdx];
        const sx = this._worldXtoScreen(h.prog);
        const sy = this._worldYtoScreen(h.ts);
        const isHoveredSeg = isHoveredAct && this.hoveredSegment.segIdx === sIdx;
        const r = isHoveredSeg ? NODE_RADIUS_HOVER : NODE_RADIUS_NORMAL;

        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = this.darkMode ? '#0F172A' : '#FFFFFF';
        ctx.fill();
        ctx.strokeStyle = act.color;
        ctx.lineWidth = isHoveredSeg ? 2.5 : 1.8;
        ctx.stroke();
      }

      // ── Etiqueta de la actividad (en el primer hito visible) ──
      this._drawActivityLabel(ctx, act, aIdx);
    }
  }

  _drawActivityLabel(ctx, act, aIdx) {
    // Encontrar el primer hito dentro del área visible
    for (const h of act.hitos) {
      const sx = this._worldXtoScreen(h.prog);
      const sy = this._worldYtoScreen(h.ts);
      if (sx >= this._plotLeft && sx <= this._plotRight && sy >= this._plotTop && sy <= this._plotBottom) {
        ctx.font = '10px Inter, system-ui, sans-serif';
        ctx.fillStyle = act.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        // Sombra de texto para legibilidad
        ctx.shadowColor = this.darkMode ? 'rgba(0,0,0,0.8)' : 'rgba(255,255,255,0.9)';
        ctx.shadowBlur = 3;
        ctx.fillText(act.nombre, sx + 6, sy - 4);
        ctx.shadowBlur = 0;
        break;
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // HIT-TESTING
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Dado un punto (px, py) en píxeles, determina si está cerca de algún segmento.
   * @returns {{ actIdx, segIdx, prog, ts, act, h1, h2 } | null}
   */
  _hitTest(px, py) {
    // Solo dentro del área de trazado
    if (px < this._plotLeft || px > this._plotRight || py < this._plotTop || py > this._plotBottom) {
      return null;
    }

    let bestDist = HIT_DISTANCE_PX;
    let bestResult = null;

    for (let aIdx = 0; aIdx < this.actividades.length; aIdx++) {
      const act = this.actividades[aIdx];
      if (!act.visible || act.hitos.length < 2) continue;

      for (let sIdx = 0; sIdx < act.hitos.length - 1; sIdx++) {
        const h1 = act.hitos[sIdx];
        const h2 = act.hitos[sIdx + 1];

        const x1 = this._worldXtoScreen(h1.prog);
        const y1 = this._worldYtoScreen(h1.ts);
        const x2 = this._worldXtoScreen(h2.prog);
        const y2 = this._worldYtoScreen(h2.ts);

        const dist = pointToSegmentDist(px, py, x1, y1, x2, y2);
        if (dist < bestDist) {
          bestDist = dist;
          // Interpolar progresiva y fecha en el punto más cercano
          const t = clamp(projectToSegment(px, py, x1, y1, x2, y2), 0, 1);
          const prog = h1.prog + t * (h2.prog - h1.prog);
          const ts   = h1.ts   + t * (h2.ts   - h1.ts);
          bestResult = { actIdx: aIdx, segIdx: sIdx, prog, ts, act, h1, h2 };
        }
      }
    }

    return bestResult;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // EVENTOS DE INTERACCIÓN
  // ═══════════════════════════════════════════════════════════════════════════

  _setupEvents() {
    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp   = this._handlePointerUp.bind(this);
    this._onWheel       = this._handleWheel.bind(this);
    this._onContextMenu = (e) => e.preventDefault();
    this._onMouseDown   = (e) => {
      if (e.button === 1) e.preventDefault(); // Evita autoscroll al hacer click con rueda
    };
    this._onDblClick    = (e) => {
      if (e.button === 0 || e.button === 1) {
        this.resetView(); // Doble click izquierdo o rueda -> Zoom Extents
      }
    };

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup',   this._onPointerUp);
    this.canvas.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    this.canvas.addEventListener('mousedown', this._onMouseDown);
    this.canvas.addEventListener('dblclick', this._onDblClick);

    // Estado de multi-touch para pinch
    this._activePointers = new Map();
  }

  _removeEvents() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    this.canvas.removeEventListener('pointermove', this._onPointerMove);
    this.canvas.removeEventListener('pointerup',   this._onPointerUp);
    this.canvas.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    this.canvas.removeEventListener('mousedown', this._onMouseDown);
    this.canvas.removeEventListener('dblclick', this._onDblClick);
  }

  _getCanvasPos(e) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  }

  _handlePointerDown(e) {
    this.canvas.setPointerCapture(e.pointerId);
    this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Detectar doble click del botón de la rueda (botón central / middle click)
    if (e.button === 1) {
      const now = Date.now();
      const lastClick = this._lastMiddleClickTime || 0;
      this._lastMiddleClickTime = now;
      if (now - lastClick < 280) {
        this.resetView();
        this._activePointers.delete(e.pointerId);
        this.isPanning = false;
        return;
      }
    }

    if (this._activePointers.size === 1) {
      // Un dedo/mouse: iniciar paneo
      const pos = this._getCanvasPos(e);
      this.isPanning = true;
      this.panStart = pos;
      this.panViewStart = {
        minProg: this.minProg, maxProg: this.maxProg,
        minTs: this.minTs, maxTs: this.maxTs,
      };
    } else if (this._activePointers.size === 2) {
      // Dos dedos: iniciar pinch-to-zoom
      this.isPanning = false;
      const pts = [...this._activePointers.values()];
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const rect = this.canvas.getBoundingClientRect();
      this.lastPinchCenter = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
    }
  }

  _handlePointerMove(e) {
    this._activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this._activePointers.size === 2 && this.lastPinchDist !== null) {
      // ── Pinch-to-zoom ──
      const pts = [...this._activePointers.values()];
      const newDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const factor = this.lastPinchDist / newDist; // < 1 = acercar, > 1 = alejar
      this.zoom(factor, this.lastPinchCenter.x, this.lastPinchCenter.y);

      this.lastPinchDist = newDist;
      const rect = this.canvas.getBoundingClientRect();
      this.lastPinchCenter = {
        x: (pts[0].x + pts[1].x) / 2 - rect.left,
        y: (pts[0].y + pts[1].y) / 2 - rect.top,
      };
      return;
    }

    if (this._activePointers.size === 1) {
      const pos = this._getCanvasPos(e);

      if (this.isPanning && this.panStart) {
        // ── Paneo ──
        const dx = pos.x - this.panStart.x;
        const dy = pos.y - this.panStart.y;

        const pRange = this.panViewStart.maxProg - this.panViewStart.minProg;
        const tRange = this.panViewStart.maxTs   - this.panViewStart.minTs;
        const deltaProg = -(dx / this._plotWidth)  * pRange;
        let   deltaTs;
        if (this.timeFlowsUp) {
          deltaTs = (dy / this._plotHeight) * tRange;
        } else {
          deltaTs = -(dy / this._plotHeight) * tRange;
        }

        this.minProg = this.panViewStart.minProg + deltaProg;
        this.maxProg = this.panViewStart.maxProg + deltaProg;
        this.minTs   = this.panViewStart.minTs   + deltaTs;
        this.maxTs   = this.panViewStart.maxTs   + deltaTs;
        this._dirty = true;
      } else {
        // ── Hit-testing (hover) ──
        const hit = this._hitTest(pos.x, pos.y);
        const prev = this.hoveredSegment;
        this.hoveredSegment = hit;

        if (hit) {
          this.canvas.style.cursor = 'crosshair';
          
          // Solo refrescar la pantalla si cambiamos de segmento
          const segmentChanged = !prev || prev.actIdx !== hit.actIdx || prev.segIdx !== hit.segIdx;
          if (segmentChanged) {
            this._dirty = true;
          }

          const { rendimiento, dias, distancia } = calcularRendimiento(hit.h1, hit.h2);
          this.onHover({
            actividad: hit.act.nombre,
            color: hit.act.color,
            h1: hit.h1,
            h2: hit.h2,
            rendimiento,
            dias,
            distancia,
            screenX: e.clientX,
            screenY: e.clientY,
            prog: hit.prog,
            ts: hit.ts,
          });
        } else {
          if (prev) {
            this.canvas.style.cursor = 'grab';
            this.hoveredSegment = null;
            this.onLeave();
            this._dirty = true;
          }
          // Reportar coordenadas del cursor al indicador
          if (pos.x >= this._plotLeft && pos.x <= this._plotRight && pos.y >= this._plotTop && pos.y <= this._plotBottom) {
            const worldP = this._screenXtoWorld(pos.x);
            const worldT = this._screenYtoWorld(pos.y);
            this.onMouseMove(worldP, worldT);
          } else {
            this.onMouseMove(null, null);
          }
        }
      }
    }
  }

  _handlePointerUp(e) {
    this._activePointers.delete(e.pointerId);
    if (this._activePointers.size === 0) {
      this.isPanning = false;
      this.panStart = null;
      this.panViewStart = null;
      this.lastPinchDist = null;
      this.lastPinchCenter = null;
      this.canvas.style.cursor = 'grab';
    }
    if (this._activePointers.size < 2) {
      this.lastPinchDist = null;
    }
  }

  _handleWheel(e) {
    e.preventDefault();
    const pos = this._getCanvasPos(e);
    const factor = e.deltaY > 0 ? 1.12 : 1 / 1.12;

    if (e.shiftKey) {
      // Shift + Rueda → Zoom solo eje X (Progresiva)
      const worldP = this._screenXtoWorld(pos.x);
      const newRangeP = (this.maxProg - this.minProg) * factor;
      const ratioP = (worldP - this.minProg) / (this.maxProg - this.minProg);
      this.minProg = worldP - ratioP * newRangeP;
      this.maxProg = this.minProg + newRangeP;
    } else if (e.ctrlKey || e.metaKey) {
      // Ctrl + Rueda → Zoom solo eje Y (Tiempo)
      const worldT = this._screenYtoWorld(pos.y);
      const newRangeT = (this.maxTs - this.minTs) * factor;
      const ratioT = (worldT - this.minTs) / (this.maxTs - this.minTs);
      this.minTs = worldT - ratioT * newRangeT;
      this.maxTs = this.minTs + newRangeT;
    } else {
      // Zoom estándar (ambos ejes)
      this.zoom(factor, pos.x, pos.y);
    }
    this._dirty = true;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // RESIZE
  // ═══════════════════════════════════════════════════════════════════════════

  _setupResizeObserver() {
    this._resizeObserver = new ResizeObserver(() => this.resize());
    this._resizeObserver.observe(this.canvas.parentElement || this.canvas);
  }

  resize() {
    const parent = this.canvas.parentElement;
    if (!parent) return;
    const dpr = window.devicePixelRatio || 1;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    
    this.width = w;
    this.height = h;

    this.canvas.width  = w * dpr;
    this.canvas.height = h * dpr;
    this.canvas.style.width  = w + 'px';
    this.canvas.style.height = h + 'px';
    this.ctx.scale(dpr, dpr);
    this._dirty = true;
  }
}

// ─── Funciones Matemáticas Auxiliares ────────────────────────────────────────

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

/** Distancia de un punto (px,py) al segmento (x1,y1)-(x2,y2). */
function pointToSegmentDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/** Parámetro t de la proyección de (px,py) sobre el segmento (x1,y1)-(x2,y2). */
function projectToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return 0;
  return ((px - x1) * dx + (py - y1) * dy) / lenSq;
}
