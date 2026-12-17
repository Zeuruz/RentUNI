// RentUni v4 — Lógica Principal (Firebase Firestore Tiempo Real + Persistencia Offline + NIP por Usuario)

const MESES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const SESSION_KEY = 'rentuni_active_user_id';

const state = {
  currentDate: new Date(),
  activeTab: 'view-cobros',
  beneficiariosUnlocked: false,
  usuariosUnlocked: false,
  currentUserId: localStorage.getItem(SESSION_KEY) || null,
  selectedProfileId: null
};

function getCurrentUser() {
  const users = window.rentUniData.usuarios || [];
  return users.find((u) => u.id === state.currentUserId) || null;
}

function isAdminUser() {
  const u = getCurrentUser();
  return Boolean(u && u.rol === 'admin');
}

function isServicioVariable(srv) {
  if (typeof srv.esVariable === 'boolean') return srv.esVariable;
  const n = (srv.nombre || '').toLowerCase();
  if (n.includes('agua') || n.includes('luz') || n.includes('cfe') || n.includes('gas')) return true;
  return Number(srv.montoBase) === 0;
}

function getPeriodoKey(date = state.currentDate) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function formatPeriodoHumano(periodoKey) {
  const [y, m] = periodoKey.split('-');
  return `${MESES_ES[parseInt(m, 10) - 1]} ${y}`;
}

