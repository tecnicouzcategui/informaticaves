// ============================================================
// admin-notifications.js — Centro Estético de Alertas Sonoras y
// Actividad en Tiempo Real para el Administrador
// Informáticos Venezuela
// ============================================================

import {
  db, COLS, query, collection, orderBy, limit, onSnapshot,
  doc, updateDoc
} from './firebase.js';
import { playAlarmSound, playAdminEventSound } from './sound-effects.js';

const MUTE_KEY = 'infovzla_admin_sound_muted';
const READ_KEY = 'infovzla_admin_events_last_seen_ms';

let _notifSeenIds = new Set();
let _eventSeenIds = new Set();
let _initialLoad = true;
let _eventsInitialLoad = true;
let _eventsList = [];
let _drawerOpen = false;
let _soundMuted = false;

try { _soundMuted = localStorage.getItem(MUTE_KEY) === '1'; } catch (_) {}

const EVENT_STYLES = {
  registro_cliente:    { icon: '🆕', label: 'Nuevo Cliente',     color: '#34d399', bg: 'rgba(16,185,129,0.16)',  border: 'rgba(16,185,129,0.45)' },
  registro_tecnico:    { icon: '🛠️', label: 'Nuevo Técnico',     color: '#fbbf24', bg: 'rgba(245,158,11,0.16)',  border: 'rgba(245,158,11,0.45)' },
  login_cliente:       { icon: '👋', label: 'Ingreso Cliente',   color: '#38bdf8', bg: 'rgba(56,189,248,0.14)',  border: 'rgba(56,189,248,0.4)'  },
  login_tecnico:       { icon: '⚡', label: 'Ingreso Técnico',   color: '#a78bfa', bg: 'rgba(139,92,246,0.15)',  border: 'rgba(139,92,246,0.42)' },
  nueva_solicitud:     { icon: '🚨', label: 'Nueva Solicitud',   color: '#fb7185', bg: 'rgba(244,63,94,0.16)',   border: 'rgba(244,63,94,0.48)'  },
  nueva_valoracion:    { icon: '⭐', label: 'Calificación',      color: '#facc15', bg: 'rgba(250,204,21,0.14)',  border: 'rgba(250,204,21,0.42)' },
  factura_leida:       { icon: '👁️', label: 'Factura Leída',     color: '#22d3ee', bg: 'rgba(34,211,238,0.15)',  border: 'rgba(34,211,238,0.45)' },
  factura_emitida:     { icon: '🧾', label: 'Factura Emitida',   color: '#4ade80', bg: 'rgba(74,222,128,0.14)',  border: 'rgba(74,222,128,0.42)' },
  consulta_solicitudes:{ icon: '🔍', label: 'Consulta Web',      color: '#93c5fd', bg: 'rgba(96,165,250,0.14)',  border: 'rgba(96,165,250,0.4)'  },
  info:                { icon: '🔔', label: 'Actividad',         color: '#cbd5e1', bg: 'rgba(148,163,184,0.14)', border: 'rgba(148,163,184,0.35)'}
};

