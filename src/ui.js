/**
 * ui.js — Controlador de Interfaz de Usuario para Diagrama Tiempo-Camino
 * Maneja: barra lateral, tooltip, controles flotantes, tema oscuro/claro,
 * lista de actividades con checkboxes y notificaciones.
 */

'use strict';

import { formatProgresiva, isValidHexColor } from './parser.js';

// ─── Tooltip ──────────────────────────────────────────────────────────────────

export class Tooltip {
  constructor() {
    this.el = document.getElementById('tooltip');
    this._visible = false;
  }

  /**
   * Muestra el tooltip con los datos del segmento activo.
   * @param {Object} data
   */
  show(data) {
    const { actividad, color, h1, h2, rendimiento, dias, distancia, screenX, screenY } = data;

    const fmt = (d) => d.toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
    const rendStr = rendimiento >= 1000
      ? (rendimiento / 1000).toFixed(2) + ' km/día'
      : rendimiento.toFixed(1) + ' m/día';

    this.el.innerHTML = `
      <div class="tooltip-header" style="border-left: 3px solid ${color}; padding-left: 8px;">
        <span class="tooltip-name">${actividad}</span>
      </div>
      <div class="tooltip-body">
        <div class="tooltip-row">
          <span class="tooltip-label">📍 Tramo</span>
          <span class="tooltip-value">${formatProgresiva(h1.prog)} → ${formatProgresiva(h2.prog)}</span>
        </div>
        <div class="tooltip-row">
          <span class="tooltip-label">📏 Distancia</span>
          <span class="tooltip-value">${distancia.toLocaleString('es-MX')} m</span>
        </div>
        <div class="tooltip-row">
          <span class="tooltip-label">📅 Inicio</span>
          <span class="tooltip-value">${fmt(h1.fecha)}</span>
        </div>
        <div class="tooltip-row">
          <span class="tooltip-label">📅 Fin</span>
          <span class="tooltip-value">${fmt(h2.fecha)}</span>
        </div>
        <div class="tooltip-row">
          <span class="tooltip-label">⏱ Duración</span>
          <span class="tooltip-value">${Math.round(dias)} días</span>
        </div>
        <div class="tooltip-row tooltip-rendimiento">
          <span class="tooltip-label">⚡ Rendimiento</span>
          <span class="tooltip-value tooltip-value--highlight">${rendStr}</span>
        </div>
      </div>
    `;

    // Posicionar tooltip evitando que se salga de la pantalla
    this._visible = true;
    this.el.classList.remove('hidden');
    this.el.classList.add('visible');

    requestAnimationFrame(() => {
      const tw = this.el.offsetWidth;
      const th = this.el.offsetHeight;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const offset = 16;

      let x = screenX + offset;
      let y = screenY - th / 2;

      if (x + tw > vw - 8) x = screenX - tw - offset;
      if (y < 8) y = 8;
      if (y + th > vh - 8) y = vh - th - 8;

      this.el.style.left = x + 'px';
      this.el.style.top  = y + 'px';
    });
  }

  hide() {
    if (!this._visible) return;
    this._visible = false;
    this.el.classList.remove('visible');
    this.el.classList.add('hidden');
  }
}

// ─── Controlador de la Barra Lateral ─────────────────────────────────────────

export class Sidebar {
  constructor(onActivityToggle) {
    this.onActivityToggle = onActivityToggle;
    this.collapsed = false;

    this.sidebarEl  = document.getElementById('sidebar');
    this.toggleBtn  = document.getElementById('btn-toggle-sidebar');
    this.actListEl  = document.getElementById('activity-list');
    this.mainEl     = document.getElementById('main-area');

    this.toggleBtn.addEventListener('click', () => this.toggle());
  }

  toggle() {
    this.collapsed = !this.collapsed;
    if (this.collapsed) {
      this.sidebarEl.classList.add('sidebar--collapsed');
      this.mainEl.classList.add('main--expanded');
      this.toggleBtn.setAttribute('aria-label', 'Expandir panel');
      this.toggleBtn.querySelector('.toggle-icon').textContent = '›';
      this.toggleBtn.style.left = '16px';
    } else {
      this.sidebarEl.classList.remove('sidebar--collapsed');
      this.mainEl.classList.remove('main--expanded');
      this.toggleBtn.setAttribute('aria-label', 'Colapsar panel');
      this.toggleBtn.querySelector('.toggle-icon').textContent = '‹';
      this.toggleBtn.style.left = '304px';
    }
  }

