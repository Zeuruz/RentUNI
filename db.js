// RentUni v4 — Capa de Datos en la Nube (Firebase Firestore + Persistencia Offline Nativa)
// Mantiene compatibilidad total para importar respaldos JSON de RentaGlass v1/v2/v3.

const firebaseConfig = {
  apiKey: "AIzaSyApeANy0EPtlegJatH72gHZUymTyDMPmZg",
  authDomain: "rentaglass-4fd37.firebaseapp.com",
  projectId: "rentaglass-4fd37",
  storageBucket: "rentaglass-4fd37.firebasestorage.app",
  messagingSenderId: "313706123400",
  appId: "1:313706123400:web:ade48c34d339a4ae084f3d"
};

firebase.initializeApp(firebaseConfig);
const firestore = firebase.firestore();

// Activar caché offline persistente (mínimo consumo de datos + cola automática sin internet)
firestore.enablePersistence({ synchronizeTabs: true }).catch((err) => {
  console.warn('Persistencia offline no disponible en esta pestaña:', err.code);
});

const APP_DOC_REF = firestore.collection('rentuni_app').doc('datos_v1');

// Estado en memoria sincronizado en tiempo real
window.rentUniData = {
  locales: [],
  pagos: [],
  servicios: [],
  gastos_registro: [],
  beneficiarios: [],
  reparto_entregas: [],
  usuarios: [],
  actividad: [],
  configuracion: {}
};

