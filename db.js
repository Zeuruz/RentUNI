// RentaGlass v3 — Esquema Inmutable de Base de Datos Local (IndexedDB via Dexie.js)
// REGLA DE ARQUITECTURA: Estructura idéntica a v1/v2 para preservar el 100% de los datos existentes.

const db = new Dexie('RentaGlassDB');

db.version(1).stores({
  // Locales comerciales / propiedades
  // estado: 'activo' | 'temporal'
  locales: '++id, nombre, inquilino, montoRenta, estado, orden',

  // Registro histórico de cobros por periodo ('YYYY-MM')
  // Soporta 1 pago completo o múltiples abonos parciales por local y periodo
  pagos: '++id, localId, periodo, [localId+periodo], montoPagado, metodoPago, fechaPago',

  // Catálogo de servicios base (recurrentes) y gastos eventuales
  // Nota v3: servicios variables (Agua, Luz, Gas) usan montoBase = 0 y esVariable = true (o nombre coincidente en datos migrados)
  servicios: '++id, nombre, montoBase, frecuencia, tipo, periodoUnico, activo, orden',

  // Registro real de recibos/pagos de servicios por periodo ('YYYY-MM')
  gastos_registro: '++id, servicioId, periodo, [servicioId+periodo], montoReal, pagado, fechaPago',

  // Los 4 beneficiarios del reparto porcentual (20, 20, 20, 40 por defecto)
  beneficiarios: '++id, nombre, porcentaje, orden',

  // Estado de transferencias entregadas por beneficiario y periodo
  reparto_entregas: '++id, beneficiarioId, periodo, [beneficiarioId+periodo], entregado, montoNeto, fechaEntrega',

  // Configuración general y metadatos de respaldo
  configuracion: 'clave'
});

async function inicializarDatosBase() {
  const countBeneficiarios = await db.beneficiarios.count();
  if (countBeneficiarios === 0) {
    await db.beneficiarios.bulkAdd([
      {
        nombre: 'Beneficiario 1',
        porcentaje: 20,
        orden: 1,
        cuentasBancarias: [
          { id: 'cta_1_1', banco: 'BBVA', titular: 'Beneficiario 1', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        nombre: 'Beneficiario 2',
        porcentaje: 20,
        orden: 2,
        cuentasBancarias: [
          { id: 'cta_2_1', banco: 'Banorte', titular: 'Beneficiario 2', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        nombre: 'Beneficiario 3',
        porcentaje: 20,
        orden: 3,
        cuentasBancarias: [
          { id: 'cta_3_1', banco: 'Santander', titular: 'Beneficiario 3', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        nombre: 'Beneficiario 4 (40%)',
        porcentaje: 40,
        orden: 4,
        cuentasBancarias: [
          { id: 'cta_4_1', banco: 'BBVA', titular: 'Beneficiario 4', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      }
    ]);
  }

  const countLocales = await db.locales.count();
  if (countLocales === 0) {
    await db.locales.bulkAdd([
      { nombre: 'Local 1', inquilino: 'Inquilino Local 1', montoRenta: 5000, estado: 'activo', notas: '', orden: 1 },
      { nombre: 'Local 2', inquilino: 'Inquilino Local 2', montoRenta: 5000, estado: 'activo', notas: '', orden: 2 },
      { nombre: 'Local 3', inquilino: 'Inquilino Local 3', montoRenta: 4500, estado: 'activo', notas: '', orden: 3 }
    ]);
  }

  const countServicios = await db.servicios.count();
  if (countServicios === 0) {
    await db.servicios.bulkAdd([
      { nombre: 'Internet', montoBase: 971.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 1 },
      { nombre: 'Agua', montoBase: 0, frecuencia: 'mensual', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 2 },
      { nombre: 'Luz (CFE)', montoBase: 0, frecuencia: 'bimestral', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 3 },
      { nombre: 'Gas', montoBase: 0, frecuencia: 'mensual', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 4 },
      { nombre: 'Seguro Gael', montoBase: 1150.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 5 },
      { nombre: 'Seguro mamá', montoBase: 2717.63, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 6 },
      { nombre: 'Carlos y Karla', montoBase: 2536.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, porcentajesCustom: null, orden: 7 }
    ]);
  }

  const schemaMeta = await db.configuracion.get('schemaVersion');
  if (!schemaMeta) {
    await db.configuracion.put({
      clave: 'schemaVersion',
      valor: '1.0.0',
      creadoEn: new Date().toISOString()
    });
  }
}

async function exportarRespaldoJSON() {
  const [
    locales,
    pagos,
    servicios,
    gastos_registro,
    beneficiarios,
    reparto_entregas,
    configuracion
  ] = await Promise.all([
    db.locales.toArray(),
    db.pagos.toArray(),
    db.servicios.toArray(),
    db.gastos_registro.toArray(),
    db.beneficiarios.toArray(),
    db.reparto_entregas.toArray(),
    db.configuracion.toArray()
  ]);

  return {
    app: 'RentaGlass',
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    data: {
      locales,
      pagos,
      servicios,
      gastos_registro,
      beneficiarios,
      reparto_entregas,
      configuracion
    }
  };
}

async function importarRespaldoJSON(payload) {
  if (!payload || payload.app !== 'RentaGlass' || !payload.data) {
    throw new Error('El archivo JSON no corresponde a un respaldo válido de RentaGlass.');
  }

  const d = payload.data;
  await db.transaction(
    'rw',
    [
      db.locales,
      db.pagos,
      db.servicios,
      db.gastos_registro,
      db.beneficiarios,
      db.reparto_entregas,
      db.configuracion
    ],
    async () => {
      await Promise.all([
        db.locales.clear(),
        db.pagos.clear(),
        db.servicios.clear(),
        db.gastos_registro.clear(),
        db.beneficiarios.clear(),
        db.reparto_entregas.clear(),
        db.configuracion.clear()
      ]);

      if (Array.isArray(d.locales) && d.locales.length) await db.locales.bulkPut(d.locales);
      if (Array.isArray(d.pagos) && d.pagos.length) await db.pagos.bulkPut(d.pagos);
      if (Array.isArray(d.servicios) && d.servicios.length) await db.servicios.bulkPut(d.servicios);
      if (Array.isArray(d.gastos_registro) && d.gastos_registro.length) await db.gastos_registro.bulkPut(d.gastos_registro);
      if (Array.isArray(d.beneficiarios) && d.beneficiarios.length) await db.beneficiarios.bulkPut(d.beneficiarios);
      if (Array.isArray(d.reparto_entregas) && d.reparto_entregas.length) await db.reparto_entregas.bulkPut(d.reparto_entregas);
      if (Array.isArray(d.configuracion) && d.configuracion.length) await db.configuracion.bulkPut(d.configuracion);
    }
  );
}
