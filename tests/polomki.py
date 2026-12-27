r"""Проба самих проверок: ломает КОПИЮ программы и смотрит, заметят ли это proverki.py.
Настоящие файлы не трогает: копия docs — во временной папке Windows.

Запуск:  py -3.12 -X utf8 tests\polomki.py

Список поломок составлен 25.11.2026 ДО проверок, чтобы не подгонять одно под другое.
  Р — настоящие прошлые ошибки (те самые 8, что нашёл проверяльщик на Opus 23.11.2026), возвращены в нынешний код;
  Н — новые. У каждой — (файл, что найти, на что заменить); найти должно ровно один раз, иначе скрипт остановится.
Не нашлось «что найти» — код изменился, поломку надо переписать.
"""
import os, shutil, subprocess, sys, tempfile, time

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
DOCS = os.path.join(os.path.dirname(HERE), "docs")
A, C, O = "app.js", "style.css", "offline.js"
APPEND = None  # вместо «что найти»: дописать в конец файла

BREAKS = [
    ("Р1", "🗑 удаляет вторым щелчком, без вопроса", [(A,
        'if(!await confirmDel(`Удалить «${it.name}»?`))return;',
        'if(!delB.dataset.sure){delB.dataset.sure=1;delB.textContent="Точно удалить?";return}')]),
    ("Р2", "от ✓ список едет вниз, второй щелчок двойного не глушится", [
        (A, 'if(!ph&&Object.values(S.items).some(i=>i.need&&inFilter(i)))h+=', 'if(!ph&&inCart)h+='),
        (A, 'else if(e.detail&&a==="cart")shifted(false);', '')]),
    ("Р3", "товар без группы переезжает в первую группу", [(A,
        '+`<option value=""${sel===""?" selected":""}>Без группы</option>`', '')]),
    ("Р4", "во время проверки вкладки не переключаются", [(A, 'if(audit)audit.on=false;settle();tab=', 'settle();tab=')]),
    ("Р5", "«Нет» в проверке не снимает ✓ «Купила»", [(A,
        'const p={need:true,inCart:false,qty:it.need?', 'const p={need:true,qty:it.need?')]),
    ("Р6", "купленное не прибавляется к запасу Заначки", [(A, 'if(+it.norm>0&&it.stock!=null){', 'if(false){')]),
    ("Р7", "полоса в Заначке пропадает, строка уезжает из-под «+»", [(A,
        'let h=`<div class="toolbar"><button class="btn pri" data-act="addItem" data-norm="1">',
        'let h=(od.length?`<div class="banner"><b>Пора пересчитать запасы</b></div>`:"")+`<div class="toolbar"><button class="btn pri" data-act="addItem" data-norm="1">')]),
    ("Р8", "несохранённое пропадает без вопроса", [(A, 'if(!m||!m.isDirty||!m.isDirty())return then();', 'return then();')]),
    ("Н1", "новое не сохраняется в базу (на экране есть)", [(A,
        'sb.from(TBL[col]).insert({id,...toRow(col,data)}).then(done)', 'Promise.resolve()')]),
    ("Н2", "число на «Купить» считает и купленное", [(A,
        '$("#cntBuy").textContent=needAll.filter(i=>!i.inCart).length', '$("#cntBuy").textContent=needAll.length')]),
    ("Н3", "заметка пропала из текста списка", [(A, '+(KOL.own(it.note)?" ("+KOL.own(it.note)+")":"")', '')]),
    ("Н4", "купленное попадает в отправляемый список", [(A,
        'it=>it.need&&!it.inCart&&inFilter(it)', 'it=>it.need&&inFilter(it)')]),
    ("Н5", "«Убрать купленное» не сбрасывает количество", [(A,
        'const p={need:false,inCart:false,qty:null,note:KOL.own(it.note),history', 'const p={need:false,inCart:false,note:KOL.own(it.note),history')]),
    ("Н6", "на телефоне + и ✎ уходят за край", [(C, APPEND, '\n@media (max-width:520px){.qst .btn{padding:4px 48px}}\n')]),
    ("Н7", "удалённое возвращается после обновления", [(A,
        'sb.from(TBL[col]).delete().eq("id",id).then(done)', 'Promise.resolve()')]),
    ("Н8", "название нужного товара цветом фона — не видно глазами", [(C, APPEND, '\n.row.need .nm{color:var(--need-bg)}\n')]),
    # добавлено 29.11.2026 вместе с проверками 7–10 (Заначка, «Пройтись по дому», загрузка файла, нет связи)
    ("Р9", "загрузка файла: недостающие поля — null (упало у Юли 29.10)", [(A,
        'OFF.plain(t).insert(r,{defaultToNull:false})', 'OFF.plain(t).insert(r)')]),
    ("Р10", "загрузка файла берёт группы из памяти страницы, а не из базы (FK у Юли)", [(A,
        'Object.fromEntries((await fromBase(t,"id,name")).map(x=>[key(x.name),x.id]))',
        'Object.fromEntries(Object.entries(S[t===TBL.groups?"groups":"stores"]).map(([id,x])=>[key(x.name),id]))')]),
    ("Р11", "без связи весь список пропадает, «База ещё не готова» (ревизия 10.11, нашла и проверка 10)", [(A,
        'if(loaded.items){if(!$(".toast"))', 'if(false){if(!$(".toast"))')]),
    ("Р12", "без связи при первой загрузке — совет запускать SQL", [
        (A, 'n<4&&user&&!OFF.off;n++', 'n<4&&user;n++'),
        (A, 'if(OFF.off)break;', ''),
        (A, 'main.innerHTML=noTable(e)?', 'main.innerHTML=true?')]),
    ("Н9", "Заначка: в список вся норма, а не норма − есть", [(A, 'qty:low?+it.norm-v:null', 'qty:low?+it.norm:null')]),
    ("Н10", "«Нет» в проверке не обнуляет запас Заначки", [(A, 'p.stock=0;p.checkedAt=Date.now();', 'p.checkedAt=Date.now();')]),
    ("Н11", "«Есть» у купленного в проверке не прибавляет запас", [(A,
        'const p={stock:Math.max(+it.stock||0,+it.norm),checkedAt:', 'const p={checkedAt:')]),
    ("Н12", "«Сохранить» в проверке — до всех ответов", [(A,
        'data-act="auditSave"${left?" disabled":""}', 'data-act="auditSave"')]),
    ("Н13", "повторная загрузка файла плодит дубли товаров", [(A,
        'if(col==="items"&&haveItems.has(key(v.name)))return [];', '')]),
    ("Н14", "«Удалить всё и загрузить» не удаляет старое", [(A,
        'if(!add)for(const c of ["items","groups","stores"])done(await OFF.plain(TBL[c]).delete().not("id","is",null));', '')]),
    ("Н15", "записи одного товара идут наперегонки (без очереди)", [(O,
        'const lock = fn => (navigator.locks ? navigator.locks.request(cfg.store, fn) : (chain = chain.then(fn, fn)));',
        'const lock = fn => fn();')]),
    ("Н16", "после одной несохранённой записи товар больше не сохраняется", [(O,
        'if (r.error && !now) { stuck.set(', 'if (r.error) { stuck.set(')]),
    # добавлено 25.12.2026 вместе с проверкой 18 (вид, темы, движение) и «Вернуть» после удаления в проверке 11
    ("Н18", "«Вернуть» после удаления товара ничего не возвращает", [(A, 'toast("Удалено: "+cut(it.name),6000,{label:"Вернуть",fn:back})', 'toast("Удалено: "+cut(it.name),6000,{label:"Вернуть",fn:()=>{}})')]),
    ("Н19", "выбранная светлая тема сменяется вслед за телефоном", [("vid.js", 'if (!chosen()) Themes.apply', 'Themes.apply')]),
    ("Н20", "движение и при выключенной в системе анимации", [("motion.js", 'const moves = () => !calm.matches && ', 'const moves = () => ')]),
    ("Н21", "шрифт ценника не загрузился", [("vid.css", 'url(fonts/sofia-xcond-cyr.woff2)', 'url(fonts/net.woff2)')]),
    ("Н22", "закрытое окно остаётся на экране и ловит взгляд", [("motion.js", '    const done = () => el.remove();', '    const done = () => {};')]),
]