function formatMoney(num) {
  return (Number(num) || 0).toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return 'hace un momento';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `hace ${diffMin} min`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `hace ${diffHr} h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return 'ayer';
  return `hace ${diffDay} días`;
}

function escapeHTML(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg) {
  const toast = document.getElementById('glassToast');
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => toast.classList.remove('show'), 2500);
}

// ==================== INICIALIZACIÓN ====================
document.addEventListener('DOMContentLoaded', () => {
  registerServiceWorker();
  bindGlobalEvents();

  // Escuchar cambios en tiempo real desde Firestore (y caché offline)
  suscribirDatosEnTiempoReal(({ fromCache, hasPending, error }) => {
    const syncPill = document.getElementById('syncStatusPill');
    if (error) {
      syncPill.textContent = 'Sin conexión';
      syncPill.classList.add('offline');
    } else if (hasPending) {
      syncPill.textContent = 'Subiendo...';
      syncPill.classList.add('offline');
    } else if (fromCache) {
      syncPill.textContent = 'Offline';
      syncPill.classList.add('offline');
    } else {
      syncPill.textContent = 'En vivo';
      syncPill.classList.remove('offline');
    }

    renderAuthScreen();
    if (getCurrentUser()) {
      document.getElementById('authOverlay').classList.add('hidden');
      renderAll();
    }
  });
});

function registerServiceWorker() {
  const swLabel = document.getElementById('swStatusText');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js')
      .then(() => { if (swLabel) swLabel.textContent = 'Activo (Offline listo)'; })
      .catch(() => { if (swLabel) { swLabel.textContent = 'Modo local'; swLabel.className = 'text-amber'; } });
  } else if (swLabel) {
    swLabel.textContent = 'No soportado';
  }
}

function bindGlobalEvents() {
  document.getElementById('btnPrevMonth').addEventListener('click', () => {
    state.currentDate = new Date(state.currentDate.getFullYear(), state.currentDate.getMonth() - 1, 1);
    renderAll();
  });

  document.getElementById('btnNextMonth').addEventListener('click', () => {
    state.currentDate = new Date(state.currentDate.getFullYear(), state.currentDate.getMonth() + 1, 1);
    renderAll();
  });

  document.getElementById('btnQuickToday').addEventListener('click', () => {
    state.currentDate = new Date();
    renderAll();
    showToast('Mes actual seleccionado');
  });

  document.getElementById('btnCurrentUserChip').addEventListener('click', () => {
    state.currentUserId = null;
    localStorage.removeItem(SESSION_KEY);
    state.selectedProfileId = null;
    renderAuthScreen();
    document.getElementById('authOverlay').classList.remove('hidden');
  });

  document.getElementById('btnAuthBack').addEventListener('click', () => {
    state.selectedProfileId = null;
    document.getElementById('authNipInput').value = '';
    document.getElementById('authErrorMsg').textContent = '';
    renderAuthScreen();
  });

  document.getElementById('btnAuthSubmit').addEventListener('click', handleAuthSubmit);
  document.getElementById('authNipInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleAuthSubmit();
  });

  document.querySelectorAll('.dock-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.target;
      state.activeTab = target;
      document.querySelectorAll('.dock-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      document.querySelectorAll('.tab-view').forEach((v) => v.classList.remove('active'));
      document.getElementById(target).classList.add('active');
      document.getElementById('mainScrollArea').scrollTop = 0;
    });
  });

  document.getElementById('btnNuevoLocal').addEventListener('click', openNuevoLocalSheet);
  document.getElementById('btnNuevoGastoEventual').addEventListener('click', openNuevoGastoEventualSheet);

  document.getElementById('btnToggleEditUsuarios').addEventListener('click', () => {
    state.usuariosUnlocked = !state.usuariosUnlocked;
    const btn = document.getElementById('btnToggleEditUsuarios');
    btn.classList.toggle('unlocked', state.usuariosUnlocked);
    btn.innerHTML = state.usuariosUnlocked
      ? '<span class="lock-icon">🔓</span> Edición activa'
      : '<span class="lock-icon">🔒</span> Desbloquear';
    renderAjustesUsuarios();
  });

  document.getElementById('btnToggleEditBeneficiarios').addEventListener('click', () => {
    state.beneficiariosUnlocked = !state.beneficiariosUnlocked;
    const btn = document.getElementById('btnToggleEditBeneficiarios');
    btn.classList.toggle('unlocked', state.beneficiariosUnlocked);
    btn.innerHTML = state.beneficiariosUnlocked
      ? '<span class="lock-icon">🔓</span> Edición activa'
      : '<span class="lock-icon">🔒</span> Desbloquear';
    renderAjustesBeneficiarios();
  });

  document.getElementById('btnExportJSON').addEventListener('click', () => {
    const backup = exportarRespaldoJSON();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RentUni_Respaldo_${getPeriodoKey()}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Respaldo JSON descargado');
  });

  document.getElementById('inputImportJSON').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const u = getCurrentUser();
      await importarRespaldoJSON(parsed, u ? u.nombre : 'Usuario');
      renderAll();
      showToast('Respaldo subido a la nube con éxito');
    } catch (err) {
      alert('Error al importar respaldo: ' + err.message);
    } finally {
      e.target.value = '';
    }
  });

  document.getElementById('btnCloseSheet').addEventListener('click', closeSheet);
  document.getElementById('bottomSheetBackdrop').addEventListener('click', closeSheet);
  setupSheetSwipeToClose();
}

// ==================== AUTENTICACIÓN CON 4 PERFILES Y NIP ====================
function renderAuthScreen() {
  const grid = document.getElementById('authProfilesGrid');
  const nipSec = document.getElementById('authNipSection');
  const users = window.rentUniData.usuarios || [];

  if (state.selectedProfileId) {
    const u = users.find((x) => x.id === state.selectedProfileId);
    if (!u) { state.selectedProfileId = null; return renderAuthScreen(); }
    grid.style.display = 'none';
    nipSec.style.display = 'block';
    document.getElementById('authSelectedName').textContent = `${u.nombre}${u.rol === 'admin' ? ' (Admin)' : ''}`;
    document.getElementById('authNipHint').textContent = u.nip
      ? 'Ingresa tu NIP de 4 dígitos'
      : 'Primera vez: crea tu NIP de 4 dígitos';
    document.getElementById('btnAuthSubmit').textContent = u.nip ? 'Entrar' : 'Guardar NIP y entrar';
    setTimeout(() => document.getElementById('authNipInput').focus(), 100);
    return;
  }

  grid.style.display = 'grid';
  nipSec.style.display = 'none';
  grid.innerHTML = users
    .map((u) => `
      <div class="profile-tile" data-pick-user="${u.id}">
        <div class="profile-avatar" style="background:${u.color || '#38bdf8'};">
          ${escapeHTML((u.nombre || 'U').charAt(0).toUpperCase())}
        </div>
        <div class="profile-name">${escapeHTML(u.nombre)}</div>
        <div class="profile-role">${u.rol === 'admin' ? 'Admin · Cobros' : 'Servicios y Vista'}</div>
      </div>
    `)
    .join('');

  grid.querySelectorAll('[data-pick-user]').forEach((el) => {
    el.addEventListener('click', () => {
      state.selectedProfileId = el.dataset.pickUser;
      document.getElementById('authNipInput').value = '';
      document.getElementById('authErrorMsg').textContent = '';
      renderAuthScreen();
    });
  });
}

async function handleAuthSubmit() {
  const users = window.rentUniData.usuarios || [];
  const u = users.find((x) => x.id === state.selectedProfileId);
  const nipVal = document.getElementById('authNipInput').value.trim();
  const errEl = document.getElementById('authErrorMsg');

  if (!/^\d{4}$/.test(nipVal)) {
    errEl.textContent = 'El NIP debe tener exactamente 4 números.';
    return;
  }

  if (!u.nip) {
    // Crear NIP por primera vez
    u.nip = nipVal;
    await guardarEnNube(`Configuró su NIP de acceso`, u.nombre);
    showToast(`¡Bienvenido, ${u.nombre}!`);
  } else if (u.nip !== nipVal) {
    errEl.textContent = 'NIP incorrecto. Intenta de nuevo.';
    return;
  }

  state.currentUserId = u.id;
  localStorage.setItem(SESSION_KEY, u.id);
  document.getElementById('authOverlay').classList.add('hidden');
  renderAll();
}

// ==================== RENDERIZADO PRINCIPAL ====================
function renderAll() {
  const periodo = getPeriodoKey();
  document.getElementById('currentPeriodLabel').textContent = formatPeriodoHumano(periodo);

  const user = getCurrentUser();
  const chip = document.getElementById('btnCurrentUserChip');
  if (user && chip) chip.textContent = `👤 ${user.nombre.split(' ')[0]}`;

  const d = window.rentUniData;
  const locales = [...(d.locales || [])].sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const pagos = (d.pagos || []).filter((p) => p.periodo === periodo);
  const servicios = [...(d.servicios || [])].sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const gastosReg = (d.gastos_registro || []).filter((g) => g.periodo === periodo);
  const beneficiarios = [...(d.beneficiarios || [])].sort((a, b) => (a.orden || 0) - (b.orden || 0));
  const entregas = (d.reparto_entregas || []).filter((e) => e.periodo === periodo);

  renderCobrosView(periodo, locales, pagos);
  renderServiciosView(periodo, servicios, gastosReg, beneficiarios);
  renderRepartoView(periodo, pagos, servicios, gastosReg, beneficiarios, entregas);
  renderActividadView();
  renderAjustesUsuarios();
  renderAjustesBeneficiarios(beneficiarios);
}

// ==================== VISTA 1: COBROS (SOLO ADMIN EDITA, TODOS VEN) ====================
function renderCobrosView(periodo, locales, pagos) {
  const admin = isAdminUser();
  document.getElementById('cobrosRoleBanner').style.display = admin ? 'none' : 'flex';
  document.getElementById('btnNuevoLocal').style.display = admin ? 'inline-flex' : 'none';

  const pagosPorLocal = new Map();
  pagos.forEach((p) => {
    if (!pagosPorLocal.has(p.localId)) pagosPorLocal.set(p.localId, []);
    pagosPorLocal.get(p.localId).push(p);
  });

  let totalEsperado = 0, totalRecaudado = 0, activosCount = 0, liquidadosCount = 0;

  locales.forEach((loc) => {
    const listaPagos = pagosPorLocal.get(loc.id) || [];
    const abonadoLocal = listaPagos.reduce((acc, item) => acc + (Number(item.montoPagado) || 0), 0);
    const rentaBase = Number(loc.montoRenta) || 0;

    if (loc.estado === 'activo') {
      activosCount++;
      totalEsperado += rentaBase;
      totalRecaudado += abonadoLocal;
      if (abonadoLocal >= rentaBase - 0.01 && rentaBase > 0) liquidadosCount++;
    } else if (abonadoLocal > 0) {
      totalRecaudado += abonadoLocal;
    }
  });

  const pct = totalEsperado > 0 ? Math.min(100, Math.round((totalRecaudado / totalEsperado) * 100)) : 0;
  const faltante = Math.max(0, totalEsperado - totalRecaudado);

  document.getElementById('cobrosTotalRecaudado').textContent = formatMoney(totalRecaudado);
  document.getElementById('cobrosTotalEsperado').textContent = formatMoney(totalEsperado);
  document.getElementById('cobrosProgressFill').style.width = `${pct}%`;
  document.getElementById('cobrosContadorBadge').textContent = `${liquidadosCount} de ${activosCount} liquidados`;
  document.getElementById('cobrosFaltanteLabel').textContent =
    faltante > 0.01 ? `Faltan ${formatMoney(faltante)}` : '¡Mes completado!';

  const container = document.getElementById('localesListContainer');
  container.innerHTML = locales
    .map((loc) => {
      const listaPagos = pagosPorLocal.get(loc.id) || [];
      const abonadoLocal = listaPagos.reduce((acc, item) => acc + (Number(item.montoPagado) || 0), 0);
      const rentaBase = Number(loc.montoRenta) || 0;
      const saldoRestante = Math.max(0, rentaBase - abonadoLocal);

      const isTemporal = loc.estado === 'temporal';
      const isLiquidado = !isTemporal && abonadoLocal >= rentaBase - 0.01 && rentaBase > 0;
      const isParcial = !isTemporal && abonadoLocal > 0 && !isLiquidado;

      let cardClass = 'item-glass-card ', orbIcon = '•', badgeHTML = '', displayPrice = formatMoney(rentaBase);

      if (isTemporal) {
        cardClass += 'is-temporal'; orbIcon = '⏸';
        badgeHTML = `<span class="status-badge badge-temporal">Desocupado temporalmente</span>`;
      } else if (isLiquidado) {
        cardClass += 'is-paid'; orbIcon = '✓'; displayPrice = formatMoney(abonadoLocal);
        badgeHTML = listaPagos.length > 1
          ? `<span class="status-badge badge-paid">Liquidado · ${listaPagos.length} pagos</span>`
          : `<span class="status-badge badge-paid">Pagado · ${listaPagos[0].metodoPago === 'transferencia' ? 'Transferencia' : listaPagos[0].metodoPago === 'efectivo' ? 'Efectivo' : 'Otro'}</span>`;
      } else if (isParcial) {
        cardClass += 'is-partial'; orbIcon = '½'; displayPrice = `${formatMoney(abonadoLocal)} / ${formatMoney(rentaBase)}`;
        badgeHTML = `<span class="status-badge badge-partial">Abono (${listaPagos.length}) · Resta ${formatMoney(saldoRestante)}</span>`;
      } else {
        cardClass += 'is-pending'; orbIcon = '$';
        badgeHTML = `<span class="status-badge badge-pending">Pendiente</span>`;
      }

      return `
        <div class="${cardClass}" data-local-id="${loc.id}">
          <div class="item-left">
            <div class="status-orb">${orbIcon}</div>
            <div class="item-info">
              <div class="item-title">${escapeHTML(loc.nombre)}</div>
              <div class="item-sub">${escapeHTML(loc.inquilino || 'Sin inquilino asignado')}</div>
            </div>
          </div>
          <div class="item-right">
            <div class="item-price">${displayPrice}</div>
            ${badgeHTML}
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('.item-glass-card').forEach((card) => {
    card.addEventListener('click', () => {
      const id = Number(card.dataset.localId);
      const loc = locales.find((l) => l.id === id);
      openLocalActionSheet(loc, pagosPorLocal.get(id) || [], periodo);
    });
  });

  // Mini tarjeta de última actividad
  const log = window.rentUniData.actividad || [];
  const lastEl = document.getElementById('lastActivityMini');
  if (log.length) {
    const last = log[0];
    lastEl.innerHTML = `<strong>Última actividad:</strong> ${escapeHTML(last.usuario)} — ${escapeHTML(last.texto)} <span style="opacity:0.7;">(${formatRelativeTime(last.fecha)})</span>`;
  } else {
    lastEl.innerHTML = `<strong>Actividad:</strong> Sin movimientos registrados aún.`;
  }
}

