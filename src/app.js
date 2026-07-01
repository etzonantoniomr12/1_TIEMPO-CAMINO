/**
 * app.js — Punto de Entrada: Diagrama Tiempo-Camino PWA
 * Coordina el parseador de CSV, el motor Canvas y los controladores de UI.
 */

'use strict';

import { parseCsv, DEMO_CSV } from './parser.js';
import { TiempoCaminoChart }  from './chart.js';
import {
  Tooltip,
  Sidebar,
  Notifications,
  FloatingControls,
  FileLoader,
  updateCoordIndicator,
  TabSwitcher,
  DataGrid,
} from './ui.js';
import {
  generarCodigo1,
  validarClaveActivacion,
  esMesActualPagado,
  estaBloqueadoPorIntentos,
  getIntentosRestantes
} from './license.js';

// ─── Estado Global ────────────────────────────────────────────────────────────
let chart = null;
let actividades = [];
let rawRows = [];
let sidebar = null;
let dataGrid = null;

// ─── Instancias de UI ─────────────────────────────────────────────────────────
const notifications = new Notifications();
const tooltip       = new Tooltip();

// ─── Inicialización Principal ─────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  // ─── VALIDACIÓN DE LICENCIA ──────────────────────────────────────────────────
  const overlay = document.getElementById('license-overlay');
  if (!esMesActualPagado()) {
    overlay.classList.remove('hidden');
    document.getElementById('license-code1').textContent = generarCodigo1();
    
    const btnActivate = document.getElementById('btn-activate');
    const inputKey = document.getElementById('license-key');
    const errorMsg = document.getElementById('license-error');
    
    if (estaBloqueadoPorIntentos()) {
      inputKey.disabled = true;
      btnActivate.disabled = true;
      errorMsg.textContent = 'Aplicación bloqueada por exceso de intentos fallidos.';
      errorMsg.classList.remove('hidden');
    }
    
    document.getElementById('btn-copy-code1').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(document.getElementById('license-code1').textContent);
        notifications.show('success', 'Código copiado al portapapeles');
      } catch (err) {
        notifications.show('error', 'Error al copiar');
      }
    });

    btnActivate.addEventListener('click', () => {
      const clave = inputKey.value.trim();
      if (!clave) return;
      
      btnActivate.textContent = 'VALIDANDO...';
      
      setTimeout(() => {
        if (validarClaveActivacion(clave)) {
          overlay.classList.add('hidden');
          notifications.show('success', '¡Licencia activada! Bienvenido.');
          btnActivate.textContent = 'DESBLOQUEAR';
        } else {
          btnActivate.textContent = 'DESBLOQUEAR';
          errorMsg.classList.remove('hidden');
          
          if (estaBloqueadoPorIntentos()) {
            inputKey.disabled = true;
            btnActivate.disabled = true;
            errorMsg.textContent = 'Aplicación bloqueada por exceso de intentos fallidos.';
          } else {
            errorMsg.textContent = `Clave incorrecta. Intentos restantes: ${getIntentosRestantes()}`;
          }
        }
      }, 500);
    });
  } else {
    overlay.classList.add('hidden');
  }

  // Registrar Service Worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './' })
      .then((reg) => {
        console.log('[App] Service Worker registrado:', reg.scope);
        // Notificar cuando haya una nueva versión disponible
        reg.addEventListener('updatefound', () => {
          const newWorker = reg.installing;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              notifications.show('info', 'Nueva versión disponible. Recarga para actualizar.');
            }
          });
        });
      })
      .catch((err) => console.warn('[App] Error registrando SW:', err));
  }

  // ── Canvas ──
  const canvas = document.getElementById('main-canvas');
  chart = new TiempoCaminoChart(canvas, {
    darkMode: true,
    timeFlowsUp: true,
    onHover: (data) => {
      tooltip.show(data);
      updateCoordIndicator(data.prog, data.ts);
    },
    onLeave: () => {
      tooltip.hide();
      updateCoordIndicator(null, null);
    },
    onMouseMove: (prog, ts) => {
      if (!chart.hoveredSegment) {
        updateCoordIndicator(prog, ts);
      }
    },
  });

  // ── Sidebar ──
  sidebar = new Sidebar(() => chart.updateVisibility());

  // ── Tab Switcher (Gráfico / Datos) ──
  const tabSwitcher = new TabSwitcher((activeTab) => {
    if (activeTab === 'chart') {
      chart.resize();
      chart.resetView();
    }
  });

  // ── DataGrid (Editor Excel) ──
  dataGrid = new DataGrid(
    // onChange: cuando el usuario edita la tabla en caliente
    (updatedRows) => {
      rawRows = updatedRows;
      if (rawRows.length === 0) {
        actividades = [];
        chart.loadData(actividades);
        sidebar.renderActivityList(actividades);
        return;
      }
      const csvText = rowsToCsvText(rawRows);
      loadCsvText(csvText, null, sidebar, false); // false = no volver a renderizar la tabla para evitar bucle de focus
    },
    // onExport: exportar CSV
    () => {
      const csvText = rowsToCsvText(rawRows);
      downloadCsvFile(csvText, 'obra_vial_exportada.csv');
    }
  );

  // ── Controles Flotantes ──
  const CENTER_ZOOM_FACTOR = 0.8; // Factor para botones de zoom

  const controls = new FloatingControls({
    onZoomIn:  () => {
      const cx = chart._plotLeft + chart._plotWidth  / 2;
      const cy = chart._plotTop  + chart._plotHeight / 2;
      chart.zoom(CENTER_ZOOM_FACTOR, cx, cy);
    },
    onZoomOut: () => {
      const cx = chart._plotLeft + chart._plotWidth  / 2;
      const cy = chart._plotTop  + chart._plotHeight / 2;
      chart.zoom(1 / CENTER_ZOOM_FACTOR, cx, cy);
    },
    onReset:   () => chart.resetView(),
    onToggleTheme: (dark) => {
      chart.setDarkMode(dark);
      updateStatusBarTheme(dark);
    },
    onToggleTimeDirection: (up) => chart.setTimeFlowsUp(up),
    onLoadFile: () => fileLoader.trigger(),
  });

  // ── Cargador de Archivos ──
  const fileLoader = new FileLoader((csvText, filename) => {
    loadCsvText(csvText, filename, sidebar);
  });

  // ── Actualizar nombre de archivo en sidebar ──
  function updateFileInfo(name) {
    const el = document.getElementById('loaded-filename');
    if (el) el.textContent = name;
  }

  // ── Parsear y cargar datos del CSV ──
  function loadCsvText(csvText, filename, sb, renderGrid = true) {
    const { actividades: acts, rows: parsedRows, errors, warnings } = parseCsv(csvText);

    if (errors.length > 0) {
      if (filename) {
        notifications.showErrors(errors);
      }
      return;
    }
    if (warnings.length > 0 && filename) {
      notifications.showWarnings(warnings);
    }

    actividades = acts;
    chart.loadData(actividades);
    sb.renderActivityList(actividades);
    if (filename) {
      updateFileInfo(filename);
    }

    if (renderGrid) {
      rawRows = parsedRows;
      dataGrid.render(rawRows);
    }

    if (filename) {
      const totalHitos = actividades.reduce((s, a) => s + a.hitos.length, 0);
      notifications.show('success', `✓ ${actividades.length} actividades cargadas (${totalHitos} hitos)`);
    }
  }

  // ── Cargar datos de demostración por defecto ──
  loadCsvText(DEMO_CSV, 'demo_obra_vial.csv', sidebar);

  // ── Teclado ──
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'f' || e.key === 'F') {
      chart.resetView();
    }
    if (e.key === '+' || e.key === '=') {
      const cx = chart._plotLeft + chart._plotWidth  / 2;
      const cy = chart._plotTop  + chart._plotHeight / 2;
      chart.zoom(CENTER_ZOOM_FACTOR, cx, cy);
    }
    if (e.key === '-') {
      const cx = chart._plotLeft + chart._plotWidth  / 2;
      const cy = chart._plotTop  + chart._plotHeight / 2;
      chart.zoom(1 / CENTER_ZOOM_FACTOR, cx, cy);
    }
  });
});

// ─── Actualizar Meta Theme Color ──────────────────────────────────────────────
function updateStatusBarTheme(dark) {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#0F172A' : '#F8FAFC');
}

// ─── Funciones Auxiliares de Sincronización y Exportación ─────────────────────

function rowsToCsvText(rows) {
  // Genera CSV sin cabeceras tal como requiere el usuario (4 columnas)
  return rows.map(r => {
    const actEscaped = r.actividad.replace(/"/g, '""');
    return `"${actEscaped}",${r.hitoOrden},${r.progresiva},${r.fechaStr}`;
  }).join('\n');
}

function downloadCsvFile(csvText, filename) {
  const blob = new Blob(['\uFEFF' + csvText], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  notifications.show('success', '✓ Archivo CSV exportado con éxito');
}