def make_copy(root, code, edits):
    dst = os.path.join(root, code)
    shutil.copytree(DOCS, dst)
    for f, old, new in edits:
        p = os.path.join(dst, f)
        with open(p, encoding="utf-8", newline="") as fh:
            s = fh.read()
        if old is APPEND:
            s += new
        else:
            n = s.count(old)
            if n != 1:
                sys.exit(f"{code}: «что найти» встретилось {n} раз вместо одного — код изменился, поправьте поломку")
            s = s.replace(old, new)
        with open(p, "w", encoding="utf-8", newline="") as fh:
            fh.write(s)
    return dst


def run(docs):
    r = subprocess.run([sys.executable, "-X", "utf8", os.path.join(HERE, "proverki.py"), "--docs", docs],
                       capture_output=True, text=True, encoding="utf-8", timeout=300)
    return r.returncode, [l.strip() for l in r.stdout.splitlines() if l.startswith("НЕ ПРОШЛА")], r.stdout + r.stderr


def main():
    t0 = time.time()
    root = tempfile.mkdtemp(prefix="korzinka-polomki-")
    rc, _, out = run(make_copy(root, "целая", []))
    if rc != 0:
        sys.exit("Целая копия не прошла — сначала чинить проверки:\n" + out)
    print("Целая копия: всё прошло", flush=True)
    caught = 0
    for code, title, edits in BREAKS:
        rc, lines, out = run(make_copy(root, code, edits))
        if rc == 2 or (rc == 1 and not lines):
            print(f"?         {code} {title}: проверки не отработали\n{out}", flush=True)
            continue
        caught += rc == 1
        print(f"{'ПОЙМАНО  ' if rc == 1 else 'пропущено'} {code} {title}" + "".join("\n          " + l for l in lines), flush=True)
    print(f"\nПоймано {caught} из {len(BREAKS)}, {time.time() - t0:.0f} с. Копии: {root} (временная папка)")


if __name__ == "__main__":
    main()