function openLocalActionSheet(local, listaPagos, periodo) {
  const admin = isAdminUser();
  const isTemporal = local.estado === 'temporal';
  const rentaBase = Number(local.montoRenta) || 0;
  const abonadoTotal = listaPagos.reduce((acc, p) => acc + (Number(p.montoPagado) || 0), 0);
  const saldoRestante = Math.max(0, rentaBase - abonadoTotal);
  const isLiquidado = !isTemporal && abonadoTotal >= rentaBase - 0.01 && rentaBase > 0;
  const tieneAbonosPrevios = listaPagos.length > 0;

  let html = '';

  if (tieneAbonosPrevios) {
    const movimientosHTML = listaPagos
      .map((p, idx) => {
        const metodoTxt = p.metodoPago === 'transferencia' ? 'Transferencia' : p.metodoPago === 'efectivo' ? 'Efectivo' : 'Otro';
        const fechaTxt = new Date(p.fechaPago).toLocaleDateString('es-MX', { day: '2-digit', month: 'short' });
        return `
          <div class="abono-item-row">
            <div>
              <strong>Pago #${idx + 1}: ${formatMoney(p.montoPagado)}</strong>
              <div class="item-sub">${metodoTxt} · ${fechaTxt}${p.registradoPor ? ` · por ${escapeHTML(p.registradoPor)}` : ''}</div>
            </div>
            ${admin ? `<button type="button" class="abono-del-btn" data-del-pago-id="${p.id}">Eliminar</button>` : ''}
          </div>
        `;
      })
      .join('');

    html += `
      <div class="glass-card" style="margin-bottom:14px; background:rgba(16,185,129,0.1); border-color:rgba(16,185,129,0.3);">
        <div class="info-row"><span>Abonado en ${formatPeriodoHumano(periodo)}</span><strong class="text-emerald">${formatMoney(abonadoTotal)} de ${formatMoney(rentaBase)}</strong></div>
        <div class="info-row"><span>Estado</span><strong>${saldoRestante > 0.01 ? `Resta ${formatMoney(saldoRestante)}` : 'Liquidado ✓'}</strong></div>
        <div class="mt-10">${movimientosHTML}</div>
      </div>
    `;
  }

  if (!admin) {
    html += `<div class="role-banner">🔒 Vista de solo lectura. Solo <strong>Mamá</strong> puede registrar o modificar cobros de locales.</div>`;
    openSheet(local.nombre, html);
    return;
  }

  if (isTemporal) {
    html += `<div class="glass-card" style="border-style:dashed; margin-bottom:14px;"><p class="card-desc">Local marcado como <strong>Desocupado temporalmente</strong>.</p></div>`;
  } else if (!isLiquidado) {
    const montoSugerido = saldoRestante > 0 ? saldoRestante : rentaBase;
    html += `
      <div class="mode-switch-pills">
        <button type="button" class="mode-pill-btn active" id="btnModeCompleto">${tieneAbonosPrevios ? `Liquidar resta (${formatMoney(montoSugerido)})` : `Pago completo (${formatMoney(montoSugerido)})`}</button>
        <button type="button" class="mode-pill-btn" id="btnModeParcial">Abono parcial (2+ pagos)</button>
      </div>
      <div class="form-group">
        <label class="form-label" id="lblMontoCobro">Monto a cobrar — Precio protegido</label>
        <input type="number" step="0.01" id="inputMontoCobro" class="glass-input" value="${montoSugerido.toFixed(2)}" disabled />
      </div>
      <div class="form-group">
        <label class="form-label">Método de pago</label>
        <div class="method-pills-grid" id="metodoPagoGrid">
          <div class="method-pill selected" data-metodo="transferencia">Transferencia</div>
          <div class="method-pill" data-metodo="efectivo">Efectivo</div>
          <div class="method-pill" data-metodo="otro">Otro</div>
        </div>
      </div>
      <div id="slideCobroContainer"></div>
    `;
  }

  html += `
    <div class="protected-edit-box">
      <button type="button" id="btnToggleLocalEdit" class="lock-toggle-btn"><span>🔒</span> Editar precio, datos o suspensión temporal</button>
      <div id="localEditDrawer" class="protected-drawer">
        <div class="form-group"><label class="form-label">Nombre del local</label><input type="text" id="editLocalNombre" class="glass-input" value="${escapeHTML(local.nombre)}" /></div>
        <div class="form-group"><label class="form-label">Inquilino</label><input type="text" id="editLocalInquilino" class="glass-input" value="${escapeHTML(local.inquilino || '')}" /></div>
        <div class="form-group"><label class="form-label">Renta mensual base (MXN)</label><input type="number" step="0.01" id="editLocalMonto" class="glass-input" value="${rentaBase}" /></div>
        <div class="form-group">
          <label class="form-label">Disponibilidad</label>
          <select id="editLocalEstado" class="glass-select">
            <option value="activo" ${local.estado === 'activo' ? 'selected' : ''}>Activo (en renta)</option>
            <option value="temporal" ${local.estado === 'temporal' ? 'selected' : ''}>Desocupado temporalmente</option>
          </select>
        </div>
        <button type="button" id="btnSaveLocalChanges" class="glass-btn-primary">Guardar cambios</button>
      </div>
    </div>
  `;

  openSheet(local.nombre, html);

  document.querySelectorAll('[data-del-pago-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pagoId = Number(btn.dataset.delPagoId);
      window.rentUniData.pagos = window.rentUniData.pagos.filter((p) => p.id !== pagoId);
      await guardarEnNube(`Eliminó un pago de ${local.nombre}`, getCurrentUser().nombre);
      closeSheet();
      renderAll();
      showToast('Pago eliminado');
    });
  });

  if (!isTemporal && !isLiquidado) {
    const montoSugerido = saldoRestante > 0 ? saldoRestante : rentaBase;
    const inputMonto = document.getElementById('inputMontoCobro');
    const lblMonto = document.getElementById('lblMontoCobro');
    const btnCompleto = document.getElementById('btnModeCompleto');
    const btnParcial = document.getElementById('btnModeParcial');
    let metodoSeleccionado = 'transferencia';

    const actualizarSlider = (montoVal) => {
      mountSlideToConfirm('slideCobroContainer', {
        label: `Desliza para cobrar ${formatMoney(montoVal)}`,
        onConfirm: async () => {
          const valFinal = parseFloat(inputMonto.value);
          if (isNaN(valFinal) || valFinal <= 0) { showToast('Ingresa un monto mayor a $0'); return; }
          const uName = getCurrentUser().nombre;
          window.rentUniData.pagos.push({
            id: nextId(window.rentUniData.pagos),
            localId: local.id,
            periodo,
            montoPagado: valFinal,
            metodoPago: metodoSeleccionado,
            fechaPago: new Date().toISOString(),
            registradoPor: uName
          });
          await guardarEnNube(`Cobró ${formatMoney(valFinal)} en ${local.nombre}`, uName);
          closeSheet();
          renderAll();
          showToast(`Cobro registrado`);
        }
      });
    };

    actualizarSlider(montoSugerido);

    btnCompleto.addEventListener('click', () => {
      btnCompleto.classList.add('active'); btnParcial.classList.remove('active');
      inputMonto.value = montoSugerido.toFixed(2); inputMonto.disabled = true;
      lblMonto.textContent = 'Monto a cobrar — Precio protegido';
      actualizarSlider(montoSugerido);
    });

    btnParcial.addEventListener('click', () => {
      btnParcial.classList.add('active'); btnCompleto.classList.remove('active');
      inputMonto.disabled = false;
      const mitad = Math.round((montoSugerido / 2) * 100) / 100;
      inputMonto.value = mitad.toFixed(2);
      lblMonto.textContent = `Monto del abono (Máx. pendiente: ${formatMoney(montoSugerido)})`;
      inputMonto.focus();
      actualizarSlider(mitad);
    });

    inputMonto.addEventListener('input', () => {
      const labelEl = document.querySelector('#slideCobroContainer .slide-confirm-label');
      if (labelEl) labelEl.textContent = `Desliza para cobrar ${formatMoney(parseFloat(inputMonto.value) || 0)}`;
    });

    document.querySelectorAll('#metodoPagoGrid .method-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        document.querySelectorAll('#metodoPagoGrid .method-pill').forEach((p) => p.classList.remove('selected'));
        pill.classList.add('selected');
        metodoSeleccionado = pill.dataset.metodo;
      });
    });
  }

  document.getElementById('btnToggleLocalEdit').addEventListener('click', (e) => {
    const drawer = document.getElementById('localEditDrawer');
    const isOpen = drawer.classList.toggle('open');
    e.currentTarget.classList.toggle('unlocked', isOpen);
  });

  document.getElementById('btnSaveLocalChanges').addEventListener('click', async () => {
    const nombre = document.getElementById('editLocalNombre').value.trim();
    const inquilino = document.getElementById('editLocalInquilino').value.trim();
    const montoRenta = parseFloat(document.getElementById('editLocalMonto').value);
    const estado = document.getElementById('editLocalEstado').value;
    if (!nombre || isNaN(montoRenta) || montoRenta < 0) { showToast('Verifica los datos'); return; }

    const idx = window.rentUniData.locales.findIndex((l) => l.id === local.id);
    if (idx !== -1) {
      window.rentUniData.locales[idx] = { ...window.rentUniData.locales[idx], nombre, inquilino, montoRenta, estado };
    }
    await guardarEnNube(`Editó datos de ${nombre}`, getCurrentUser().nombre);
    closeSheet();
    renderAll();
    showToast('Local actualizado');
  });
}

