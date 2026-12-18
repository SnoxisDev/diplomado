import { auth, db } from './firebase-config.js';
import { signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { getLicenseStatus, asegurarLicenciaInicial, tienePagoPendiente, renderLicenseBanner, abrirModalPago } from './licencia.js';
import { PAYMENT_CONFIG } from './payment-config.js';
import { collection, query, where, getDocs, addDoc, doc, updateDoc, getDoc, deleteDoc, orderBy, limit } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

// ==========================================
// BITÁCORA DE AUDITORÍA
// ==========================================
async function registrarBitacora(accion, detalle) {
    try {
        await addDoc(collection(db, "bitacora"), {
            fecha: new Date(),
            usuario_id: auth.currentUser ? auth.currentUser.uid : "Doctor",
            accion: accion,
            detalle: detalle
        });
    } catch (e) {
        console.error("Error al registrar bitácora:", e);
    }
}

// VARIABLES GLOBALES Y CACHÉS CLÍNICOS
let selectedPatientId = null;
let chartInstance = null;
let listaPacientesCache = [];
let doctorProfileCache = {};
let licenseStatus = null;

function licenciaBloqueada() {
    return !!licenseStatus && (licenseStatus.estado === 'vencida' || licenseStatus.estado === 'sin_licencia');
}

async function refrescarLicenciaUI() {
    if (!auth.currentUser) return;
    const snap = await getDoc(doc(db, "users", auth.currentUser.uid));
    if (!snap.exists()) return;
    const data = snap.data();
    licenseStatus = getLicenseStatus(data);
    doctorProfileCache = licenseStatus.plan === 'starter' ? { ...data, clinicaLogo: '', firmaDigital: '' } : data;
    const pendiente = await tienePagoPendiente(auth.currentUser.uid);
    renderLicenseBanner(document.getElementById('licenseBanner'), licenseStatus, pendiente, () => window.abrirPagoLicencia());
}

window.abrirPagoLicencia = async (plan = 'pro') => {
    if (!auth.currentUser) return;
    const enviado = await abrirModalPago(auth.currentUser.uid, doctorProfileCache, plan);
    if (enviado) refrescarLicenciaUI();
};
const sesionesHistorialMap = new Map();

// ELEMENTOS DOM
const bellBtn = document.getElementById('bellBtn');
const dropdown = document.getElementById('dropdownMenu');
const badge = document.getElementById('notificationBadge');
const reqList = document.getElementById('requestsList');
const logoutBtn = document.getElementById('logoutBtn');
const ctx = document.getElementById('patientChart').getContext('2d');
const statPacientes = document.getElementById('stat-dr-pacientes');
const statRutinas = document.getElementById('stat-dr-rutinas');
const statCompletados = document.getElementById('stat-dr-completados');
const statSolicitudes = document.getElementById('stat-dr-solicitudes');
const badgeActivePatients = document.getElementById('badgeActivePatientsCount');
const headerAvatar = document.getElementById('headerAvatar');
const heroDoctorAvatar = document.getElementById('heroDoctorAvatar');
const doctorNameHeader = document.getElementById('doctorNameHeader');

// UTILIDAD: Obtener dolor EVA (compatible con campo directo y colección histórica)
async function obtenerDolorAsignacion(assignId, assignData) {
    if (assignData && typeof assignData.nivel_dolor === 'number') {
        return assignData.nivel_dolor;
    }
    try {
        const qDolor = query(
            collection(db, "evaluaciones_dolor"),
            where("id_asignacion", "==", assignId),
            limit(1)
        );
        const snapD = await getDocs(qDolor);
        if (!snapD.empty) {
            const val = snapD.docs[0].data().nivel_dolor;
            return typeof val === 'number' ? val : parseInt(val) || null;
        }
    } catch (_) {}
    return null;
}

function formatearNombreEjercicio(codigo) {
    const limpio = (codigo || "ejercicio").toLowerCase();
    if (limpio.includes("flexion_codo") || limpio.includes("codo")) return "Flexión de Codo";
    if (limpio.includes("elevacion_lateral") || limpio.includes("lateral")) return "Elevación Lateral";
    if (limpio.includes("elevacion_frontal") || limpio.includes("frontal")) return "Elevación Frontal";
    if (limpio.includes("sentadilla") || limpio.includes("rodilla")) return "Sentadilla Terapéutica";
    return limpio.replace(/_/g, ' ').toUpperCase();
}

function renderizarBadgeEVA(dolor) {
    if (dolor === null || dolor === undefined) {
        return `<span style="background:rgba(148,163,184,0.12); color:#94a3b8; padding:4px 10px; border-radius:20px; font-size:0.76rem; font-weight:700;">Sin registro</span>`;
    }
    if (dolor <= 3) {
        return `<span style="background:rgba(16,185,129,0.15); color:#34d399; border:1px solid rgba(16,185,129,0.35); padding:4px 10px; border-radius:20px; font-size:0.78rem; font-weight:800;"><i class="fa-regular fa-face-smile"></i> EVA ${dolor}/10</span>`;
    }
    if (dolor <= 6) {
        return `<span style="background:rgba(245,158,11,0.16); color:#fbbf24; border:1px solid rgba(245,158,11,0.35); padding:4px 10px; border-radius:20px; font-size:0.78rem; font-weight:800;"><i class="fa-regular fa-face-meh"></i> EVA ${dolor}/10</span>`;
    }
    return `<span style="background:rgba(239,68,68,0.18); color:#f87171; border:1px solid rgba(239,68,68,0.4); padding:4px 10px; border-radius:20px; font-size:0.78rem; font-weight:800;"><i class="fa-solid fa-triangle-exclamation"></i> EVA ${dolor}/10</span>`;
}

// ==========================================
// 1. INICIALIZAR GRÁFICO DUAL (REPETICIONES + DOLOR EVA)
// ==========================================
function initChart() {
    chartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels: ['Sesión 1', 'Sesión 2', 'Sesión 3', 'Sesión 4', 'Sesión 5'],
            datasets: [
                {
                    label: 'Repeticiones Logradas',
                    data: [0, 0, 0, 0, 0],
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59, 130, 246, 0.14)',
                    borderWidth: 3,
                    tension: 0.38,
                    pointBackgroundColor: '#ffffff',
                    pointBorderColor: '#3b82f6',
                    pointRadius: 5,
                    pointHoverRadius: 7,
                    fill: true,
                    yAxisID: 'y'
                },
                {
                    label: 'Dolor EVA (1-10)',
                    data: [null, null, null, null, null],
                    borderColor: '#f59e0b',
                    backgroundColor: 'rgba(245, 158, 11, 0.08)',
                    borderWidth: 2.5,
                    borderDash: [6, 4],
                    tension: 0.35,
                    pointBackgroundColor: '#ef4444',
                    pointBorderColor: '#fbbf24',
                    pointRadius: 5,
                    pointHoverRadius: 7,
                    spanGaps: true,
                    fill: false,
                    yAxisID: 'yDolor'
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            interaction: {
                mode: 'index',
                intersect: false
            },
            plugins: {
                legend: {
                    display: true,
                    labels: { color: '#cbd5e1', font: { family: 'Inter', size: 11, weight: 600 }, usePointStyle: true }
                },
                tooltip: {
                    backgroundColor: 'rgba(15, 23, 42, 0.96)',
                    titleColor: '#ffffff',
                    bodyColor: '#e2e8f0',
                    borderColor: 'rgba(59, 130, 246, 0.4)',
                    borderWidth: 1,
                    padding: 11
                }
            },
            scales: {
                y: {
                    type: 'linear',
                    position: 'left',
                    beginAtZero: true,
                    grid: { color: 'rgba(255,255,255,0.06)' },
                    ticks: { color: '#93c5fd', font: { family: 'Inter' } },
                    title: { display: true, text: 'Repeticiones', color: '#60a5fa', font: { size: 10, weight: 700 } }
                },
                yDolor: {
                    type: 'linear',
                    position: 'right',
                    min: 0,
                    max: 10,
                    grid: { drawOnChartArea: false },
                    ticks: { stepSize: 2, color: '#fbbf24', font: { family: 'Inter' } },
                    title: { display: true, text: 'EVA (1-10)', color: '#fbbf24', font: { size: 10, weight: 700 } }
                },
                x: {
                    grid: { display: false },
                    ticks: { color: '#94a3b8', font: { family: 'Inter' } }
                }
            }
        }
    });
}
initChart();

