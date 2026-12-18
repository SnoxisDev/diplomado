// js/payment-config.js
// ============================================================
// CONFIGURACIÓN DE PLANES Y MÉTODOS DE PAGO DE SIRA
// ⚠️ EDITA SOLO ESTE ARCHIVO con tus datos reales de cobro.
// ============================================================
export const PAYMENT_CONFIG = {
    planes: {
        starter: { nombre: 'Plan Inicial', precio: 5, maxPacientes: 10, marcaBlanca: false },
        pro: { nombre: 'Especialista Pro', precio: 15, maxPacientes: Infinity, marcaBlanca: true }
    },

    // Tasa BCV del día (Bs. por 1 USD). Si la dejas en 0 se mostrará
    // "monto en Bs. según tasa BCV del día" en lugar de un cálculo exacto.
    tasaBCV: 0,

    pagoMovil: {
        banco: 'COMPLETAR BANCO (ej. Banesco 0134)',
        telefono: '0414-0000000',
        cedula: 'V-00000000',
        titular: 'COMPLETAR NOMBRE DEL TITULAR'
    },

    binance: {
        payId: '000000000',
        usuario: 'COMPLETAR_USUARIO',
        red: 'Binance Pay (USDT) — sin comisión'
    },

    // WhatsApp de ventas/soporte (código de país + número, sin + ni espacios)
    whatsapp: '584140000000'
};
