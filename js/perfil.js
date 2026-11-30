import { auth, db } from './firebase-config.js';
import { doc, getDoc, updateDoc } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";

const form = document.getElementById('profileForm');
const avatarPreview = document.getElementById('avatarPreview');
const avatarTrigger = document.getElementById('avatarTrigger');
const btnPickAvatar = document.getElementById('btnPickAvatar');
const avatarFileInput = document.getElementById('avatarFileInput');
const btnToggleUrlInput = document.getElementById('btnToggleUrlInput');
const urlInputWrapper = document.getElementById('urlInputWrapper');
const btnBack = document.getElementById('btnBack');
const rolePillHeader = document.getElementById('rolePillHeader');

// Campos Generales
const nombreIn = document.getElementById('nombre');
const cedulaIn = document.getElementById('cedula');
const telefonoIn = document.getElementById('telefono');
const fechaIn = document.getElementById('fechaNacimiento');
const generoIn = document.getElementById('genero');
const emailIn = document.getElementById('email');
const photoIn = document.getElementById('photoUrl');

// Secciones por Rol
const doctorSection = document.getElementById('doctorProfessionalSection');
const patientSection = document.getElementById('patientClinicalSection');

// Campos Profesionales del Fisioterapeuta
const clinicaNombreIn = document.getElementById('clinicaNombre');
const especialidadIn = document.getElementById('especialidad');
const colegiaturaIn = document.getElementById('colegiatura');
const direccionClinicaIn = document.getElementById('direccionClinica');
const logoFileInput = document.getElementById('logoFileInput');
const btnUploadLogo = document.getElementById('btnUploadLogo');
const btnRemoveLogo = document.getElementById('btnRemoveLogo');
const clinicLogoPreview = document.getElementById('clinicLogoPreview');

// Campos Clínicos del Paciente
const diagnosticoPacienteIn = document.getElementById('diagnosticoPaciente');
const contactoEmergenciaIn = document.getElementById('contactoEmergencia');

// Lienzo de Firma Digital
const sigCanvas = document.getElementById('signatureCanvas');
const btnClearSignature = document.getElementById('btnClearSignature');
let sigCtx = null;
let isDrawing = false;
let hasSignatureStrokes = false;
let savedSignatureData = "";

let userRole = "paciente";
let currentPhotoValue = "";
let currentClinicLogoValue = "";

// =========================================================
// 1. UTILIDAD: COMPRESIÓN INTELIGENTE DE IMÁGENES EN CLIENTE
// =========================================================
function comprimirImagen(file, maxW, maxH, mimeType = 'image/jpeg', quality = 0.84) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
            const img = new Image();
            img.onload = () => {
                let width = img.width;
                let height = img.height;

                if (width > maxW || height > maxH) {
                    const ratio = Math.min(maxW / width, maxH / height);
                    width = Math.round(width * ratio);
                    height = Math.round(height * ratio);
                }

                const canvas = document.createElement('canvas');
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');

                if (mimeType === 'image/jpeg') {
                    ctx.fillStyle = '#0f172a';
                    ctx.fillRect(0, 0, width, height);
                }
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL(mimeType, quality));
            };
            img.onerror = () => reject(new Error("Archivo de imagen inválido"));
            img.src = ev.target.result;
        };
        reader.onerror = () => reject(new Error("No se pudo leer la imagen"));
        reader.readAsDataURL(file);
    });
}

// =========================================================
// 2. INICIALIZAR LIENZO TÁCTIL DE FIRMA DIGITAL
// =========================================================
function inicializarPadFirma(existingSignature = "") {
    if (!sigCanvas) return;
    const rect = sigCanvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = rect.width || 500;
    const height = rect.height || 155;

    sigCanvas.width = width * dpr;
    sigCanvas.height = height * dpr;
    sigCtx = sigCanvas.getContext('2d');
    sigCtx.scale(dpr, dpr);
    sigCtx.lineCap = 'round';
    sigCtx.lineJoin = 'round';
    sigCtx.lineWidth = 2.4;
    sigCtx.strokeStyle = '#0f172a'; // Tinta médica azul marino oscuro

    if (existingSignature) {
        const img = new Image();
        img.onload = () => {
            sigCtx.clearRect(0, 0, width, height);
            sigCtx.drawImage(img, 0, 0, width, height);
            hasSignatureStrokes = true;
        };
        img.src = existingSignature;
    }

    const obtenerCoordenadas = (e) => {
        const r = sigCanvas.getBoundingClientRect();
        return {
            x: e.clientX - r.left,
            y: e.clientY - r.top
        };
    };

    sigCanvas.onpointerdown = (e) => {
        e.preventDefault();
        sigCanvas.setPointerCapture(e.pointerId);
        isDrawing = true;
        const pos = obtenerCoordenadas(e);
        sigCtx.beginPath();
        sigCtx.moveTo(pos.x, pos.y);
    };

    sigCanvas.onpointermove = (e) => {
        if (!isDrawing) return;
        e.preventDefault();
        const pos = obtenerCoordenadas(e);
        sigCtx.lineTo(pos.x, pos.y);
        sigCtx.stroke();
        hasSignatureStrokes = true;
        savedSignatureData = ""; // Se reemplazará al guardar con el nuevo trazo
    };

    const detenerTrazo = (e) => {
        if (!isDrawing) return;
        isDrawing = false;
        try { sigCanvas.releasePointerCapture(e.pointerId); } catch (_) {}
    };

    sigCanvas.onpointerup = detenerTrazo;
    sigCanvas.onpointercancel = detenerTrazo;
}

