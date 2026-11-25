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
A, C = "app.js", "style.css"
APPEND = None  # вместо «что найти»: дописать в конец файла

BREAKS = [
    ("Р1", "🗑 удаляет вторым щелчком, без вопроса", [(A,
        'if(!await confirmDel(`Удалить «${it.name}»?`))return;',
        'if(!delB.dataset.sure){delB.dataset.sure=1;delB.textContent="Точно удалить?";return}')]),
    ("Р2", "от ✓ список едет вниз, второй щелчок двойного не глушится", [
        (A, 'if(Object.values(S.items).some(i=>i.need&&inFilter(i)))h+=', 'if(inCart)h+='),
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
        'sb.from(TBL[col]).upsert({id,...toRow(col,data)}).then(done)', 'Promise.resolve()')]),
    ("Н2", "число на «Купить» считает и купленное", [(A,
        '$("#cntBuy").textContent=needAll.filter(i=>!i.inCart).length', '$("#cntBuy").textContent=needAll.length')]),
    ("Н3", "заметка пропала из текста списка", [(A, '+(it.note?" ("+it.note+")":"")', '')]),
    ("Н4", "купленное попадает в отправляемый список", [(A,
        'it=>it.need&&!it.inCart&&inFilter(it)', 'it=>it.need&&inFilter(it)')]),
    ("Н5", "«Убрать купленное» не сбрасывает количество", [(A,
        'const p={need:false,inCart:false,qty:null,history', 'const p={need:false,inCart:false,history')]),
    ("Н6", "на телефоне + и ✎ уходят за край", [(C, APPEND, '\n@media (max-width:520px){.qst .btn{padding:4px 48px}}\n')]),
    ("Н7", "удалённое возвращается после обновления", [(A,
        'sb.from(TBL[col]).delete().eq("id",id).then(done)', 'Promise.resolve()')]),
    ("Н8", "название нужного товара цветом фона — не видно глазами", [(C, APPEND, '\n.row.need .nm{color:var(--need-bg)}\n')]),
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
