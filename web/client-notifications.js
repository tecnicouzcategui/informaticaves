// ============================================================
// client-notifications.js — Alertas Sonoras y Visuales en
// Tiempo Real para el Cliente (Estado de Solicitudes y Facturas)
// Informáticos Venezuela
// ============================================================

import { db, COLS, query, collection, where, onSnapshot } from './firebase.js';
import { playStatusChangeSound, playAdminEventSound } from './sound-effects.js';

const MUTE_KEY = 'infovzla_client_sound_muted';

let _knownStatus = new Map();
let _knownInvoices = new Map();
let _itemsList = [];
let _initialLoad = true;
let _drawerOpen = false;
let _soundMuted = false;
let unsubscribeNotifs = null;

try { _soundMuted = localStorage.getItem(MUTE_KEY) === '1'; } catch (_) {}

function _escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function _buildWhatsAppCandidates(raw) {
  const clean = String(raw || '').replace(/\s|-|\(|\)/g, '');
  const digits = clean.replace(/[^0-9]/g, '');
  const set = new Set([clean, digits]);
  if (digits.startsWith('58') && digits.length >= 12) {
    set.add('0' + digits.slice(2));
    set.add('+' + digits);
  } else if (digits.startsWith('0') && digits.length === 11) {
    set.add('58' + digits.slice(1));
    set.add('+58' + digits.slice(1));
  } else if (digits.length === 10 && digits.startsWith('4')) {
    set.add('0' + digits);
    set.add('58' + digits);
    set.add('+58' + digits);
  }
  return Array.from(set).filter(Boolean).slice(0, 10);
}

function _injectStyles() {
  if (document.getElementById('iv-client-notif-styles')) return;
  const st = document.createElement('style');
  st.id = 'iv-client-notif-styles';
  st.textContent = `
    @keyframes ivCliIn {
      from { opacity: 0; transform: translateX(30px) scale(0.96); }
      to   { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes ivCliPulse {
      0%, 100% { box-shadow: 0 8px 24px rgba(16,185,129,0.35), 0 0 0 0 rgba(52,211,153,0.55); }
      50%      { box-shadow: 0 8px 28px rgba(16,185,129,0.5),  0 0 0 10px rgba(52,211,153,0); }
    }
    #iv-cli-toast-stack {
      position: fixed;
      top: 76px;
      right: 16px;
      z-index: 99990;
      display: flex;
      flex-direction: column;
      gap: 10px;
      width: min(340px, calc(100vw - 28px));
      pointer-events: none;
    }
    .iv-cli-toast {
      pointer-events: auto;
      display: flex;
      gap: 10px;
      align-items: flex-start;
      background: rgba(11, 17, 32, 0.95);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-radius: 14px;
      padding: 12px 14px;
      color: #f1f5f9;
      box-shadow: 0 16px 36px rgba(0,0,0,0.55);
      animation: ivCliIn 0.25s ease forwards;
      cursor: pointer;
    }
    #iv-cli-fab {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 99985;
      width: 52px;
      height: 52px;
      border-radius: 999px;
      border: 1px solid rgba(52, 211, 153, 0.55);
      background: linear-gradient(135deg, #064e3b 0%, #0ea5e9 100%);
      color: #fff;
      font-size: 21px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(16,185,129,0.35);
    }
    #iv-cli-fab.has-new { animation: ivCliPulse 2.2s infinite; }
    #iv-cli-badge {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 20px;
      height: 20px;
      padding: 0 5px;
      border-radius: 999px;
      background: #ef4444;
      color: #fff;
      font-size: 11px;
      font-weight: 800;
      display: none;
      align-items: center;
      justify-content: center;
      border: 2px solid #0b1120;
    }
    #iv-cli-drawer {
      position: fixed;
      right: 18px;
      bottom: 80px;
      z-index: 99986;
      width: min(370px, calc(100vw - 24px));
      max-height: min(480px, calc(100vh - 120px));
      display: none;
      flex-direction: column;
      border-radius: 16px;
      background: rgba(11, 17, 32, 0.96);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid rgba(52, 211, 153, 0.35);
      box-shadow: 0 22px 54px rgba(0,0,0,0.65);
      color: #f1f5f9;
      overflow: hidden;
    }
    #iv-cli-drawer.open { display: flex; }
    @media print {
      #iv-cli-toast-stack, #iv-cli-fab, #iv-cli-drawer, #modal-alerta-cliente {
        display: none !important;
      }
    }
  `;
  document.head.appendChild(st);
}

