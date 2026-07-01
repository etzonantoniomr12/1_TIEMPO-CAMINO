/**
 * license.js - Módulo de Licenciamiento Mensual Offline
 * Implementa el algoritmo XOR + Base36 idéntico a la app Sincronizador.
 */

'use strict';

const LLAVE_1 = 284561;      // App → Admin (Genera Código)
const LLAVE_2 = 739105;      // Admin → App (Valida Clave)
const MULTIPLICADOR = 1024;  // Espacio para el índice de mes
const ANIO_BASE = 2026;
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function getOrGenerateIdCelular() {
  const idStr = localStorage.getItem('license_id_celular');
  if (idStr && !isNaN(parseInt(idStr, 10)) && parseInt(idStr, 10) > 0) {
    return parseInt(idStr, 10);
  }
  // Genera ID entre 1 y 60000
  const nuevoId = Math.floor(Math.random() * 59999) + 1;
  localStorage.setItem('license_id_celular', nuevoId.toString());
  return nuevoId;
}

function calcularMesIndex() {
  const ahora = new Date();
  // En JS, getMonth() es 0-indexado (0 = Enero, 11 = Diciembre).
  // Lo convertimos a 1-indexado sumando 1, para igualar la lógica de Dart.
  return (ahora.getFullYear() - ANIO_BASE) * 12 + (ahora.getMonth() + 1);
}

function aBase36(numero) {
  if (numero === 0) return '0';
  let result = '';
  let temp = numero;
  while (temp > 0) {
    result = CHARS[temp % 36] + result;
    temp = Math.floor(temp / 36);
  }
  return result;
}

function desdeBase36(texto) {
  let resultado = 0;
  const textoUpper = texto.toUpperCase().trim();
  for (let i = 0; i < textoUpper.length; i++) {
    const char = textoUpper[i];
    const indice = CHARS.indexOf(char);
    if (indice === -1) throw new Error('Caracter no válido en Base36');
    resultado = resultado * 36 + indice;
  }
  return resultado;
}

/**
 * Genera el Código 1 que el usuario enviará al administrador
 * Algoritmo: (ID × 1024 + Mes) → XOR Llave1 → Base36
 */
export function generarCodigo1() {
  const idCelular = getOrGenerateIdCelular();
  const mesIndex = calcularMesIndex();
  const combinado = (idCelular * MULTIPLICADOR) + mesIndex;
  
  // En JS, el operador ^ convierte a Int32. Es seguro porque combinado < 2,147,483,647.
  const xorOculto = combinado ^ LLAVE_1;
  return aBase36(xorOculto);
}

/**
 * Valida la clave de activación enviada por el administrador.
 * Algoritmo: Base36⁻¹ → XOR Llave2 → (Combinado ÷ 1024, Combinado % 1024)
 */
export function validarClaveActivacion(clave) {
  try {
    const idCelular = getOrGenerateIdCelular();
    const mesIndex = calcularMesIndex();
    
    const xorOculto2 = desdeBase36(clave);
    const combinado = xorOculto2 ^ LLAVE_2;
    const idFinal = Math.floor(combinado / MULTIPLICADOR);
    const mesFinal = combinado % MULTIPLICADOR;
    
    if (idFinal === idCelular && mesFinal === mesIndex) {
      // Clave válida, guardamos el mes pagado y reseteamos intentos
      localStorage.setItem('license_mes_pagado', mesIndex.toString());
      localStorage.setItem('license_intentos_fallidos', '0');
      return true;
    }
    
    // Clave inválida, sumar intentos
    incrementarIntentos();
    return false;
  } catch (e) {
    incrementarIntentos();
    return false;
  }
}

/**
 * Comprueba si la app está bloqueada por exceso de intentos fallidos.
 */
export function estaBloqueadoPorIntentos() {
  const intentos = parseInt(localStorage.getItem('license_intentos_fallidos') || '0', 10);
  return intentos >= 5;
}

export function getIntentosRestantes() {
  const intentos = parseInt(localStorage.getItem('license_intentos_fallidos') || '0', 10);
  return Math.max(0, 5 - intentos);
}

function incrementarIntentos() {
  const intentos = parseInt(localStorage.getItem('license_intentos_fallidos') || '0', 10);
  localStorage.setItem('license_intentos_fallidos', (intentos + 1).toString());
}

/**
 * Retorna true si el mes actual ha sido activado mediante licencia.
 */
export function esMesActualPagado() {
  const mesPagadoStr = localStorage.getItem('license_mes_pagado');
  if (!mesPagadoStr) return false;
  
  const mesPagado = parseInt(mesPagadoStr, 10);
  if (isNaN(mesPagado)) return false;
  
  return mesPagado === calcularMesIndex();
}