if (btnClearSignature) {
    btnClearSignature.addEventListener('click', () => {
        if (!sigCtx || !sigCanvas) return;
        const r = sigCanvas.getBoundingClientRect();
        sigCtx.clearRect(0, 0, r.width || 600, r.height || 200);
        hasSignatureStrokes = false;
        savedSignatureData = "";
    });
}

// =========================================================
// 3. GESTIÓN DE AVATAR Y LOGO DESDE GALERÍA
// =========================================================
function mostrarPreviewAvatar(src, fallbackName = "") {
    if (src) {
        avatarPreview.innerHTML = `<img src="${src}" alt="Avatar" style="width:100%; height:100%; object-fit:cover; display:block;">`;
    } else {
        const inicial = fallbackName ? fallbackName.trim().charAt(0).toUpperCase() : '<i class="fa-solid fa-user"></i>';
        avatarPreview.innerHTML = inicial;
    }
}

function mostrarPreviewLogo(src) {
    if (!clinicLogoPreview) return;
    if (src) {
        clinicLogoPreview.innerHTML = `<img src="${src}" alt="Logo Consultorio">`;
        if (btnRemoveLogo) btnRemoveLogo.style.display = 'inline-flex';
    } else {
        clinicLogoPreview.innerHTML = `<span>Sin Logo</span>`;
        if (btnRemoveLogo) btnRemoveLogo.style.display = 'none';
    }
}

if (avatarTrigger) avatarTrigger.addEventListener('click', () => avatarFileInput.click());
if (btnPickAvatar) btnPickAvatar.addEventListener('click', () => avatarFileInput.click());

if (btnToggleUrlInput) {
    btnToggleUrlInput.addEventListener('click', () => {
        urlInputWrapper.style.display = urlInputWrapper.style.display === 'none' ? 'block' : 'none';
    });
}

if (avatarFileInput) {
    avatarFileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            const compressed = await comprimirImagen(file, 280, 280, 'image/jpeg', 0.85);
            currentPhotoValue = compressed;
            if (photoIn) photoIn.value = "";
            mostrarPreviewAvatar(compressed);
        } catch (err) {
            Swal.fire('Imagen no válida', err.message, 'error');
        }
    });
}

if (photoIn) {
    photoIn.addEventListener('input', (e) => {
        const val = e.target.value.trim();
        currentPhotoValue = val;
        mostrarPreviewAvatar(val, nombreIn.value);
    });
}

if (btnUploadLogo && logoFileInput) {
    btnUploadLogo.addEventListener('click', () => logoFileInput.click());
    logoFileInput.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
            // PNG para conservar transparencia en logos médicos
            const compressedLogo = await comprimirImagen(file, 340, 160, 'image/png', 0.9);
            currentClinicLogoValue = compressedLogo;
            mostrarPreviewLogo(compressedLogo);
        } catch (err) {
            Swal.fire('Logo no válido', err.message, 'error');
        }
    });
}

if (btnRemoveLogo) {
    btnRemoveLogo.addEventListener('click', () => {
        currentClinicLogoValue = "";
        if (logoFileInput) logoFileInput.value = "";
        mostrarPreviewLogo("");
    });
}