function _ensureUI() {
  if (typeof document === 'undefined' || !document.body) return;
  _injectStyles();

  if (!document.getElementById('iv-cli-toast-stack')) {
    const stack = document.createElement('div');
    stack.id = 'iv-cli-toast-stack';
    document.body.appendChild(stack);
  }

  if (!document.getElementById('iv-cli-fab')) {
    const fab = document.createElement('button');
    fab.id = 'iv-cli-fab';
    fab.type = 'button';
    fab.title = 'Mis Facturas y Notificaciones';
    fab.innerHTML = `<span>🔔</span><span id="iv-cli-badge">0</span>`;
    fab.addEventListener('click', () => {
      _drawerOpen = !_drawerOpen;
      const drawer = document.getElementById('iv-cli-drawer');
      if (drawer) drawer.classList.toggle('open', _drawerOpen);
      if (_drawerOpen) _renderDrawer();
    });
    document.body.appendChild(fab);
  }

  if (!document.getElementById('iv-cli-drawer')) {
    const drawer = document.createElement('div');
    drawer.id = 'iv-cli-drawer';
    drawer.innerHTML = `
      <div style="padding:12px 14px;border-bottom:1px solid rgba(148,163,184,0.2);display:flex;align-items:center;justify-content:space-between;background:rgba(15,23,42,0.85);">
        <div>
          <div style="font-size:13.5px;font-weight:800;color:#fff;">🔔 Mis Notificaciones y Facturas</div>
          <div style="font-size:11px;color:#94a3b8;">Actualizaciones en tiempo real</div>
        </div>
        <button id="iv-cli-close" type="button" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:28px;height:28px;border-radius:8px;cursor:pointer;">✕</button>
      </div>
      <div style="padding:8px 12px;border-bottom:1px solid rgba(148,163,184,0.14);display:flex;gap:6px;align-items:center;background:rgba(15,23,42,0.5);">
        <button id="iv-cli-toggle-sound" type="button" style="font-size:11px;font-weight:700;padding:4px 9px;border-radius:7px;border:1px solid rgba(52,211,153,0.4);background:rgba(16,185,129,0.12);color:#6ee7b7;cursor:pointer;"></button>
        <a href="mis-solicitudes.html" style="font-size:11px;font-weight:700;padding:4px 9px;border-radius:7px;background:rgba(14,165,233,0.16);color:#38bdf8;border:1px solid rgba(56,189,248,0.35);text-decoration:none;margin-left:auto;">📋 Mis Solicitudes</a>
      </div>
      <div id="iv-cli-list" style="overflow-y:auto;padding:10px 12px;display:flex;flex-direction:column;gap:8px;flex:1;"></div>
    `;
    document.body.appendChild(drawer);

    document.getElementById('iv-cli-close')?.addEventListener('click', () => {
      _drawerOpen = false;
      drawer.classList.remove('open');
    });
    document.getElementById('iv-cli-toggle-sound')?.addEventListener('click', () => {
      _soundMuted = !_soundMuted;
      try { localStorage.setItem(MUTE_KEY, _soundMuted ? '1' : '0'); } catch (_) {}
      _updateSoundBtn();
    });
    _updateSoundBtn();
  }
}