function _escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function _timeAgo(ms) {
  if (!ms) return 'ahora';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 10) return 'justo ahora';
  if (diffSec < 60) return `hace ${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `hace ${hr} h`;
  const d = new Date(ms);
  return d.toLocaleDateString('es-VE', { day: '2-digit', month: 'short' }) + ' ' +
         d.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });
}

function _getEventMs(ev) {
  if (!ev?.timestamp) return 0;
  if (typeof ev.timestamp.toDate === 'function') return ev.timestamp.toDate().getTime();
  if (ev.timestamp.seconds) return ev.timestamp.seconds * 1000;
  return 0;
}

function _getLastSeenMs() {
  try { return parseInt(localStorage.getItem(READ_KEY) || '0', 10) || 0; } catch (_) { return 0; }
}

function _setLastSeenNow() {
  try { localStorage.setItem(READ_KEY, String(Date.now())); } catch (_) {}
}

function _injectStyles() {
  if (document.getElementById('iv-admin-activity-styles')) return;
  const st = document.createElement('style');
  st.id = 'iv-admin-activity-styles';
  st.textContent = `
    @keyframes ivToastIn {
      from { opacity: 0; transform: translateX(36px) scale(0.96); }
      to   { opacity: 1; transform: translateX(0) scale(1); }
    }
    @keyframes ivToastOut {
      from { opacity: 1; transform: translateX(0) scale(1); }
      to   { opacity: 0; transform: translateX(36px) scale(0.95); }
    }
    @keyframes ivBellPulse {
      0%, 100% { box-shadow: 0 10px 28px rgba(14,165,233,0.35), 0 0 0 0 rgba(34,211,238,0.55); }
      50%      { box-shadow: 0 10px 32px rgba(14,165,233,0.5),  0 0 0 10px rgba(34,211,238,0); }
    }
    #iv-admin-toast-stack {
      position: fixed;
      top: 76px;
      right: 16px;
      z-index: 99990;
      display: flex;
      flex-direction: column;
      gap: 10px;
      width: min(350px, calc(100vw - 28px));
      pointer-events: none;
    }
    .iv-admin-toast {
      pointer-events: auto;
      display: flex;
      gap: 11px;
      align-items: flex-start;
      background: rgba(11, 17, 32, 0.94);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-radius: 14px;
      padding: 12px 14px;
      color: #f1f5f9;
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.55);
      animation: ivToastIn 0.28s cubic-bezier(0.2, 0.9, 0.2, 1) forwards;
      cursor: pointer;
      transition: transform 0.15s ease;
    }
    .iv-admin-toast:hover { transform: translateY(-1px); }
    .iv-admin-toast.leaving { animation: ivToastOut 0.24s ease forwards; }
    #iv-admin-bell-fab {
      position: fixed;
      right: 18px;
      bottom: 18px;
      z-index: 99985;
      width: 54px;
      height: 54px;
      border-radius: 999px;
      border: 1px solid rgba(56, 189, 248, 0.55);
      background: linear-gradient(135deg, #0f172a 0%, #1d4ed8 100%);
      color: #fff;
      font-size: 22px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      box-shadow: 0 10px 28px rgba(14, 165, 233, 0.35);
      transition: transform 0.16s ease;
    }
    #iv-admin-bell-fab:hover { transform: scale(1.06); }
    #iv-admin-bell-fab.has-unread { animation: ivBellPulse 2.2s infinite; }
    #iv-admin-bell-badge {
      position: absolute;
      top: -4px;
      right: -4px;
      min-width: 21px;
      height: 21px;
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
    #iv-admin-drawer {
      position: fixed;
      right: 18px;
      bottom: 82px;
      z-index: 99986;
      width: min(390px, calc(100vw - 24px));
      max-height: min(560px, calc(100vh - 120px));
      display: none;
      flex-direction: column;
      border-radius: 16px;
      background: rgba(11, 17, 32, 0.96);
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      border: 1px solid rgba(56, 189, 248, 0.35);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      color: #f1f5f9;
      overflow: hidden;
    }
    #iv-admin-drawer.open { display: flex; }
    .iv-drawer-list {
      overflow-y: auto;
      padding: 10px 12px;
      display: flex;
      flex-direction: column;
      gap: 8px;
      flex: 1;
    }
    .iv-ev-item {
      display: flex;
      gap: 10px;
      align-items: flex-start;
      padding: 10px 11px;
      border-radius: 11px;
      background: rgba(255, 255, 255, 0.035);
      border: 1px solid rgba(148, 163, 184, 0.16);
      cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    .iv-ev-item:hover {
      background: rgba(56, 189, 248, 0.08);
      border-color: rgba(56, 189, 248, 0.4);
    }
    .iv-ev-item.unread {
      border-color: rgba(56, 189, 248, 0.55);
      background: rgba(14, 165, 233, 0.09);
    }
    @media print {
      #iv-admin-toast-stack, #iv-admin-bell-fab, #iv-admin-drawer, #modal-nueva-solicitud-alerta {
        display: none !important;
      }
    }
  `;
  document.head.appendChild(st);
}

function _ensureUI() {
  if (typeof document === 'undefined' || !document.body) return;
  _injectStyles();

  if (!document.getElementById('iv-admin-toast-stack')) {
    const stack = document.createElement('div');
    stack.id = 'iv-admin-toast-stack';
    document.body.appendChild(stack);
  }

  if (!document.getElementById('iv-admin-bell-fab')) {
    const fab = document.createElement('button');
    fab.id = 'iv-admin-bell-fab';
    fab.type = 'button';
    fab.title = 'Centro de Alertas y Actividad en Vivo';
    fab.innerHTML = `<span>🔔</span><span id="iv-admin-bell-badge">0</span>`;
    fab.addEventListener('click', () => {
      _drawerOpen = !_drawerOpen;
      const drawer = document.getElementById('iv-admin-drawer');
      if (drawer) drawer.classList.toggle('open', _drawerOpen);
      if (_drawerOpen) {
        _renderDrawerList();
        _markAllRead();
      }
    });
    document.body.appendChild(fab);
  }

  if (!document.getElementById('iv-admin-drawer')) {
    const drawer = document.createElement('div');
    drawer.id = 'iv-admin-drawer';
    drawer.innerHTML = `
      <div style="padding:12px 14px;border-bottom:1px solid rgba(148,163,184,0.2);display:flex;align-items:center;justify-content:space-between;gap:8px;background:rgba(15,23,42,0.85);">
        <div>
          <div style="font-size:13.5px;font-weight:800;color:#fff;display:flex;align-items:center;gap:6px;">
            <span>📡</span><span>Actividad en Vivo</span>
          </div>
          <div style="font-size:11px;color:#94a3b8;">Alertas sonoras y registro en tiempo real</div>
        </div>
        <button id="iv-drawer-close" type="button" style="background:rgba(255,255,255,0.08);border:none;color:#cbd5e1;width:28px;height:28px;border-radius:8px;cursor:pointer;font-size:14px;">✕</button>
      </div>
      <div style="padding:8px 12px;border-bottom:1px solid rgba(148,163,184,0.14);display:flex;align-items:center;gap:6px;flex-wrap:wrap;background:rgba(15,23,42,0.5);">
        <button id="iv-btn-toggle-sound" type="button" style="font-size:11px;font-weight:700;padding:4px 9px;border-radius:7px;border:1px solid rgba(56,189,248,0.4);background:rgba(56,189,248,0.12);color:#38bdf8;cursor:pointer;"></button>
        <button id="iv-btn-test-sound" type="button" style="font-size:11px;font-weight:700;padding:4px 9px;border-radius:7px;border:1px solid rgba(16,185,129,0.4);background:rgba(16,185,129,0.12);color:#6ee7b7;cursor:pointer;">🔊 Probar sonido</button>
        <button id="iv-btn-mark-read" type="button" style="font-size:11px;font-weight:600;padding:4px 9px;border-radius:7px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#cbd5e1;cursor:pointer;margin-left:auto;">✓ Marcar leídas</button>
      </div>
      <div id="iv-drawer-list" class="iv-drawer-list">
        <div style="text-align:center;color:#94a3b8;font-size:12px;padding:24px 10px;">Sin actividad registrada aún.</div>
      </div>
    `;
    document.body.appendChild(drawer);

    document.getElementById('iv-drawer-close')?.addEventListener('click', () => {
      _drawerOpen = false;
      drawer.classList.remove('open');
    });
    document.getElementById('iv-btn-toggle-sound')?.addEventListener('click', () => {
      _soundMuted = !_soundMuted;
      try { localStorage.setItem(MUTE_KEY, _soundMuted ? '1' : '0'); } catch (_) {}
      _updateSoundButton();
    });
    document.getElementById('iv-btn-test-sound')?.addEventListener('click', () => {
      const prev = _soundMuted;
      _soundMuted = false;
      try { localStorage.setItem(MUTE_KEY, '0'); } catch (_) {}
      _updateSoundButton();
      playAdminEventSound('registro_cliente');
      _showToast({
        tipo: 'info',
        titulo: prev ? 'Sonido activado correctamente' : 'Prueba de alerta sonora OK',
        detalle: 'Recibirás alertas aquí por registros, ingresos, solicitudes, calificaciones y lectura de facturas.',
        meta: {}
      });
    });
    document.getElementById('iv-btn-mark-read')?.addEventListener('click', () => {
      _markAllRead();
    });
    _updateSoundButton();
  }
}

function _updateSoundButton() {
  const btn = document.getElementById('iv-btn-toggle-sound');
  if (!btn) return;
  if (_soundMuted) {
    btn.textContent = '🔇 Silenciado';
    btn.style.color = '#fda4af';
    btn.style.borderColor = 'rgba(244,63,94,0.45)';
    btn.style.background = 'rgba(244,63,94,0.12)';
  } else {
    btn.textContent = '🔊 Sonido activo';
    btn.style.color = '#38bdf8';
    btn.style.borderColor = 'rgba(56,189,248,0.4)';
    btn.style.background = 'rgba(56,189,248,0.12)';
  }
}

function _navigateForEvent(ev) {
  const m = ev?.meta || {};
  if (ev.tipo === 'factura_leida' || ev.tipo === 'factura_emitida') {
    window.location.href = m.solicitudId ? `factura.html?id=${encodeURIComponent(m.solicitudId)}` : 'admin.html?tab=facturas';
  } else if (ev.tipo === 'registro_cliente' || ev.tipo === 'login_cliente') {
    window.location.href = 'admin.html?tab=clientes';
  } else if (ev.tipo === 'registro_tecnico' || ev.tipo === 'login_tecnico') {
    window.location.href = 'admin.html?tab=tecnicos';
  } else if (ev.tipo === 'nueva_solicitud' || ev.tipo === 'nueva_valoracion') {
    if (m.solicitudId && typeof window.verDetalles === 'function') {
      window.verDetalles(m.solicitudId);
    } else {
      window.location.href = m.solicitudId ? `admin.html?abrir=${encodeURIComponent(m.solicitudId)}` : 'admin.html?tab=solicitudes';
    }
  }
}

function _showToast(ev) {
  _ensureUI();
  const stack = document.getElementById('iv-admin-toast-stack');
  if (!stack) return;

  const st = EVENT_STYLES[ev.tipo] || EVENT_STYLES.info;
  const card = document.createElement('div');
  card.className = 'iv-admin-toast';
  card.style.border = `1px solid ${st.border}`;
  card.style.borderLeft = `4px solid ${st.color}`;
  card.innerHTML = `
    <div style="width:36px;height:36px;border-radius:10px;background:${st.bg};border:1px solid ${st.border};display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">
      ${st.icon}
    </div>
    <div style="flex:1;min-width:0;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:2px;">
        <span style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:0.6px;color:${st.color};">${_escapeHtml(st.label)}</span>
        <button type="button" class="iv-t-close" style="background:none;border:none;color:#94a3b8;font-size:12px;cursor:pointer;padding:0 2px;">✕</button>
      </div>
      <div style="font-size:12.8px;font-weight:700;color:#fff;line-height:1.3;">${_escapeHtml(ev.titulo || '')}</div>
      ${ev.detalle ? `<div style="font-size:11.6px;color:#cbd5e1;margin-top:2px;line-height:1.35;">${_escapeHtml(ev.detalle)}</div>` : ''}
    </div>
  `;

  const removeCard = () => {
    if (card.classList.contains('leaving')) return;
    card.classList.add('leaving');
    setTimeout(() => card.remove(), 260);
  };

  card.querySelector('.iv-t-close')?.addEventListener('click', (e) => {
    e.stopPropagation();
    removeCard();
  });
  card.addEventListener('click', () => {
    removeCard();
    _navigateForEvent(ev);
  });

  stack.prepend(card);
  while (stack.children.length > 4) {
    stack.lastElementChild?.remove();
  }
  setTimeout(removeCard, 9000);
}

function _renderDrawerList() {
  const listEl = document.getElementById('iv-drawer-list');
  if (!listEl) return;

  if (!_eventsList.length) {
    listEl.innerHTML = `<div style="text-align:center;color:#94a3b8;font-size:12px;padding:26px 10px;">Aún no hay eventos registrados.<br/>Cuando un usuario ingrese, se registre, solicite, califique o lea una factura aparecerá aquí.</div>`;
    return;
  }

  const lastSeen = _getLastSeenMs();
  listEl.innerHTML = _eventsList.map(ev => {
    const st = EVENT_STYLES[ev.tipo] || EVENT_STYLES.info;
    const ms = _getEventMs(ev);
    const unread = ms > lastSeen && !ev.leido;
    return `
      <div class="iv-ev-item ${unread ? 'unread' : ''}" data-ev-id="${_escapeHtml(ev.id)}">
        <div style="width:32px;height:32px;border-radius:9px;background:${st.bg};border:1px solid ${st.border};display:flex;align-items:center;justify-content:center;font-size:15px;flex-shrink:0;">
          ${st.icon}
        </div>
        <div style="flex:1;min-width:0;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">
            <span style="font-size:10px;font-weight:800;text-transform:uppercase;color:${st.color};letter-spacing:0.4px;">${_escapeHtml(st.label)}</span>
            <span style="font-size:10.5px;color:#94a3b8;white-space:nowrap;">${_timeAgo(ms)}</span>
          </div>
          <div style="font-size:12.2px;font-weight:700;color:#fff;margin-top:2px;">${_escapeHtml(ev.titulo || '')}</div>
          ${ev.detalle ? `<div style="font-size:11.3px;color:#cbd5e1;margin-top:1px;line-height:1.35;">${_escapeHtml(ev.detalle)}</div>` : ''}
        </div>
      </div>`;
  }).join('');

  listEl.querySelectorAll('.iv-ev-item').forEach(el => {
    el.addEventListener('click', () => {
      const ev = _eventsList.find(x => x.id === el.dataset.evId);
      if (ev) _navigateForEvent(ev);
    });
  });
}

function _updateBadge() {
  const badge = document.getElementById('iv-admin-bell-badge');
  const fab = document.getElementById('iv-admin-bell-fab');
  if (!badge || !fab) return;
  const lastSeen = _getLastSeenMs();
  const count = _eventsList.filter(ev => _getEventMs(ev) > lastSeen && !ev.leido).length;
  if (count > 0) {
    badge.style.display = 'flex';
    badge.textContent = count > 99 ? '99+' : String(count);
    fab.classList.add('has-unread');
  } else {
    badge.style.display = 'none';
    fab.classList.remove('has-unread');
  }
}

function _markAllRead() {
  _setLastSeenNow();
  const unreadDocs = _eventsList.filter(ev => !ev.leido && ev.id);
  unreadDocs.slice(0, 15).forEach(ev => {
    ev.leido = true;
    updateDoc(doc(db, COLS.adminEvents, ev.id), { leido: true }).catch(() => {});
  });
  _updateBadge();
  _renderDrawerList();
}

function _tocarAlarma() {
  if (!_soundMuted) playAlarmSound();
}

function _mostrarModalAlerta(datos) {
  let modal = document.getElementById('modal-nueva-solicitud-alerta');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'modal-nueva-solicitud-alerta';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.72);backdrop-filter:blur(4px);z-index:99995;display:flex;align-items:center;justify-content:center;';
    modal.innerHTML = `
      <div style="background:linear-gradient(145deg,#0f172a,#1e293b);border:1px solid rgba(56,189,248,0.45);border-radius:16px;padding:2rem;max-width:390px;width:90%;text-align:center;box-shadow:0 24px 60px rgba(0,0,0,0.7);">
        <div style="font-size:3rem;margin-bottom:0.75rem;">🔔</div>
        <h2 style="color:#fff;font-size:1.3rem;margin-bottom:1rem;">¡Nueva Solicitud Recibida!</h2>
        <div id="alerta-contenido" style="background:rgba(0,0,0,0.35);border-radius:10px;padding:1rem;text-align:left;margin-bottom:1.5rem;font-size:0.9rem;color:#e2e8f0;line-height:1.5;"></div>
        <div style="display:flex;gap:0.75rem;justify-content:center;">
          <button id="alerta-ver" style="background:linear-gradient(135deg,#0ea5e9,#2563eb);color:#fff;border:none;padding:0.65rem 1.5rem;border-radius:8px;cursor:pointer;font-size:0.9rem;font-weight:700;">📋 Ver Solicitud</button>
          <button id="alerta-cerrar" style="background:transparent;color:#cbd5e1;border:1px solid #475569;padding:0.65rem 1.3rem;border-radius:8px;cursor:pointer;font-size:0.9rem;">Cerrar</button>
        </div>
      </div>`;
    document.body.appendChild(modal);
  }

  const urgLabel = datos.urgencia === 'alta' ? '🔴 ALTA' : datos.urgencia === 'media' ? '🟡 MEDIA' : '🟢 BAJA';
  document.getElementById('alerta-contenido').innerHTML =
    `<p>👤 <strong>Cliente:</strong> ${_escapeHtml(datos.nombre || '—')}</p>
     <p>📱 <strong>WhatsApp:</strong> <span style="color:#68d391">${_escapeHtml(datos.whatsapp || '—')}</span></p>
     <p>⚡ <strong>Urgencia:</strong> ${urgLabel}</p>
     <p>🔧 <strong>Servicio:</strong> ${_escapeHtml(datos.servicio || '—')}</p>`;

  modal.style.display = 'flex';

  document.getElementById('alerta-ver').onclick = () => {
    modal.style.display = 'none';
    if (window.verDetalles) {
      window.verDetalles(datos.id);
    } else {
      window.location.href = `admin.html?abrir=${encodeURIComponent(datos.id)}`;
    }
  };

  document.getElementById('alerta-cerrar').onclick = () => {
    modal.style.display = 'none';
  };
}

function _alertarNuevaSolicitud(datos) {
  _tocarAlarma();
  _mostrarModalAlerta(datos);
  _showToast({
    tipo: 'nueva_solicitud',
    titulo: `Nueva solicitud de ${datos.nombre || 'Cliente'}`,
    detalle: `${datos.servicio || 'Servicio técnico'} (${datos.urgencia || 'Normal'})`,
    meta: { solicitudId: datos.id }
  });
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification('⚡ Nueva Solicitud de Asistencia', {
        body: `${datos.nombre} — ${datos.servicio} (${datos.urgencia || 'Normal'})`,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-192.png',
        vibrate: [400, 150, 400, 150, 600],
        tag: 'nueva-solicitud-' + datos.id
      });
    } catch (_) {}
  }
}

function _alertarEventoActividad(ev) {
  // Evitar doble alarma si ya lo disparó el listener de solicitudes
  if (ev.tipo !== 'nueva_solicitud') {
    if (!_soundMuted) playAdminEventSound(ev.tipo);
    _showToast(ev);
    if ('Notification' in window && Notification.permission === 'granted') {
      const st = EVENT_STYLES[ev.tipo] || EVENT_STYLES.info;
      try {
        new Notification(`${st.icon} ${st.label}: ${ev.titulo}`, {
          body: ev.detalle || 'Actividad en Informáticos Venezuela',
          icon: '/icons/icon-192.png',
          tag: 'admin-ev-' + ev.id
        });
      } catch (_) {}
    }
  }
}

let unsubscribeNotifs = null;
let unsubscribeEvents = null;

export function initGlobalAdminNotifications() {
  _ensureUI();

  if ('Notification' in window && Notification.permission === 'default') {
    try { Notification.requestPermission().catch(() => {}); } catch (_) {}
  }

  // 1. Escuchar nuevas solicitudes urgentes (modal de despacho + alarma)
  if (!unsubscribeNotifs) {
    const qSol = query(collection(db, COLS.solicitudes), orderBy('timestamp', 'desc'), limit(5));
    unsubscribeNotifs = onSnapshot(qSol, snap => {
      const ahora = Date.now();
      snap.docChanges().forEach(change => {
        const id = change.doc.id;
        const data = change.doc.data();
        if (data.tipoRegistro === 'factura_directa') return;

        if ((change.type === 'added' || change.type === 'modified') && !data.leida && !_notifSeenIds.has(id)) {
          _notifSeenIds.add(id);
          if (!_initialLoad) {
            _alertarNuevaSolicitud({ ...data, id });
          } else if (data.timestamp) {
            const docMs = data.timestamp.toDate ? data.timestamp.toDate().getTime() : 0;
            if (ahora - docMs < 60000) _alertarNuevaSolicitud({ ...data, id });
          }
        }
      });
      _initialLoad = false;
    }, err => console.warn('[AdminNotifs] Solicitudes listener:', err));
  }

  // 2. Escuchar TODA la actividad en tiempo real (registros, logins, calificaciones, facturas leídas, etc.)
  if (!unsubscribeEvents) {
    const qEv = query(collection(db, COLS.adminEvents), orderBy('timestamp', 'desc'), limit(35));
    unsubscribeEvents = onSnapshot(qEv, snap => {
      const ahora = Date.now();
      _eventsList = snap.docs.map(d => ({ ...d.data(), id: d.id }));

      snap.docChanges().forEach(change => {
        const id = change.doc.id;
        if (change.type === 'added' && !_eventSeenIds.has(id)) {
          _eventSeenIds.add(id);
          const ev = { ...change.doc.data(), id };
          if (!_eventsInitialLoad) {
            _alertarEventoActividad(ev);
          } else {
            const evMs = _getEventMs(ev);
            if (evMs && ahora - evMs < 45000 && !ev.leido) {
              _alertarEventoActividad(ev);
            }
          }
        }
      });

      _eventsInitialLoad = false;
      _updateBadge();
      if (_drawerOpen) _renderDrawerList();
    }, err => console.warn('[AdminNotifs] Events listener:', err));
  }
}