function openNuevoLocalSheet() {
  if (!isAdminUser()) return;
  openSheet('Nuevo Local', `
    <div class="form-group"><label class="form-label">Nombre del nuevo local</label><input type="text" id="newLocalNombre" class="glass-input" placeholder="Ej. Local 4" /></div>
    <div class="form-group"><label class="form-label">Inquilino (opcional)</label><input type="text" id="newLocalInquilino" class="glass-input" placeholder="Nombre del arrendatario" /></div>
    <div class="form-group"><label class="form-label">Monto de renta mensual (MXN)</label><input type="number" step="0.01" id="newLocalMonto" class="glass-input" placeholder="5000.00" /></div>
    <button type="button" id="btnCrearLocal" class="glass-btn-primary mt-10">Agregar Local</button>
  `);

  document.getElementById('btnCrearLocal').addEventListener('click', async () => {
    const nombre = document.getElementById('newLocalNombre').value.trim();
    const inquilino = document.getElementById('newLocalInquilino').value.trim();
    const montoRenta = parseFloat(document.getElementById('newLocalMonto').value);
    if (!nombre || isNaN(montoRenta) || montoRenta < 0) { showToast('Completa nombre y monto válido'); return; }

    window.rentUniData.locales.push({
      id: nextId(window.rentUniData.locales),
      nombre, inquilino, montoRenta, estado: 'activo', notas: '',
      orden: window.rentUniData.locales.length + 1
    });
    await guardarEnNube(`Agregó local ${nombre}`, getCurrentUser().nombre);
    closeSheet();
    renderAll();
    showToast('Local agregado');
  });
}

// ==================== VISTA 2: SERVICIOS (ABIERTA PARA LOS 4 USUARIOS) ====================
function calcularTotalServiciosMes(periodo, servicios, gastosReg) {
  const regMap = new Map(gastosReg.map((r) => [r.servicioId, r]));
  let total = 0;
  servicios.forEach((srv) => {
    if (srv.tipo === 'eventual' && srv.periodoUnico !== periodo) return;
    const reg = regMap.get(srv.id);
    if (reg) total += Number(reg.montoReal) || 0;
    else if (srv.activo !== false && !isServicioVariable(srv)) total += Number(srv.montoBase) || 0;
  });
  return total;
}