function _updateSoundBtn() {
  const btn = document.getElementById('iv-cli-toggle-sound');
  if (!btn) return;
  btn.textContent = _soundMuted ? '🔇 Silenciado' : '🔊 Sonido activo';
  btn.style.color = _soundMuted ? '#fda4af' : '#6ee7b7';
  btn.style.borderColor = _soundMuted ? 'rgba(244,63,94,0.45)' : 'rgba(52,211,153,0.4)';
}

function _updateBadge() {
  const badge = document.getElementById('iv-cli-badge');
  const fab = document.getElementById('iv-cli-fab');
  if (!badge || !fab) return;
  const unreadInvoices = _itemsList.filter(it => (it.facturaEmitida || it.facturaNumero || it.tipoRegistro === 'factura_directa') && !it.facturaLeida).length;
  if (unreadInvoices > 0) {
    badge.style.display = 'flex';
    badge.textContent = String(unreadInvoices);
    fab.classList.add('has-new');
  } else {
    badge.style.display = 'none';
    fab.classList.remove('has-new');
  }
}

function _renderDrawer() {
  const list = document.getElementById('iv-cli-list');
  if (!list) return;
  const facturas = _itemsList.filter(it => it.facturaEmitida || it.facturaNumero || it.tipoRegistro === 'factura_directa');
  if (!facturas.length) {
    list.innerHTML = `<div style="text-align:center;color:#94a3b8;font-size:12px;padding:22px 10px;">Aún no tienes facturas emitidas.<br/>Cuando te generemos una, aparecerá aquí con alerta sonora.</div>`;
    return;
  }

  list.innerHTML = facturas.map(f => {
    const monto = (parseFloat(String(f.precio ?? 0).replace(/[^0-9.,-]/g, '').replace(',', '.')) || 0).toFixed(2).replace('.', ',');
    const esNueva = !f.facturaLeida;
    return `
      <a href="factura.html?id=${encodeURIComponent(f.id)}" style="text-decoration:none;display:flex;gap:10px;align-items:center;padding:10px;border-radius:11px;background:${esNueva ? 'rgba(14,165,233,0.12)' : 'rgba(255,255,255,0.035)'};border:1px solid ${esNueva ? 'rgba(56,189,248,0.5)' : 'rgba(148,163,184,0.18)'};color:#f1f5f9;">
        <div style="font-size:20px;">🧾</div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong style="font-size:12.2px;color:#22d3ee;font-family:monospace;">${_escapeHtml(f.facturaNumero || 'Factura')}</strong>
            ${esNueva ? `<span style="font-size:9.5px;font-weight:800;padding:1px 6px;border-radius:999px;background:#0ea5e9;color:#fff;">NUEVA</span>` : ''}
          </div>
          <div style="font-size:11.8px;color:#e2e8f0;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${_escapeHtml(f.servicio || 'Servicio técnico')}</div>
          <div style="font-size:11px;color:#6ee7b7;font-weight:700;margin-top:1px;">$ ${monto} USD · Ver / PDF →</div>
        </div>
      </a>`;
  }).join('');
}