// ==========================================
// 2. ACTUALIZAR GRÁFICO DEL PACIENTE SELECCIONADO
// ==========================================
async function obtenerSesionesPaciente(patientId, maxCount = 10) {
    let docsArray = [];
    try {
        const q = query(
            collection(db, "assignments"),
            where("id_paciente", "==", patientId),
            where("estado", "==", "completado"),
            orderBy("fecha_completado", "asc"),
            limit(maxCount)
        );
        const snap = await getDocs(q);
        docsArray = snap.docs;
    } catch (_) {
        // Fallback seguro si no existe índice compuesto en Firestore
        const qFallback = query(
            collection(db, "assignments"),
            where("id_paciente", "==", patientId),
            where("estado", "==", "completado")
        );
        const snap = await getDocs(qFallback);
        docsArray = snap.docs.sort((a, b) => {
            const ta = a.data().fecha_completado?.seconds || 0;
            const tb = b.data().fecha_completado?.seconds || 0;
            return ta - tb;
        }).slice(-maxCount);
    }
    return docsArray;
}

async function updateChartData(patientId) {
    const docs = await obtenerSesionesPaciente(patientId, 10);
    let fechas = [];
    let valoresReps = [];
    let valoresDolor = [];

    if (docs.length === 0) {
        fechas = ["Sin sesiones aún"];
        valoresReps = [0];
        valoresDolor = [null];
    } else {
        for (const docSnap of docs) {
            const data = docSnap.data();
            if (data.fecha_completado && data.fecha_completado.toDate) {
                const dateObj = data.fecha_completado.toDate();
                fechas.push(`${dateObj.getDate()}/${dateObj.getMonth() + 1}`);
            } else {
                fechas.push("Sesión");
            }
            valoresReps.push(data.reps_realizadas || 0);
            const dolor = await obtenerDolorAsignacion(docSnap.id, data);
            valoresDolor.push(dolor);
        }
    }

    chartInstance.data.labels = fechas;
    chartInstance.data.datasets[0].data = valoresReps;
    chartInstance.data.datasets[1].data = valoresDolor;
    chartInstance.update();
}

// ==========================================
// 3. INTERFAZ DE SOLICITUDES ENTRANTES (CAMPANITA)
// ==========================================
if (bellBtn) {
    bellBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (dropdown) dropdown.style.display = dropdown.style.display === 'block' ? 'none' : 'block';
    });
}
document.addEventListener('click', () => {
    if (dropdown) dropdown.style.display = 'none';
});

async function loadIncomingRequests() {
    if (!reqList) return;
    const q = query(
        collection(db, "requests"),
        where("id_doctor", "==", auth.currentUser.uid),
        where("estado", "==", "pendiente")
    );
    const snapshot = await getDocs(q);
    reqList.innerHTML = "";

    const count = snapshot.size;
    if (statSolicitudes) statSolicitudes.innerText = count;

    if (!snapshot.empty) {
        if (badge) {
            badge.innerText = count;
            badge.style.display = "block";
        }
        snapshot.forEach(docSnap => {
            const data = docSnap.data();
            const div = document.createElement('div');
            div.style = "padding:12px; border-bottom:1px solid #334155; color:#f8fafc;";
            div.innerHTML = `
                <div style="font-weight: 700; font-size: 0.9rem;">${data.nombre_paciente}</div>
                <div style="font-size: 0.78rem; color: var(--text-muted); margin-bottom: 8px;">Desea comenzar rehabilitación contigo</div>
                <div style="display:flex; gap:8px;">
                    <button onclick="responderSolicitud('${docSnap.id}', 'aceptado', '${data.id_paciente}')" class="btn" style="background:#10b981; color:white; padding:4px 10px; font-size:0.75rem;">
                        <i class="fa-solid fa-check"></i> Aceptar
                    </button>
                    <button onclick="responderSolicitud('${docSnap.id}', 'rechazado', '${data.id_paciente}')" class="btn" style="background:#ef4444; color:white; padding:4px 10px; font-size:0.75rem;">
                        <i class="fa-solid fa-xmark"></i> Rechazar
                    </button>
                </div>`;
            reqList.appendChild(div);
        });
    } else {
        if (badge) badge.style.display = "none";
        reqList.innerHTML = '<div style="padding:15px; text-align:center; color:#64748b; font-size: 0.88rem;">No hay solicitudes pendientes.</div>';
    }
}