function renderServiciosView(periodo, servicios, gastosReg, beneficiarios) {
  const regMap = new Map(gastosReg.map((r) => [r.servicioId, r]));
  const serviciosBase = servicios.filter((s) => s.tipo === 'base');
  const gastosEventuales = servicios.filter((s) => s.tipo === 'eventual' && s.periodoUnico === periodo);

  let totalMes = 0, totalItems = 0, pagadosItems = 0;

  document.getElementById('serviciosBaseContainer').innerHTML = serviciosBase
    .map((srv) => {
      const reg = regMap.get(srv.id);
      const variable = isServicioVariable(srv);
      const isNoTocaBimestre = reg && Number(reg.montoReal) === 0 && !reg.pagado;
      const isEsperandoRecibo = variable && !reg;
      const isPaid = Boolean(reg && reg.pagado);
      const montoAplicable = reg ? Number(reg.montoReal) : variable ? 0 : Number(srv.montoBase);

      if (!isNoTocaBimestre) { totalMes += montoAplicable; totalItems++; if (isPaid) pagadosItems++; }

      let cardClass = 'item-glass-card ', orbIcon = '⚡', priceHTML = `<div class="item-price">${formatMoney(montoAplicable)}</div>`, badgeHTML = '';
      if (isNoTocaBimestre) {
        cardClass += 'is-temporal'; orbIcon = '⏸'; priceHTML = `<div class="item-price">$0.00</div>`;
        badgeHTML = `<span class="status-badge badge-temporal">Sin cobro este mes</span>`;
      } else if (isPaid) {
        cardClass += 'is-paid'; orbIcon = '✓';
        badgeHTML = `<span class="status-badge badge-paid">Pagado${reg.registradoPor ? ` · ${escapeHTML(reg.registradoPor.split(' ')[0])}` : ''}</span>`;
      } else if (isEsperandoRecibo) {
        cardClass += 'is-awaiting'; orbIcon = '🧾'; priceHTML = `<div class="item-price awaiting-dash">Sin monto</div>`;
        badgeHTML = `<span class="status-badge badge-awaiting">Esperando recibo${srv.frecuencia === 'bimestral' ? ' · Bimestral' : ''}</span>`;
      } else {
        cardClass += 'is-pending';
        badgeHTML = `<span class="status-badge badge-pending">Tarifa fija · Pendiente</span>`;
      }

      return `
        <div class="${cardClass}" data-srv-id="${srv.id}">
          <div class="item-left">
            <div class="status-orb">${orbIcon}</div>
            <div class="item-info">
              <div class="item-title">${escapeHTML(srv.nombre)}</div>
              <div class="item-sub" style="text-transform:capitalize;">${srv.frecuencia}${variable ? ' · Variable' : ' · Fijo'}</div>
            </div>
          </div>
          <div class="item-right">${priceHTML}${badgeHTML}</div>
        </div>
      `;
    })
    .join('');

  const evContainer = document.getElementById('gastosEventualesContainer');
  evContainer.innerHTML = !gastosEventuales.length
    ? `<div class="glass-card"><p class="card-desc">Sin gastos eventuales en ${formatPeriodoHumano(periodo)}.</p></div>`
    : gastosEventuales.map((srv) => {
        const reg = regMap.get(srv.id);
        const montoAplicable = reg ? Number(reg.montoReal) : Number(srv.montoBase);
        const isPaid = Boolean(reg && reg.pagado);
        totalMes += montoAplicable; totalItems++; if (isPaid) pagadosItems++;
        return `
          <div class="item-glass-card ${isPaid ? 'is-paid' : 'is-pending'}" data-srv-id="${srv.id}">
            <div class="item-left">
              <div class="status-orb">${isPaid ? '✓' : '🛠'}</div>
              <div class="item-info">
                <div class="item-title">${escapeHTML(srv.nombre)}</div>
                <div class="item-sub">Gasto único de este mes</div>
              </div>
            </div>
            <div class="item-right">
              <div class="item-price">${formatMoney(montoAplicable)}</div>
              <span class="status-badge ${isPaid ? 'badge-paid' : 'badge-pending'}">${isPaid ? 'Pagado' : 'Pendiente'}</span>
            </div>
          </div>
        `;
      }).join('');

  document.getElementById('serviciosTotalMes').textContent = formatMoney(totalMes);
  document.getElementById('serviciosPagadosCount').textContent = `${pagadosItems} / ${totalItems}`;
  document.getElementById('serviciosMiniReparto').innerHTML = beneficiarios
    .map((b) => `<div class="mini-share-pill"><span>${escapeHTML(b.nombre.split(' ')[0])} (${b.porcentaje}%)</span><strong>${formatMoney((totalMes * Number(b.porcentaje)) / 100)}</strong></div>`)
    .join('');

  document.querySelectorAll('[data-srv-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.srvId);
      openServicioActionSheet(servicios.find((s) => s.id === id), regMap.get(id), periodo, beneficiarios);
    });
  });
}