function _showToast(titulo, detalle, color, href) {
  _ensureUI();
  const stack = document.getElementById('iv-cli-toast-stack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = 'iv-cli-toast';
  el.style.border = `1px solid ${color}`;
  el.style.borderLeft = `4px solid ${color}`;
  el.innerHTML = `
    <div style="font-size:20px;line-height:1;">🧾</div>
    <div style="flex:1;min-width:0;">
      <div style="font-size:12.8px;font-weight:800;color:#fff;">${_escapeHtml(titulo)}</div>
      <div style="font-size:11.6px;color:#cbd5e1;margin-top:2px;line-height:1.35;">${_escapeHtml(detalle)}</div>
    </div>`;
  el.addEventListener('click', () => {
    el.remove();
    if (href) window.location.href = href;
  });
  stack.prepend(el);
  setTimeout(() => el.remove(), 10000);
}

function _mostrarModalAlerta(datos, esFactura = false) {
  let modal = document.getElementById('modal-alerta-cliente');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-alerta-cliente';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.72);backdrop-filter:blur(4px);z-index:99995;display:flex;align-items:center;justify-content:center;';
    modal.innerHTML = `
      <div style="background:linear-gradient(145deg,#0f172a,#1e293b);border:1px solid rgba(56,189,248,0.45);border-radius:16px;padding:2rem;max-width:390px;width:90%;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.7);">
        <div style="font-size:3rem;margin-bottom:0.75rem;" id="alerta-cliente-icono">📢</div>
        <h2 style="color:#fff;font-size:1.3rem;margin-bottom:1rem;" id="alerta-cliente-titulo">¡Actualización en tu solicitud!</h2>
        <div id="alerta-cliente-contenido" style="background:rgba(0,0,0,0.35);border-radius:10px;padding:1rem;text-align:left;margin-bottom:1.5rem;font-size:0.9rem;color:#e2e8f0;line-height:1.55;"></div>
        <div style="display:flex;gap:0.75rem;justify-content:center;flex-wrap:wrap;">
          <button id="alerta-cliente-ver" style="background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;border:none;padding:0.65rem 1.4rem;border-radius:8px;cursor:pointer;font-size:0.9rem;font-weight:700;">Ver Mis Solicitudes</button>
          <button id="alerta-cliente-cerrar" style="background:transparent;color:#cbd5e1;border:1px solid #475569;padding:0.65rem 1.2rem;border-radius:8px;cursor:pointer;font-size:0.9rem;">Cerrar</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }

  const tituloEl = document.getElementById('alerta-cliente-titulo');
  const iconoEl  = document.getElementById('alerta-cliente-icono');
  const bodyEl   = document.getElementById('alerta-cliente-contenido');
  const verBtn   = document.getElementById('alerta-cliente-ver');

  if (esFactura) {
    const monto = (parseFloat(String(datos.precio ?? 0).replace(/[^0-9.,-]/g, '').replace(',', '.')) || 0).toFixed(2).replace('.', ',');
    iconoEl.textContent = '🧾';
    tituloEl.textContent = '¡Nueva Factura Disponible!';
    bodyEl.innerHTML =
      `<p>🔢 <strong>N° Factura:</strong> <span style="color:#22d3ee;font-family:monospace;">${_escapeHtml(datos.facturaNumero || '—')}</span></p>
       <p>🔧 <strong>Servicio:</strong> ${_escapeHtml(datos.servicio || 'Servicio técnico')}</p>
       <p>💵 <strong>Monto:</strong> <span style="color:#6ee7b7;font-weight:700;">$ ${monto} USD</span> <span style="font-size:0.8rem;color:#94a3b8;">(o Bs. a tasa BCV)</span></p>`;
    verBtn.textContent = '📄 Ver / Descargar Factura';
    verBtn.onclick = () => {
      modal.style.display = 'none';
      window.location.href = `factura.html?id=${encodeURIComponent(datos.id)}`;
    };
  } else {
    let estadoText = datos.estadoCaso || 'Actualizado';
    let icono = '📢';
    if (datos.estadoCaso === 'tomado') { estadoText = 'Tomado (En proceso)'; icono = '🛠️'; }
    else if (datos.estadoCaso === 'en_progreso') { estadoText = 'En progreso'; icono = '▶️'; }
    else if (datos.estadoCaso === 'finalizado') { estadoText = '¡Finalizado!'; icono = '✅'; }
    else if (datos.estadoCaso === 'cancelado') { estadoText = 'Cancelado'; icono = '❌'; }

    iconoEl.textContent = icono;
    tituloEl.textContent = '¡Actualización en tu solicitud!';
    bodyEl.innerHTML =
      `<p>🔧 <strong>Servicio:</strong> ${_escapeHtml(datos.servicio || '—')}</p>
       <p>📌 <strong>Nuevo Estado:</strong> <span style="color:#68d391">${_escapeHtml(estadoText)}</span></p>`;
    verBtn.textContent = 'Ver Mis Solicitudes';
    verBtn.onclick = () => {
      modal.style.display = 'none';
      window.location.href = 'mis-solicitudes.html';
    };
  }

  document.getElementById('alerta-cliente-cerrar').onclick = () => {
    modal.style.display = 'none';
  };
  modal.style.display = 'flex';
}

function _alertarFactura(datos) {
  if (!_soundMuted) playAdminEventSound('factura_emitida');
  _mostrarModalAlerta(datos, true);
  _showToast(
    `¡Factura ${datos.facturaNumero || ''} lista!`,
    `${datos.servicio || 'Servicio técnico'} · Toca aquí para ver o descargar tu PDF.`,
    '#22d3ee',
    `factura.html?id=${encodeURIComponent(datos.id)}`
  );
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(`🧾 Nueva Factura ${datos.facturaNumero || ''}`, {
        body: `${datos.servicio || 'Servicio técnico'} — Disponible en Informáticos Venezuela.`,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        vibrate: [200, 100, 250]
      });
    } catch (_) {}
  }
}

export function initGlobalClientNotifications(whatsapp) {
  if (unsubscribeNotifs) {
    unsubscribeNotifs();
    unsubscribeNotifs = null;
  }
  if (!whatsapp) return;

  _ensureUI();

  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission().catch(() => {}); } catch (_) {}
  }

  const candidates = _buildWhatsAppCandidates(whatsapp);
  const q = query(collection(db, COLS.solicitudes), where('whatsapp', 'in', candidates));

  unsubscribeNotifs = onSnapshot(q, snap => {
    _itemsList = snap.docs
      .map(d => ({ ...d.data(), id: d.id }))
      .sort((a, b) => (b.timestamp?.seconds || 0) - (a.timestamp?.seconds || 0));

    snap.docChanges().forEach(change => {
      const id = change.doc.id;
      const data = change.doc.data();
      const nuevoEstado = data.estadoCaso || 'pendiente';
      const tieneFactura = !!(data.facturaEmitida || data.facturaNumero || data.tipoRegistro === 'factura_directa');

      if (change.type === 'added') {
        _knownStatus.set(id, nuevoEstado);
        _knownInvoices.set(id, tieneFactura);
        // Si es una factura directa recién creada después de abrir la página → alertar al cliente
        if (!_initialLoad && tieneFactura) {
          _alertarFactura({ id, ...data });
        }
      } else if (change.type === 'modified') {
        const yaTeniaFactura = !!_knownInvoices.get(id);
        _knownInvoices.set(id, tieneFactura);
        if (!_initialLoad && tieneFactura && !yaTeniaFactura) {
          _alertarFactura({ id, ...data });
        }

        const viejoEstado = _knownStatus.get(id);
        if (viejoEstado !== nuevoEstado && nuevoEstado !== 'pendiente' && data.tipoRegistro !== 'factura_directa') {
          _knownStatus.set(id, nuevoEstado);
          if (!_initialLoad) {
            if (!_soundMuted) playStatusChangeSound(nuevoEstado);
            _mostrarModalAlerta({ id, ...data }, false);
            if ('Notification' in window && Notification.permission === 'granted') {
              try {
                new Notification('🔔 Actualización de Solicitud', {
                  body: `Tu solicitud "${data.servicio}" ahora está: ${nuevoEstado}`,
                  icon: '/icons/icon-192.png',
                  badge: '/icons/icon-192.png',
                  vibrate: [200, 100, 200, 100, 300]
                });
              } catch (_) {}
            }
          }
        }
      }
    });

    _initialLoad = false;
    _updateBadge();
    if (_drawerOpen) _renderDrawer();
  }, err => console.warn('[ClientNotifs] Error:', err));
}