// =========================================================
// 4. CARGAR DATOS DEL USUARIO AUTENTICADO
// =========================================================
auth.onAuthStateChanged(async (user) => {
    if (!user) {
        window.location.href = 'index.html';
        return;
    }

    emailIn.value = user.email;
    const docRef = doc(db, "users", user.uid);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists()) {
        const data = docSnap.data();
        userRole = user.email === "admin@gmail.com" ? "admin" : (data.rol || "paciente");

        if (data.nombre) nombreIn.value = data.nombre;
        if (data.cedula) cedulaIn.value = data.cedula;
        if (data.telefono) telefonoIn.value = data.telefono;
        if (data.fechaNacimiento) fechaIn.value = data.fechaNacimiento;
        if (data.genero) generoIn.value = data.genero;

        if (data.photoUrl) {
            currentPhotoValue = data.photoUrl;
            if (!data.photoUrl.startsWith('data:')) {
                photoIn.value = data.photoUrl;
            }
            mostrarPreviewAvatar(data.photoUrl, data.nombre);
        } else {
            mostrarPreviewAvatar("", data.nombre);
        }

        // Configurar vista según Rol
        if (userRole === 'doctor') {
            if (rolePillHeader) {
                rolePillHeader.className = 'hero-status-pill status-active';
                rolePillHeader.innerHTML = '<i class="fa-solid fa-user-doctor"></i> Fisioterapeuta';
            }
            if (doctorSection) doctorSection.style.display = 'block';

            if (data.clinicaNombre) clinicaNombreIn.value = data.clinicaNombre;
            if (data.especialidad) especialidadIn.value = data.especialidad;
            if (data.colegiatura) colegiaturaIn.value = data.colegiatura;
            if (data.direccionClinica) direccionClinicaIn.value = data.direccionClinica;

            if (data.clinicaLogo) {
                currentClinicLogoValue = data.clinicaLogo;
                mostrarPreviewLogo(data.clinicaLogo);
            }

            savedSignatureData = data.firmaDigital || "";
            // Inicializar el canvas una vez visible la tarjeta
            requestAnimationFrame(() => inicializarPadFirma(savedSignatureData));
        } else if (userRole === 'paciente') {
            if (rolePillHeader) {
                rolePillHeader.className = 'hero-status-pill status-search';
                rolePillHeader.innerHTML = '<i class="fa-solid fa-heart-pulse"></i> Paciente';
            }
            if (patientSection) patientSection.style.display = 'block';
            if (data.diagnosticoPaciente) diagnosticoPacienteIn.value = data.diagnosticoPaciente;
            if (data.contactoEmergencia) contactoEmergenciaIn.value = data.contactoEmergencia;
        }
    }
});

// =========================================================
// 5. VALIDACIÓN Y GUARDADO EN FIRESTORE
// =========================================================
form.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (nombreIn.value.trim().length < 3) {
        return Swal.fire('Nombre Inválido', 'Por favor ingresa tu nombre y apellido real.', 'error');
    }

    const telefonoRaw = telefonoIn.value.trim();
    if (telefonoRaw.length > 0) {
        if (/[^0-9+]/.test(telefonoRaw)) {
            return Swal.fire('Teléfono Inválido', 'El teléfono solo puede contener números y el código +.', 'error');
        }
        const telLimpio = telefonoRaw.replace(/\D/g, '');
        if (telLimpio.length < 10) {
            return Swal.fire('Teléfono Incompleto', 'Ingresa el número con código de país (ej: +584141234567).', 'error');
        }
    }

    if (fechaIn.value) {
        const fechaNac = new Date(fechaIn.value);
        const hoy = new Date();
        const edad = hoy.getFullYear() - fechaNac.getFullYear();
        if (fechaNac > hoy || edad > 110 || edad < 4) {
            return Swal.fire('Fecha Inválida', 'Verifica la fecha de nacimiento ingresada.', 'error');
        }
    }

    const btn = document.getElementById('btnSaveProfile');
    const originalHTML = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Guardando Identidad...';

    try {
        const user = auth.currentUser;
        const payload = {
            nombre: nombreIn.value.trim(),
            cedula: cedulaIn.value.trim(),
            telefono: telefonoRaw,
            fechaNacimiento: fechaIn.value,
            genero: generoIn.value,
            photoUrl: currentPhotoValue
        };

        if (userRole === 'doctor') {
            payload.clinicaNombre = clinicaNombreIn.value.trim();
            payload.especialidad = especialidadIn.value.trim();
            payload.colegiatura = colegiaturaIn.value.trim();
            payload.direccionClinica = direccionClinicaIn.value.trim();
            payload.clinicaLogo = currentClinicLogoValue;

            if (hasSignatureStrokes && sigCanvas) {
                payload.firmaDigital = savedSignatureData || sigCanvas.toDataURL('image/png');
                savedSignatureData = payload.firmaDigital;
            } else {
                payload.firmaDigital = "";
            }
        } else if (userRole === 'paciente') {
            payload.diagnosticoPaciente = diagnosticoPacienteIn.value.trim();
            payload.contactoEmergencia = contactoEmergenciaIn.value.trim();
        }

        await updateDoc(doc(db, "users", user.uid), payload);

        await Swal.fire({
            title: '¡Perfil Clínico Actualizado!',
            text: userRole === 'doctor'
                ? 'Tu foto, datos de consultorio y firma digital ya están listos para tus informes PDF.'
                : 'Tus datos personales y ficha médica han sido actualizados.',
            icon: 'success',
            confirmButtonColor: '#3b82f6'
        });
    } catch (error) {
        console.error(error);
        Swal.fire('Error al guardar', error.message, 'error');
    }

    btn.disabled = false;
    btn.innerHTML = originalHTML;
});

// =========================================================
// 6. NAVEGACIÓN DE REGRESO SEGÚN ROL
// =========================================================
btnBack.addEventListener('click', () => {
    if (userRole === 'admin') window.location.href = 'dashboard-admin.html';
    else if (userRole === 'doctor') window.location.href = 'dashboard-dr.html';
    else window.location.href = 'dashboard-paciente.html';
});