function openServicioActionSheet(srv, regExistente, periodo, beneficiarios) {
  const variable = isServicioVariable(srv);
  const isPaid = Boolean(regExistente && regExistente.pagado);
  const tieneMonto = Boolean(regExistente && Number(regExistente.montoReal) > 0);
  const valorInicial = regExistente ? (Number(regExistente.montoReal) > 0 ? Number(regExistente.montoReal) : '') : (variable ? '' : Number(srv.montoBase));

  const renderRows = (m) => beneficiarios.map((b) => `<div class="info-row"><span>${escapeHTML(b.nombre)} (${b.porcentaje}%)</span><strong>${formatMoney((m * Number(b.porcentaje)) / 100)}</strong></div>`).join('');

  let html = `
    <div class="glass-card" style="margin-bottom:14px;">
      <span class="micro-label">DESGLOSE PROPORCIONAL DE ESTE RECIBO</span>
      <div class="mt-10" id="srvDesgloseContainer">${renderRows(Number(valorInicial) || 0)}</div>
    </div>
    <div class="form-group">
      <label class="form-label">Monto del recibo en ${formatPeriodoHumano(periodo)} (MXN)</label>
      <input type="number" step="0.01" id="inputReciboMonto" class="glass-input" value="${valorInicial}" placeholder="Ej. 645.00" />
    </div>
    ${srv.frecuencia === 'bimestral' ? `<button type="button" id="btnBimestreNoToca" class="glass-btn-secondary" style="margin-bottom:10px;">⏸ Marcar en $0 este mes (No toca bimestre)</button>` : ''}
    <div id="slideSrvContainer"></div>
    <div class="protected-edit-box">
      <button type="button" id="btnToggleSrvEdit" class="lock-toggle-btn"><span>🔒</span> Configurar tarifa fija o variable</button>
      <div id="srvEditDrawer" class="protected-drawer">
        <div class="form-group"><label class="form-label">Nombre</label><input type="text" id="editSrvNombre" class="glass-input" value="${escapeHTML(srv.nombre)}" /></div>
        <div class="form-group">
          <label class="form-label">Modalidad</label>
          <select id="editSrvModalidad" class="glass-select">
            <option value="fijo" ${!variable ? 'selected' : ''}>Tarifa fija mensual</option>
            <option value="variable" ${variable ? 'selected' : ''}>Variable (esperando recibo)</option>
          </select>
        </div>
        <div class="form-group" id="groupEditSrvMontoBase" style="${variable ? 'display:none;' : ''}">
          <label class="form-label">Tarifa fija (MXN)</label>
          <input type="number" step="0.01" id="editSrvMontoBase" class="glass-input" value="${Number(srv.montoBase)}" />
        </div>
        <button type="button" id="btnSaveSrvBase" class="glass-btn-primary">Guardar configuración</button>
        ${srv.tipo === 'eventual' ? `<button type="button" id="btnDeleteEventual" class="glass-btn-danger mt-10">Eliminar gasto eventual</button>` : ''}
      </div>
    </div>
  `;

  openSheet(srv.nombre, html);
  const inputRecibo = document.getElementById('inputReciboMonto');
  if (variable && !tieneMonto) setTimeout(() => inputRecibo.focus(), 180);
  inputRecibo.addEventListener('input', () => {
    document.getElementById('srvDesgloseContainer').innerHTML = renderRows(parseFloat(inputRecibo.value) || 0);
  });

  if (srv.frecuencia === 'bimestral') {
    document.getElementById('btnBimestreNoToca').addEventListener('click', async () => {
      const idx = window.rentUniData.gastos_registro.findIndex((r) => r.servicioId === srv.id && r.periodo === periodo);
      if (idx !== -1) window.rentUniData.gastos_registro[idx] = { ...window.rentUniData.gastos_registro[idx], montoReal: 0, pagado: false, fechaPago: null };
      else window.rentUniData.gastos_registro.push({ id: nextId(window.rentUniData.gastos_registro), servicioId: srv.id, periodo, montoReal: 0, pagado: false, fechaPago: null });
      await guardarEnNube(`Omitió bimestre en ${srv.nombre}`, getCurrentUser().nombre);
      closeSheet(); renderAll(); showToast('Bimestre omitido ($0)');
    });
  }

  mountSlideToConfirm('slideSrvContainer', isPaid
    ? {
        label: 'Desliza para revertir pago',
        danger: true,
        onConfirm: async () => {
          window.rentUniData.gastos_registro = window.rentUniData.gastos_registro.filter((r) => !(r.servicioId === srv.id && r.periodo === periodo));
          await guardarEnNube(`Revirtió pago de ${srv.nombre}`, getCurrentUser().nombre);
          closeSheet(); renderAll(); showToast('Pago revertido');
        }
      }
    : {
        label: 'Desliza para registrar y pagar recibo',
        onConfirm: async () => {
          const montoReal = parseFloat(inputRecibo.value);
          if (isNaN(montoReal) || montoReal <= 0) { showToast('Escribe primero la cantidad del recibo'); return; }
          const uName = getCurrentUser().nombre;
          const idx = window.rentUniData.gastos_registro.findIndex((r) => r.servicioId === srv.id && r.periodo === periodo);
          if (idx !== -1) {
            window.rentUniData.gastos_registro[idx] = { ...window.rentUniData.gastos_registro[idx], montoReal, pagado: true, fechaPago: new Date().toISOString(), registradoPor: uName };
          } else {
            window.rentUniData.gastos_registro.push({ id: nextId(window.rentUniData.gastos_registro), servicioId: srv.id, periodo, montoReal, pagado: true, fechaPago: new Date().toISOString(), registradoPor: uName });
          }
          await guardarEnNube(`Registró ${srv.nombre} (${formatMoney(montoReal)})`, uName);
          closeSheet(); renderAll(); showToast('Recibo registrado');
        }
      }
  );

  document.getElementById('btnToggleSrvEdit').addEventListener('click', (e) => {
    const isOpen = document.getElementById('srvEditDrawer').classList.toggle('open');
    e.currentTarget.classList.toggle('unlocked', isOpen);
  });
  document.getElementById('editSrvModalidad').addEventListener('change', (e) => {
    document.getElementById('groupEditSrvMontoBase').style.display = e.target.value === 'variable' ? 'none' : 'block';
  });
  document.getElementById('btnSaveSrvBase').addEventListener('click', async () => {
    const nombre = document.getElementById('editSrvNombre').value.trim();
    const esVar = document.getElementById('editSrvModalidad').value === 'variable';
    const montoBase = esVar ? 0 : parseFloat(document.getElementById('editSrvMontoBase').value);
    if (!nombre || (!esVar && (isNaN(montoBase) || montoBase < 0))) { showToast('Verifica los datos'); return; }
    const idx = window.rentUniData.servicios.findIndex((s) => s.id === srv.id);
    if (idx !== -1) window.rentUniData.servicios[idx] = { ...window.rentUniData.servicios[idx], nombre, esVariable: esVar, montoBase };
    await guardarEnNube(`Editó configuración de ${nombre}`, getCurrentUser().nombre);
    closeSheet(); renderAll(); showToast('Guardado');
  });

  const btnDel = document.getElementById('btnDeleteEventual');
  if (btnDel) {
    btnDel.addEventListener('click', async () => {
      window.rentUniData.gastos_registro = window.rentUniData.gastos_registro.filter((r) => r.servicioId !== srv.id);
      window.rentUniData.servicios = window.rentUniData.servicios.filter((s) => s.id !== srv.id);
      await guardarEnNube(`Eliminó gasto eventual ${srv.nombre}`, getCurrentUser().nombre);
      closeSheet(); renderAll(); showToast('Eliminado');
    });
  }
}

function openNuevoGastoEventualSheet() {
  const periodo = getPeriodoKey();
  openSheet('Nuevo Gasto Eventual', `
    <p class="card-desc" style="margin-bottom:12px;">Se aplicará solo a <strong>${formatPeriodoHumano(periodo)}</strong>.</p>
    <div class="form-group"><label class="form-label">Concepto</label><input type="text" id="newEvNombre" class="glass-input" placeholder="Ej. Reparación / Pintura" /></div>
    <div class="form-group"><label class="form-label">Monto total (MXN)</label><input type="number" step="0.01" id="newEvMonto" class="glass-input" placeholder="850.00" /></div>
    <button type="button" id="btnCrearEventual" class="glass-btn-primary">Agregar Gasto al Mes</button>
  `);
  document.getElementById('btnCrearEventual').addEventListener('click', async () => {
    const nombre = document.getElementById('newEvNombre').value.trim();
    const montoBase = parseFloat(document.getElementById('newEvMonto').value);
    if (!nombre || isNaN(montoBase) || montoBase <= 0) { showToast('Completa concepto y monto'); return; }
    window.rentUniData.servicios.push({
      id: nextId(window.rentUniData.servicios), nombre, montoBase, frecuencia: 'unico', tipo: 'eventual', esVariable: false, periodoUnico: periodo, activo: true, orden: 999
    });
    await guardarEnNube(`Agregó gasto eventual ${nombre} (${formatMoney(montoBase)})`, getCurrentUser().nombre);
    closeSheet(); renderAll(); showToast('Gasto agregado');
  });
}

