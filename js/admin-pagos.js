// js/admin-pagos.js - Revisión y aprobación de pagos de suscripción (Pago Móvil / Binance)
import { auth, db } from './firebase-config.js';
import { collection, getDocs, doc, getDoc, updateDoc, addDoc } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { toDate, nombrePlan } from './licencia.js';

const pagosMap = new Map();

function fmtFecha(v) {
    const d = toDate(v);
    return d ? d.toLocaleString('es-VE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
}

function badgeEstado(estado) {
    if (estado === 'aprobado') return '<span style="background:var(--s4-success-soft); color:var(--s4-success); padding:4px 10px; border-radius:999px; font-size:0.76rem; font-weight:800;">Aprobado</span>';
    if (estado === 'rechazado') return '<span style="background:var(--s4-danger-soft); color:var(--s4-danger); padding:4px 10px; border-radius:999px; font-size:0.76rem; font-weight:800;">Rechazado</span>';
    return '<span style="background:var(--s4-warning-soft); color:var(--s4-warning); padding:4px 10px; border-radius:999px; font-size:0.76rem; font-weight:800;">Pendiente</span>';
}

async function registrarBitacora(accion, detalle) {
    try {
        await addDoc(collection(db, 'bitacora'), {
            fecha: new Date(),
            usuario_id: auth.currentUser ? auth.currentUser.uid : 'Admin',
            accion,
            detalle
        });
    } catch (_) {}
}

async function cargarPagos() {
    const tbody = document.getElementById('pagosTable');
    if (!tbody) return;
    try {
        const snap = await getDocs(collection(db, 'pagos'));
        const lista = [];
        snap.forEach(d => lista.push({ id: d.id, ...d.data() }));
        lista.sort((a, b) => (toDate(b.fecha)?.getTime() || 0) - (toDate(a.fecha)?.getTime() || 0));

        pagosMap.clear();
        lista.forEach(p => pagosMap.set(p.id, p));

        const pendientes = lista.filter(p => p.estado === 'pendiente').length;
        const badge = document.getElementById('badgePagosPendientes');
        if (badge) {
            badge.textContent = pendientes;
            badge.style.display = pendientes > 0 ? 'inline-flex' : 'none';
        }
        const dockBadge = document.getElementById('dockPagosPendientes');
        if (dockBadge) {
            dockBadge.textContent = pendientes;
            dockBadge.style.display = pendientes > 0 ? 'inline-flex' : 'none';
        }

        if (lista.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:28px; color:var(--s4-muted);">Aún no hay comprobantes de pago registrados.</td></tr>';
            return;
        }

        tbody.innerHTML = lista.map(p => {
            const metodo = p.metodo === 'binance'
                ? '<i class="fa-solid fa-coins" style="color:#f0b90b;"></i> Binance'
                : '<i class="fa-solid fa-mobile-screen" style="color:var(--s4-primary);"></i> Pago Móvil';
            const acciones = p.estado === 'pendiente'
                ? `<div style="display:flex; gap:6px; flex-wrap:wrap;">
                       <button class="s4-theme-btn" style="color:var(--s4-success); padding:6px 11px;" onclick="aprobarPago('${p.id}')"><i class="fa-solid fa-check"></i> Aprobar +30d</button>
                       <button class="s4-theme-btn" style="color:var(--s4-danger); padding:6px 11px;" onclick="rechazarPago('${p.id}')"><i class="fa-solid fa-xmark"></i> Rechazar</button>
                   </div>`
                : `<small style="color:var(--s4-muted);">${p.estado === 'rechazado' && p.motivo ? 'Motivo: ' + p.motivo : 'Resuelto ' + fmtFecha(p.fecha_resolucion)}</small>`;
            return `<tr>
                <td><small>${fmtFecha(p.fecha)}</small></td>
                <td><strong>${p.nombre_doctor || 'Especialista'}</strong><br><small style="color:var(--s4-muted);">${p.email_doctor || ''}</small></td>
                <td>${nombrePlan(p.plan)}<br><strong style="color:var(--s4-success);">$${p.monto_usd}</strong></td>
                <td>${metodo}</td>
                <td><code>${p.referencia || '-'}</code></td>
                <td><button class="s4-theme-btn" style="padding:6px 11px;" onclick="verCapturaPago('${p.id}')"><i class="fa-regular fa-image"></i> Ver</button></td>
                <td>${badgeEstado(p.estado)}<div style="margin-top:8px;">${acciones}</div></td>
            </tr>`;
        }).join('');
    } catch (e) {
        console.error('Error cargando pagos:', e);
        tbody.innerHTML = `<tr><td colspan="7" style="color:var(--s4-danger); text-align:center; padding:20px;">Error: ${e.message}</td></tr>`;
    }
}

window.verCapturaPago = (id) => {
    const p = pagosMap.get(id);
    if (!p || !p.captura) return Swal.fire('Sin captura', 'Este pago no incluye imagen.', 'info');
    Swal.fire({
        title: `Comprobante de ${p.nombre_doctor || 'Especialista'}`,
        html: `<p style="font-size:0.86rem; color:#64748b;">Ref: <strong>${p.referencia}</strong> • ${p.metodo === 'binance' ? 'Binance' : 'Pago Móvil'} • $${p.monto_usd}</p>`,
        imageUrl: p.captura,
        imageAlt: 'Comprobante',
        imageWidth: 420,
        confirmButtonColor: '#0284c7'
    });
};

window.aprobarPago = async (id) => {
    const p = pagosMap.get(id);
    if (!p) return;

    const conf = await Swal.fire({
        icon: 'question',
        title: '¿Aprobar este pago?',
        html: `Se activará el <strong>${nombrePlan(p.plan)}</strong> de <strong>${p.nombre_doctor}</strong> por <strong>30 días</strong> adicionales.`,
        showCancelButton: true,
        confirmButtonText: 'Sí, aprobar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#059669'
    });
    if (!conf.isConfirmed) return;

    try {
        const userRef = doc(db, 'users', p.id_doctor);
        const userSnap = await getDoc(userRef);
        const actual = userSnap.exists() ? toDate(userSnap.data().licencia_vence) : null;
        const base = actual && actual.getTime() > Date.now() ? actual : new Date();
        const nuevaFecha = new Date(base.getTime() + 30 * 86400000);

        await updateDoc(userRef, { plan: p.plan, licencia_vence: nuevaFecha });
        await updateDoc(doc(db, 'pagos', id), { estado: 'aprobado', fecha_resolucion: new Date() });

        await addDoc(collection(db, 'notificaciones'), {
            usuario_id: p.id_doctor,
            titulo: '¡Pago aprobado!',
            mensaje: `Tu ${nombrePlan(p.plan)} está activo hasta el ${nuevaFecha.toLocaleDateString('es-VE')}. ¡Gracias por confiar en SIRA!`,
            leida: false,
            fecha: new Date()
        });
        await registrarBitacora('PAGO APROBADO', `Licencia ${p.plan} de ${p.nombre_doctor} extendida hasta ${nuevaFecha.toLocaleDateString('es-VE')} (ref. ${p.referencia})`);

        Swal.fire('Licencia activada', `Vigente hasta el ${nuevaFecha.toLocaleDateString('es-VE')}.`, 'success');
        cargarPagos();
    } catch (e) {
        Swal.fire('Error', e.message, 'error');
    }
};

window.rechazarPago = async (id) => {
    const p = pagosMap.get(id);
    if (!p) return;

    const { isConfirmed, value } = await Swal.fire({
        icon: 'warning',
        title: 'Rechazar comprobante',
        input: 'text',
        inputPlaceholder: 'Motivo (ej. referencia no encontrada)',
        showCancelButton: true,
        confirmButtonText: 'Rechazar',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#dc2626',
        inputValidator: (v) => (!v || v.trim().length < 3) ? 'Indica el motivo del rechazo.' : null
    });
    if (!isConfirmed) return;

    try {
        await updateDoc(doc(db, 'pagos', id), { estado: 'rechazado', motivo: value.trim(), fecha_resolucion: new Date() });
        await addDoc(collection(db, 'notificaciones'), {
            usuario_id: p.id_doctor,
            titulo: 'Pago no verificado',
            mensaje: `No pudimos validar tu comprobante (${value.trim()}). Vuelve a enviarlo desde "Mi Plan y Pagos".`,
            leida: false,
            fecha: new Date()
        });
        await registrarBitacora('PAGO RECHAZADO', `Comprobante de ${p.nombre_doctor} rechazado: ${value.trim()}`);
        cargarPagos();
    } catch (e) {
        Swal.fire('Error', e.message, 'error');
    }
};

auth.onAuthStateChanged((user) => {
    if (user && user.email === 'admin@gmail.com') {
        cargarPagos();
    }
});