window.responderSolicitud = async (reqId, respuesta, pacienteUid) => {
    if (respuesta === 'aceptado' && licenseStatus && licenseStatus.plan === 'starter' && listaPacientesCache.length >= PAYMENT_CONFIG.planes.starter.maxPacientes) {
        const r = await Swal.fire({
            icon: 'info',
            title: 'Límite del Plan Inicial',
            text: `Tu plan permite hasta ${PAYMENT_CONFIG.planes.starter.maxPacientes} pacientes activos. Pasa al Plan Pro para pacientes ilimitados.`,
            showCancelButton: true,
            confirmButtonText: 'Ver Plan Pro',
            cancelButtonText: 'Ahora no',
            confirmButtonColor: '#0284c7'
        });
        if (r.isConfirmed) window.abrirPagoLicencia('pro');
        return;
    }
    await updateDoc(doc(db, "requests", reqId), { estado: respuesta });

    try {
        await addDoc(collection(db, "notificaciones"), {
            usuario_id: pacienteUid,
            titulo: respuesta === 'aceptado' ? "¡Solicitud Aceptada!" : "Solicitud Declinada",
            mensaje: respuesta === 'aceptado'
                ? "El fisioterapeuta ha aceptado tu solicitud. Pronto te asignará tu primera rutina."
                : "El doctor no puede atender tu caso en este momento.",
            leida: false,
            fecha: new Date()
        });
    } catch (_) {}

    loadIncomingRequests();
    loadMyPatients();
};

// ==========================================
// 4. CARGAR PACIENTES Y BUSCADOR EN TIEMPO REAL
// ==========================================
async function loadMyPatients() {
    const list = document.getElementById('patientsList');
    if (!list) return;
    list.innerHTML = '<p style="text-align:center; color: var(--text-muted); padding: 20px;">Cargando lista de pacientes...</p>';

    const q = query(
        collection(db, "requests"),
        where("id_doctor", "==", auth.currentUser.uid),
        where("estado", "==", "aceptado")
    );
    const snapshot = await getDocs(q);

    listaPacientesCache = [];
    snapshot.forEach(d => {
        listaPacientesCache.push({ reqId: d.id, ...d.data() });
    });

    const totalActivos = listaPacientesCache.length;
    if (statPacientes) statPacientes.innerText = totalActivos;
    if (badgeActivePatients) badgeActivePatients.innerText = `${totalActivos} activos`;

    renderPatientsList(listaPacientesCache);

    const searchInput = document.getElementById('patientSearchInput');
    if (searchInput) {
        searchInput.oninput = (e) => {
            const term = e.target.value.toLowerCase().trim();
            const filtrados = listaPacientesCache.filter(p =>
                p.nombre_paciente && p.nombre_paciente.toLowerCase().includes(term)
            );
            renderPatientsList(filtrados);
        };
    }

    cargarMetricasRutinas();
}

function renderPatientsList(lista) {
    const list = document.getElementById('patientsList');
    if (!list) return;
    list.innerHTML = "";

    if (lista.length === 0) {
        list.innerHTML = `
            <div style="text-align: center; padding: 30px; color: var(--text-muted);">
                <i class="fa-solid fa-user-clock" style="font-size: 2rem; margin-bottom: 10px; display: block;"></i>
                No hay pacientes vinculados aún.
            </div>`;
        return;
    }

    lista.forEach(data => {
        const div = document.createElement('div');
        div.className = 'patient-item';
        div.style = "padding: 12px 14px; border-radius: 12px; background: rgba(30, 41, 59, 0.45); border: 1px solid var(--border); display: flex; align-items: center; justify-content: space-between; transition: all 0.2s ease; cursor: pointer;";

        const avatarId = `avatar-${data.id_paciente}`;
        const diagId = `diag-${data.id_paciente}`;
        const initial = data.nombre_paciente ? data.nombre_paciente.charAt(0).toUpperCase() : "P";
        let cachedUserDoc = null;

        div.innerHTML = `
            <div style="display:flex; align-items:center; gap:12px; min-width:0;">
                <div id="${avatarId}" style="width:42px; height:42px; background:var(--primary); border-radius:50%; display:flex; justify-content:center; align-items:center; font-weight:bold; color:white; overflow:hidden; flex-shrink:0;">
                    ${initial}
                </div>
                <div style="min-width:0;">
                    <div style="font-weight:700; font-size: 0.95rem; color: var(--s4-text); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${data.nombre_paciente}</div>
                    <div id="${diagId}" style="font-size:0.76rem; color:#34d399; display: flex; align-items: center; gap: 5px;">
                        <span style="width: 7px; height: 7px; background: #10b981; border-radius: 50%; display: inline-block;"></span> En tratamiento
                    </div>
                </div>
            </div>
            <button class="icon-btn" onclick="event.stopPropagation(); desvincular('${data.reqId}', '${data.nombre_paciente}')" title="Dar de alta / Desvincular" style="color: #f87171; padding: 6px;">
                <i class="fa-solid fa-user-xmark"></i>
            </button>
        `;

        div.onclick = () => {
            selectedPatientId = data.id_paciente;

            document.querySelectorAll('.patient-item').forEach(el => {
                el.style.background = 'rgba(30, 41, 59, 0.45)';
                el.style.borderColor = 'var(--border)';
            });
            div.style.background = 'rgba(59, 130, 246, 0.16)';
            div.style.borderColor = 'var(--primary)';

            const currentAvatarHTML = document.getElementById(avatarId).innerHTML;
            const isImage = currentAvatarHTML.includes('<img');
            const diagTexto = (cachedUserDoc && cachedUserDoc.diagnosticoPaciente)
                ? `🩺 ${cachedUserDoc.diagnosticoPaciente}`
                : '● Expediente activo para prescripción';

            const boxSelected = document.getElementById('selectedPatientName');
            if (boxSelected) {
                boxSelected.style.borderStyle = 'solid';
                boxSelected.style.borderColor = 'rgba(59, 130, 246, 0.5)';
                boxSelected.innerHTML = isImage
                    ? `<div style="display:flex; align-items:center; gap:12px; width:100%;"><div style="width:44px; height:44px; border-radius:50%; overflow:hidden; border:2px solid var(--s4-primary); flex-shrink:0;">${currentAvatarHTML}</div><div><strong style="font-size: 1rem; color: var(--s4-text);">${data.nombre_paciente}</strong><br><small style="color:var(--s4-primary); font-weight:600;">${diagTexto}</small></div></div>`
                    : `<i class="fa-solid fa-user-check" style="font-size:1.4rem; color:var(--s4-primary);"></i> <div><strong style="font-size: 1rem; color: var(--s4-text);">${data.nombre_paciente}</strong><br><small style="color:var(--s4-primary); font-weight:600;">${diagTexto}</small></div>`;
            }

            const btnAssign = document.getElementById('btnAssign');
            if (btnAssign) btnAssign.disabled = false;

            updateChartData(selectedPatientId);
        };

        list.appendChild(div);

        // Cargar avatar y diagnóstico real del paciente
        getDoc(doc(db, "users", data.id_paciente)).then(userSnap => {
            if (userSnap.exists()) {
                cachedUserDoc = userSnap.data();
                if (cachedUserDoc.photoUrl) {
                    const avatarDiv = document.getElementById(avatarId);
                    if (avatarDiv) {
                        avatarDiv.innerHTML = `<img src="${cachedUserDoc.photoUrl}" style="width:100%; height:100%; object-fit:cover;">`;
                    }
                }
                if (cachedUserDoc.diagnosticoPaciente) {
                    const diagDiv = document.getElementById(diagId);
                    if (diagDiv) {
                        diagDiv.innerHTML = `<span style="width:7px; height:7px; background:#10b981; border-radius:50%; display:inline-block; flex-shrink:0;"></span> <span style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:180px;">${cachedUserDoc.diagnosticoPaciente}</span>`;
                    }
                }
            }
        }).catch(() => {});
    });
}