// ==================== VISTA 3: REPARTO ====================
function renderRepartoView(periodo, pagos, servicios, gastosReg, beneficiarios, entregas) {
  const brutoRentas = pagos.reduce((acc, p) => acc + (Number(p.montoPagado) || 0), 0);
  const totalServicios = calcularTotalServiciosMes(periodo, servicios, gastosReg);
  const netoRepartir = brutoRentas - totalServicios;

  document.getElementById('repBrutoTotal').textContent = `+${formatMoney(brutoRentas)}`;
  document.getElementById('repGastosTotal').textContent = `-${formatMoney(totalServicios)}`;
  document.getElementById('repNetoTotal').textContent = formatMoney(netoRepartir);

  const entregasMap = new Map(entregas.map((e) => [e.beneficiarioId, e]));
  const container = document.getElementById('beneficiariosListContainer');

  container.innerHTML = beneficiarios
    .map((ben) => {
      const pct = Number(ben.porcentaje) || 0;
      const rentaParte = (brutoRentas * pct) / 100;
      const gastoParte = (totalServicios * pct) / 100;
      const netoParte = rentaParte - gastoParte;
      const isEntregado = Boolean(entregasMap.get(ben.id)?.entregado);
      const c0 = (ben.cuentasBancarias || [])[0];
      const resumen = c0 && c0.numeroCuenta ? `${c0.banco} · ••••${c0.numeroCuenta.slice(-4)}` : 'Sin cuenta capturada';

      return `
        <div class="item-glass-card beneficiario-card ${isEntregado ? 'is-paid' : ''}" data-ben-id="${ben.id}">
          <div class="ben-top-row">
            <div class="item-left">
              <div class="status-orb">${isEntregado ? '✓' : `${pct}%`}</div>
              <div class="item-info"><div class="item-title">${escapeHTML(ben.nombre)}</div><div class="item-sub">${escapeHTML(resumen)}</div></div>
            </div>
            <div class="item-right">
              <div class="item-price ${netoParte >= 0 ? 'text-emerald' : 'text-rose'}">${formatMoney(netoParte)}</div>
              <span class="status-badge ${isEntregado ? 'badge-paid' : 'badge-pending'}">${isEntregado ? 'Transferido ✓' : 'Por transferir'}</span>
            </div>
          </div>
          <div class="ben-breakdown-row">
            <span>Renta (${pct}%): <strong class="text-emerald">+${formatMoney(rentaParte)}</strong></span>
            <span>Servicios (${pct}%): <strong class="text-amber">-${formatMoney(gastoParte)}</strong></span>
          </div>
        </div>
      `;
    })
    .join('');

  container.querySelectorAll('[data-ben-id]').forEach((card) => {
    card.addEventListener('click', () => {
      const id = Number(card.dataset.benId);
      const ben = beneficiarios.find((b) => b.id === id);
      openBeneficiarioSheet(ben, entregasMap.get(id), periodo, ((brutoRentas - totalServicios) * Number(ben.porcentaje)) / 100);
    });
  });
}

function openBeneficiarioSheet(ben, entregaExistente, periodo, netoParte) {
  const admin = isAdminUser();
  const isEntregado = Boolean(entregaExistente && entregaExistente.entregado);
  const cuentasHTML = (ben.cuentasBancarias || []).map((cta) => `
    <div class="bank-account-box">
      <div class="bank-row-top">
        <strong>${escapeHTML(cta.banco || 'Banco')} (${escapeHTML(cta.tipo || 'CLABE')})</strong>
        ${cta.numeroCuenta ? `<button type="button" class="copy-mini-btn" data-copy="${escapeHTML(cta.numeroCuenta)}">Copiar</button>` : ''}
      </div>
      <div class="item-sub">Titular: ${escapeHTML(cta.titular || ben.nombre)}</div>
      <div style="font-family:monospace; font-size:0.92rem; margin-top:4px; color:#e0f2fe;">${escapeHTML(cta.numeroCuenta || 'Sin número registrado')}</div>
    </div>
  `).join('');

  openSheet(ben.nombre, `
    <div class="glass-card" style="margin-bottom:14px; text-align:center;">
      <span class="micro-label">NETO A TRANSFERIR (${ben.porcentaje}%)</span>
      <div class="hero-amount text-emerald">${formatMoney(netoParte)}</div>
    </div>
    ${cuentasHTML}
    ${admin ? '<div id="slideEntregaContainer"></div>' : '<div class="role-banner">🔒 Solo <strong>Mamá</strong> puede marcar transferencias como entregadas.</div>'}
  `);

  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(btn.dataset.copy); showToast('Copiado'); } catch { showToast('No se pudo copiar'); }
    });
  });

  if (admin) {
    mountSlideToConfirm('slideEntregaContainer', isEntregado
      ? {
          label: 'Desliza para desmarcar transferencia', danger: true,
          onConfirm: async () => {
            window.rentUniData.reparto_entregas = window.rentUniData.reparto_entregas.filter((e) => !(e.beneficiarioId === ben.id && e.periodo === periodo));
            await guardarEnNube(`Desmarcó transferencia a ${ben.nombre}`, getCurrentUser().nombre);
            closeSheet(); renderAll(); showToast('Desmarcada');
          }
        }
      : {
          label: 'Desliza para marcar transferido',
          onConfirm: async () => {
            window.rentUniData.reparto_entregas.push({ id: nextId(window.rentUniData.reparto_entregas), beneficiarioId: ben.id, periodo, entregado: true, montoNeto: netoParte, fechaEntrega: new Date().toISOString() });
            await guardarEnNube(`Marcó transferido ${formatMoney(netoParte)} a ${ben.nombre}`, getCurrentUser().nombre);
            closeSheet(); renderAll(); showToast('Transferencia registrada');
          }
        }
    );
  }
}

// ==================== VISTA 4: ACTIVIDAD, USUARIOS Y BENEFICIARIOS ====================
function renderActividadView() {
  const el = document.getElementById('actividadListContainer');
  const log = window.rentUniData.actividad || [];
  if (!log.length) { el.innerHTML = `<p class="card-desc">Aún no hay actividad registrada.</p>`; return; }
  el.innerHTML = log.slice(0, 15).map((item) => `
    <div class="activity-row">
      <div><strong>${escapeHTML(item.usuario)}</strong> · ${escapeHTML(item.texto)}</div>
      <div class="activity-meta">${formatRelativeTime(item.fecha)}</div>
    </div>
  `).join('');
}

function renderAjustesUsuarios() {
  const container = document.getElementById('ajustesUsuariosContainer');
  const users = window.rentUniData.usuarios || [];
  const unlocked = state.usuariosUnlocked;

  container.innerHTML = users.map((u) => `
    <div class="bank-account-box" data-edit-user="${u.id}">
      <div style="display:grid; grid-template-columns: 2fr 1fr; gap:8px; align-items:end;">
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">${u.rol === 'admin' ? 'Administradora (Cobros)' : 'Miembro'}</label>
          <input type="text" class="glass-input usr-name-input" value="${escapeHTML(u.nombre)}" ${!unlocked ? 'disabled' : ''} />
        </div>
        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">NIP</label>
          <input type="text" maxlength="4" class="glass-input usr-nip-input" value="${unlocked ? escapeHTML(u.nip || '') : (u.nip ? '••••' : 'Sin NIP')}" ${!unlocked ? 'disabled' : ''} placeholder="4 núm" />
        </div>
      </div>
    </div>
  `).join('');

  if (unlocked) {
    container.innerHTML += `<button type="button" id="btnGuardarUsuarios" class="glass-btn-primary mt-10">Guardar los 4 perfiles</button>`;
    document.getElementById('btnGuardarUsuarios').addEventListener('click', async () => {
      container.querySelectorAll('[data-edit-user]').forEach((box) => {
        const id = box.dataset.editUser;
        const u = window.rentUniData.usuarios.find((x) => x.id === id);
        if (!u) return;
        const nombre = box.querySelector('.usr-name-input').value.trim();
        const nip = box.querySelector('.usr-nip-input').value.trim();
        if (nombre) u.nombre = nombre;
        if (nip === '' || /^\d{4}$/.test(nip)) u.nip = nip || null;
      });
      state.usuariosUnlocked = false;
      const btn = document.getElementById('btnToggleEditUsuarios');
      btn.classList.remove('unlocked');
      btn.innerHTML = '<span class="lock-icon">🔒</span> Desbloquear';
      await guardarEnNube('Actualizó nombres o NIPs de perfiles', getCurrentUser().nombre);
      renderAll(); showToast('Perfiles guardados');
    });
  }
}