  /**
   * Renderiza la lista de actividades con sus checkboxes y color indicators.
   * @param {import('./parser.js').Actividad[]} actividades
   */
  renderActivityList(actividades) {
    this.actListEl.innerHTML = '';
    if (actividades.length === 0) {
      this.actListEl.innerHTML = '<p class="no-activities">Sin actividades cargadas</p>';
      return;
    }

    for (let i = 0; i < actividades.length; i++) {
      const act = actividades[i];
      const item = document.createElement('div');
      item.className = 'activity-item';
      item.dataset.idx = i;

      item.innerHTML = `
        <label class="activity-label">
          <input 
            type="checkbox" 
            class="activity-checkbox" 
            data-idx="${i}" 
            ${act.visible ? 'checked' : ''}
            aria-label="Mostrar/ocultar: ${act.nombre}"
          >
          <span class="activity-color-dot" style="background-color: ${act.color};"></span>
          <span class="activity-name" title="${act.nombre}">${act.nombre}</span>
        </label>
        <span class="activity-hitos-count">${act.hitos.length} hitos</span>
      `;

      const checkbox = item.querySelector('.activity-checkbox');
      checkbox.addEventListener('change', (e) => {
        act.visible = e.target.checked;
        item.classList.toggle('activity-item--hidden', !act.visible);
        this.onActivityToggle();
      });

      if (!act.visible) item.classList.add('activity-item--hidden');
      this.actListEl.appendChild(item);
    }
  }
}

// ─── Notificaciones (Toast) ───────────────────────────────────────────────────

export class Notifications {
  constructor() {
    this.container = document.getElementById('notifications');
    this._queue = [];
  }

  /**
   * Muestra una notificación toast.
   * @param {'success'|'error'|'warning'|'info'} type
   * @param {string} message
   * @param {number} [duration=4000] - Duración en ms
   */
  show(type, message, duration = 4000) {
    const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };
    const toast = document.createElement('div');
    toast.className = `toast toast--${type}`;
    toast.setAttribute('role', 'alert');
    toast.innerHTML = `
      <span class="toast-icon">${icons[type] || 'ℹ'}</span>
      <span class="toast-message">${message}</span>
      <button class="toast-close" aria-label="Cerrar">×</button>
    `;

    toast.querySelector('.toast-close').addEventListener('click', () => this._dismiss(toast));
    this.container.appendChild(toast);

    // Animación de entrada
    requestAnimationFrame(() => toast.classList.add('toast--visible'));

    // Auto-dismiss
    const timer = setTimeout(() => this._dismiss(toast), duration);
    toast._timer = timer;
  }

  _dismiss(toast) {
    clearTimeout(toast._timer);
    toast.classList.remove('toast--visible');
    toast.classList.add('toast--exit');
    toast.addEventListener('transitionend', () => toast.remove(), { once: true });
  }

  showErrors(errors) {
    errors.forEach((msg) => this.show('error', msg, 8000));
  }

  showWarnings(warnings) {
    // Agrupar warnings para no saturar la pantalla
    if (warnings.length === 1) {
      this.show('warning', warnings[0], 6000);
    } else if (warnings.length > 1) {
      this.show('warning', `${warnings.length} advertencias al procesar el CSV. Revisa la consola.`, 5000);
      warnings.forEach((w) => console.warn('[Parser]', w));
    }
  }
}

// ─── Controlador de Controles Flotantes ──────────────────────────────────────