// ==========================================
// 5. CARGAR MÉTRICAS GLOBALES DE RUTINAS
// ==========================================
async function cargarMetricasRutinas() {
    try {
        const qTotal = query(collection(db, "assignments"), where("id_doctor", "==", auth.currentUser.uid));
        const snapTotal = await getDocs(qTotal);

        let completados = 0;
        snapTotal.forEach(d => {
            if (d.data().estado === 'completado') completados++;
        });

        if (statRutinas) statRutinas.innerText = snapTotal.size;
        if (statCompletados) statCompletados.innerText = completados;
    } catch (_) {}
}

window.desvincular = async (id, nombre) => {
    const result = await Swal.fire({
        title: `¿Desvincular a ${nombre}?`,
        text: "Dejarás de ver su progreso y el paciente podrá elegir a otro especialista.",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#ef4444',
        cancelButtonColor: '#334155',
        confirmButtonText: 'Sí, desvincular',
        cancelButtonText: 'Cancelar'
    });

    if (result.isConfirmed) {
        await deleteDoc(doc(db, "requests", id));
        await registrarBitacora("ELIMINAR PACIENTE", `El doctor desvinculó la relación con ${nombre} (Solicitud ID: ${id})`);

        Swal.fire('Paciente Desvinculado', `${nombre} ya no está en tu lista activa.`, 'success');
        loadMyPatients();
    }
};

// ==========================================
// 6. ASIGNAR EJERCICIO Y PRESCRIBIR
// ==========================================
document.getElementById('assignForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (licenciaBloqueada()) {
        const r = await Swal.fire({
            icon: 'warning',
            title: 'Licencia vencida',
            text: 'Renueva tu plan para seguir prescribiendo rutinas. Tus pacientes y su historial siguen intactos.',
            showCancelButton: true,
            confirmButtonText: 'Renovar Ahora',
            cancelButtonText: 'Cerrar',
            confirmButtonColor: '#0284c7'
        });
        if (r.isConfirmed) window.abrirPagoLicencia();
        return;
    }
    e.preventDefault();

    if (!selectedPatientId) {
        return Swal.fire('Selecciona un Paciente', 'Haz clic en un paciente de la lista izquierda para asignarle la tarea.', 'warning');
    }

    const reps = document.getElementById('repsMeta').value;
    if (reps < 1) {
        return Swal.fire('Cantidad Inválida', 'La meta de repeticiones debe ser al menos 1.', 'error');
    }

    if (reps > 100) {
        const confirmReps = await Swal.fire({
            title: '¿Confirmar cantidad?',
            text: `¿Estás seguro de prescribir ${reps} repeticiones? Podría causar sobrecarga muscular.`,
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#f59e0b',
            confirmButtonText: 'Sí, prescribir de todos modos'
        });
        if (!confirmReps.isConfirmed) return;
    }

    const ex = document.getElementById('exerciseSelect').value;
    const lado = document.getElementById('sideSelect') ? document.getElementById('sideSelect').value : 'derecho';
    const btn = document.getElementById('btnAssign');
    const originalText = btn.innerHTML;

    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Prescribiendo...';

    try {
        await addDoc(collection(db, "assignments"), {
            id_doctor: auth.currentUser.uid,
            id_paciente: selectedPatientId,
            tipo_ejercicio: ex,
            lado: lado,
            reps_meta: parseInt(reps),
            estado: "pendiente",
            fecha: new Date(),
            reps_realizadas: 0
        });

        await addDoc(collection(db, "notificaciones"), {
            usuario_id: selectedPatientId,
            titulo: "¡Nueva Rutina Asignada!",
            mensaje: `Tu fisioterapeuta te ha prescrito ${reps} repeticiones de ${formatearNombreEjercicio(ex)} (${lado === 'izquierdo' ? 'Lado Izquierdo' : 'Lado Derecho'}).`,
            leida: false,
            fecha: new Date()
        });

        await registrarBitacora("ASIGNAR RUTINA", `Se prescribió ${ex} (${reps} reps, lado: ${lado}) al paciente ID: ${selectedPatientId}`);

        Swal.fire({
            title: '¡Rutina Prescrita!',
            text: 'La tarea fue enviada y notificada al paciente con éxito.',
            icon: 'success',
            confirmButtonColor: '#3b82f6'
        });
        cargarMetricasRutinas();
    } catch (error) {
        console.error("Error al asignar rutina:", error);
        Swal.fire('Error Técnico', error.message, 'error');
    }

    btn.disabled = false;
    btn.innerHTML = originalText;
});

