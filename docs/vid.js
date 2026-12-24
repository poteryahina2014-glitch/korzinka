// Темы Корзинки: «Ценники» светлая (style.css) и тёмная (здесь) + общие из themes.js. Загружается до страницы — без мигания.
// themes.js — общий файл приложений, его не меняем: тёмная добавляется к набору отсюда.
window.VID = (() => {
  const T = Themes.THEMES, rest = { ...T }, LS = 'theme:korz_theme', LIGHT = '#ffdc1f';
  Object.keys(T).forEach(k => delete T[k]);
  // порядок цветов — Themes.VARS; второй цвет в строке — полоска телефона над приложением
  T.dark = ['Тёмная', '#1d1e22', true, '#121315 #1d1e22 #282a2f #f4f4f1 #a9acb4 #3a3c43 #ffdc1f #17181c #4b400c #ffdc1f #38310f #ffe772 #7ad9a3 #1f3d3a #ff8585 #4a2232'];
  Object.assign(T, rest);
  Themes.init({ key: 'korz_theme', own: ['Светлая', LIGHT], alias: { need: 'warn', 'need-bg': 'warn-bg', 'need-ink': 'warn-ink' } });
  const chosen = () => { try { return localStorage.getItem(LS); } catch (e) { return null; } };
  const night = matchMedia('(prefers-color-scheme: dark)');
  const auto = () => { if (!chosen()) Themes.apply(night.matches ? 'dark' : 'own'); }; // сама не выбирала — как телефон
  auto(); night.addEventListener('change', auto);
  // нажала на уже включённую — это тоже выбор: дальше вслед за телефоном не меняется
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('.thm button');
    if (b && b.dataset.th === Themes.current()) try { localStorage.setItem(LS, b.dataset.th); } catch (x) { }
  });
  return { bar: () => (Themes.current() === 'own' ? LIGHT : T[Themes.current()][1]) };
})();
