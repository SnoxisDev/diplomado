// js/licencia.js - Licencias, estado de suscripción y checkout manual (Pago Móvil / Binance)
import { db } from './firebase-config.js';
import { collection, addDoc, doc, updateDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { PAYMENT_CONFIG } from './payment-config.js';

export const TRIAL_DAYS = 14;

export function toDate(v) {
    if (!v) return null;
    if (typeof v.toDate === 'function') return v.toDate();
    if (v.seconds) return new Date(v.seconds * 1000);
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
}

export function getLicenseStatus(userData) {
    const plan = userData.plan || 'trial';
    const vence = toDate(userData.licencia_vence);
    if (!vence) return { plan, estado: 'sin_licencia', dias: 0, vence: null };
    const dias = Math.ceil((vence.getTime() - Date.now()) / 86400000);
    if (dias <= 0) return { plan, estado: 'vencida', dias: 0, vence };
    return { plan, estado: plan === 'trial' ? 'trial' : 'activa', dias, vence };
}

// Si un doctor antiguo no tiene licencia, se le otorgan 14 días de prueba desde hoy
export async function asegurarLicenciaInicial(uid, userData) {
    if (!userData.licencia_vence) {
        const vence = new Date(Date.now() + TRIAL_DAYS * 86400000);
        try {
            await updateDoc(doc(db, 'users', uid), { plan: 'trial', licencia_vence: vence });
        } catch (e) {
            console.warn('No se pudo inicializar la licencia:', e);
        }
        userData.plan = 'trial';
        userData.licencia_vence = vence;
    }
    return userData;
}

export async function tienePagoPendiente(uid) {
    try {
        const q = query(collection(db, 'pagos'), where('id_doctor', '==', uid), where('estado', '==', 'pendiente'));
        const snap = await getDocs(q);
        return !snap.empty;
    } catch (e) {
        return false;
    }
}

export function nombrePlan(plan) {
    if (plan === 'trial') return 'Prueba Gratuita';
    return (PAYMENT_CONFIG.planes[plan] && PAYMENT_CONFIG.planes[plan].nombre) || plan;
}

// ---------- Banner de estado de licencia ----------
export function renderLicenseBanner(container, status, pendiente, onPay) {
    if (!container) return;
    const fmt = status.vence ? status.vence.toLocaleDateString('es-VE', { day: '2-digit', month: 'long', year: 'numeric' }) : '';
    let cls = 'lic-info', icon = 'fa-circle-info', titulo = '', texto = '', boton = 'Activar mi Plan';

    if (pendiente) {
        cls = 'lic-info'; icon = 'fa-hourglass-half';
        titulo = 'Pago en revisión';
        texto = 'Recibimos tu comprobante. Tu licencia se activará en cuanto el administrador lo verifique.';
        boton = 'Enviar otro comprobante';
    } else if (status.estado === 'vencida' || status.estado === 'sin_licencia') {
        cls = 'lic-danger'; icon = 'fa-lock';
        titulo = 'Tu licencia está vencida';
        texto = 'Renueva tu plan para volver a prescribir rutinas. Tus pacientes y su historial siguen guardados.';
        boton = 'Renovar Ahora';
    } else if (status.estado === 'trial') {
        cls = status.dias <= 3 ? 'lic-warning' : 'lic-info'; icon = 'fa-gift';
        titulo = `Prueba gratuita: ${status.dias} día${status.dias === 1 ? '' : 's'} restante${status.dias === 1 ? '' : 's'}`;
        texto = `Disfruta de todas las funciones hasta el ${fmt}. Elige un plan antes de que termine.`;
        boton = 'Ver Planes y Activar';
    } else if (status.dias <= 5) {
        cls = 'lic-warning'; icon = 'fa-bell';
        titulo = `Tu ${nombrePlan(status.plan)} vence en ${status.dias} día${status.dias === 1 ? '' : 's'}`;
        texto = `Renueva antes del ${fmt} para no interrumpir tu servicio.`;
        boton = 'Renovar Plan';
    } else {
        cls = 'lic-ok'; icon = 'fa-circle-check';
        titulo = `${nombrePlan(status.plan)} activo`;
        texto = `Licencia vigente hasta el ${fmt} (${status.dias} días).`;
        boton = 'Renovar / Cambiar Plan';
    }

    container.innerHTML = `
        <div class="lic-banner ${cls}">
            <div class="lic-banner-icon"><i class="fa-solid ${icon}"></i></div>
            <div class="lic-banner-text">
                <strong>${titulo}</strong>
                <span>${texto}</span>
            </div>
            <button type="button" class="lic-banner-btn" id="btnLicenciaAccion">${boton}</button>
        </div>`;
    const btn = container.querySelector('#btnLicenciaAccion');
    if (btn && onPay) btn.addEventListener('click', onPay);
}

// ---------- Compresión de la captura de pago ----------
function comprimirCaptura(file, maxSide = 1000, quality = 0.72) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                let w = img.width, h = img.height;
                if (w > maxSide || h > maxSide) {
                    const r = Math.min(maxSide / w, maxSide / h);
                    w = Math.round(w * r); h = Math.round(h * r);
                }
                const canvas = document.createElement('canvas');
                canvas.width = w; canvas.height = h;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, w, h);
                ctx.drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
            img.onerror = () => reject(new Error('La captura no es una imagen válida.'));
            img.src = ev.target.result;
        };
        reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
        reader.readAsDataURL(file);
    });
}