// ==========================================
// 7. HISTORIAL CLÍNICO CON EVA Y REPORTES MARCA BLANCA
// ==========================================
async function cargarHistorialGlobal() {
    const table = document.getElementById('historyTableBody');
    if (!table) return;
    table.innerHTML = "<tr><td colspan='6' style='text-align:center; padding:24px; color:var(--text-muted);'><i class='fa-solid fa-spinner fa-spin'></i> Cargando sesiones clínicas...</td></tr>";

    try {
        let docsSnap = [];
        try {
            const q = query(
                collection(db, "assignments"),
                where("id_doctor", "==", auth.currentUser.uid),
                where("estado", "==", "completado"),
                orderBy("fecha_completado", "desc"),
                limit(20)
            );
            const snap = await getDocs(q);
            docsSnap = snap.docs;
        } catch (_) {
            const qFallback = query(
                collection(db, "assignments"),
                where("id_doctor", "==", auth.currentUser.uid),
                where("estado", "==", "completado")
            );
            const snap = await getDocs(qFallback);
            docsSnap = snap.docs.sort((a, b) => {
                const ta = a.data().fecha_completado?.seconds || 0;
                const tb = b.data().fecha_completado?.seconds || 0;
                return tb - ta;
            }).slice(0, 20);
        }

        table.innerHTML = "";
        sesionesHistorialMap.clear();

        if (docsSnap.length === 0) {
            table.innerHTML = "<tr><td colspan='6' style='text-align:center; padding:28px; color:var(--text-muted);'>No hay sesiones completadas registradas recientemente.</td></tr>";
            return;
        }

        const pacientesCacheLocal = new Map();

        for (const d of docsSnap) {
            const data = d.data();
            let patientData = { nombre: "Paciente", telefono: "", cedula: "", fechaNacimiento: "", diagnosticoPaciente: "" };

            if (pacientesCacheLocal.has(data.id_paciente)) {
                patientData = pacientesCacheLocal.get(data.id_paciente);
            } else {
                try {
                    const u = await getDoc(doc(db, "users", data.id_paciente));
                    if (u.exists()) {
                        patientData = { ...patientData, ...u.data() };
                        pacientesCacheLocal.set(data.id_paciente, patientData);
                    }
                } catch (_) {}
            }

            const dolorEVA = await obtenerDolorAsignacion(d.id, data);
            const nombreEjercicio = formatearNombreEjercicio(data.tipo_ejercicio);
            const ladoStr = (data.lado_completado || data.lado || 'derecho').toUpperCase();
            const fechaObj = (data.fecha_completado && data.fecha_completado.seconds)
                ? new Date(data.fecha_completado.seconds * 1000)
                : new Date();
            const fechaStr = fechaObj.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' });
            const horaStr = fechaObj.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' });

            sesionesHistorialMap.set(d.id, {
                assignId: d.id,
                assignData: data,
                patientData,
                nombreEjercicio,
                ladoStr,
                dolorEVA,
                fechaStr,
                horaStr
            });

            const avatarHtml = patientData.photoUrl
                ? `<img src="${patientData.photoUrl}" style="width:34px; height:34px; border-radius:50%; object-fit:cover; border:1px solid #3b82f6;">`
                : `<div style="width:34px; height:34px; border-radius:50%; background:linear-gradient(135deg, #3b82f6, #1d4ed8); color:white; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:0.85rem;">${(patientData.nombre || 'P').charAt(0).toUpperCase()}</div>`;

            const row = document.createElement('tr');
            row.innerHTML = `
                <td>
                    <div style="display:flex; align-items:center; gap:10px;">
                        ${avatarHtml}
                        <div>
                            <strong style="color:var(--s4-text); display:block;">${patientData.nombre || 'Sin Nombre'}</strong>
                            ${patientData.cedula ? `<small style="color:#64748b; font-size:0.72rem;">ID: ${patientData.cedula}</small>` : ''}
                        </div>
                    </div>
                </td>
                <td>
                    <span style="background:rgba(59,130,246,0.15); color:#60a5fa; border:1px solid rgba(59,130,246,0.3); padding:4px 12px; border-radius:20px; font-size:0.8rem; font-weight:700;">${nombreEjercicio}</span>
                    <small style="display:block; color:var(--text-muted); font-size:0.75rem; margin-top:4px;"><i class="fa-solid fa-arrows-left-right text-primary"></i> Lado ${ladoStr}</small>
                </td>
                <td><strong style="color:#10b981; font-size:1.08rem;">${data.reps_realizadas}</strong> <span style="color:#64748b;">/ ${data.reps_meta} reps</span></td>
                <td>${renderizarBadgeEVA(dolorEVA)}</td>
                <td>
                    <small style="color:var(--s4-text-2); font-weight:600; display:block;">${fechaStr}</small>
                    <small style="color:#64748b; font-size:0.72rem;">${horaStr}</small>
                </td>
                <td>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button class="pill-action-pdf" onclick="generarPDF('${d.id}')" title="Emitir Informe Médico PDF Marca Blanca">
                            <i class="fa-solid fa-file-medical"></i> Informe PDF
                        </button>
                        <button class="pill-action-wa" onclick="enviarWhatsApp('${d.id}')" title="Enviar retroalimentación por WhatsApp">
                            <i class="fa-brands fa-whatsapp"></i> WhatsApp
                        </button>
                    </div>
                </td>
            `;
            table.appendChild(row);
        }
    } catch (e) {
        console.error(e);
        table.innerHTML = `<tr><td colspan='6' style='color:var(--danger); text-align:center; padding:15px;'>Error cargando registros: ${e.message}</td></tr>`;
    }
}

const btnRefreshHistory = document.getElementById('btnRefreshHistory');
if (btnRefreshHistory) {
    btnRefreshHistory.addEventListener('click', cargarHistorialGlobal);
}

// ==========================================
// 8. GENERADOR DE INFORME MÉDICO PDF MARCA BLANCA
// ==========================================
function calcularEdadTexto(fechaNac) {
    if (!fechaNac) return "No registrada";
    const nac = new Date(fechaNac);
    if (isNaN(nac.getTime())) return "No registrada";
    const hoy = new Date();
    let edad = hoy.getFullYear() - nac.getFullYear();
    const m = hoy.getMonth() - nac.getMonth();
    if (m < 0 || (m === 0 && hoy.getDate() < nac.getDate())) edad--;
    return `${edad} años`;
}

