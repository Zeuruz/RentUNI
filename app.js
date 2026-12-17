// RentaGlass v3 — Lógica Principal Offline-First
// v2: Soporte multi-abono por local y mes
// v3: Servicios fijos (Seguros, Internet) vs Servicios variables (Agua, Luz, Gas) en "Esperando recibo" sin monto precargado

const MESES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

const state = {
  currentDate: new Date(),
  activeTab: 'view-cobros',
  beneficiariosUnlocked: false
};

// Determina si un servicio es variable (no tiene tarifa fija mensual precargada)
function isServicioVariable(srv) {
  if (typeof srv.esVariable === 'boolean') return srv.esVariable;
  const n = (srv.nombre || '').toLowerCase();
  if (n.includes('agua') || n.includes('luz') || n.includes('cfe') || n.includes('gas')) {
    return true;
  }
  return Number(srv.montoBase) === 0;
}

function getPeriodoKey(date = state.currentDate) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function formatPeriodoHumano(periodoKey) {
  const [y, m] = periodoKey.split('-');
  return `${MESES_ES[parseInt(m, 10) - 1]} ${y}`;
}

function formatMoney(num) {
  const val = Number(num) || 0;
  return val.toLocaleString('es-MX', {
    style: 'currency',
    currency: 'MXN',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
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
document.addEventListener('DOMContentLoaded', async () => {
  registerServiceWorker();
  await inicializarDatosBase();
  bindGlobalEvents();
  await renderAll();
});

function registerServiceWorker() {
  const swLabel = document.getElementById('swStatusText');
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js')
      .then(() => {
        if (swLabel) swLabel.textContent = 'Activo (Offline listo)';
      })
      .catch(() => {
        if (swLabel) {
          swLabel.textContent = 'Modo local';
          swLabel.className = 'text-amber';
        }
      });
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

  document.getElementById('btnToggleEditBeneficiarios').addEventListener('click', () => {
    state.beneficiariosUnlocked = !state.beneficiariosUnlocked;
    const btn = document.getElementById('btnToggleEditBeneficiarios');
    btn.classList.toggle('unlocked', state.beneficiariosUnlocked);
    btn.innerHTML = state.beneficiariosUnlocked
      ? '<span class="lock-icon">🔓</span> Edición activa'
      : '<span class="lock-icon">🔒</span> Desbloquear';
    renderAjustesBeneficiarios();
  });

  document.getElementById('btnExportJSON').addEventListener('click', async () => {
    const backup = await exportarRespaldoJSON();
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `RentaGlass_Respaldo_${getPeriodoKey()}_${Date.now()}.json`;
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
      await importarRespaldoJSON(parsed);
      await renderAll();
      showToast('Respaldo importado con éxito');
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

// ==================== RENDERIZADO PRINCIPAL ====================
async function renderAll() {
  const periodo = getPeriodoKey();
  document.getElementById('currentPeriodLabel').textContent = formatPeriodoHumano(periodo);

  const [locales, pagos, servicios, gastosReg, beneficiarios, entregas] = await Promise.all([
    db.locales.orderBy('orden').toArray(),
    db.pagos.where('periodo').equals(periodo).toArray(),
    db.servicios.orderBy('orden').toArray(),
    db.gastos_registro.where('periodo').equals(periodo).toArray(),
    db.beneficiarios.orderBy('orden').toArray(),
    db.reparto_entregas.where('periodo').equals(periodo).toArray()
  ]);

  renderCobrosView(periodo, locales, pagos);
  renderServiciosView(periodo, servicios, gastosReg, beneficiarios);
  renderRepartoView(periodo, pagos, servicios, gastosReg, beneficiarios, entregas);
  renderAjustesBeneficiarios(beneficiarios);
}

// ==================== VISTA 1: COBROS (CON SOPORTE MULTI-PAGO) ====================
function renderCobrosView(periodo, locales, pagos) {
  const pagosPorLocal = new Map();
  pagos.forEach((p) => {
    if (!pagosPorLocal.has(p.localId)) pagosPorLocal.set(p.localId, []);
    pagosPorLocal.get(p.localId).push(p);
  });

  let totalEsperado = 0;
  let totalRecaudado = 0;
  let activosCount = 0;
  let liquidadosCount = 0;

  locales.forEach((loc) => {
    const listaPagos = pagosPorLocal.get(loc.id) || [];
    const abonadoLocal = listaPagos.reduce((acc, item) => acc + (Number(item.montoPagado) || 0), 0);
    const rentaBase = Number(loc.montoRenta) || 0;

    if (loc.estado === 'activo') {
      activosCount++;
      totalEsperado += rentaBase;
      totalRecaudado += abonadoLocal;
      if (abonadoLocal >= rentaBase - 0.01 && rentaBase > 0) {
        liquidadosCount++;
      }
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
  if (!locales.length) {
    container.innerHTML = `<div class="glass-card"><p class="card-desc">No hay locales registrados. Toca "+ Nuevo local" para comenzar.</p></div>`;
    return;
  }

  container.innerHTML = locales
    .map((loc) => {
      const listaPagos = pagosPorLocal.get(loc.id) || [];
      const abonadoLocal = listaPagos.reduce((acc, item) => acc + (Number(item.montoPagado) || 0), 0);
      const rentaBase = Number(loc.montoRenta) || 0;
      const saldoRestante = Math.max(0, rentaBase - abonadoLocal);

      const isTemporal = loc.estado === 'temporal';
      const isLiquidado = !isTemporal && abonadoLocal >= rentaBase - 0.01 && rentaBase > 0;
      const isParcial = !isTemporal && abonadoLocal > 0 && !isLiquidado;

      let cardClass = 'item-glass-card ';
      let orbIcon = '•';
      let badgeHTML = '';
      let displayPrice = formatMoney(rentaBase);

      if (isTemporal) {
        cardClass += 'is-temporal';
        orbIcon = '⏸';
        badgeHTML = `<span class="status-badge badge-temporal">Desocupado temporalmente</span>`;
      } else if (isLiquidado) {
        cardClass += 'is-paid';
        orbIcon = '✓';
        displayPrice = formatMoney(abonadoLocal);
        if (listaPagos.length > 1) {
          badgeHTML = `<span class="status-badge badge-paid">Liquidado · ${listaPagos.length} pagos</span>`;
        } else {
          const p0 = listaPagos[0];
          const metodoLabel = p0.metodoPago === 'transferencia' ? 'Transferencia' : p0.metodoPago === 'efectivo' ? 'Efectivo' : 'Otro';
          badgeHTML = `<span class="status-badge badge-paid">Pagado · ${metodoLabel}</span>`;
        }
      } else if (isParcial) {
        cardClass += 'is-partial';
        orbIcon = '½';
        displayPrice = `${formatMoney(abonadoLocal)} / ${formatMoney(rentaBase)}`;
        badgeHTML = `<span class="status-badge badge-partial">Abono (${listaPagos.length}) · Resta ${formatMoney(saldoRestante)}</span>`;
      } else {
        cardClass += 'is-pending';
        orbIcon = '$';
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
      const listaPagos = pagosPorLocal.get(id) || [];
      openLocalActionSheet(loc, listaPagos, periodo);
    });
  });
}

// ==================== CAJÓN DE COBRO (1 PAGO O 2+ ABONOS) ====================
function openLocalActionSheet(local, listaPagos, periodo) {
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
              <div class="item-sub">${metodoTxt} · ${fechaTxt}</div>
            </div>
            <button type="button" class="abono-del-btn" data-del-pago-id="${p.id}">Eliminar</button>
          </div>
        `;
      })
      .join('');

    html += `
      <div class="glass-card" style="margin-bottom:14px; background:rgba(16,185,129,0.1); border-color:rgba(16,185,129,0.3);">
        <div class="info-row">
          <span>Abonado en ${formatPeriodoHumano(periodo)}</span>
          <strong class="text-emerald">${formatMoney(abonadoTotal)} de ${formatMoney(rentaBase)}</strong>
        </div>
        ${
          saldoRestante > 0.01
            ? `<div class="info-row"><span>Saldo pendiente por cobrar</span><strong class="text-amber">${formatMoney(saldoRestante)}</strong></div>`
            : `<div class="info-row"><span>Estado del mes</span><strong class="text-emerald">Liquidado por completo ✓</strong></div>`
        }
        <div class="mt-10">${movimientosHTML}</div>
      </div>
    `;
  }

  if (isTemporal) {
    html += `
      <div class="glass-card" style="border-style:dashed; margin-bottom:14px;">
        <p class="card-desc">Este local está marcado como <strong>Desocupado temporalmente</strong>. No exige cobro este mes y su precio base se mantiene guardado (${formatMoney(rentaBase)}).</p>
      </div>
    `;
  } else if (!isLiquidado) {
    const montoSugerido = saldoRestante > 0 ? saldoRestante : rentaBase;

    html += `
      <div class="mode-switch-pills">
        <button type="button" class="mode-pill-btn active" id="btnModeCompleto">
          ${tieneAbonosPrevios ? `Liquidar resta (${formatMoney(montoSugerido)})` : `Pago completo (${formatMoney(montoSugerido)})`}
        </button>
        <button type="button" class="mode-pill-btn" id="btnModeParcial">
          Abono parcial (2+ pagos)
        </button>
      </div>

      <div class="form-group">
        <label class="form-label" id="lblMontoCobro">Monto a cobrar (${formatPeriodoHumano(periodo)}) — Precio protegido</label>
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
      <button type="button" id="btnToggleLocalEdit" class="lock-toggle-btn">
        <span>🔒</span> Editar precio, datos o suspensión temporal
      </button>

      <div id="localEditDrawer" class="protected-drawer">
        <div class="form-group">
          <label class="form-label">Nombre del local</label>
          <input type="text" id="editLocalNombre" class="glass-input" value="${escapeHTML(local.nombre)}" />
        </div>
        <div class="form-group">
          <label class="form-label">Inquilino</label>
          <input type="text" id="editLocalInquilino" class="glass-input" value="${escapeHTML(local.inquilino || '')}" />
        </div>
        <div class="form-group">
          <label class="form-label">Renta mensual base (MXN)</label>
          <input type="number" step="0.01" id="editLocalMonto" class="glass-input" value="${rentaBase}" />
        </div>
        <div class="form-group">
          <label class="form-label">Disponibilidad del local</label>
          <select id="editLocalEstado" class="glass-select">
            <option value="activo" ${local.estado === 'activo' ? 'selected' : ''}>Activo (en renta)</option>
            <option value="temporal" ${local.estado === 'temporal' ? 'selected' : ''}>Desocupado temporalmente (desvanecido)</option>
          </select>
        </div>
        <button type="button" id="btnSaveLocalChanges" class="glass-btn-primary">Guardar cambios del local</button>
      </div>
    </div>
  `;

  openSheet(local.nombre, html);

  document.querySelectorAll('[data-del-pago-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const pagoId = Number(btn.dataset.delPagoId);
      await db.pagos.delete(pagoId);
      closeSheet();
      await renderAll();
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
          if (isNaN(valFinal) || valFinal <= 0) {
            showToast('Ingresa un monto mayor a $0');
            return;
          }
          await db.pagos.add({
            localId: local.id,
            periodo,
            montoPagado: valFinal,
            metodoPago: metodoSeleccionado,
            fechaPago: new Date().toISOString(),
            notas: ''
          });
          closeSheet();
          await renderAll();
          showToast(`Cobro de ${formatMoney(valFinal)} registrado`);
        }
      });
    };

    actualizarSlider(montoSugerido);

    btnCompleto.addEventListener('click', () => {
      btnCompleto.classList.add('active');
      btnParcial.classList.remove('active');
      inputMonto.value = montoSugerido.toFixed(2);
      inputMonto.disabled = true;
      lblMonto.textContent = `Monto a cobrar (${formatPeriodoHumano(periodo)}) — Precio protegido`;
      actualizarSlider(montoSugerido);
    });

    btnParcial.addEventListener('click', () => {
      btnParcial.classList.add('active');
      btnCompleto.classList.remove('active');
      inputMonto.disabled = false;
      const mitadSugerida = Math.round((montoSugerido / 2) * 100) / 100;
      inputMonto.value = mitadSugerida.toFixed(2);
      lblMonto.textContent = `Monto del abono (Máx. pendiente: ${formatMoney(montoSugerido)})`;
      inputMonto.focus();
      actualizarSlider(mitadSugerida);
    });

    inputMonto.addEventListener('input', () => {
      const val = parseFloat(inputMonto.value) || 0;
      const labelEl = document.querySelector('#slideCobroContainer .slide-confirm-label');
      if (labelEl) labelEl.textContent = `Desliza para cobrar ${formatMoney(val)}`;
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
    e.currentTarget.innerHTML = isOpen
      ? '<span>🔓</span> Ocultar edición protegida'
      : '<span>🔒</span> Editar precio, datos o suspensión temporal';
  });

  document.getElementById('btnSaveLocalChanges').addEventListener('click', async () => {
    const nombre = document.getElementById('editLocalNombre').value.trim();
    const inquilino = document.getElementById('editLocalInquilino').value.trim();
    const montoRenta = parseFloat(document.getElementById('editLocalMonto').value);
    const estado = document.getElementById('editLocalEstado').value;

    if (!nombre || isNaN(montoRenta) || montoRenta < 0) {
      showToast('Verifica nombre y monto válido');
      return;
    }

    await db.locales.update(local.id, { nombre, inquilino, montoRenta, estado });
    closeSheet();
    await renderAll();
    showToast('Local actualizado');
  });
}

function openNuevoLocalSheet() {
  const html = `
    <div class="form-group">
      <label class="form-label">Nombre del nuevo local</label>
      <input type="text" id="newLocalNombre" class="glass-input" placeholder="Ej. Local 4" />
    </div>
    <div class="form-group">
      <label class="form-label">Inquilino (opcional)</label>
      <input type="text" id="newLocalInquilino" class="glass-input" placeholder="Nombre del arrendatario" />
    </div>
    <div class="form-group">
      <label class="form-label">Monto de renta mensual (MXN)</label>
      <input type="number" step="0.01" id="newLocalMonto" class="glass-input" placeholder="5000.00" />
    </div>
    <button type="button" id="btnCrearLocal" class="glass-btn-primary mt-10">Agregar Local</button>
  `;
  openSheet('Nuevo Local', html);

  document.getElementById('btnCrearLocal').addEventListener('click', async () => {
    const nombre = document.getElementById('newLocalNombre').value.trim();
    const inquilino = document.getElementById('newLocalInquilino').value.trim();
    const montoRenta = parseFloat(document.getElementById('newLocalMonto').value);

    if (!nombre || isNaN(montoRenta) || montoRenta < 0) {
      showToast('Completa nombre y monto válido');
      return;
    }

    const total = await db.locales.count();
    await db.locales.add({
      nombre,
      inquilino,
      montoRenta,
      estado: 'activo',
      notas: '',
      orden: total + 1
    });
    closeSheet();
    await renderAll();
    showToast('Local agregado');
  });
}

// ==================== VISTA 2: SERVICIOS FIJOS VS VARIABLES ("ESPERANDO RECIBO") ====================
function calcularTotalServiciosMes(periodo, servicios, gastosReg) {
  const regMap = new Map(gastosReg.map((r) => [r.servicioId, r]));
  let total = 0;

  servicios.forEach((srv) => {
    if (srv.tipo === 'eventual' && srv.periodoUnico !== periodo) return;
    const reg = regMap.get(srv.id);
    if (reg) {
      total += Number(reg.montoReal) || 0;
    } else if (srv.activo !== false) {
      // Si es variable y aún no llega el recibo, aporta $0 al total para no alterar el reparto
      if (!isServicioVariable(srv)) {
        total += Number(srv.montoBase) || 0;
      }
    }
  });

  return total;
}

function renderServiciosView(periodo, servicios, gastosReg, beneficiarios) {
  const regMap = new Map(gastosReg.map((r) => [r.servicioId, r]));
  const serviciosBase = servicios.filter((s) => s.tipo === 'base');
  const gastosEventuales = servicios.filter((s) => s.tipo === 'eventual' && s.periodoUnico === periodo);

  let totalMes = 0;
  let totalItems = 0;
  let pagadosItems = 0;

  const baseContainer = document.getElementById('serviciosBaseContainer');
  baseContainer.innerHTML = serviciosBase
    .map((srv) => {
      const reg = regMap.get(srv.id);
      const variable = isServicioVariable(srv);
      const isNoTocaBimestre = reg && Number(reg.montoReal) === 0 && !reg.pagado;
      const isEsperandoRecibo = variable && !reg;
      const isPaid = Boolean(reg && reg.pagado);

      const montoAplicable = reg
        ? Number(reg.montoReal)
        : variable
          ? 0
          : Number(srv.montoBase);

      if (!isNoTocaBimestre) {
        totalMes += montoAplicable;
        totalItems++;
        if (isPaid) pagadosItems++;
      }

      let cardClass = 'item-glass-card ';
      let orbIcon = '⚡';
      let priceHTML = `<div class="item-price">${formatMoney(montoAplicable)}</div>`;
      let badgeHTML = '';

      if (isNoTocaBimestre) {
        cardClass += 'is-temporal';
        orbIcon = '⏸';
        priceHTML = `<div class="item-price">$0.00</div>`;
        badgeHTML = `<span class="status-badge badge-temporal">Sin cobro este mes (Bimestral)</span>`;
      } else if (isPaid) {
        cardClass += 'is-paid';
        orbIcon = '✓';
        badgeHTML = `<span class="status-badge badge-paid">Pagado</span>`;
      } else if (isEsperandoRecibo) {
        cardClass += 'is-awaiting';
        orbIcon = '🧾';
        priceHTML = `<div class="item-price awaiting-dash">Sin monto</div>`;
        badgeHTML = srv.frecuencia === 'bimestral'
          ? `<span class="status-badge badge-awaiting">Esperando recibo · Bimestral</span>`
          : `<span class="status-badge badge-awaiting">Esperando recibo</span>`;
      } else {
        // Servicio fijo pendiente (Seguros, Internet)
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
          <div class="item-right">
            ${priceHTML}
            ${badgeHTML}
          </div>
        </div>
      `;
    })
    .join('');

  const evContainer = document.getElementById('gastosEventualesContainer');
  if (!gastosEventuales.length) {
    evContainer.innerHTML = `<div class="glass-card"><p class="card-desc">Sin gastos eventuales (pintura, reparaciones, etc.) en ${formatPeriodoHumano(periodo)}.</p></div>`;
  } else {
    evContainer.innerHTML = gastosEventuales
      .map((srv) => {
        const reg = regMap.get(srv.id);
        const montoAplicable = reg ? Number(reg.montoReal) : Number(srv.montoBase);
        const isPaid = Boolean(reg && reg.pagado);
        totalMes += montoAplicable;
        totalItems++;
        if (isPaid) pagadosItems++;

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
      })
      .join('');
  }

  document.getElementById('serviciosTotalMes').textContent = formatMoney(totalMes);
  document.getElementById('serviciosPagadosCount').textContent = `${pagadosItems} / ${totalItems}`;

  const miniBar = document.getElementById('serviciosMiniReparto');
  miniBar.innerHTML = beneficiarios
    .map((b) => {
      const cuota = (totalMes * Number(b.porcentaje)) / 100;
      return `
        <div class="mini-share-pill">
          <span>${escapeHTML(b.nombre.split(' ')[0])} (${b.porcentaje}%)</span>
          <strong>${formatMoney(cuota)}</strong>
        </div>
      `;
    })
    .join('');

  document.querySelectorAll('[data-srv-id]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.srvId);
      const srv = servicios.find((s) => s.id === id);
      const reg = regMap.get(id);
      openServicioActionSheet(srv, reg, periodo, beneficiarios);
    });
  });
}

function openServicioActionSheet(srv, regExistente, periodo, beneficiarios) {
  const variable = isServicioVariable(srv);
  const isPaid = Boolean(regExistente && regExistente.pagado);
  const tieneMontoCapturado = Boolean(regExistente && Number(regExistente.montoReal) > 0);

  // Si es variable y no tiene recibo capturado aún, el input arranca vacío ('') con placeholder
  const valorInicialInput = regExistente
    ? Number(regExistente.montoReal) > 0
      ? Number(regExistente.montoReal)
      : ''
    : variable
      ? ''
      : Number(srv.montoBase);

  const montoParaDesglose = Number(valorInicialInput) || 0;

  const renderDesgloseRows = (montoBaseCalc) =>
    beneficiarios
      .map((b) => {
        const parte = (montoBaseCalc * Number(b.porcentaje)) / 100;
        return `<div class="info-row"><span>${escapeHTML(b.nombre)} (${b.porcentaje}%)</span><strong>${formatMoney(parte)}</strong></div>`;
      })
      .join('');

  let html = `
    <div class="glass-card" style="margin-bottom:14px;">
      <span class="micro-label">DESGLOSE PROPORCIONAL DE ESTE RECIBO</span>
      <div class="mt-10" id="srvDesgloseContainer">${renderDesgloseRows(montoParaDesglose)}</div>
    </div>

    <div class="form-group">
      <label class="form-label">${variable && !tieneMontoCapturado ? `Cantidad del recibo llegado en ${formatPeriodoHumano(periodo)} (MXN)` : `Monto del recibo en ${formatPeriodoHumano(periodo)} (MXN)`}</label>
      <input type="number" step="0.01" id="inputReciboMonto" class="glass-input" value="${valorInicialInput}" placeholder="Ej. 645.00" />
    </div>
  `;

  if (srv.frecuencia === 'bimestral') {
    html += `
      <button type="button" id="btnBimestreNoToca" class="glass-btn-secondary" style="margin-bottom:10px;">
        ⏸ Marcar en $0 este mes (No toca bimestre)
      </button>
    `;
  }

  if (!isPaid) {
    html += `<div id="slidePagarServicioContainer"></div>`;
  } else {
    html += `<div id="slideDesmarcarServicioContainer"></div>`;
  }

  html += `
    <div class="protected-edit-box">
      <button type="button" id="btnToggleSrvEdit" class="lock-toggle-btn">
        <span>🔒</span> Configurar tarifa fija o variable
      </button>
      <div id="srvEditDrawer" class="protected-drawer">
        <div class="form-group">
          <label class="form-label">Nombre del servicio</label>
          <input type="text" id="editSrvNombre" class="glass-input" value="${escapeHTML(srv.nombre)}" />
        </div>
        <div class="form-group">
          <label class="form-label">Modalidad de cobro</label>
          <select id="editSrvModalidad" class="glass-select">
            <option value="fijo" ${!variable ? 'selected' : ''}>Tarifa fija mensual (precargada)</option>
            <option value="variable" ${variable ? 'selected' : ''}>Variable (esperando recibo en blanco)</option>
          </select>
        </div>
        <div class="form-group" id="groupEditSrvMontoBase" style="${variable ? 'display:none;' : ''}">
          <label class="form-label">Tarifa fija mensual (MXN)</label>
          <input type="number" step="0.01" id="editSrvMontoBase" class="glass-input" value="${Number(srv.montoBase)}" />
        </div>
        <button type="button" id="btnSaveSrvBase" class="glass-btn-primary">Guardar configuración</button>
        ${srv.tipo === 'eventual' ? `<button type="button" id="btnDeleteEventual" class="glass-btn-danger mt-10">Eliminar gasto eventual</button>` : ''}
      </div>
    </div>
  `;

  openSheet(srv.nombre, html);

  const inputRecibo = document.getElementById('inputReciboMonto');
  const desgloseEl = document.getElementById('srvDesgloseContainer');

  if (variable && !tieneMontoCapturado) {
    setTimeout(() => inputRecibo.focus(), 180);
  }

  // Recalcular desglose proporcional en vivo mientras escribes el recibo
  inputRecibo.addEventListener('input', () => {
    const val = parseFloat(inputRecibo.value) || 0;
    desgloseEl.innerHTML = renderDesgloseRows(val);
  });

  if (srv.frecuencia === 'bimestral') {
    document.getElementById('btnBimestreNoToca').addEventListener('click', async () => {
      if (regExistente) {
        await db.gastos_registro.update(regExistente.id, { montoReal: 0, pagado: false, fechaPago: null });
      } else {
        await db.gastos_registro.add({
          servicioId: srv.id,
          periodo,
          montoReal: 0,
          pagado: false,
          fechaPago: null
        });
      }
      closeSheet();
      await renderAll();
      showToast('Bimestre omitido este mes ($0)');
    });
  }

  if (!isPaid) {
    mountSlideToConfirm('slidePagarServicioContainer', {
      label: 'Desliza para registrar y pagar recibo',
      onConfirm: async () => {
        const montoReal = parseFloat(inputRecibo.value);
        if (isNaN(montoReal) || montoReal <= 0) {
          showToast('Escribe primero la cantidad del recibo');
          return;
        }
        if (regExistente) {
          await db.gastos_registro.update(regExistente.id, {
            montoReal,
            pagado: true,
            fechaPago: new Date().toISOString()
          });
        } else {
          await db.gastos_registro.add({
            servicioId: srv.id,
            periodo,
            montoReal,
            pagado: true,
            fechaPago: new Date().toISOString()
          });
        }
        closeSheet();
        await renderAll();
        showToast(`${srv.nombre} (${formatMoney(montoReal)}) pagado`);
      }
    });
  } else {
    mountSlideToConfirm('slideDesmarcarServicioContainer', {
      label: 'Desliza para revertir pago',
      danger: true,
      onConfirm: async () => {
        await db.gastos_registro.delete(regExistente.id);
        closeSheet();
        await renderAll();
        showToast('Pago revertido');
      }
    });
  }

  document.getElementById('btnToggleSrvEdit').addEventListener('click', (e) => {
    const drawer = document.getElementById('srvEditDrawer');
    const isOpen = drawer.classList.toggle('open');
    e.currentTarget.classList.toggle('unlocked', isOpen);
    e.currentTarget.innerHTML = isOpen
      ? '<span>🔓</span> Ocultar edición protegida'
      : '<span>🔒</span> Configurar tarifa fija o variable';
  });

  const selectModalidad = document.getElementById('editSrvModalidad');
  const groupMontoBase = document.getElementById('groupEditSrvMontoBase');
  selectModalidad.addEventListener('change', () => {
    groupMontoBase.style.display = selectModalidad.value === 'variable' ? 'none' : 'block';
  });

  document.getElementById('btnSaveSrvBase').addEventListener('click', async () => {
    const nombre = document.getElementById('editSrvNombre').value.trim();
    const esVar = selectModalidad.value === 'variable';
    const montoBase = esVar ? 0 : parseFloat(document.getElementById('editSrvMontoBase').value);
    if (!nombre || (!esVar && (isNaN(montoBase) || montoBase < 0))) {
      showToast('Verifica nombre y monto válido');
      return;
    }
    await db.servicios.update(srv.id, { nombre, esVariable: esVar, montoBase });
    closeSheet();
    await renderAll();
    showToast('Configuración del servicio guardada');
  });

  const btnDel = document.getElementById('btnDeleteEventual');
  if (btnDel) {
    btnDel.addEventListener('click', async () => {
      if (regExistente) await db.gastos_registro.delete(regExistente.id);
      await db.servicios.delete(srv.id);
      closeSheet();
      await renderAll();
      showToast('Gasto eventual eliminado');
    });
  }
}

function openNuevoGastoEventualSheet() {
  const periodo = getPeriodoKey();
  const html = `
    <p class="card-desc" style="margin-bottom:12px;">Este gasto se aplicará únicamente a <strong>${formatPeriodoHumano(periodo)}</strong> y se dividirá proporcionalmente entre los 4.</p>
    <div class="form-group">
      <label class="form-label">Concepto del gasto</label>
      <input type="text" id="newEvNombre" class="glass-input" placeholder="Ej. Compra de pintura / Reparación" />
    </div>
    <div class="form-group">
      <label class="form-label">Monto total (MXN)</label>
      <input type="number" step="0.01" id="newEvMonto" class="glass-input" placeholder="850.00" />
    </div>
    <button type="button" id="btnCrearEventual" class="glass-btn-primary">Agregar Gasto al Mes</button>
  `;
  openSheet('Nuevo Gasto Eventual', html);

  document.getElementById('btnCrearEventual').addEventListener('click', async () => {
    const nombre = document.getElementById('newEvNombre').value.trim();
    const montoBase = parseFloat(document.getElementById('newEvMonto').value);
    if (!nombre || isNaN(montoBase) || montoBase <= 0) {
      showToast('Ingresa concepto y monto mayor a 0');
      return;
    }
    await db.servicios.add({
      nombre,
      montoBase,
      frecuencia: 'unico',
      tipo: 'eventual',
      esVariable: false,
      periodoUnico: periodo,
      activo: true,
      porcentajesCustom: null,
      orden: 999
    });
    closeSheet();
    await renderAll();
    showToast('Gasto eventual agregado');
  });
}

// ==================== VISTA 3: REPARTO AUTOMÁTICO Y CUENTAS ====================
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
      const entrega = entregasMap.get(ben.id);
      const isEntregado = Boolean(entrega && entrega.entregado);

      const cuentaPrincipal = (ben.cuentasBancarias || [])[0];
      const bancoResumen = cuentaPrincipal && cuentaPrincipal.numeroCuenta
        ? `${cuentaPrincipal.banco} · ••••${cuentaPrincipal.numeroCuenta.slice(-4)}`
        : 'Sin cuenta capturada';

      return `
        <div class="item-glass-card beneficiario-card ${isEntregado ? 'is-paid' : ''}" data-ben-id="${ben.id}">
          <div class="ben-top-row">
            <div class="item-left">
              <div class="status-orb">${isEntregado ? '✓' : `${pct}%`}</div>
              <div class="item-info">
                <div class="item-title">${escapeHTML(ben.nombre)}</div>
                <div class="item-sub">${escapeHTML(bancoResumen)}</div>
              </div>
            </div>
            <div class="item-right">
              <div class="item-price ${netoParte >= 0 ? 'text-emerald' : 'text-rose'}">${formatMoney(netoParte)}</div>
              <span class="status-badge ${isEntregado ? 'badge-paid' : 'badge-pending'}">
                ${isEntregado ? 'Transferido ✓' : 'Por transferir'}
              </span>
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
      const entrega = entregasMap.get(id);
      const pct = Number(ben.porcentaje) || 0;
      const netoParte = ((brutoRentas - totalServicios) * pct) / 100;
      openBeneficiarioSheet(ben, entrega, periodo, netoParte);
    });
  });
}

function openBeneficiarioSheet(ben, entregaExistente, periodo, netoParte) {
  const isEntregado = Boolean(entregaExistente && entregaExistente.entregado);
  const cuentas = ben.cuentasBancarias || [];

  const cuentasHTML = cuentas.length
    ? cuentas
        .map(
          (cta) => `
        <div class="bank-account-box">
          <div class="bank-row-top">
            <strong>${escapeHTML(cta.banco || 'Banco')} (${escapeHTML(cta.tipo || 'CLABE')})</strong>
            ${
              cta.numeroCuenta
                ? `<button type="button" class="copy-mini-btn" data-copy="${escapeHTML(cta.numeroCuenta)}">Copiar</button>`
                : ''
            }
          </div>
          <div class="item-sub">Titular: ${escapeHTML(cta.titular || ben.nombre)}</div>
          <div style="font-family:monospace; font-size:0.92rem; margin-top:4px; color:#e0f2fe;">
            ${escapeHTML(cta.numeroCuenta || 'Sin número registrado')}
          </div>
        </div>
      `
        )
        .join('')
    : `<p class="card-desc">No hay cuentas registradas aún.</p>`;

  let html = `
    <div class="glass-card" style="margin-bottom:14px; text-align:center;">
      <span class="micro-label">NETO A TRANSFERIR (${ben.porcentaje}%)</span>
      <div class="hero-amount text-emerald">${formatMoney(netoParte)}</div>
    </div>

    <div class="section-header-row">
      <h4 class="section-title">Cuentas Bancarias</h4>
    </div>
    ${cuentasHTML}

    <div id="slideEntregaContainer"></div>

    <div class="protected-edit-box">
      <button type="button" id="btnToggleAgregarCuenta" class="lock-toggle-btn">
        <span>🔒</span> Agregar otra cuenta bancaria a ${escapeHTML(ben.nombre)}
      </button>
      <div id="drawerNuevaCuenta" class="protected-drawer">
        <div class="form-group">
          <label class="form-label">Banco</label>
          <input type="text" id="newCtaBanco" class="glass-input" placeholder="Ej. BBVA, Banorte, Nu..." />
        </div>
        <div class="form-group">
          <label class="form-label">Nombre del titular</label>
          <input type="text" id="newCtaTitular" class="glass-input" value="${escapeHTML(ben.nombre)}" />
        </div>
        <div class="form-group">
          <label class="form-label">CLABE / Número de Cuenta / Tarjeta</label>
          <input type="text" id="newCtaNumero" class="glass-input" placeholder="18 dígitos CLABE o 16 tarjeta" />
        </div>
        <div class="form-group">
          <label class="form-label">Tipo</label>
          <select id="newCtaTipo" class="glass-select">
            <option value="CLABE">CLABE Interbancaria</option>
            <option value="Tarjeta">Tarjeta de Débito</option>
            <option value="Cuenta">Número de Cuenta</option>
          </select>
        </div>
        <button type="button" id="btnGuardarNuevaCuenta" class="glass-btn-primary">Guardar cuenta</button>
      </div>
    </div>
  `;

  openSheet(ben.nombre, html);

  document.querySelectorAll('[data-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const val = btn.dataset.copy;
      try {
        await navigator.clipboard.writeText(val);
        showToast('Cuenta copiada al portapapeles');
      } catch {
        showToast('No se pudo copiar automáticamente');
      }
    });
  });

  if (!isEntregado) {
    mountSlideToConfirm('slideEntregaContainer', {
      label: 'Desliza para marcar transferido',
      onConfirm: async () => {
        await db.reparto_entregas.add({
          beneficiarioId: ben.id,
          periodo,
          entregado: true,
          montoNeto: netoParte,
          fechaEntrega: new Date().toISOString()
        });
        closeSheet();
        await renderAll();
        showToast(`Transferencia a ${ben.nombre} registrada`);
      }
    });
  } else {
    mountSlideToConfirm('slideEntregaContainer', {
      label: 'Desliza para desmarcar transferencia',
      danger: true,
      onConfirm: async () => {
        await db.reparto_entregas.delete(entregaExistente.id);
        closeSheet();
        await renderAll();
        showToast('Transferencia desmarcada');
      }
    });
  }

  document.getElementById('btnToggleAgregarCuenta').addEventListener('click', (e) => {
    const drawer = document.getElementById('drawerNuevaCuenta');
    const isOpen = drawer.classList.toggle('open');
    e.currentTarget.classList.toggle('unlocked', isOpen);
  });

  document.getElementById('btnGuardarNuevaCuenta').addEventListener('click', async () => {
    const banco = document.getElementById('newCtaBanco').value.trim();
    const titular = document.getElementById('newCtaTitular').value.trim();
    const numeroCuenta = document.getElementById('newCtaNumero').value.trim();
    const tipo = document.getElementById('newCtaTipo').value;

    if (!banco || !numeroCuenta) {
      showToast('Completa banco y número de cuenta');
      return;
    }

    const updatedCuentas = [
      ...(ben.cuentasBancarias || []),
      {
        id: `cta_${ben.id}_${Date.now()}`,
        banco,
        titular: titular || ben.nombre,
        numeroCuenta,
        tipo,
        principal: false
      }
    ];

    await db.beneficiarios.update(ben.id, { cuentasBancarias: updatedCuentas });
    closeSheet();
    await renderAll();
    showToast('Cuenta bancaria añadida');
  });
}

// ==================== VISTA 4: AJUSTES DE BENEFICIARIOS ====================
async function renderAjustesBeneficiarios(beneficiariosParam) {
  const beneficiarios = beneficiariosParam || (await db.beneficiarios.orderBy('orden').toArray());
  const container = document.getElementById('ajustesBeneficiariosContainer');
  const unlocked = state.beneficiariosUnlocked;

  container.innerHTML = beneficiarios
    .map((ben) => {
      const cta0 = (ben.cuentasBancarias || [])[0] || { banco: '', numeroCuenta: '', titular: ben.nombre };
      return `
        <div class="bank-account-box" data-edit-ben="${ben.id}">
          <div class="form-group">
            <label class="form-label">Nombre Persona ${ben.orden}</label>
            <input type="text" class="glass-input ben-name-input" value="${escapeHTML(ben.nombre)}" ${!unlocked ? 'disabled' : ''} />
          </div>
          <div style="display:grid; grid-template-columns: 1fr 2fr; gap:8px;">
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Porcentaje (%)</label>
              <input type="number" class="glass-input ben-pct-input" value="${ben.porcentaje}" ${!unlocked ? 'disabled' : ''} />
            </div>
            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label">Banco principal</label>
              <input type="text" class="glass-input ben-bank-input" value="${escapeHTML(cta0.banco)}" ${!unlocked ? 'disabled' : ''} />
            </div>
          </div>
          <div class="form-group mt-10" style="margin-bottom:0;">
            <label class="form-label">CLABE / Cuenta principal</label>
            <input type="text" class="glass-input ben-acc-input" value="${escapeHTML(cta0.numeroCuenta)}" ${!unlocked ? 'disabled' : ''} />
          </div>
        </div>
      `;
    })
    .join('');

  if (unlocked) {
    container.innerHTML += `
      <button type="button" id="btnGuardarBeneficiarios" class="glass-btn-primary mt-10">
        Guardar configuración de los 4 beneficiarios
      </button>
    `;

    document.getElementById('btnGuardarBeneficiarios').addEventListener('click', async () => {
      const boxes = container.querySelectorAll('[data-edit-ben]');
      let sumaPct = 0;
      const updates = [];

      boxes.forEach((box) => {
        const id = Number(box.dataset.editBen);
        const orig = beneficiarios.find((b) => b.id === id);
        const nombre = box.querySelector('.ben-name-input').value.trim() || orig.nombre;
        const porcentaje = parseFloat(box.querySelector('.ben-pct-input').value) || 0;
        const banco = box.querySelector('.ben-bank-input').value.trim();
        const numeroCuenta = box.querySelector('.ben-acc-input').value.trim();

        sumaPct += porcentaje;
        const cuentas = [...(orig.cuentasBancarias || [])];
        if (cuentas.length > 0) {
          cuentas[0] = { ...cuentas[0], banco, titular: nombre, numeroCuenta };
        } else {
          cuentas.push({ id: `cta_${id}_1`, banco, titular: nombre, numeroCuenta, tipo: 'CLABE', principal: true });
        }

        updates.push({ id, nombre, porcentaje, cuentasBancarias: cuentas });
      });

      if (Math.abs(sumaPct - 100) > 0.01) {
        showToast(`Los porcentajes suman ${sumaPct}% (deben sumar 100%)`);
        return;
      }

      for (const u of updates) {
        await db.beneficiarios.update(u.id, {
          nombre: u.nombre,
          porcentaje: u.porcentaje,
          cuentasBancarias: u.cuentasBancarias
        });
      }

      state.beneficiariosUnlocked = false;
      const toggleBtn = document.getElementById('btnToggleEditBeneficiarios');
      toggleBtn.classList.remove('unlocked');
      toggleBtn.innerHTML = '<span class="lock-icon">🔒</span> Desbloquear';

      await renderAll();
      showToast('Beneficiarios y cuentas guardados');
    });
  }
}

// ==================== COMPONENTE SLIDE-TO-CONFIRM ====================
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

  let dragging = false;
  let startX = 0;
  let currentX = 0;

  const getMaxSlide = () => track.clientWidth - thumb.clientWidth - 8;

  const onStart = (clientX) => {
    dragging = true;
    startX = clientX - currentX;
    thumb.style.transition = 'none';
    fill.style.transition = 'none';
  };

  const onMove = (clientX) => {
    if (!dragging) return;
    const max = getMaxSlide();
    currentX = Math.max(0, Math.min(max, clientX - startX));
    thumb.style.transform = `translateX(${currentX}px)`;
    fill.style.width = `${currentX + thumb.clientWidth + 4}px`;
  };

  const onEnd = async () => {
    if (!dragging) return;
    dragging = false;
    const max = getMaxSlide();
    if (currentX >= max * 0.86) {
      thumb.style.transform = `translateX(${max}px)`;
      fill.style.width = '100%';
      if (navigator.vibrate) navigator.vibrate(25);
      await onConfirm();
      // Resetear el slider si hubo validación fallida y no se cerró el cajón
      currentX = 0;
      thumb.style.transform = 'translateX(0px)';
      fill.style.width = '56px';
    } else {
      currentX = 0;
      thumb.style.transition = 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      fill.style.transition = 'width 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      thumb.style.transform = 'translateX(0px)';
      fill.style.width = '56px';
    }
  };

  thumb.addEventListener('touchstart', (e) => onStart(e.touches[0].clientX), { passive: true });
  window.addEventListener('touchmove', (e) => { if (dragging) onMove(e.touches[0].clientX); }, { passive: true });
  window.addEventListener('touchend', onEnd);

  thumb.addEventListener('mousedown', (e) => onStart(e.clientX));
  window.addEventListener('mousemove', (e) => { if (dragging) onMove(e.clientX); });
  window.addEventListener('mouseup', onEnd);
}

// ==================== GESTIÓN DEL BOTTOM SHEET ====================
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
  let startY = 0;
  let deltaY = 0;

  handle.addEventListener('touchstart', (e) => {
    startY = e.touches[0].clientY;
    sheet.style.transition = 'none';
  }, { passive: true });

  handle.addEventListener('touchmove', (e) => {
    deltaY = Math.max(0, e.touches[0].clientY - startY);
    sheet.style.transform = `translate(-50%, ${deltaY}px)`;
  }, { passive: true });

  handle.addEventListener('touchend', () => {
    sheet.style.transition = '';
    if (deltaY > 95) {
      closeSheet();
    } else {
      sheet.style.transform = '';
    }
    deltaY = 0;
  });
}
