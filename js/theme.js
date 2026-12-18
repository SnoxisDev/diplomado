// js/theme.js - Motor de Tema Dual (Clínico Claro / Oscuro Premium) y Navegación SaaS SIRA 4.0
(function () {
    const STORAGE_KEY = 'sira_theme_mode';
    const saved = localStorage.getItem(STORAGE_KEY) || 'light';
    document.documentElement.setAttribute('data-theme', saved);

    function actualizarBotonesTema(theme) {
        const isLight = theme === 'light';
        document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
            const icon = btn.querySelector('i');
            const label = btn.querySelector('.theme-btn-label');
            if (icon) {
                icon.className = isLight ? 'fa-solid fa-moon' : 'fa-solid fa-sun';
            }
            if (label) {
                label.textContent = isLight ? 'Modo Oscuro' : 'Modo Claro';
            }
            btn.setAttribute('title', isLight ? 'Cambiar a Modo Oscuro Premium' : 'Cambiar a Modo Clínico Claro');
        });
    }

    window.toggleSiraTheme = function () {
        const current = document.documentElement.getAttribute('data-theme') || 'light';
        const next = current === 'light' ? 'dark' : 'light';
        document.documentElement.setAttribute('data-theme', next);
        localStorage.setItem(STORAGE_KEY, next);
        actualizarBotonesTema(next);
        window.dispatchEvent(new CustomEvent('sira-theme-changed', { detail: { theme: next } }));
    };

    // Navegación por vistas en paneles SaaS (Sidebar + Mobile Dock)
    window.switchSiraView = function (viewId) {
        const panels = document.querySelectorAll('.s4-view-panel');
        if (!panels.length) return;

        panels.forEach((p) => {
            p.classList.toggle('active', p.id === viewId);
        });

        document.querySelectorAll('[data-s4-nav]').forEach((btn) => {
            btn.classList.toggle('active', btn.getAttribute('data-s4-nav') === viewId);
        });

        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    document.addEventListener('DOMContentLoaded', () => {
        const activeTheme = document.documentElement.getAttribute('data-theme') || 'light';
        actualizarBotonesTema(activeTheme);
    });
})();
