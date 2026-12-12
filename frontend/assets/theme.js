(function () {
    const THEME_KEY = 'meekas-ui-theme';
    const THEMES = [
        { id: 'kiremt', label: 'ክረምት', hint: 'Rainy season' },
        { id: 'metsiwy', label: 'መጸው', hint: 'Autumn' },
        { id: 'tsedey', label: 'ፀደይ', hint: 'Spring' }
    ];

    function currentTheme() {
        const saved = localStorage.getItem(THEME_KEY);
        return THEMES.some(theme => theme.id === saved) ? saved : 'kiremt';
    }

    function applyTheme(themeId) {
        const theme = THEMES.some(item => item.id === themeId) ? themeId : 'kiremt';
        document.documentElement.dataset.theme = theme;
        localStorage.setItem(THEME_KEY, theme);
        const select = document.querySelector('[data-theme-select]');
        if (select) select.value = theme;
    }

    function mountThemeControl() {
        // Theme choice is an Apps/workspace preference. Keep the selector out
        // of POS, KDS, reports, and every other operational screen while the
        // selected token continues to style the whole system.
        const pageName = (window.location.pathname.split('/').pop() || 'index.html').toLowerCase();
        if (pageName !== 'apps.html') return;
        if (document.querySelector('[data-theme-control]')) return;
        const control = document.createElement('label');
        control.dataset.themeControl = 'true';
        control.className = 'theme-control';
        control.title = 'Choose appearance';
        control.innerHTML = `<span class="theme-control-label">Theme</span><select data-theme-select aria-label="Choose theme">${THEMES.map(theme => `<option value="${theme.id}">${theme.label}</option>`).join('')}</select>`;
        control.querySelector('select').addEventListener('change', event => applyTheme(event.target.value));
        document.body.appendChild(control);
        applyTheme(currentTheme());
    }

    document.documentElement.dataset.theme = currentTheme();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountThemeControl);
    else mountThemeControl();
    window.MEEKAS_THEME = { apply: applyTheme, current: currentTheme, themes: THEMES };
})();