export class FloatingControls {
  /**
   * @param {Object} callbacks
   * @param {Function} callbacks.onZoomIn
   * @param {Function} callbacks.onZoomOut
   * @param {Function} callbacks.onReset
   * @param {Function} callbacks.onToggleTheme
   * @param {Function} callbacks.onToggleTimeDirection
   * @param {Function} callbacks.onLoadFile
   */
  constructor(callbacks) {
    this.callbacks = callbacks;
    this._darkMode = true;
    this._timeUp = true;

    this._bind('btn-zoom-in',      'click', callbacks.onZoomIn);
    this._bind('btn-zoom-out',     'click', callbacks.onZoomOut);
    this._bind('btn-toggle-theme', 'click', () => {
      this._darkMode = !this._darkMode;
      callbacks.onToggleTheme(this._darkMode);
      const btn = document.getElementById('btn-toggle-theme');
      btn.textContent = this._darkMode ? '☀' : '🌙';
      btn.setAttribute('aria-label', this._darkMode ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro');
      document.body.classList.toggle('light-mode', !this._darkMode);
    });
    this._bind('btn-toggle-time-dir', 'click', () => {
      this._timeUp = !this._timeUp;
      callbacks.onToggleTimeDirection(this._timeUp);
      const btn = document.getElementById('btn-toggle-time-dir');
      btn.textContent = this._timeUp ? '⬆' : '⬇';
      btn.title = this._timeUp ? 'Tiempo: fluye hacia arriba' : 'Tiempo: fluye hacia abajo';
    });
    this._bind('btn-load-file', 'click', callbacks.onLoadFile);
    this._bind('btn-fit-view',  'click', callbacks.onReset);
  }

  _bind(id, event, fn) {
    const el = document.getElementById(id);
    if (el && fn) el.addEventListener(event, fn);
  }
}

// ─── Controlador de Carga de Archivos ────────────────────────────────────────

export class FileLoader {
  /**
   * @param {Function} onFileLoaded - Callback recibe el texto del CSV
   */
  constructor(onFileLoaded) {
    this.onFileLoaded = onFileLoaded;
    this._fileInput = document.getElementById('file-input');

    this._fileInput.addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!file.name.endsWith('.csv')) {
        return;
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        this.onFileLoaded(ev.target.result, file.name);
        // Reset input para poder cargar el mismo archivo nuevamente
        this._fileInput.value = '';
      };
      reader.readAsText(file, 'UTF-8');
    });

    // Soporte de arrastrar y soltar
    this._setupDragAndDrop();
  }

  trigger() {
    this._fileInput.click();
  }

  _setupDragAndDrop() {
    const dropZone = document.getElementById('canvas-container');
    if (!dropZone) return;

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-over');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('drag-over');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-over');
      const file = e.dataTransfer?.files[0];
      if (file && file.name.endsWith('.csv')) {
        const reader = new FileReader();
        reader.onload = (ev) => this.onFileLoaded(ev.target.result, file.name);
        reader.readAsText(file, 'UTF-8');
      }
    });
  }
}

// ─── Indicador de Coordenadas ─────────────────────────────────────────────────

export function updateCoordIndicator(prog, ts) {
  const el = document.getElementById('coord-indicator');
  if (!el) return;
  if (prog === null) {
    el.textContent = '';
    return;
  }
  const date = new Date(ts).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });
  el.textContent = `${formatProgresiva(Math.round(prog))}  ·  ${date}`;
}

// ─── Tab Switcher (Gráfico / Datos) ──────────────────────────────────────────

export class TabSwitcher {
  constructor(onTabChange) {
    this.onTabChange = onTabChange;
    this.activeTab = 'chart'; // 'chart' | 'data'

    this.btnChart = document.getElementById('tab-chart');
    this.btnData  = document.getElementById('tab-data');

    this.canvasContainer = document.getElementById('canvas-container');
    this.gridContainer   = document.getElementById('grid-container');
    this.floatingControls = document.getElementById('floating-controls'); // El div de controles flotantes

    this.btnChart.addEventListener('click', () => this.switchTab('chart'));
    this.btnData.addEventListener('click', () => this.switchTab('data'));
  }