function renderAjustesBeneficiarios(beneficiariosParam) {
  const beneficiarios = beneficiariosParam || window.rentUniData.beneficiarios || [];
  const container = document.getElementById('ajustesBeneficiariosContainer');
  const unlocked = state.beneficiariosUnlocked;

  container.innerHTML = beneficiarios.map((ben) => {
    const cta0 = (ben.cuentasBancarias || [])[0] || { banco: '', numeroCuenta: '', titular: ben.nombre };
    return `
      <div class="bank-account-box" data-edit-ben="${ben.id}">
        <div class="form-group"><label class="form-label">Nombre Persona ${ben.orden}</label><input type="text" class="glass-input ben-name-input" value="${escapeHTML(ben.nombre)}" ${!unlocked ? 'disabled' : ''} /></div>
        <div style="display:grid; grid-template-columns: 1fr 2fr; gap:8px;">
          <div class="form-group" style="margin-bottom:0;"><label class="form-label">%</label><input type="number" class="glass-input ben-pct-input" value="${ben.porcentaje}" ${!unlocked ? 'disabled' : ''} /></div>
          <div class="form-group" style="margin-bottom:0;"><label class="form-label">Banco</label><input type="text" class="glass-input ben-bank-input" value="${escapeHTML(cta0.banco)}" ${!unlocked ? 'disabled' : ''} /></div>
        </div>
        <div class="form-group mt-10" style="margin-bottom:0;"><label class="form-label">CLABE / Cuenta</label><input type="text" class="glass-input ben-acc-input" value="${escapeHTML(cta0.numeroCuenta)}" ${!unlocked ? 'disabled' : ''} /></div>
      </div>
    `;
  }).join('');

  if (unlocked) {
    container.innerHTML += `<button type="button" id="btnGuardarBeneficiarios" class="glass-btn-primary mt-10">Guardar configuración de beneficiarios</button>`;
    document.getElementById('btnGuardarBeneficiarios').addEventListener('click', async () => {
      let sumaPct = 0;
      const updates = [];
      container.querySelectorAll('[data-edit-ben]').forEach((box) => {
        const id = Number(box.dataset.editBen);
        const orig = window.rentUniData.beneficiarios.find((b) => b.id === id);
        const nombre = box.querySelector('.ben-name-input').value.trim() || orig.nombre;
        const porcentaje = parseFloat(box.querySelector('.ben-pct-input').value) || 0;
        const banco = box.querySelector('.ben-bank-input').value.trim();
        const numeroCuenta = box.querySelector('.ben-acc-input').value.trim();
        sumaPct += porcentaje;
        const cuentas = [...(orig.cuentasBancarias || [])];
        if (cuentas.length > 0) cuentas[0] = { ...cuentas[0], banco, titular: nombre, numeroCuenta };
        else cuentas.push({ id: `cta_${id}_1`, banco, titular: nombre, numeroCuenta, tipo: 'CLABE', principal: true });
        updates.push({ id, nombre, porcentaje, cuentasBancarias: cuentas });
      });
      if (Math.abs(sumaPct - 100) > 0.01) { showToast(`Los porcentajes suman ${sumaPct}% (deben sumar 100%)`); return; }
      updates.forEach((u) => {
        const idx = window.rentUniData.beneficiarios.findIndex((b) => b.id === u.id);
        if (idx !== -1) window.rentUniData.beneficiarios[idx] = { ...window.rentUniData.beneficiarios[idx], nombre: u.nombre, porcentaje: u.porcentaje, cuentasBancarias: u.cuentasBancarias };
      });
      state.beneficiariosUnlocked = false;
      const toggleBtn = document.getElementById('btnToggleEditBeneficiarios');
      toggleBtn.classList.remove('unlocked');
      toggleBtn.innerHTML = '<span class="lock-icon">🔒</span> Desbloquear';
      await guardarEnNube('Actualizó porcentajes/cuentas', getCurrentUser().nombre);
      renderAll(); showToast('Beneficiarios guardados');
    });
  }
}

// ==================== SLIDE-TO-CONFIRM & BOTTOM SHEET ====================
function mountSlideToConfirm(containerId, { label, danger = false, onConfirm }) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = `
    <div class="slide-confirm-track ${danger ? 'danger' : ''}">
      <div class="slide-confirm-fill"></div>
      <div class="slide-confirm-label">${escapeHTML(label)}</div>
      <div class="slide-confirm-thumb">→</div>
    </div>
  `;
  const track = container.querySelector('.slide-confirm-track');
  const thumb = container.querySelector('.slide-confirm-thumb');
  const fill = container.querySelector('.slide-confirm-fill');
  let dragging = false, startX = 0, currentX = 0;
  const getMaxSlide = () => track.clientWidth - thumb.clientWidth - 8;

  const onStart = (x) => { dragging = true; startX = x - currentX; thumb.style.transition = 'none'; fill.style.transition = 'none'; };
  const onMove = (x) => {
    if (!dragging) return;
    currentX = Math.max(0, Math.min(getMaxSlide(), x - startX));
    thumb.style.transform = `translateX(${currentX}px)`;
    fill.style.width = `${currentX + thumb.clientWidth + 4}px`;
  };
  const onEnd = async () => {
    if (!dragging) return;
    dragging = false;
    if (currentX >= getMaxSlide() * 0.86) {
      thumb.style.transform = `translateX(${getMaxSlide()}px)`;
      fill.style.width = '100%';
      if (navigator.vibrate) navigator.vibrate(25);
      await onConfirm();
      currentX = 0; thumb.style.transform = 'translateX(0px)'; fill.style.width = '56px';
    } else {
      currentX = 0;
      thumb.style.transition = 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      fill.style.transition = 'width 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      thumb.style.transform = 'translateX(0px)'; fill.style.width = '56px';
    }
  };
  thumb.addEventListener('touchstart', (e) => onStart(e.touches[0].clientX), { passive: true });
  window.addEventListener('touchmove', (e) => { if (dragging) onMove(e.touches[0].clientX); }, { passive: true });
  window.addEventListener('touchend', onEnd);
  thumb.addEventListener('mousedown', (e) => onStart(e.clientX));
  window.addEventListener('mousemove', (e) => { if (dragging) onMove(e.clientX); });
  window.addEventListener('mouseup', onEnd);
}

function openSheet(title, bodyHTML) {
  document.getElementById('sheetTitle').textContent = title;
  document.getElementById('sheetBody').innerHTML = bodyHTML;
  document.getElementById('bottomSheetBackdrop').classList.add('open');
  const sheet = document.getElementById('bottomSheet');
  sheet.style.transform = '';
  sheet.classList.add('open');
}

function closeSheet() {
  document.getElementById('bottomSheetBackdrop').classList.remove('open');
  const sheet = document.getElementById('bottomSheet');
  sheet.classList.remove('open');
  sheet.style.transform = '';
}

function setupSheetSwipeToClose() {
  const handle = document.getElementById('sheetDragHandle');
  const sheet = document.getElementById('bottomSheet');
  let startY = 0, deltaY = 0;
  handle.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; sheet.style.transition = 'none'; }, { passive: true });
  handle.addEventListener('touchmove', (e) => { deltaY = Math.max(0, e.touches[0].clientY - startY); sheet.style.transform = `translate(-50%, ${deltaY}px)`; }, { passive: true });
  handle.addEventListener('touchend', () => { sheet.style.transition = ''; if (deltaY > 95) closeSheet(); else sheet.style.transform = ''; deltaY = 0; });
}
