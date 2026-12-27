// Работа без интернета: что особенного у Корзинки. Общий механизм — offline.js (одинаковый во всех приложениях).
// Всё — и товары, и новогодняя страничка — пишется готовыми значениями, повторная отправка ничего не удваивает:
// функций с номером операции, как у отметок в Задачах, здесь не нужно.
const OFF_KORZ = (() => {
  // Слить два списка, которые правили на разных устройствах: добавленное и убранное с обеих сторон сохраняется.
  // key — по чему узнаём ту же строку. Повторы в списке — слить нельзя (undefined): победит более новая правка.
  const three = key => (was, mine, theirs, mineNewer) => {
    const maps = [];
    for (const l of [was, mine, theirs]) {
      if (!Array.isArray(l)) return undefined;
      const m = new Map(l.map(x => [key(x), x]));
      if (m.size !== l.length) return undefined;
      maps.push(m);
    }
    const [B, M, T] = maps, eq = (a, b) => JSON.stringify(a) === JSON.stringify(b), out = [];
    for (const [k, t] of T) {
      if (!B.has(k)) out.push(M.has(k) && mineNewer ? M.get(k) : t);         // добавили там (или с обеих сторон)
      else if (!M.has(k)) { if (!eq(t, B.get(k))) out.push(t); }             // здесь убрали; там успели поправить — оставляем
      else out.push(eq(M.get(k), B.get(k)) ? t : eq(t, B.get(k)) || mineNewer ? M.get(k) : t);
    }
    for (const [k, x] of M) if (!T.has(k) && !(B.has(k) && eq(x, B.get(k)))) out.push(x); // добавили или поправили здесь
    return out;
  };
  const list = three(x => (x && typeof x === 'object' ? 'g:' + x.n : 's:' + KOL.parse(x).n)); // продукт с количеством — та же строка // подарки {n, s} или названия продуктов
  const dates = three(String);
  const write = ['insert', 'update', 'delete'];
  return {
    store: 'korz-offline', url: CONFIG.url, key: CONFIG.key,
    tables: ['k_groups', 'k_stores', 'k_items', 'k_ny'],
    queue: { k_groups: write, k_stores: write, k_items: write, k_ny: write },
    byId: ['k_groups', 'k_stores', 'k_items', 'k_ny'],
    links: ['group_id', 'store_id'],
    // значения базы для новой строки (supabase\001–003)
    defaults: {
      k_groups: { emoji: '', ord: 0 }, k_stores: { emoji: '', url: '', search_url: '', ord: 0 },
      k_items: { note: '', emoji: '', image: '', price: 0, need: false, in_cart: false, one_off: false, history: [], norm: 0, check_every: 14, stock: null, checked_at: null, qty: null, group_id: null, store_id: null },
      k_ny: { emoji: '', section: '', list: [], ord: 0 },
    },
    merge: {
      k_ny: { list },
      k_items: { history: (...a) => { const r = dates(...a); return r && r.sort((x, y) => x - y).slice(-200); } },
    },
    touch: (table, was, t) => t,
    drop(t, table, ids) {
      const gone = new Set(ids), link = { k_groups: 'group_id', k_stores: 'store_id' }[table];
      t[table] = (t[table] || []).filter(r => !gone.has(r.id));
      if (link) for (const r of t.k_items || []) if (gone.has(r[link])) r[link] = null; // on delete set null
    },
  };
})();