function describirDolorEVA(eva) {
    if (eva === null || eva === undefined) return "No reportado en la sesión";
    if (eva <= 2) return `${eva}/10 — Sin dolor / Molestia mínima`;
    if (eva <= 4) return `${eva}/10 — Dolor leve tolerable`;
    if (eva <= 6) return `${eva}/10 — Dolor moderado (vigilar carga)`;
    if (eva <= 8) return `${eva}/10 — Dolor intenso (ajustar rango)`;
    return `${eva}/10 — Dolor severo (suspender carga)`;
}

window.generarPDF = async (sessionId) => {
    if (!window.jspdf) {
        return Swal.fire('Cargando módulo PDF', 'Intenta nuevamente en un segundo.', 'info');
    }

    const registro = sesionesHistorialMap.get(sessionId);
    if (!registro) {
        return Swal.fire('Registro no encontrado', 'Actualiza el historial e intenta de nuevo.', 'warning');
    }

    const { assignData, patientData, nombreEjercicio, ladoStr, dolorEVA, fechaStr, horaStr } = registro;
    const reps = assignData.reps_realizadas || 0;
    const meta = assignData.reps_meta || reps || 1;
    const cumplimiento = Math.min(Math.round((reps / meta) * 100), 100);

    // Sugerencia clínica automática según cumplimiento y dolor EVA
    let notaSugerida = `El paciente completó el ${cumplimiento}% de la dosis prescrita de ${nombreEjercicio} (extremidad: lado ${ladoStr.toLowerCase()}) bajo supervisión biomecánica por visión computacional.`;
    if (dolorEVA !== null) {
        if (dolorEVA <= 3) {
            notaSugerida += ` Reporta óptima tolerancia articular (EVA ${dolorEVA}/10), sugiriendo progresión favorable del arco de movimiento sin compensación escapular.`;
        } else if (dolorEVA <= 6) {
            notaSugerida += ` Manifiesta molestia moderada (EVA ${dolorEVA}/10); se recomienda mantener la dosificación actual y priorizar control excéntrico.`;
        } else {
            notaSugerida += ` Se registra dolor elevado (EVA ${dolorEVA}/10); se indica reevaluación física presencial y reducción temporal de amplitud articular.`;
        }
    }

    const { isConfirmed, value: observacionClinica } = await Swal.fire({
        title: 'Emitir Informe Médico PDF',
        html: `
            <p style="color:#94a3b8; font-size:0.86rem; margin:0 0 10px 0; text-align:left;">
                Se incluirá el membrete de <strong>${doctorProfileCache.clinicaNombre || 'tu consultorio'}</strong>, escala gráfica EVA, evolución del paciente y tu firma digital. Puedes editar la nota clínica antes de exportar:
            </p>
        `,
        input: 'textarea',
        inputValue: notaSugerida,
        inputAttributes: { rows: 4 },
        showCancelButton: true,
        confirmButtonColor: '#3b82f6',
        cancelButtonColor: '#334155',
        confirmButtonText: '<i class="fa-solid fa-file-pdf"></i> Descargar Informe Oficial',
        cancelButtonText: 'Cancelar'
    });

    if (!isConfirmed) return;

    // Obtener historial reciente del paciente para tabla longitudinal (últimas 5 sesiones)
    const historialDocs = await obtenerSesionesPaciente(assignData.id_paciente, 5);
    const filasEvolucion = [];
    for (const hDoc of historialDocs) {
        const hd = hDoc.data();
        const dEva = await obtenerDolorAsignacion(hDoc.id, hd);
        const fObj = hd.fecha_completado?.seconds ? new Date(hd.fecha_completado.seconds * 1000) : new Date();
        filasEvolucion.push({
            fecha: fObj.toLocaleDateString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric' }),
            ejercicio: `${formatearNombreEjercicio(hd.tipo_ejercicio)} (${(hd.lado_completado || hd.lado || 'Der.').slice(0, 3).toUpperCase()}.)`,
            logro: `${hd.reps_realizadas || 0} / ${hd.reps_meta || 0} reps`,
            eva: dEva !== null ? `${dEva} / 10` : 'N/R'
        });
    }

    const pdf = new window.jspdf.jsPDF('p', 'mm', 'a4');
    const drNombre = doctorProfileCache.nombre || "Especialista SIRA";
    const clinicaTitulo = (doctorProfileCache.clinicaNombre || "UNIDAD DE TELE-REHABILITACIÓN ASISTIDA SIRA").toUpperCase();
    const especialidadDr = doctorProfileCache.especialidad || "Fisioterapia y Rehabilitación Biomecánica";
    const colegiaturaDr = doctorProfileCache.colegiatura || "Certificación SIRA TeleRehab AI";
    const direccionDr = doctorProfileCache.direccionClinica || "";
    const folioCodigo = `SIRA-${sessionId.slice(0, 6).toUpperCase()}`;

    // ---------------------------------------------------------
    // 1. MEMBRETE SUPERIOR MARCA BLANCA
    // ---------------------------------------------------------
    pdf.setFillColor(15, 23, 42);
    pdf.rect(0, 0, 210, 36, 'F');
    pdf.setFillColor(59, 130, 246);
    pdf.rect(0, 36, 210, 2, 'F');

    let textStartX = 14;
    if (doctorProfileCache.clinicaLogo) {
        try {
            pdf.setFillColor(255, 255, 255);
            pdf.roundedRect(12, 6, 26, 24, 2.5, 2.5, 'F');
            const imgFormat = doctorProfileCache.clinicaLogo.includes('image/jpeg') ? 'JPEG' : 'PNG';
            pdf.addImage(doctorProfileCache.clinicaLogo, imgFormat, 13.5, 7.5, 23, 21, undefined, 'FAST');
            textStartX = 43;
        } catch (errImg) {
            console.warn("No se pudo incrustar logo en PDF:", errImg);
        }
    }

    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(12.5);
    pdf.text(clinicaTitulo.slice(0, 48), textStartX, 15);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(147, 197, 253);
    pdf.setFontSize(9);
    pdf.text(`Dr./Lic. ${drNombre}  |  ${especialidadDr}`, textStartX, 22);

    pdf.setTextColor(203, 213, 225);
    pdf.setFontSize(8);
    const subLinea = [colegiaturaDr, direccionDr].filter(Boolean).join('  •  ');
    pdf.text(subLinea.slice(0, 75), textStartX, 28);

    // Folio a la derecha
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    pdf.text(`FOLIO: ${folioCodigo}`, 196, 14, { align: 'right' });
    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(148, 163, 184);
    pdf.text(`Emisión: ${new Date().toLocaleDateString('es-VE')}`, 196, 20, { align: 'right' });

    // ---------------------------------------------------------
    // 2. TÍTULO DEL INFORME
    // ---------------------------------------------------------
    pdf.setTextColor(15, 23, 42);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(13);
    pdf.text("INFORME CLÍNICO DE EVOLUCIÓN BIOMECÁNICA", 14, 48);

    // ---------------------------------------------------------
    // 3. FICHA DE IDENTIFICACIÓN DEL PACIENTE
    // ---------------------------------------------------------
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(203, 213, 225);
    pdf.roundedRect(14, 52, 182, 32, 2.5, 2.5, 'FD');

    pdf.setFontSize(8.5);
    pdf.setTextColor(71, 85, 105);
    pdf.setFont('helvetica', 'bold');
    pdf.text("DATOS DEL PACIENTE", 19, 59);
    pdf.text("CONTEXTO CLÍNICO", 112, 59);

    pdf.setFont('helvetica', 'normal');
    pdf.setTextColor(15, 23, 42);
    pdf.setFontSize(9.5);
    pdf.text(`Nombre: ${patientData.nombre || 'Paciente'}`, 19, 66);
    pdf.text(`Cédula / ID: ${patientData.cedula || 'No registrada'}`, 19, 72);
    pdf.text(`Edad: ${calcularEdadTexto(patientData.fechaNacimiento)}   |   Tel: ${patientData.telefono || 'N/A'}`, 19, 78);

    const diagCorto = (patientData.diagnosticoPaciente || 'Rehabilitación motora asistida').slice(0, 44);
    pdf.text(`Motivo: ${diagCorto}`, 112, 66);
    pdf.text(`Especialista: ${drNombre}`, 112, 72);
    pdf.text(`Fecha Sesión: ${fechaStr} (${horaStr})`, 112, 78);

    // ---------------------------------------------------------
    // 4. MÉTRICAS BIOMECÁNICAS Y ESCALA GRÁFICA EVA
    // ---------------------------------------------------------
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(59, 130, 246);
    pdf.roundedRect(14, 90, 182, 46, 2.5, 2.5, 'FD');

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(30, 64, 175);
    pdf.text("RESULTADOS DE TELEMETRÍA ARTICULAR (SESIÓN EVALUADA)", 19, 98);

    pdf.setTextColor(15, 23, 42);
    pdf.setFontSize(9.5);
    pdf.text(`Protocolo Ejecutado: ${nombreEjercicio} — Extremidad: LADO ${ladoStr}`, 19, 106);
    pdf.setFont('helvetica', 'normal');
    pdf.text(`Volumen Completado: ${reps} de ${meta} repeticiones (${cumplimiento}% de adherencia)`, 19, 113);

    // Barra de progreso de cumplimiento
    pdf.setFillColor(226, 232, 240);
    pdf.roundedRect(138, 109, 52, 4.5, 2, 2, 'F');
    pdf.setFillColor(16, 185, 129);
    pdf.roundedRect(138, 109, Math.max((52 * cumplimiento) / 100, 2), 4.5, 2, 2, 'F');

    // Escala Analógica Visual del Dolor (EVA 1-10)
    pdf.setFont('helvetica', 'bold');
    pdf.text(` Percepción de Dolor (EVA): ${describirDolorEVA(dolorEVA)}`, 18, 122);

    // Dibujar los 10 bloques de la escala EVA en el PDF
    const startBarX = 19;
    const barY = 126;
    for (let i = 1; i <= 10; i++) {
        if (i <= 3) pdf.setFillColor(16, 185, 129);
        else if (i <= 6) pdf.setFillColor(245, 158, 11);
        else pdf.setFillColor(239, 68, 68);

        const isSelected = dolorEVA === i;
        const bx = startBarX + (i - 1) * 17.2;
        if (isSelected) {
            pdf.setDrawColor(15, 23, 42);
            pdf.setLineWidth(0.7);
            pdf.roundedRect(bx, barY - 1, 15.5, 7, 1.2, 1.2, 'FD');
        } else {
            pdf.setLineWidth(0.1);
            pdf.roundedRect(bx, barY, 15.5, 5, 1, 1, 'F');
        }
        pdf.setTextColor(255, 255, 255);
        pdf.setFontSize(7.5);
        pdf.text(String(i), bx + 7.7, barY + 3.6, { align: 'center' });
    }
    pdf.setLineWidth(0.2);

    // ---------------------------------------------------------
    // 5. TABLA DE EVOLUCIÓN RECIENTE DEL PACIENTE
    // ---------------------------------------------------------
    let cursorY = 145;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text("HISTORIAL RECIENTE DE EVOLUCIÓN (ÚLTIMAS SESIONES)", 14, cursorY);

    cursorY += 4;
    pdf.setFillColor(30, 41, 59);
    pdf.rect(14, cursorY, 182, 7, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(8);
    pdf.text("FECHA", 18, cursorY + 4.8);
    pdf.text("PROTOCOLO Y LADO", 52, cursorY + 4.8);
    pdf.text("RENDIMIENTO", 128, cursorY + 4.8);
    pdf.text("DOLOR EVA", 168, cursorY + 4.8);

    cursorY += 7;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.5);

    filasEvolucion.forEach((fila, idx) => {
        if (idx % 2 === 0) {
            pdf.setFillColor(248, 250, 252);
            pdf.rect(14, cursorY, 182, 6.8, 'F');
        }
        pdf.setTextColor(30, 41, 59);
        pdf.text(fila.fecha, 18, cursorY + 4.7);
        pdf.text(fila.ejercicio, 52, cursorY + 4.7);
        pdf.text(fila.logro, 128, cursorY + 4.7);
        pdf.text(fila.eva, 168, cursorY + 4.7);
        cursorY += 6.8;
    });

    // ---------------------------------------------------------
    // 6. CRITERIO Y OBSERVACIONES CLÍNICAS DEL ESPECIALISTA
    // ---------------------------------------------------------
    cursorY += 8;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text("OBSERVACIONES Y RECOMENDACIONES CLÍNICAS", 14, cursorY);

    cursorY += 3.5;
    pdf.setFillColor(248, 250, 252);
    pdf.setDrawColor(203, 213, 225);
    pdf.roundedRect(14, cursorY, 182, 26, 2, 2, 'FD');

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9);
    pdf.setTextColor(51, 65, 85);
    const lineasNota = pdf.splitTextToSize(observacionClinica || notaSugerida, 174);
    pdf.text(lineasNota.slice(0, 4), 18, cursorY + 6.5);

    // ---------------------------------------------------------
    // 7. FIRMA DIGITAL Y SELLO DEL FISIOTERAPEUTA
    // ---------------------------------------------------------
    const firmaBaseY = 258;
    if (doctorProfileCache.firmaDigital) {
        try {
            pdf.addImage(doctorProfileCache.firmaDigital, 'PNG', 77, firmaBaseY - 22, 56, 20, undefined, 'FAST');
        } catch (errSig) {
            console.warn("No se pudo renderizar la firma digital:", errSig);
        }
    }

    pdf.setDrawColor(100, 116, 139);
    pdf.line(68, firmaBaseY, 142, firmaBaseY);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(9.5);
    pdf.setTextColor(15, 23, 42);
    pdf.text(`Dr./Lic. ${drNombre}`, 105, firmaBaseY + 5, { align: 'center' });

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8);
    pdf.setTextColor(71, 85, 105);
    pdf.text(`${especialidadDr}  |  ${colegiaturaDr}`, 105, firmaBaseY + 9.5, { align: 'center' });

    // Pie institucional
    pdf.setDrawColor(226, 232, 240);
    pdf.line(14, 279, 196, 279);
    pdf.setFontSize(7.5);
    pdf.setTextColor(148, 163, 184);
    pdf.text("Informe médico emitido con telemetría articular SIRA TeleRehab AI (MediaPipe Pose 30 FPS). Procesamiento 100% privado.", 105, 284, { align: 'center' });

    const safePatientName = (patientData.nombre || 'Paciente').replace(/[^a-zA-Z0-9]/g, '_');
    pdf.save(`Informe_Clinico_${safePatientName}_${folioCodigo}.pdf`);
};