function filaCopiable(label, valor) {
    const safe = String(valor).replace(/"/g, '&quot;');
    return `
        <div class="pay-row">
            <div><span class="pay-label">${label}</span><strong class="pay-value">${valor}</strong></div>
            <button type="button" class="pay-copy" data-copy="${safe}" title="Copiar"><i class="fa-regular fa-copy"></i></button>
        </div>`;
}

// ---------- Modal de checkout ----------
export async function abrirModalPago(uid, userData, planInicial = 'pro') {
    const cfg = PAYMENT_CONFIG;
    let planSel = cfg.planes[planInicial] ? planInicial : 'pro';
    let metodo = 'pago_movil';

    const montoBs = (precio) => cfg.tasaBCV > 0
        ? `Bs. ${(precio * cfg.tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
        : 'Monto en Bs. según la tasa BCV del día';

    const html = `
        <div class="pay-modal">
            <p class="pay-step">1. Elige tu plan</p>
            <div class="pay-plans">
                <div class="pay-plan" data-plan="starter">
                    <strong>${cfg.planes.starter.nombre}</strong>
                    <span class="pay-plan-price">$${cfg.planes.starter.precio}<small>/mes</small></span>
                    <small>Hasta ${cfg.planes.starter.maxPacientes} pacientes</small>
                </div>
                <div class="pay-plan" data-plan="pro">
                    <strong>${cfg.planes.pro.nombre}</strong>
                    <span class="pay-plan-price">$${cfg.planes.pro.precio}<small>/mes</small></span>
                    <small>Ilimitado + PDF Marca Blanca</small>
                </div>
            </div>

            <p class="pay-step">2. Realiza el pago</p>
            <div class="pay-tabs">
                <button type="button" class="pay-tab active" data-metodo="pago_movil"><i class="fa-solid fa-mobile-screen"></i> Pago Móvil</button>
                <button type="button" class="pay-tab" data-metodo="binance"><i class="fa-solid fa-coins"></i> Binance Pay</button>
            </div>

            <div id="payPanelMovil" class="pay-panel">
                <div class="pay-total">Total a pagar: <strong id="payMontoBs"></strong></div>
                ${filaCopiable('Banco', cfg.pagoMovil.banco)}
                ${filaCopiable('Teléfono', cfg.pagoMovil.telefono)}
                ${filaCopiable('Cédula / RIF', cfg.pagoMovil.cedula)}
                <div class="pay-note">Titular: ${cfg.pagoMovil.titular}</div>
            </div>

            <div id="payPanelBinance" class="pay-panel" style="display:none;">
                <div class="pay-total">Total a pagar: <strong id="payMontoUsd"></strong> USDT</div>
                ${filaCopiable('Binance Pay ID', cfg.binance.payId)}
                ${filaCopiable('Usuario', cfg.binance.usuario)}
                <div class="pay-note">${cfg.binance.red}</div>
            </div>

            <p class="pay-step">3. Sube tu comprobante</p>
            <input type="text" id="payReferencia" class="swal2-input pay-input" placeholder="N° de referencia (mínimo 4 últimos dígitos)">
            <label class="pay-file" for="payCaptura">
                <i class="fa-solid fa-cloud-arrow-up"></i>
                <span id="payFileName">Adjuntar captura del pago</span>
            </label>
            <input type="file" id="payCaptura" accept="image/*" style="display:none;">
        </div>`;

    const resultado = await Swal.fire({
        title: 'Activar o renovar mi plan',
        html,
        width: 560,
        showCancelButton: true,
        confirmButtonText: '<i class="fa-solid fa-paper-plane"></i> Enviar comprobante',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#0284c7',
        customClass: { popup: 'pay-swal-popup' },
        didOpen: (popup) => {
            const actualizar = () => {
                const precio = cfg.planes[planSel].precio;
                popup.querySelectorAll('.pay-plan').forEach(p => p.classList.toggle('active', p.dataset.plan === planSel));
                popup.querySelector('#payMontoBs').textContent = montoBs(precio);
                popup.querySelector('#payMontoUsd').textContent = `$${precio}`;
                popup.querySelector('#payPanelMovil').style.display = metodo === 'pago_movil' ? 'block' : 'none';
                popup.querySelector('#payPanelBinance').style.display = metodo === 'binance' ? 'block' : 'none';
                popup.querySelectorAll('.pay-tab').forEach(t => t.classList.toggle('active', t.dataset.metodo === metodo));
            };
            popup.querySelectorAll('.pay-plan').forEach(p => p.addEventListener('click', () => { planSel = p.dataset.plan; actualizar(); }));
            popup.querySelectorAll('.pay-tab').forEach(t => t.addEventListener('click', () => { metodo = t.dataset.metodo; actualizar(); }));
            popup.querySelectorAll('.pay-copy').forEach(b => b.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(b.dataset.copy);
                    b.innerHTML = '<i class="fa-solid fa-check"></i>';
                    setTimeout(() => { b.innerHTML = '<i class="fa-regular fa-copy"></i>'; }, 1200);
                } catch (_) {}
            }));
            popup.querySelector('#payCaptura').addEventListener('change', (e) => {
                const f = e.target.files[0];
                popup.querySelector('#payFileName').textContent = f ? f.name : 'Adjuntar captura del pago';
            });
            actualizar();
        },
        preConfirm: async () => {
            const popup = Swal.getPopup();
            const referencia = popup.querySelector('#payReferencia').value.trim();
            const file = popup.querySelector('#payCaptura').files[0];
            if (referencia.length < 4) {
                Swal.showValidationMessage('Ingresa el número de referencia (mínimo 4 dígitos).');
                return false;
            }
            if (!file) {
                Swal.showValidationMessage('Adjunta la captura de tu comprobante de pago.');
                return false;
            }
            try {
                const captura = await comprimirCaptura(file);
                return { plan: planSel, metodo, referencia, captura };
            } catch (err) {
                Swal.showValidationMessage(err.message);
                return false;
            }
        }
    });

    if (!resultado.isConfirmed || !resultado.value) return false;

    const { plan, metodo: met, referencia, captura } = resultado.value;
    try {
        await addDoc(collection(db, 'pagos'), {
            id_doctor: uid,
            nombre_doctor: userData.nombre || 'Especialista',
            email_doctor: userData.email || '',
            plan,
            monto_usd: cfg.planes[plan].precio,
            metodo: met,
            referencia,
            captura,
            estado: 'pendiente',
            fecha: new Date()
        });
        await Swal.fire({
            icon: 'success',
            title: '¡Comprobante enviado!',
            html: 'Verificaremos tu pago y activaremos tu licencia en breve. Recibirás una notificación en el sistema.',
            confirmButtonColor: '#0284c7'
        });
        return true;
    } catch (e) {
        console.error(e);
        Swal.fire('No se pudo enviar', e.message, 'error');
        return false;
    }
}