  switchTab(tab) {
    if (this.activeTab === tab) return;
    this.activeTab = tab;

    if (tab === 'chart') {
      // Activar botón gráfico
      this.btnChart.classList.add('bg-brand', 'text-slate-950');
      this.btnChart.classList.remove('text-slate-400', 'hover:text-slate-200');

      // Desactivar botón datos
      this.btnData.classList.remove('bg-brand', 'text-slate-950');
      this.btnData.classList.add('text-slate-400', 'hover:text-slate-200');

      // Mostrar gráfico
      this.canvasContainer.classList.remove('hidden');
      this.gridContainer.classList.add('hidden');
      if (this.floatingControls) this.floatingControls.classList.remove('hidden');
    } else {
      // Activar botón datos
      this.btnData.classList.add('bg-brand', 'text-slate-950');
      this.btnData.classList.remove('text-slate-400', 'hover:text-slate-200');

      // Desactivar botón gráfico
      this.btnChart.classList.remove('bg-brand', 'text-slate-950');
      this.btnChart.classList.add('text-slate-400', 'hover:text-slate-200');

      // Mostrar tabla
      this.canvasContainer.classList.add('hidden');
      this.gridContainer.classList.remove('hidden');
      if (this.floatingControls) this.floatingControls.classList.add('hidden');
    }

    this.onTabChange(tab);
  }
}

// ─── DataGrid (Editor Excel) ──────────────────────────────────────────────────

export class DataGrid {
  constructor(onChange, onExport) {
    this.onChange = onChange;
    this.onExport = onExport;
    this.rows = [];

    this.tbody = document.getElementById('data-grid-body');
    this.btnAddRow = document.getElementById('btn-grid-add-row');
    this.btnExport = document.getElementById('btn-grid-export');
    this.btnClear = document.getElementById('btn-grid-clear');

    this.btnAddRow.addEventListener('click', () => this.addBlankRow());
    this.btnExport.addEventListener('click', () => this.onExport());
    this.btnClear.addEventListener('click', () => this.clearAll());
  }

  /**
   * Renderiza el dataset de filas en la tabla
   * @param {Object[]} rows - Array de objetos { actividad, hitoOrden, progresiva, fechaStr }
   */
  render(rows) {
    this.rows = [...rows];
    this.tbody.innerHTML = '';

    if (this.rows.length === 0) {
      const emptyRow = document.createElement('tr');
      emptyRow.innerHTML = `
        <td colspan="6" class="p-8 text-center text-slate-500 italic">
          No hay datos cargados. Haz clic en "Agregar Fila" o arrastra un CSV para comenzar.
        </td>
      `;
      this.tbody.appendChild(emptyRow);
      return;
    }

    this.rows.forEach((row, idx) => {
      const tr = document.createElement('tr');
      tr.className = 'hover:bg-slate-800/10 transition-colors';
      tr.dataset.idx = idx;

      // Validar cada campo individualmente para marcar errores
      const isNombreValid = row.actividad.trim().length > 0;
      const isOrdenValid  = !isNaN(parseInt(row.hitoOrden, 10)) && parseInt(row.hitoOrden, 10) >= 1;
      const isProgValid   = !isNaN(parseInt(row.progresiva, 10));
      const isFechaValid  = row.fechaStr && !isNaN(new Date(row.fechaStr + 'T00:00:00').getTime());

      tr.innerHTML = `
        <!-- Número de fila (Estilo Índice Estructural - Transparente/Fuera de Tabla con Bordes) -->
        <td class="p-2 bg-transparent text-center text-slate-500 font-semibold select-none border-b border-l border-r border-slate-800">${idx + 1}</td>
        
        <!-- Actividad (Nombre) -->
        <td class="p-1 border-b border-r border-slate-800 bg-slate-950">
          <input 
            type="text" 
            value="${row.actividad}" 
            class="bg-transparent border ${isNombreValid ? 'border-transparent' : 'border-rose-500/50 bg-rose-500/5'} focus:border-brand focus:bg-slate-900 w-full px-2 py-1 rounded text-slate-100 focus:outline-none" 
            placeholder="Ej. Colocación de Asfalto"
            data-field="actividad"
          >
        </td>
        
        <!-- Hito Orden -->
        <td class="p-1 border-b border-r border-slate-800 bg-slate-950">
          <input 
            type="number" 
            min="1" 
            value="${row.hitoOrden}" 
            class="bg-transparent border ${isOrdenValid ? 'border-transparent' : 'border-rose-500/50 bg-rose-500/5'} focus:border-brand focus:bg-slate-900 w-full px-2 py-1 rounded text-slate-100 focus:outline-none text-center font-mono show-spin" 
            placeholder="Ej. 1"
            data-field="hitoOrden"
          >
        </td>
        
        <!-- Progresiva (metros) -->
        <td class="p-1 border-b border-r border-slate-800 bg-slate-950">
          <input 
            type="number" 
            value="${row.progresiva}" 
            class="bg-transparent border ${isProgValid ? 'border-transparent' : 'border-rose-500/50 bg-rose-500/5'} focus:border-brand focus:bg-slate-900 w-full px-2 py-1 rounded text-slate-100 focus:outline-none text-right font-mono" 
            placeholder="Ej. 10000"
            data-field="progresiva"
          >
        </td>
        
        <!-- Fecha (AAAA-MM-DD) -->
        <td class="p-1 border-b border-r border-slate-800 bg-slate-950">
          <input 
            type="date" 
            value="${row.fechaStr}" 
            class="bg-transparent border ${isFechaValid ? 'border-transparent' : 'border-rose-500/50 bg-rose-500/5'} focus:border-brand focus:bg-slate-900 w-full px-2 py-1 rounded text-slate-100 focus:outline-none font-mono text-center" 
            data-field="fechaStr"
          >
        </td>
        
        <!-- Acción de fila (Flotante, transparente/Fuera de Tabla) -->
        <td class="p-1 text-center border-none bg-transparent">
          <button 
            class="btn-delete-row text-rose-450 hover:text-rose-400 p-1.5 rounded transition hover:bg-rose-500/10 flex items-center justify-center mx-auto" 
            title="Eliminar hito"
          >
            <!-- Icono SVG de Tacho de Basura -->
            <svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </td>
      `;

      // Registrar listeners para cambios en los inputs
      const inputs = tr.querySelectorAll('input');
      inputs.forEach((input) => {
        input.addEventListener('input', (e) => {
          const field = e.target.dataset.field;
          const val = e.target.value;
          row[field] = val;

          // Actualización de bordes de error dinámicos
          this._validateFieldInput(e.target, field, val);

          // Notificar cambio al app.js (sincronizar en caliente)
          this.onChange(this.rows);
        });
      });

      // Registrar listener para eliminar
      tr.querySelector('.btn-delete-row').addEventListener('click', () => {
        this.deleteRow(idx);
      });

      this.tbody.appendChild(tr);
    });
  }