// ==========================================
// 9. RETROALIMENTACIÓN INTELIGENTE POR WHATSAPP
// ==========================================
window.enviarWhatsApp = (sessionId) => {
    const registro = sesionesHistorialMap.get(sessionId);
    if (!registro) return;

    const { assignData, patientData, nombreEjercicio, ladoStr, dolorEVA } = registro;
    const telefono = patientData.telefono || "";

    if (!telefono || telefono.length < 5) {
        return Swal.fire('Sin Teléfono', 'Este paciente aún no ha registrado su número de WhatsApp en su perfil.', 'info');
    }

    const numeroLimpio = telefono.replace(/\D/g, '');
    const drSaludo = doctorProfileCache.nombre ? `Lic. ${doctorProfileCache.nombre}` : 'tu fisioterapeuta';
    const textoDolor = dolorEVA !== null ? ` Vi que registraste un nivel de dolor EVA ${dolorEVA}/10.` : '';
    const mensaje = `Hola ${patientData.nombre}, te saluda ${drSaludo} desde ${doctorProfileCache.clinicaNombre || 'SIRA'}. Revisé tu sesión de hoy: completaste ${assignData.reps_realizadas}/${assignData.reps_meta} repeticiones de ${nombreEjercicio} (lado ${ladoStr.toLowerCase()}).${textoDolor} ¡Sigue así con tu recuperación! 💪🩺`;
    window.open(`https://wa.me/${numeroLimpio}?text=${encodeURIComponent(mensaje)}`, '_blank');
};