function getDefaultData() {
  return {
    locales: [
      { id: 1, nombre: 'Local 1', inquilino: 'Inquilino Local 1', montoRenta: 5000, estado: 'activo', notas: '', orden: 1 },
      { id: 2, nombre: 'Local 2', inquilino: 'Inquilino Local 2', montoRenta: 5000, estado: 'activo', notas: '', orden: 2 },
      { id: 3, nombre: 'Local 3', inquilino: 'Inquilino Local 3', montoRenta: 4500, estado: 'activo', notas: '', orden: 3 }
    ],
    pagos: [],
    servicios: [
      { id: 1, nombre: 'Internet', montoBase: 971.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, orden: 1 },
      { id: 2, nombre: 'Agua', montoBase: 0, frecuencia: 'mensual', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, orden: 2 },
      { id: 3, nombre: 'Luz (CFE)', montoBase: 0, frecuencia: 'bimestral', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, orden: 3 },
      { id: 4, nombre: 'Gas', montoBase: 0, frecuencia: 'mensual', tipo: 'base', esVariable: true, periodoUnico: null, activo: true, orden: 4 },
      { id: 5, nombre: 'Seguro Gael', montoBase: 1150.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, orden: 5 },
      { id: 6, nombre: 'Seguro mamá', montoBase: 2717.63, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, orden: 6 },
      { id: 7, nombre: 'Carlos y Karla', montoBase: 2536.00, frecuencia: 'mensual', tipo: 'base', esVariable: false, periodoUnico: null, activo: true, orden: 7 }
    ],
    gastos_registro: [],
    beneficiarios: [
      {
        id: 1,
        nombre: 'Mamá',
        porcentaje: 40,
        orden: 1,
        cuentasBancarias: [
          { id: 'cta_1_1', banco: 'BBVA', titular: 'Mamá', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        id: 2,
        nombre: 'Beneficiario 2',
        porcentaje: 20,
        orden: 2,
        cuentasBancarias: [
          { id: 'cta_2_1', banco: 'Banorte', titular: 'Beneficiario 2', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        id: 3,
        nombre: 'Beneficiario 3',
        porcentaje: 20,
        orden: 3,
        cuentasBancarias: [
          { id: 'cta_3_1', banco: 'Santander', titular: 'Beneficiario 3', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      },
      {
        id: 4,
        nombre: 'Beneficiario 4',
        porcentaje: 20,
        orden: 4,
        cuentasBancarias: [
          { id: 'cta_4_1', banco: 'BBVA', titular: 'Beneficiario 4', numeroCuenta: '', tipo: 'CLABE', principal: true }
        ]
      }
    ],
    reparto_entregas: [],
    usuarios: [
      { id: 'u1', nombre: 'Mamá', rol: 'admin', nip: null, color: '#10b981' },
      { id: 'u2', nombre: 'Usuario 2', rol: 'member', nip: null, color: '#38bdf8' },
      { id: 'u3', nombre: 'Usuario 3', rol: 'member', nip: null, color: '#818cf8' },
      { id: 'u4', nombre: 'Usuario 4', rol: 'member', nip: null, color: '#f59e0b' }
    ],
    actividad: [],
    configuracion: {
      schemaVersion: '4.0.0',
      updatedAt: new Date().toISOString()
    }
  };
}

function nextId(arr) {
  if (!Array.isArray(arr) || !arr.length) return 1;
  return Math.max(...arr.map((x) => Number(x.id) || 0)) + 1;
}

async function guardarEnNube(accionTexto, usuarioNombre) {
  const ahora = new Date().toISOString();
  if (accionTexto && usuarioNombre) {
    const log = window.rentUniData.actividad || [];
    log.unshift({
      id: Date.now(),
      texto: accionTexto,
      usuario: usuarioNombre,
      fecha: ahora
    });
    // Conservar solo los últimos 40 movimientos para ahorrar datos
    window.rentUniData.actividad = log.slice(0, 40);
  }
  window.rentUniData.configuracion = {
    ...(window.rentUniData.configuracion || {}),
    updatedAt: ahora
  };

  // Escribir en Firestore (si está offline, se guarda en la cola local y se sube solo al volver Wi-Fi)
  try {
    await APP_DOC_REF.set(window.rentUniData, { merge: false });
  } catch (e) {
    console.warn('Guardado en cola offline:', e);
  }
}

function suscribirDatosEnTiempoReal(onUpdate) {
  return APP_DOC_REF.onSnapshot(
    { includeMetadataChanges: true },
    async (docSnap) => {
      const fromCache = docSnap.metadata.fromCache;
      const hasPending = docSnap.metadata.hasPendingWrites;

      if (!docSnap.exists) {
        if (!fromCache) {
          window.rentUniData = getDefaultData();
          await APP_DOC_REF.set(window.rentUniData);
        } else if (!window.rentUniData.locales.length) {
          window.rentUniData = getDefaultData();
        }
      } else {
        const data = docSnap.data();
        const def = getDefaultData();
        window.rentUniData = {
          locales: Array.isArray(data.locales) ? data.locales : def.locales,
          pagos: Array.isArray(data.pagos) ? data.pagos : [],
          servicios: Array.isArray(data.servicios) ? data.servicios : def.servicios,
          gastos_registro: Array.isArray(data.gastos_registro) ? data.gastos_registro : [],
          beneficiarios: Array.isArray(data.beneficiarios) ? data.beneficiarios : def.beneficiarios,
          reparto_entregas: Array.isArray(data.reparto_entregas) ? data.reparto_entregas : [],
          usuarios: Array.isArray(data.usuarios) && data.usuarios.length === 4 ? data.usuarios : def.usuarios,
          actividad: Array.isArray(data.actividad) ? data.actividad : [],
          configuracion: data.configuracion || def.configuracion
        };
      }

      onUpdate({ fromCache, hasPending });
    },
    (err) => {
      console.error('Error escuchando Firestore:', err);
      onUpdate({ error: err.message });
    }
  );
}

function exportarRespaldoJSON() {
  return {
    app: 'RentUni',
    schemaVersion: 4,
    exportedAt: new Date().toISOString(),
    data: window.rentUniData
  };
}

async function importarRespaldoJSON(payload, usuarioNombre) {
  if (!payload || !payload.data) {
    throw new Error('El archivo JSON no corresponde a un respaldo válido de RentUni / RentaGlass.');
  }
  const d = payload.data;
  const def = getDefaultData();

  window.rentUniData = {
    locales: Array.isArray(d.locales) ? d.locales : def.locales,
    pagos: Array.isArray(d.pagos) ? d.pagos : [],
    servicios: Array.isArray(d.servicios) ? d.servicios : def.servicios,
    gastos_registro: Array.isArray(d.gastos_registro) ? d.gastos_registro : [],
    beneficiarios: Array.isArray(d.beneficiarios) ? d.beneficiarios : def.beneficiarios,
    reparto_entregas: Array.isArray(d.reparto_entregas) ? d.reparto_entregas : [],
    // Preservar los 4 usuarios/NIPs actuales si el respaldo viene de v1/v2/v3
    usuarios: Array.isArray(d.usuarios) && d.usuarios.length === 4
      ? d.usuarios
      : (window.rentUniData.usuarios.length === 4 ? window.rentUniData.usuarios : def.usuarios),
    actividad: window.rentUniData.actividad || [],
    configuracion: {
      schemaVersion: '4.0.0',
      updatedAt: new Date().toISOString()
    }
  };

  await guardarEnNube('Importó respaldo JSON a la nube', usuarioNombre || 'Usuario');
}