  _validateFieldInput(inputEl, field, val) {
    let isValid = true;
    if (field === 'actividad') {
      isValid = val.trim().length > 0;
    } else if (field === 'hitoOrden') {
      isValid = !isNaN(parseInt(val, 10)) && parseInt(val, 10) >= 1;
    } else if (field === 'progresiva') {
      isValid = !isNaN(parseInt(val, 10));
    } else if (field === 'fechaStr') {
      isValid = val && !isNaN(new Date(val + 'T00:00:00').getTime());
    }

    if (isValid) {
      inputEl.classList.remove('border-rose-500/50', 'bg-rose-500/5');
      inputEl.classList.add('border-transparent');
    } else {
      inputEl.classList.remove('border-transparent');
      inputEl.classList.add('border-rose-500/50', 'bg-rose-500/5');
    }
  }

  addBlankRow() {
    // Inicializar campos vacíos para que se muestren los placeholders (sugerencias)
    let defaultHito = '';
    let defaultProg = '';
    let defaultFecha = new Date().toISOString().split('T')[0];
    let defaultAct = '';

    // Mantener solo el autorrelleno de la fecha (usando la última fecha si existe)
    if (this.rows.length > 0) {
      const last = this.rows[this.rows.length - 1];
      defaultFecha = last.fechaStr;
    }

    this.rows.push({
      actividad: defaultAct,
      hitoOrden: defaultHito,
      progresiva: defaultProg,
      fechaStr: defaultFecha,
    });

    this.render(this.rows);
    this.onChange(this.rows);

    // Auto-scroll al final de la tabla para enfocar la fila agregada
    const container = this.tbody.parentElement.parentElement;
    if (container) {
      setTimeout(() => {
        container.scrollTop = container.scrollHeight;
      }, 50);
    }
  }

  deleteRow(idx) {
    this.rows.splice(idx, 1);
    this.render(this.rows);
    this.onChange(this.rows);
  }

  clearAll() {
    if (confirm('¿Estás seguro de que deseas borrar todas las filas de datos? El gráfico se limpiará.')) {
      this.rows = [];
      this.render(this.rows);
      this.onChange(this.rows);
    }
  }
}