// ==========================================
// 10. AUTH Y CARGA DEL PERFIL DEL ESPECIALISTA
// ==========================================
if (logoutBtn) {
    logoutBtn.addEventListener('click', () => signOut(auth).then(() => window.location.href = 'index.html'));
}

auth.onAuthStateChanged(async (user) => {
    if (user) {
        if (user.email === "admin@gmail.com") {
            window.location.href = 'dashboard-admin.html';
            return;
        }

        const docSnap = await getDoc(doc(db, "users", user.uid));
        if (docSnap.exists() && docSnap.data().rol === "doctor") {
            const dataDr = docSnap.data();
            const dataLic = await asegurarLicenciaInicial(user.uid, dataDr);
            doctorProfileCache = dataLic;
            await refrescarLicenciaUI();

            if (doctorNameHeader) {
                doctorNameHeader.innerText = dataDr.nombre || "Fisioterapeuta";
            }
            const doctorChipName = document.getElementById('doctorChipName');
            if (doctorChipName) {
                doctorChipName.innerText = dataDr.nombre ? `Dr. ${dataDr.nombre}` : "Dr. Especialista";
            }
            const clinicSub = document.getElementById('doctorClinicSubtitle');
            if (clinicSub && dataDr.clinicaNombre) {
                clinicSub.innerHTML = `<strong style="color:#60a5fa;"><i class="fa-solid fa-hospital"></i> ${dataDr.clinicaNombre}</strong> ${dataDr.colegiatura ? `• ${dataDr.colegiatura}` : ''} — Estación de telemetría y reportes médicos.`;
            }

            if (dataDr.photoUrl) {
                if (headerAvatar) headerAvatar.src = dataDr.photoUrl;
                if (heroDoctorAvatar) {
                    heroDoctorAvatar.innerHTML = `<img src="${dataDr.photoUrl}" alt="${dataDr.nombre}" style="width:100%; height:100%; object-fit:cover; border-radius:16px;">`;
                }
            } else {
                const initial = dataDr.nombre ? dataDr.nombre.charAt(0).toUpperCase() : "Dr";
                if (heroDoctorAvatar) heroDoctorAvatar.innerHTML = initial;
            }

            loadIncomingRequests();
            loadMyPatients();
            cargarHistorialGlobal();
        } else {
            window.location.href = 'dashboard-paciente.html';
        }
    } else {
        window.location.href = 'index.html';
    }
});
