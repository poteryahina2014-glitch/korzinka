r"""Проверки Корзинки: сами нажимают кнопки в невидимом браузере (Edge) и сравнивают с тем, как должно быть.
Страница — настоящий docs\index.html, а база поддельная, в памяти (из docs\test-mock.html), без входа.
Настоящая база недоступна — чужие адреса закрыты.

Запуск:  py -3.12 -X utf8 tests\proverki.py            (все проверки)
         py -3.12 -X utf8 tests\proverki.py --only 3   (одна)
         --docs ПАПКА — проверить копию программы, --channel chrome — в Chrome
Ответ: 0 — всё прошло, 1 — есть ошибки в программе, 2 — проверки не запустились или не уложились во время.
"""
import argparse, functools, http.server, json, os, re, sys, tempfile, threading, time, urllib.parse

sys.stdout.reconfigure(encoding="utf-8")
LIMIT = 240          # секунд на всё
WAIT = 4000          # мс на одно действие
DOCS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")

try:
    from playwright.sync_api import sync_playwright, expect, Error as PWError
except ImportError:
    print("Нет библиотеки Playwright:  py -3.12 -m pip install -r \"1. Общее\\requirements.txt\"")
    sys.exit(2)
expect.set_options(timeout=WAIT)

GROUPS = [dict(id="g1", name="Продукты", emoji="🥛", ord=1), dict(id="g2", name="Питомцы", emoji="🐱", ord=2)]
STORES = [dict(id="s1", name="Сільпо", emoji="🏬", url="https://example.com", search_url="https://example.com/search?q={q}", ord=1)]


def page_html(docs):
    """Настоящая страница с поддельной базой. Сам test-mock.html не берём: его разметка отстаёт от index.html
    (25.11.2026 из-за этого была ложная тревога про нижнюю полосу на телефоне)."""
    with open(os.path.join(docs, "test-mock.html"), encoding="utf-8") as f:
        fake = re.search(r"<script>\s*//[^\n]*fake Supabase.*?</script>", f.read(), re.S)
    with open(os.path.join(docs, "index.html"), encoding="utf-8") as f:
        html = f.read()
    html, n1 = re.subn(r"<script[^>]*supabase-js[^>]*></script>", "", html)
    html, n2 = re.subn(r'<script src="config\.js"></script>', lambda m: fake.group(0) if fake else "", html)
    if not fake or n1 != 1 or n2 != 1:
        raise RuntimeError("index.html или test-mock.html поменялись: не собрать тестовую страницу")
    return html


def item(id, name, group="g1", **k):
    r = dict(id=id, name=name, note="", group_id=group, store_id=None, emoji="🛒", image="", price=0, need=False, in_cart=False,
             one_off=False, history=[], norm=0, check_every=14, stock=None, checked_at=None, qty=None)
    r.update(k)
    return r


class App:
    """Одна чистая страница программы и действия на ней."""

    def __init__(self, browser, base, html, width=1280, height=800):
        self.where = "открытие"
        self.bad = []
        self.ctx = browser.new_context(viewport=dict(width=width, height=height), service_workers="block",
                                       has_touch=width < 600, is_mobile=width < 600)
        self.ctx.set_default_timeout(WAIT)
        self.ctx.route("**/*", self._net(base, html))
        # буфер обмена — свой, чтобы не стереть то, что скопировано у Юли
        self.ctx.add_init_script("window.__copied=null;window.__noclip=false;"
            "Object.defineProperty(navigator,'clipboard',{value:{writeText:t=>window.__noclip?Promise.reject(new Error('нет')):(window.__copied=t,Promise.resolve())}});")
        p = self.p = self.ctx.new_page()
        p.on("pageerror", lambda e: self.bad.append("сбой программы: " + str(e).split("\n")[0]))
        p.on("console", lambda m: self.bad.append("ошибка в журнале: " + m.text) if m.type == "error" and "ERR_" not in m.text else None)
        p.on("dialog", lambda d: (self.bad.append("системное окно: " + d.message), d.dismiss()))
        p.clock.install()
        p.goto(base + "/test")
        expect(p.locator("#tabBuy"), "Программа не открылась").to_be_visible()
        expect(p.locator(".viewbar").first, "Программа не открылась").to_be_visible()

    def _net(self, base, html):
        def go(route):
            u = route.request.url
            if u == base + "/test":
                return route.fulfill(body=html, content_type="text/html; charset=utf-8")
            if u.startswith(base) or u.startswith("data:"):
                return route.continue_()
            self.bad.append("программа полезла в сеть: " + str(urllib.parse.urlsplit(u).hostname))
            route.abort()
        return go

    # --- действия
    def step(self, text):
        self.where = text

    def pause(self):
        """человек нажимает не чаще раза в секунду (программа глушит слишком быстрые нажатия)"""
        self.p.clock.fast_forward(1000)

    def click(self, sel, **k):
        self.pause()
        (self.p.locator(sel) if isinstance(sel, str) else sel).click(**k)

    def still(self):
        """дождаться конца движения (0,3 с): места и размеры мерить, когда экран встал"""
        self.p.evaluate("async()=>{for(let i=0;i<40&&document.getAnimations().some(x=>x.playState=='running');i++)await new Promise(r=>requestAnimationFrame(r))}")

    def tab(self, name):
        self.click({"buy": "#tabBuy", "cat": "#tabCat", "stock": "#tabStock"}[name])

    def fill(self, sel, text):
        self.p.locator(sel).fill(text)

    def row(self, name):
        return self.p.locator("#main .row", has=self.p.locator(f'.nm:text-is("{name}")'))

    def in_group(self, group, name):
        return self.p.locator("#main section.group", has=self.p.locator(".gtitle", has_text=group)).locator(f'.nm:text-is("{name}")')

    def save(self):
        self.click("#modalRoot button[type=submit]")

    def ask(self, text):
        w = self.p.locator(".ask")
        expect(w, "Нет окна с вопросом «" + text + "»").to_contain_text(text)
        return w

    def answer(self, label):
        self.click(self.p.locator(".ask").get_by_role("button", name=label, exact=True))
        expect(self.p.locator(".ask"), "Окно с вопросом не закрылось").to_have_count(0)

    # --- данные
    def seed(self, items, groups=GROUPS, stores=STORES):
        self.p.evaluate("([g,s,i])=>{__db.k_groups.push(...g);__db.k_stores.push(...s);__db.k_items.push(...i)}", [groups, stores, items])
        self.reload()

    def reload(self):
        """то же, что вернуться в приложение: программа перечитывает базу"""
        self.p.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        self.p.wait_for_timeout(100)

    def db(self, table, name=None):
        rows = self.p.evaluate("t=>__db[t]", table)
        if name is None:
            return rows
        rows = [r for r in rows if r["name"] == name]
        return rows[0] if rows else None

    def eq(self, got, want, msg):
        """сравнить; got-функцию — подождав до секунды (запись в базу идёт следом за экраном)"""
        val = got() if callable(got) else got
        for _ in range(20):
            if val == want or not callable(got):
                break
            self.p.wait_for_timeout(50)
            val = got()
        if val != want:
            show = [str(x).replace("\n", " ⏎ ")[:160] for x in (want, val)]
            raise AssertionError(f"{msg}: должно быть «{show[0]}», а вышло «{show[1]}»")

    def count(self, n):
        expect(self.p.locator("#cntBuy"), "Число на вкладке «Купить» не сходится").to_have_text(str(n))

    def names(self):
        return self.p.locator("#main section .nm").all_inner_texts()

    def see(self, loc, n, msg):
        expect(loc, msg).to_have_count(n)


# ---------------- проверки ----------------
def c1(a):
    p = a.p
    a.step("пустая программа")
    expect(p.locator("#main"), "Нет заголовка пустой программы").not_to_contain_text("Нет связи")
    a.tab("cat")
    expect(p.locator("#main"), "Нет заголовка пустого справочника").to_contain_text("Групп пока нет")
    a.step("группа без названия")
    a.click("[data-act=addGroup]")
    a.fill("#gName", "   ")
    a.save()
    a.see(p.locator("#gName"), 1, "Группа с пустым названием: окно закрылось")
    a.eq(len(a.db("k_groups")), 0, "Группа с пустым названием сохранилась")
    a.step("две группы")
    a.fill("#gName", "Продукты")
    a.save()
    a.click("[data-act=addGroup]")
    a.fill("#gName", "Питомцы")
    a.save()
    a.see(p.locator("#main .gtitle"), 2, "Должно быть две группы")
    a.step("товар в группу «Питомцы» её кнопкой «+ Товар»")
    a.click(p.locator("section.group", has_text="Питомцы").locator("[data-act=addItem]"))
    expect(p.locator("#iGroup option:checked"), "В окне не та группа").to_contain_text("Питомцы")
    a.fill("#iName", "Корм сухой")
    a.save()
    a.see(a.in_group("Питомцы", "Корм сухой"), 1, "«Корм сухой» не появился в «Питомцы»")
    a.step("товар с заметкой в «Продукты»")
    a.click(p.locator("section.group", has_text="Продукты").locator("[data-act=addItem]"))
    a.fill("#iName", "Молоко")
    a.fill("#iNote", "Сонечко")
    a.save()
    a.see(a.in_group("Продукты", "Молоко"), 1, "«Молоко» не появилось в «Продукты»")
    expect(a.row("Молоко"), "Заметки не видно").to_contain_text("Сонечко")
    a.step("товар с тем же названием")
    a.click(p.locator(".toolbar [data-act=addItem]"))
    a.fill("#iName", " молоко ")
    a.save()
    a.ask("уже есть")
    a.answer("Остаться")
    expect(p.locator("#iName"), "Набранное название пропало").to_have_value(" молоко ")
    a.click("#modalRoot [data-close]")
    a.see(p.locator("#main .nm"), 2, "Двойник сохранился")
    a.step("товар без группы: переименовать")
    a.click(p.locator(".toolbar [data-act=addItem]"))
    a.fill("#iName", "Соль")
    p.locator("#iGroup").select_option(label="Без группы")
    a.save()
    a.see(a.in_group("Без группы", "Соль"), 1, "«Соль» не в «Без группы»")
    a.click(a.row("Соль").locator("[data-act=editItem]"))
    a.fill("#iName", "Соль морская")
    a.save()
    a.see(a.in_group("Без группы", "Соль морская"), 1, "Товар без группы после переименования переехал")
    a.step("порядок групп")
    a.click(p.locator("section.group", has_text="Питомцы").locator("[data-act=editGroup]"))
    a.click("#gUp")
    expect(p.locator("#main .gtitle").first, "Группа не поднялась").to_contain_text("Питомцы")
    a.click("#modalRoot [data-close]")
    a.step("всё осталось после возвращения в приложение")
    a.reload()
    a.eq(lambda: sorted(r["name"] for r in a.db("k_groups")), ["Питомцы", "Продукты"], "Группы в базе")
    a.eq(lambda: sorted(r["name"] for r in a.db("k_items")), ["Корм сухой", "Молоко", "Соль морская"], "Товары в базе")
    a.eq(a.db("k_items", "Молоко")["note"], "Сонечко", "Заметка в базе")
    a.see(p.locator("#main .nm"), 3, "После возвращения в приложение товары пропали")
    expect(p.locator("#main .gtitle").first, "Порядок групп не сохранился").to_contain_text("Питомцы")


def c2(a):
    p = a.p
    a.seed([item("i1", "Молоко", note="Сонечко"), item("i2", "Хлеб"), item("i3", "Яйца"), item("i4", "Корм сухой", "g2")])
    a.tab("cat")
    a.step("отметить закончившимися")
    for n in ("Молоко", "Яйца"):
        a.click(a.row(n).locator(".tog"))
    a.count(2)
    a.eq(lambda: a.db("k_items", "Яйца")["need"], True, "«Закончилось» в базе")
    a.tab("buy")
    a.eq(a.names, ["Молоко", "Яйца"], "Список «Купить»")
    expect(a.row("Молоко"), "На «Купить» не видно заметки").to_contain_text("Сонечко")
    a.step("снять отметку")
    a.tab("cat")
    a.click(a.row("Яйца").locator(".tog"))
    a.count(1)
    a.tab("buy")
    a.eq(a.names, ["Молоко"], "Список «Купить» после снятой отметки")
    a.tab("cat")
    for n in ("Яйца", "Хлеб", "Корм сухой"):
        a.click(a.row(n).locator(".tog"))
    a.tab("buy")
    a.count(4)
    a.step("✓ «Купила»: ничего не сдвинулось")
    fin = p.locator("[data-act=finish]")
    expect(fin, "«Убрать купленное» должно быть видно и ждать").to_be_disabled()

    def ys():
        return {n: round(a.row(n).bounding_box()["y"]) for n in ("Молоко", "Хлеб", "Яйца", "Корм сухой")}
    a.still()
    before = ys()
    a.click(a.row("Молоко").locator(".check"))
    expect(a.row("Молоко"), "Купленное не побледнело").to_have_class(re.compile(r"\bdone\b"))
    expect(p.locator(".cartbar"), "Число купленного").to_contain_text("Куплено: 1")
    a.eq(ys(), before, "После ✓ строки сдвинулись")
    a.count(3)
    a.step("двойной щелчок по ✓ и два быстрых ✓ подряд")
    a.pause()
    a.row("Хлеб").locator(".check").dblclick()
    expect(a.row("Хлеб"), "Двойной ✓ снял отметку").to_have_class(re.compile(r"\bdone\b"))
    a.eq(ys(), before, "После двойного ✓ строки сдвинулись")
    a.pause()
    a.row("Яйца").locator(".check").click()
    a.row("Корм сухой").locator(".check").click()
    a.see(p.locator("#main .row.done"), 4, "Два быстрых ✓ подряд: отмечены не оба")
    a.click(a.row("Корм сухой").locator(".check"))
    a.click(a.row("Яйца").locator(".check"))
    a.count(2)
    a.step("купленное уходит вниз группы после смены вкладки")
    a.tab("cat")
    a.tab("buy")
    a.eq(a.names, ["Яйца", "Молоко", "Хлеб", "Корм сухой"], "Порядок после смены вкладки")
    a.step("разовая покупка")
    a.fill("#quickName", "свечи для торта")
    a.click("#quick [type=submit]")
    a.see(a.row("свечи для торта"), 1, "Разовой покупки нет в списке")
    a.click(a.row("свечи для торта").locator(".check"))
    a.step("«Убрать купленное»")
    a.click(fin)
    a.eq(a.names, ["Яйца", "Корм сухой"], "Список после «Убрать купленное»")
    a.eq(lambda: a.db("k_items", "Молоко")["need"], False, "Купленное в базе")
    a.eq(len(a.db("k_items", "Молоко")["history"]), 1, "Покупка в истории")
    a.eq(lambda: a.db("k_items", "свечи для торта"), None, "Разовая покупка осталась в базе")
    a.tab("cat")
    for n in ("Молоко", "Хлеб"):
        a.see(a.row(n), 1, f"«{n}» пропало из справочника")
    a.see(a.row("свечи для торта"), 0, "Разовая покупка попала в справочник")
    a.reload()
    a.count(2)


def c3(a):
    p = a.p
    a.seed([item("i1", "Хлеб", need=True), item("i2", "Яйца", need=True), item("i3", "Молоко")])

    def qn(n):
        return a.row(n).locator(".qn")
    a.step("прибавить")
    expect(qn("Яйца"), "Вначале должно быть 1").to_have_text("1")
    for _ in range(2):
        a.click(a.row("Яйца").locator("[data-d='1']"))
    expect(qn("Яйца"), "Два раза + дают 3").to_have_text("3")
    a.eq(lambda: a.db("k_items", "Яйца")["qty"], 3, "Количество в базе")
    expect(qn("Хлеб"), "Изменилось количество у соседа").to_have_text("1")
    a.count(2)
    a.step("количество в тексте списка")
    a.eq("Яйца × 3" in urllib.parse.unquote(p.locator("#lnkWa").get_attribute("href")), True, "В тексте списка есть «Яйца × 3»")
    a.step("убавить")
    a.click(a.row("Яйца").locator("[data-d='-1']"))
    expect(qn("Яйца"), "− от 3 даёт 2").to_have_text("2")
    a.step("− на единице убирает из списка")
    a.click(a.row("Хлеб").locator("[data-d='-1']"))
    a.eq(a.names, ["Яйца"], "Список после − на единице")
    a.count(1)
    a.eq(lambda: a.db("k_items", "Хлеб")["need"], False, "«Хлеб» в базе")
    a.step("разовый товар после − на единице удаляется из базы")
    p.evaluate("()=>__db.k_items.push(" + json.dumps(item("i4", "свечи", one_off=True, need=True), ensure_ascii=False) + ")")
    a.reload()
    a.click(a.row("свечи").locator("[data-d='-1']"))
    a.eq(a.names, ["Яйца"], "Список после − у разового")
    a.eq(lambda: a.db("k_items", "свечи"), None, "Разовый товар остался в базе")
    a.step("степпер в справочнике")
    a.tab("cat")
    a.see(a.row("Молоко").locator(".qst"), 0, "У ненужного товара не должно быть степпера")
    a.click(a.row("Яйца").locator("[data-d='1']"))
    expect(qn("Яйца"), "+ в справочнике").to_have_text("3")
    a.step("после «Убрать купленное» количество сбрасывается")
    a.tab("buy")
    a.click(a.row("Яйца").locator(".check"))
    a.click("[data-act=finish]")
    a.see(a.row("Яйца"), 0, "Купленное не ушло из списка")
    a.tab("cat")
    a.click(a.row("Яйца").locator(".tog"))
    expect(qn("Яйца"), "Количество не сбросилось").to_have_text("1")


def c4(a):
    p = a.p
    a.step("пустой список")
    expect(p.locator("#btnCopy"), "Пустой список нельзя копировать").to_be_disabled()
    a.seed([item("i1", "Молоко", note="Сонечко", need=True, qty=2, store_id="s1"), item("i2", "Хлеб", need=True, in_cart=True),
            item("i3", "Корм сухой", "g2", need=True), item("i4", "Яйца")])
    want = "Купить:\n\n🥛 Продукты:\n• Молоко × 2 (Сонечко)\n\n🐱 Питомцы:\n• Корм сухой"
    a.step("скопировать")
    a.click("#btnCopy")
    a.eq(lambda: p.evaluate("window.__copied"), want, "Скопированный текст")
    expect(p.locator(".toast"), "Нет сообщения «Список скопирован»").to_contain_text("скопирован")
    expect(p.locator("#shareLbl"), "Сколько осталось").to_have_text("Осталось купить: 2")
    a.step("Telegram и WhatsApp")

    def link(s, k):
        return urllib.parse.parse_qs(urllib.parse.urlsplit(p.locator(s).get_attribute("href")).query)[k][0]
    a.eq(link("#lnkTg", "url"), want, "Текст в Telegram")
    a.eq(link("#lnkWa", "text"), want, "Текст в WhatsApp")
    a.step("по одному магазину")
    a.click("[data-act=sf][data-s=s1]")
    a.click("#btnCopy")
    a.eq(lambda: p.evaluate("window.__copied"), "Купить в Сільпо:\n\n🥛 Продукты:\n• Молоко × 2 (Сонечко)", "Текст по магазину")
    a.click("[data-act=sf][data-s=all]")
    a.step("без групп")
    a.click("[data-act=gb][data-v=none]")
    a.click("#btnCopy")
    a.eq(lambda: p.evaluate("window.__copied"), "Купить:\n\n• Корм сухой\n• Молоко × 2 (Сонечко)", "Текст без групп")
    a.step("буфер недоступен — окно с текстом")
    p.evaluate("window.__noclip=true")
    a.click("#btnCopy")
    expect(p.locator("#copyTa"), "Нет окна «Скопируйте список»").to_have_value("Купить:\n\n• Корм сухой\n• Молоко × 2 (Сонечко)")


def c5(a):
    p = a.p
    a.seed([item("i1", "Молоко", need=True, store_id="s1"), item("i2", "Хлеб"), item("i3", "Корм сухой", "g2"), item("i4", "Наполнитель", "g2")])
    a.tab("cat")
    a.step("двойной щелчок по 🗑 товара не удаляет")
    a.click(a.row("Молоко").locator("[data-act=editItem]"))
    a.pause()
    p.locator("#iDel").dblclick()
    a.ask("Удалить «Молоко»?")
    a.see(a.row("Молоко"), 1, "Двойной щелчок удалил товар")
    a.step("«Остаться» и Esc — товар на месте")
    a.answer("Остаться")
    a.click("#iDel")
    a.ask("Удалить «Молоко»?")
    p.keyboard.press("Escape")
    expect(p.locator(".ask"), "Esc не закрыл вопрос").to_have_count(0)
    a.see(a.row("Молоко"), 1, "Товар удалился без согласия")
    a.eq(a.db("k_items", "Молоко") is not None, True, "Товар в базе")
    a.step("«Удалить»")
    a.click("#iDel")
    a.answer("Удалить")
    a.see(a.row("Молоко"), 0, "Товар не удалился")
    a.count(0)
    a.eq(lambda: a.db("k_items", "Молоко"), None, "Удалённый товар остался в базе")
    a.step("группа с товарами")
    a.click(p.locator("section.group", has_text="Питомцы").locator("[data-act=editGroup]"))
    a.pause()
    p.locator("#gDel").dblclick()
    a.ask("её товары (2)")
    a.answer("Остаться")
    a.see(a.in_group("Питомцы", "Наполнитель"), 1, "Группа удалилась без согласия")
    a.click("#gDel")
    a.answer("Удалить")
    a.see(p.locator("#main .gtitle"), 1, "Группа не удалилась")
    a.step("удалила группу → «Вернуть»: и группа, и товары")
    a.eq(lambda: (len(a.db("k_groups")), len(a.db("k_items"))), (1, 1), "Группа с товарами осталась в базе")
    expect(p.locator(".toast"), "В сообщении нет названия").to_contain_text("Удалено: Питомцы")
    a.click(".toast .tact")
    a.see(a.in_group("Питомцы", "Наполнитель"), 1, "«Вернуть» не вернул товар группы")
    a.see(a.in_group("Питомцы", "Корм сухой"), 1, "«Вернуть» не вернул товар группы")
    a.eq(lambda: sorted((r["name"], r["group_id"]) for r in a.db("k_items")), [("Корм сухой", "g2"), ("Наполнитель", "g2"), ("Хлеб", "g1")], "Товары в базе после «Вернуть»")
    a.eq(lambda: [(g["name"], g["emoji"], g["ord"]) for g in a.db("k_groups") if g["id"] == "g2"], [("Питомцы", "🐱", 2)], "Группа в базе после «Вернуть»")
    a.reload()
    a.see(p.locator("#main .gtitle"), 2, "Возвращённая группа пропала после перечитывания базы")
    a.click(p.locator("section.group", has_text="Питомцы").locator("[data-act=editGroup]"))
    a.click("#gDel")
    a.answer("Удалить")
    a.see(p.locator("#main .gtitle"), 1, "Группа не удалилась второй раз")
    a.step("магазин: товар остаётся, но «Где угодно»")
    a.click(a.row("Хлеб").locator("[data-act=editItem]"))
    p.locator("#iStore").select_option("s1")
    a.save()
    expect(a.row("Хлеб"), "Магазин у товара").to_contain_text("Сільпо")
    a.eq(a.row("Хлеб").locator("a.slink").get_attribute("href"), "https://example.com/search?q=%D0%A5%D0%BB%D0%B5%D0%B1", "Ссылка поиска")
    a.click("[data-act=stores]")
    a.click("[data-store=s1]")
    a.click("#sDel")
    a.ask("Его товары (1) станут «Где угодно»")
    a.answer("Удалить")
    a.eq(lambda: len(a.db("k_stores")), 0, "Магазины в базе")
    a.eq(lambda: a.db("k_items", "Хлеб")["store_id"], None, "Магазин у товара в базе")
    a.click("#modalRoot [data-close]")
    a.step("удалённое не возвращается")
    a.reload()
    a.eq(a.names, ["Хлеб"], "Справочник после возвращения в приложение")


# что из кнопок и полей вылезло за край экрана или обрезано рамкой списка
FITS = """root=>{const W=document.documentElement.clientWidth,out=[];
 if(document.documentElement.scrollWidth>W+1)out.push('страница шире экрана: '+document.documentElement.scrollWidth+' из '+W);
 for(const e of document.querySelectorAll(root)){const r=e.getBoundingClientRect(),s=getComputedStyle(e);
  if(!r.width||!r.height||s.visibility==='hidden'||e.closest('.chips'))continue;
  const t=(e.getAttribute('aria-label')||e.textContent||e.id).trim().slice(0,25);
  if(r.left<-1||r.right>W+1){out.push('за краем: '+t);continue}
  for(let q=e.parentElement;q&&q!==document.body;q=q.parentElement)if(getComputedStyle(q).overflowX!=='visible'){
   const b=q.getBoundingClientRect();if(r.left<b.left-1||r.right>b.right+1){out.push('обрезано: '+t);break}}}
 return out.slice(0,5)}"""
CTRL = "#top button,#main button,#main input,#main select,#main a,#share button,#share a"


def c6(a):
    p = a.p
    long = "Очень длинное название товара, которое точно не поместится в одну строку на телефоне"
    a.seed([item("i%d" % n, "Товар %02d" % n, need=True) for n in range(12)]
           + [item("x1", long, "g2", need=True, qty=12, note="заметка", store_id="s1"), item("x2", "Корм", "g2", need=True, norm=3, stock=1)])

    def fits(what, root=CTRL):
        a.still()
        a.eq(p.evaluate(FITS, root), [], what)
    for t, name in (("buy", "Купить"), ("cat", "Справочник"), ("stock", "Заначка")):
        a.step(f"«{name}» на 375 точках")
        a.tab(t)
        fits(f"«{name}», списком")
        if t != "stock":
            a.click("#main .vsw2 [data-view=tiles]")
            fits(f"«{name}», плитками")
            a.click("#main .vsw2 [data-view=list]")
    a.step("место для списка (эскиз 29.11.2026): шапка и нижняя полоса в одну строку")
    a.tab("buy")
    p.evaluate("scrollTo(0,0)")
    box = lambda s: p.locator(s).first.bounding_box()
    a.eq(box("#main .row")["y"] < 330, True, "Список начинается ниже 330-й точки (с напоминанием)")
    a.eq(box("header")["height"] < 70, True, "Шапка выше 70 точек")
    a.eq(box("#share")["height"] < 70, True, "Нижняя полоса выше 70 точек")
    a.eq(box(".row .txt")["width"] >= 120, True, "Названию меньше 120 точек")
    a.see(p.locator(".cartbar"), 0, "Полоса «Куплено» над списком на телефоне")
    expect(p.locator("#btnFinish"), "«Убрать купленное» внизу, когда ничего не куплено").to_be_disabled()
    a.step("заголовки групп в «Справочнике» — в одну строку")
    a.tab("cat")
    a.still()
    a.eq(p.evaluate("()=>[...document.querySelectorAll('.gtitle')].filter(x=>x.offsetHeight>32).map(x=>x.textContent)"), [], "Заголовок в две строки")
    a.step("у каждой вкладки своё место в списке; нажала на открытую — к началу")
    where = lambda: round(p.evaluate("scrollY"))
    p.evaluate("scrollTo(0,250)")
    a.tab("buy")
    a.eq(where(), 0, "«Купить» открылась не с начала")
    p.evaluate("scrollTo(0,120)")
    a.tab("cat")
    a.eq(where(), 250, "«Справочник» забыл место")
    a.tab("buy")
    a.eq(where(), 120, "«Купить» забыла место")
    a.tab("buy")
    a.eq(where(), 0, "Нажатие на открытую вкладку не вернуло к началу")
    a.step("новая группа видна сразу")
    a.tab("cat")
    a.click("#main [data-act=addGroup]")
    a.fill("#gName", "Молочное и яйца")
    a.save()
    new = p.locator("#main .gtitle", has_text="Молочное и яйца")
    expect(new, "Новой группы не видно на экране").to_be_in_viewport()
    a.eq(p.evaluate("()=>[...document.querySelectorAll('.gtitle')].at(-1).offsetHeight<=32"), True, "Длинное название в две строки")
    a.pause()
    a.tab("buy")
    a.step("нижняя полоса не закрывает последний товар")
    p.evaluate("scrollTo(0,document.body.scrollHeight)")
    last, bar = p.locator("#main .row").last.bounding_box(), p.locator("#share").bounding_box()
    a.eq(last["y"] + last["height"] <= bar["y"] + 1, True, "Последний товар выше нижней полосы")
    a.step("окна на телефоне")
    a.click(a.row("Корм").locator("[data-act=editItem]"))
    fits("Окно товара", "#modalRoot button,#modalRoot input,#modalRoot select")
    expect(p.locator("#iSave"), "«Сохранить» не видно").to_be_in_viewport()
    a.click("#modalRoot .mact [data-close]")
    for act, sel in (("Справка", "[data-act=help]"), ("Настройки", "[data-act=settings]")):
        a.click(sel)
        expect(p.locator("#modalRoot h2"), "Окно не открылось").to_have_text(act)
        fits(f"Окно «{act}»", "#modalRoot button,#modalRoot input,#modalRoot summary")
        a.click("#modalRoot .mact [data-close]")
    a.step("под открытым окном список пальцем не уезжает, без окна — едет")
    cdp = a.ctx.new_cdp_session(p)

    def swipe():
        """провести пальцем вверх по середине экрана; на сколько уехала страница"""
        y0 = p.evaluate("scrollY")
        cdp.send("Input.dispatchTouchEvent", dict(type="touchStart", touchPoints=[dict(x=187, y=400)]))
        for k in range(1, 15):
            cdp.send("Input.dispatchTouchEvent", dict(type="touchMove", touchPoints=[dict(x=187, y=400 - k * 10)]))
            p.wait_for_timeout(16)
        cdp.send("Input.dispatchTouchEvent", dict(type="touchEnd", touchPoints=[]))
        p.wait_for_timeout(300)
        return round(p.evaluate("scrollY") - y0)
    p.evaluate("scrollTo(0,0)")
    a.click("[data-act=settings]")
    a.still()
    a.eq(swipe(), 0, "Под окном уехал список")
    a.click("#modalRoot .mact [data-close]")
    a.still()
    a.eq(swipe() > 50, True, "Список пальцем не листается")
    a.step("пальцем: + и ✓")
    a.pause()
    a.row("Товар 03").locator("[data-d='1']").tap()
    expect(a.row("Товар 03").locator(".qn"), "+ пальцем").to_have_text("2")
    a.pause()
    a.row("Товар 03").locator(".check").tap()
    expect(a.row("Товар 03"), "✓ пальцем").to_have_class(re.compile(r"\bdone\b"))
    a.count(13)


def c7(a):
    p = a.p
    a.seed([item("i1", "Рис", norm=5), item("i2", "Гречка", norm=3, stock=3), item("i3", "Мука", norm=4, stock=1, need=True, qty=3),
            item("i4", "Сахар", norm=2), item("i5", "Хлеб")])

    def stock(n, v):
        box = a.row(n).locator(".stock-in")
        box.fill(str(v))
        box.press("Tab")
    a.tab("stock")
    a.step("в Заначке только товары с нормой")
    a.eq(lambda: p.locator("#main .srow2 .nm").all_inner_texts(), ["Гречка", "Мука", "Рис", "Сахар"], "Товары в Заначке")
    a.step("есть 2 из 5 → в список 3")
    stock("Рис", 2)
    a.eq(lambda: {k: a.db("k_items", "Рис")[k] for k in ("stock", "need", "qty")}, dict(stock=2, need=True, qty=3), "«Рис» в базе")
    expect(a.row("Рис"), "Нет «докупить 3»").to_contain_text("докупить 3")
    a.step("есть сколько нужно → из списка")
    stock("Мука", 4)
    a.eq(lambda: {k: a.db("k_items", "Мука")[k] for k in ("stock", "need", "qty")}, dict(stock=4, need=False, qty=None), "«Мука» в базе")
    a.step("− у полного запаса: 2 из 3 → в список 1")
    a.click(a.row("Гречка").locator("[data-d='-1']"))
    a.eq(lambda: {k: a.db("k_items", "Гречка")[k] for k in ("stock", "need", "qty")}, dict(stock=2, need=True, qty=1), "«Гречка» в базе")
    a.eq(a.db("k_items", "Гречка")["checked_at"] is not None, True, "Время пересчёта записано")
    a.step("купила 3 «Риса»: запас 5, из списка")
    a.tab("buy")
    a.count(2)
    expect(a.row("Рис").locator(".qn"), "Сколько купить «Риса»").to_have_text("3")
    a.click(a.row("Рис").locator(".check"))
    a.step("купила 1 «Гречки» из одной: запас 3")
    a.click(a.row("Гречка").locator(".check"))
    a.click("[data-act=finish]")
    a.eq(lambda: (a.db("k_items", "Рис")["stock"], a.db("k_items", "Рис")["need"]), (5, False), "«Рис» после покупки: запас и список")
    a.eq(lambda: (a.db("k_items", "Гречка")["stock"], a.db("k_items", "Гречка")["need"]), (3, False), "«Гречка» после покупки")
    a.step("купила меньше, чем надо: остаток в списке")
    a.tab("stock")
    stock("Рис", 1)
    a.tab("buy")
    a.click(a.row("Рис").locator("[data-d='-1']"))
    a.click(a.row("Рис").locator("[data-d='-1']"))
    expect(a.row("Рис").locator(".qn"), "Сколько купить «Риса» после −−").to_have_text("2")
    a.click(a.row("Рис").locator(".check"))
    a.click("[data-act=finish]")
    a.eq(lambda: {k: a.db("k_items", "Рис")[k] for k in ("stock", "need", "qty")}, dict(stock=3, need=True, qty=2), "«Рис» купила 2 из 4")
    a.see(a.row("Рис"), 1, "Остаток «Риса» пропал из списка")
    a.step("не считали — после покупки так и «не считали»")
    a.tab("cat")
    a.click(a.row("Сахар").locator(".tog"))
    a.tab("buy")
    a.click(a.row("Сахар").locator(".check"))
    a.click("[data-act=finish]")
    a.eq(lambda: (a.db("k_items", "Сахар")["stock"], a.db("k_items", "Сахар")["need"]), (None, False), "«Сахар» без пересчёта")
    a.step("добавить товар в Заначку снизу")
    a.tab("stock")
    p.locator("#saItem").select_option(label="Хлеб")
    a.fill("#saNorm", "2")
    a.click("#stockAdd [type=submit]")
    a.eq(lambda: a.db("k_items", "Хлеб")["norm"], 2, "Норма «Хлеба» в базе")
    a.see(a.row("Хлеб"), 1, "«Хлеба» нет в Заначке")


def c8(a):
    p = a.p
    a.seed([item("i1", "Молоко"), item("i2", "Рис", norm=4, stock=1, need=True, in_cart=True, qty=3),
            item("i3", "Хлеб", need=True), item("i4", "Мука", "g2", norm=3, stock=2), item("i5", "Корм сухой", "g2", need=True, in_cart=True),
            item("i6", "свечи", one_off=True, need=True), item("i7", "Соль", "g2", norm=5, stock=2, need=True, qty=3)])

    def arow(n):
        return p.locator("#main .arow", has=p.locator(f'.nm:text-is("{n}")'))

    def ans(n, yes):
        a.click(arow(n).locator(f"[data-v='{1 if yes else 0}']"))

    def it(n, *k):
        return lambda: tuple(a.db("k_items", n)[x] for x in k)
    a.step("«Пройтись по дому» → все товары")
    a.click("[data-act=auditStart]")
    a.click("#modalRoot [data-all]")
    a.eq(p.locator("#main .arow .nm").all_inner_texts(), ["Молоко", "Рис", "Хлеб", "Корм сухой", "Мука", "Соль"], "Товары проверки (без разовых, по группам)")
    save = p.locator("[data-act=auditSave]")
    a.step("клавиши 1 и 2, повтор снимает ответ")
    a.pause()
    p.keyboard.press("2")
    expect(arow("Молоко"), "Клавиша 2 — «Нет»").to_have_class(re.compile(r"\ba-no\b"))
    ans("Молоко", False)
    expect(arow("Молоко"), "Повторное «Нет» не сняло ответ").not_to_have_class(re.compile(r"\ba-no\b"))
    ans("Молоко", False)
    a.step("вкладка не бросает проверку")
    a.tab("cat")
    a.see(p.locator("#main .arow"), 0, "Вкладка не открылась во время проверки")
    a.click(p.locator(".toolbar [data-act=auditStart]"))
    expect(arow("Молоко"), "Проверка не продолжилась с ответами").to_have_class(re.compile(r"\ba-no\b"))
    ans("Рис", True)
    ans("Хлеб", True)
    expect(save, "«Сохранить» до всех ответов").to_be_disabled()
    ans("Корм сухой", False)
    ans("Мука", False)
    ans("Соль", True)
    expect(p.locator(".abar"), "Итог проверки").to_contain_text("Не хватает: 3")
    a.step("сохранить")
    a.click(save)
    expect(p.locator(".toast"), "Сообщение после проверки").to_have_text("Не хватает: 3, добавлено в список: 2, убрано из списка: 3Вернуть")
    a.eq(it("Молоко", "need", "qty"), (True, None), "«Нет» у ненужного → в список")
    a.eq(it("Рис", "need", "in_cart", "stock"), (False, False, 4), "«Есть» у купленного → запас 1+3")
    a.eq(it("Хлеб", "need"), (False,), "«Есть» у нужного → из списка")
    a.eq(it("Корм сухой", "need", "in_cart"), (True, False), "«Нет» снимает ✓ «Купила»")
    a.eq(it("Мука", "need", "stock", "qty"), (True, 0, 3), "«Нет» в Заначке → запас 0, вся норма")
    a.eq(it("Соль", "need", "stock", "qty"), (False, 5, None), "«Есть» в Заначке → запас полный, «докупить» снят")
    a.eq(a.names, ["Молоко", "свечи", "Мука", "Корм сухой"], "Список «Купить» после проверки")
    a.step("«Прервать» с ответами — вопрос, «Не сохранять»")
    a.click("[data-act=auditStart]")
    a.click(p.locator("#modalRoot [data-pick]", has_text="Питомцы"))
    a.click("#aGo")
    a.eq(p.locator("#main .arow .nm").all_inner_texts(), ["Корм сухой", "Мука", "Соль"], "Проверка одной категории")
    ans("Корм сухой", True)
    a.click("[data-act=auditStop]")
    w = a.ask("Сохранить отмеченное?")
    a.answer(w.get_by_role("button").filter(has_text="Не").first.inner_text())
    a.eq(it("Корм сухой", "need"), (True,), "Прерванная без сохранения проверка записала ответ")
    a.step("«Вернуть» после проверки: список и запасы как до неё")
    was = lambda: {r["name"]: [r[k] for k in ("need", "in_cart", "qty", "stock", "checked_at", "history")] for r in a.db("k_items")}
    before = was()
    a.click("[data-act=auditStart]")
    a.click(p.locator("#modalRoot [data-pick]", has_text="Питомцы"))
    a.click("#aGo")
    ans("Корм сухой", True)
    ans("Мука", True)
    ans("Соль", False)
    a.click(save)
    a.eq(it("Соль", "need", "stock"), (True, 0), "Проверка не записалась")
    a.click(p.locator(".toast .tact"))
    a.eq(was, before, "После «Вернуть» не как до проверки")


def c9(a):
    p = a.p
    full = os.path.join(a.docs, "test-data.json")
    small = os.path.join(a.tmp, "малый.json")
    with open(small, "w", encoding="utf-8") as f:
        json.dump({"groups": {"x": {"name": " хлеб ", "emoji": "🍞", "order": 1}, "y": {"name": "Питомцы", "order": 2}}, "stores": {},
                   "items": {"a": {"name": "Новое", "groupId": "x", "qty": "2"}, "d": {"name": "Новый корм", "groupId": "y"},
                             "b": {"name": "Чужая группа", "groupId": "нет такой", "qty": "1 кг", "note": "н"},
                             "c": {"name": " яблоки "}}}, f, ensure_ascii=False)

    def load(path, how=None):
        a.click("[data-act=settings]")
        with p.expect_file_chooser() as fc:
            a.click("#imp")
            if how:
                a.click(p.locator("#modalRoot").get_by_role("button", name=how))
        fc.value.set_files(path)

    def counts():
        return tuple(len(a.db(t)) for t in ("k_groups", "k_stores", "k_items"))
    a.step("пустая Корзинка — файл без вопроса")
    load(full)
    a.eq(counts, (11, 5, 72), "Группы, магазины, товары после загрузки")
    expect(p.locator(".toast"), "Сообщение о загрузке").to_have_text("Загружено: 72 товаров")
    a.eq(a.db("k_items", "Яблоки").get("qty"), None, "«1 кг» из старого файла попало в количество")
    a.eq(all(r["group_id"] in {g["id"] for g in a.db("k_groups")} for r in a.db("k_items") if r["group_id"]), True, "Товары смотрят на свои группы")
    a.tab("cat")
    a.see(p.locator("#main .nm"), 72, "На экране не все товары")
    a.step("тот же файл ещё раз, «Оставить и добавить» — без дублей")
    load(full, "Оставить и добавить новые")
    expect(p.locator(".toast"), "Сообщение о дублях").to_have_text("Загружено: 0 товаров, уже были: 72")
    a.eq(counts, (11, 5, 72), "После повторной загрузки — дубли")
    a.step("на другом устройстве удалили группу «Питомцы» — эта страница ещё помнит её")
    p.evaluate("""()=>{const g=__db.k_groups.find(x=>x.name==='Питомцы').id;
      __db.k_items=__db.k_items.filter(x=>x.group_id!==g);__db.k_groups=__db.k_groups.filter(x=>x.id!==g)}""")
    a.step("добавить малый файл: группа по названию, чужая группа, число")
    load(small, "Оставить и добавить новые")
    a.eq(counts, (11, 5, 71), "После малого файла")
    pets = next(g["id"] for g in a.db("k_groups") if g["name"] == "Питомцы")
    a.eq(a.db("k_items", "Новый корм")["group_id"], pets, "«Новый корм» в заново созданной группе «Питомцы»")
    bread = next(g["id"] for g in a.db("k_groups") if g["name"] == "Хлеб")
    a.eq((a.db("k_items", "Новое")["group_id"], a.db("k_items", "Новое").get("qty")), (bread, 2), "«Новое»: в группе «Хлеб», количество 2")
    a.eq(a.db("k_items", "Чужая группа")["group_id"], None, "Группа, которой нет, у товара")
    a.step("«Удалить всё и загрузить файл»")
    load(small, "Удалить всё и загрузить файл")
    a.eq(counts, (2, 0, 4), "После замены")
    a.see(p.locator("#main .nm"), 4, "На экране после замены")


def c10(a):
    p = a.p
    a.seed([item("i1", "Молоко"), item("i2", "Хлеб", need=True)])
    a.step("ответы базы приходят не по порядку — записи всё равно по порядку")
    p.evaluate("window.__lag=(t,op)=>op==='update'&&!window.__l1?(window.__l1=1,300):0")
    plus = a.row("Хлеб").locator("[data-d='1']")
    a.pause()
    plus.click()
    plus.click()
    p.clock.run_for(1000)
    a.eq(lambda: a.db("k_items", "Хлеб")["qty"], 3, "Количество в базе после двух быстрых +")
    a.eq([x[2].get("qty") for x in p.evaluate("__log")], [2, 3], "Порядок записей")
    p.evaluate("window.__lag=null")
    a.tab("cat")
    a.step("вернулась в приложение без связи — список на месте, «Нет связи», связь вернулась — пометки нет")
    p.evaluate("window.__offline=true")
    a.reload()
    expect(p.locator("#net-chip"), "Нет пометки «Нет связи»").to_have_text("Нет связи")
    a.eq(a.names, ["Молоко", "Хлеб"], "Без связи при возвращении пропал список")
    a.click("#net-chip")
    a.see(p.locator(".toast", has_text="Можно записывать"), 1, "Нажала на «Нет связи» — нет ответа")
    p.evaluate("()=>document.querySelector('.toast').remove()")  # иначе заслонит сообщение в следующем шаге
    p.evaluate("window.__offline=false")
    a.reload()
    a.see(p.locator("#net-chip"), 0, "Пометка «Нет связи» не ушла")
    a.step("вернулась в приложение, а база ответила ошибкой — список на месте, причина сказана")
    p.evaluate("()=>{window.__was=__db.k_items;delete __db.k_items}")
    a.reload()
    expect(p.locator(".toast"), "Об ошибке базы промолчали").to_contain_text("Не удалось обновить")
    a.eq(a.names, ["Молоко", "Хлеб"], "Из-за ошибки базы пропал список")
    p.evaluate("()=>{__db.k_items=__was}")
    a.bad.clear()  # отказ базы — нарочно
    a.step("первая загрузка без связи — «Нет связи» и «Повторить», не совет про SQL")
    q = a.p.context.browser.new_context(service_workers="block").new_page()  # другое устройство: снимка нет, база пустая и без связи с самого начала
    q.add_init_script("window.__offline=true")
    q.route("**/test", lambda r: r.fulfill(body=page_html(App.docs), content_type="text/html; charset=utf-8"))
    q.goto(p.url)
    expect(q.locator("#main"), "Первая загрузка без связи").to_contain_text("Нет связи")
    expect(q.locator("#main"), "Без связи — совет запускать SQL").not_to_contain_text("001_korzinka.sql")
    q.evaluate("window.__offline=false")
    q.locator("#retry").click()
    expect(q.locator("#main"), "«Повторить» не загрузил").not_to_contain_text("Нет связи")
    q.context.close()


def c11(a):
    p = a.p
    a.seed([item("i1", "Молоко", note="Сонечко"), item("i2", "Зубная паста", "g2"), item("i3", "Хлеб", need=True),
            item("i4", "свечи", one_off=True, need=True, in_cart=True), item("i5", "Рис", norm=4, stock=1, need=True, in_cart=True, qty=3)])

    def it(n, *k):
        def get():
            r = a.db("k_items", n)  # один раз: между двумя чтениями товар может исчезнуть
            return None if r is None else tuple(r[x] for x in k)
        return get
    a.step("поиск в «Справочнике»: раскладка, лишние пробелы, заметка, слова в любом порядке")
    a.tab("cat")
    for q, want in (("vjkjrj", ["Молоко"]), ("  зубная   паста ", ["Зубная паста"]), ("сонечко", ["Молоко"]), ("паста зубная", ["Зубная паста"])):
        a.fill("#q", q)
        a.eq(a.names, want, f"Поиск «{q}»")
    a.fill("#q", "")
    a.step("− на единице → «Вернуть»")
    a.tab("buy")
    a.click(a.row("Хлеб").locator("[data-d='-1']"))
    expect(p.locator(".toast"), "Нет сообщения с «Вернуть»").to_contain_text("Вернуть")
    a.step("сообщение не ловит нажатия и не заходит на полосу «Отправить список»")
    a.eq(lambda: p.evaluate("()=>{const r=document.querySelector('.toast').getBoundingClientRect();"
                            "return !!document.elementFromPoint(r.left+8,r.top+r.height/2).closest('.toast')}"), False,
         "Сообщение закрывает нажатия под собой")
    a.eq(lambda: p.evaluate("()=>document.querySelector('.toast').getBoundingClientRect().bottom<=document.querySelector('#share').getBoundingClientRect().top"),
         True, "Сообщение заходит на полосу «Отправить список»")
    a.click(".toast .tact")
    a.eq(it("Хлеб", "need"), (True,), "«Вернуть» после − не вернул товар в список")
    a.step("«Убрать купленное» (на телефоне — в нижней полосе) → «Вернуть»")
    a.click("#btnFinish")
    a.eq(it("свечи", "need"), None, "Разовый купленный остался в базе")
    a.eq(it("Рис", "stock"), (4,), "Запас после покупки")
    a.click(".toast .tact")
    a.eq(it("свечи", "need", "in_cart"), (True, True), "«Вернуть» не вернул разовый товар")
    a.eq(it("Рис", "need", "in_cart", "stock", "qty"), (True, True, 1, 3), "«Вернуть» не вернул запас и список")
    a.step("удалила товар → «Вернуть»")
    a.tab("cat")
    a.click(a.row("Молоко").locator("[data-act=editItem]"))
    a.click("#iDel")
    a.answer("Удалить")
    a.eq(it("Молоко", "note"), None, "Удалённый товар остался в базе")
    a.click(".toast .tact")
    a.eq(it("Молоко", "note", "group_id"), ("Сонечко", "g1"), "«Вернуть» не вернул удалённый товар")
    a.see(a.row("Молоко"), 1, "Возвращённого товара нет на экране")
    a.step("сообщение не ложится на кнопки открытого окна, окно закрыли — возвращается вниз")
    over = ("()=>{const t=document.querySelector('.toast').getBoundingClientRect();return [...document.querySelectorAll('#modalRoot .mact button')].filter(b=>{"
            "const q=b.getBoundingClientRect();return q.right>t.left&&q.left<t.right&&q.bottom>t.top&&q.top<t.bottom}).map(b=>b.textContent.trim())}")
    low = "()=>Math.round(innerHeight-document.querySelector('.toast').getBoundingClientRect().bottom)"
    a.click(a.row("Молоко").locator("[data-act=editItem]"))
    a.click("#iDel")
    a.answer("Удалить")
    a.still()
    was = p.evaluate(low)
    a.click(a.row("Зубная паста").locator("[data-act=editItem]"))
    a.still()
    a.eq(p.evaluate(over), [], "Сообщение закрыло кнопки окна товара")
    a.click("#modalRoot .mact [data-close]")
    a.still()
    a.eq(p.evaluate(low), was, "Сообщение не вернулось на место")
    a.click("[data-act=help]")
    a.still()
    a.eq(p.evaluate(over), [], "Сообщение закрыло кнопки справки")
    a.click("#modalRoot .mact [data-close]")
    a.step("двойное нажатие открывает окно и ничего в нём не нажимает")
    for sel in ("[data-act=addGroup]", "[data-act=stores]", "[data-act=settings]", "[data-act=help]"):
        a.pause()
        p.locator(sel).first.dblclick()
        a.still()
        a.see(p.locator("#modalRoot .modal"), 1, f"Двойное нажатие закрыло окно ({sel})")
        a.click("#modalRoot .mact [data-close]")
        a.see(p.locator("#modalRoot .modal"), 0, "Окно не закрылось")


def ny_day(a, iso):
    """поставить дату и перечитать базу, чтобы шапка перерисовалась"""
    a.p.clock.set_system_time(iso)
    a.reload()


def c12(a):
    p = a.p
    a.step("🎄 в шапке видна только с 1 декабря по 15 января")
    a.seed([item("i1", "Яйца"), item("i2", "Консервы (горошек, кукуруза)", norm=3, stock=1, checked_at="2027-12-01T10:00:00Z"),
            item("i3", "Рис")])
    b = p.locator("#tabNy")
    for day, n in (("2027-11-30T12:00:00", False), ("2027-12-01T12:00:00", True), ("2028-01-15T12:00:00", True),
                   ("2028-01-16T12:00:00", False), ("2027-12-20T12:00:00", True)):
        ny_day(a, day)
        (expect(b, f"{day[:10]}: кнопки 🎄 нет").to_be_visible() if n else expect(b, f"{day[:10]}: кнопка 🎄 лишняя").to_be_hidden())
    a.click("#tabNy")
    expect(p.locator(".nyhero h1"), "Не тот год").to_contain_text("2028")

    def put(key, text):
        p.locator(f'[data-nyadd="{key}"] input').fill(text)
        p.keyboard.press("Enter")

    def ny(kind, name):
        return next((r for r in a.db("k_ny") if r["kind"] == kind and r["name"] == name), None)

    a.step("подарок: идея → куплено → упаковано")
    put("who", "Мама")
    a.eq(lambda: bool(ny("person", "Мама")), True, "Человек не записался")
    expect(p.locator(f'[data-nyadd="g{ny("person", "Мама")["id"]}"] input'), "После нового человека курсор не в его «Подарок»").to_be_focused()
    put("g" + ny("person", "Мама")["id"], "Плед")
    a.click(".nyst")
    a.click(".nyst")
    a.eq(lambda: ny("person", "Мама")["list"], [dict(n="Плед", s=2)], "Подарок записался не так")

    a.step("меню: продукты через запятую, повтор — один раз")
    a.click('[data-ny="sec"][data-s="m"]')
    put("dsalad", "Оливье")
    a.eq(lambda: bool(ny("dish", "Оливье")), True, "Блюдо не записалось")
    put("i" + ny("dish", "Оливье")["id"], "Яйца, Консервы (горошек, кукуруза), Рис, яйца")
    put("dsnack", "Крабовый")
    a.eq(lambda: bool(ny("dish", "Крабовый")), True, "Второе блюдо не записалось")
    put("i" + ny("dish", "Крабовый")["id"], "яйца, Крабовые палочки")
    a.eq(lambda: ny("dish", "Оливье")["list"], ["Яйца", "Консервы (горошек, кукуруза)", "Рис"], "Продукты разобраны не так")

    a.step("запятая между цифрами — часть названия; «Вернуть» не стирает вписанное после удаления")
    did = ny("dish", "Крабовый")["id"]
    put("i" + did, "молоко 2,5%,сок")
    a.eq(lambda: ny("dish", "Крабовый")["list"], ["яйца", "Крабовые палочки", "молоко 2,5%", "сок"], "«2,5%» разорвано")
    a.click('[aria-label="Убрать: сок"]')
    a.click('[aria-label="Убрать: молоко 2,5%"]')
    a.eq(lambda: [a.db("k_items", n) for n in ("сок", "молоко 2,5%")], [None, None], "Убранное из меню осталось в «Справочнике»")
    put("i" + did, "соль")
    a.click('[aria-label="Убрать: яйца"]')
    a.eq(lambda: bool(a.db("k_items", "Яйца")), True, "Её товар пропал из «Справочника»")
    a.click(p.locator(".toast .tact"))
    put("i" + did, "молоко 2,5%")
    a.click('[aria-label="Убрать: соль"]')
    a.click('[aria-label="Убрать: молоко 2,5%"]')
    put("i" + did, "соль")
    a.click(p.locator(".toast .tact"))
    a.eq(lambda: bool(a.db("k_items", "молоко 2,5%")), True, "«Вернуть» не вернуло название в «Справочник»")
    a.eq(lambda: ny("dish", "Крабовый")["list"], ["яйца", "Крабовые палочки", "молоко 2,5%", "соль"], "После «Вернуть» список не тот")
    a.click('[aria-label="Убрать: молоко 2,5%"]')
    a.click('[aria-label="Убрать: соль"]')

    a.step("недописанное переживает уход на другую вкладку")
    p.locator(f'[data-nyadd="i{did}"] input').fill("недописан")
    a.tab("buy")
    p.locator("#quickName").fill("свеч")
    a.click("#tabNy")
    expect(p.locator(f'[data-nyadd="i{did}"] input'), "Недописанный продукт пропал").to_have_value("недописан")
    p.locator(f'[data-nyadd="i{did}"] input').fill("")
    a.tab("buy")
    expect(p.locator("#quickName"), "Недописанное «разово» пропало").to_have_value("свеч")
    p.locator("#quickName").fill("")
    a.click("#tabNy")
    expect(p.locator(f'[data-nyadd="i{did}"] input'), "Стёртое вернулось").to_have_value("")

    a.step("продукты: без повторов, «дома» не уходит в «Купить»")
    a.click('[data-ny="sec"][data-s="p"]')
    expect(p.locator(".nyprod"), "Продуктов не столько").to_have_count(4)
    a.click(p.locator(".nyprod", has_text="Рис"))
    a.click('[data-ny="send"]')
    a.eq(lambda: [r["need"] for r in a.db("k_items") if r["id"] in ("i1", "i2", "i3")], [True, True, False], "В «Купить» ушло не то")
    a.eq(lambda: a.db("k_items", "Консервы (горошек, кукуруза)")["qty"], 2, "Товар Заначки: не хватает двух до нормы")
    a.eq(lambda: (a.db("k_items", "Крабовые палочки") or {}).get("one_off"), False, "Нового товара нет в «Справочнике»")
    a.eq(p.evaluate("[...document.querySelectorAll('.nyprod .nyt')].map(x=>x.firstChild.data)"), ["Консервы (горошек, кукуруза)", "Крабовые палочки", "Рис", "Яйца"], "Продукты не по алфавиту")
    a.eq(p.evaluate("[...document.querySelectorAll('#nyItems option')].some(x=>x.value==='Крабовые палочки')"), True, "Название не подсказывается")
    a.eq(lambda: len(a.db("k_items")), 4, "В базе лишние товары")
    expect(p.locator('[data-ny="send"]'), "Отправить можно второй раз").to_be_disabled()

    a.step("повторно отправленное, что уже в списке, — не «добавлено»; «Вернуть» отменяет отправку целиком")
    a.click(p.locator(".nyprod", has_text="Яйца"))
    a.click('[data-ny="send"]')
    expect(p.locator(".toast"), "Ничего не добавилось, а сообщение говорит другое").to_contain_text("Уже в списке")
    p.evaluate("()=>{for(const n of ['Яйца','Консервы (горошек, кукуруза)','Крабовые палочки'])[...document.querySelectorAll('.nyprod')].find(b=>b.querySelector('.nyt').firstChild.data===n).click()}")
    a.tab("cat")
    for n in ("Яйца", "Консервы (горошек, кукуруза)"):
        a.click(a.row(n).locator(".tog"))
    a.tab("buy")
    a.click(a.row("Крабовые палочки").locator("[data-d='-1']"))
    a.count(0)
    a.click("#tabNy")
    expect(p.locator(".nyprod", has_text="Рис"), "Подпись «дома»").to_contain_text("дома")
    a.click('[data-ny="send"]')
    expect(p.locator(".toast"), "Неверное число добавленного").to_contain_text("добавлено: 3")
    a.click(p.locator(".toast .tact"))
    a.eq(lambda: [(r["name"], r["need"]) for r in a.db("k_items")], [("Яйца", False), ("Консервы (горошек, кукуруза)", False), ("Рис", False), ("Крабовые палочки", False)],
         "После «Вернуть» список не прежний")
    expect(p.locator('[data-ny="send"]'), "После «Вернуть» не отправить снова").to_have_text("В «Купить»: 3")

    a.step("через год: люди и меню переносятся, подарки пустые, старый год цел")
    ny_day(a, "2028-12-05T12:00:00")
    a.click('[data-ny="copy"]')
    new = lambda: sorted((r["kind"], r["name"], len(r["list"])) for r in a.db("k_ny") if r["year"] == 2029)
    a.eq(new, [("dish", "Крабовый", 2), ("dish", "Оливье", 3), ("person", "Мама", 0)], "Перенеслось не то")
    a.eq(lambda: next(r for r in a.db("k_ny") if r["year"] == 2028 and r["name"] == "Мама")["list"], [dict(n="Плед", s=2)], "Прошлый год испортился")
    a.click('[aria-label="Прошлый год"]')
    expect(p.locator(".nyhero h1"), "Прошлый год не открылся").to_contain_text("2028")

    a.step("уход со странички убирает новогодние цвета")
    a.tab("buy")
    a.eq(lambda: p.evaluate("[document.body.classList.contains('ny-on'),document.querySelectorAll('.nysnow').length]"), [False, 0], "Оформление осталось")


def c13(a):
    p = a.p
    a.step("телефон 375: ничего не вылезает, шапка в одну строку")
    a.seed([item("i1", "Яйца")])
    p.evaluate("""()=>{__db.k_ny.push(
      {id:'p1',year:2028,kind:'person',name:'Бабушка с очень длинным именем Александра',emoji:'👵',section:'',ord:1,list:[{n:'Оченьдлинноеназваниеподаркабезпробеловвообще',s:2}]},
      {id:'d1',year:2028,kind:'dish',name:'Салат «Селёдка под шубой» праздничный',emoji:'',section:'salad',ord:2,list:['Яйца','Консервы (горошек, кукуруза)']},
      {id:'d2',year:2028,kind:'dish',name:'Оливье по бабушкиному',emoji:'',section:'salad',ord:3,list:['Яйца']})}""")
    ny_day(a, "2027-12-20T12:00:00")
    a.click("#tabNy")
    for s in "gmp":
        a.click(f'[data-ny="sec"][data-s="{s}"]')
        if s == "m":
            a.click(p.locator('[data-ny="open"]').first)
        a.still()
        a.eq(p.evaluate("document.documentElement.scrollWidth<=innerWidth"), True, f"Раздел {s}: страница шире экрана")
        a.eq(p.evaluate("[...document.querySelectorAll('.nysec button,.nytabs button,header button')].filter(b=>b.offsetParent&&(b.getBoundingClientRect().right>innerWidth+.5||b.getBoundingClientRect().left<-.5)).length"), 0,
             f"Раздел {s}: кнопки за краем")
    for w in (360, 375, 1140, 1280, 1440, 1920):
        p.set_viewport_size(dict(width=w, height=800))
        a.eq(lambda: p.evaluate("[document.querySelector('header').offsetHeight<75,document.querySelector('.tabs').scrollWidth<=document.querySelector('.tabs').clientWidth,document.documentElement.scrollWidth<=innerWidth]"),
             [True, True, True], f"Ширина {w}: шапка в две строки или не помещается")
    a.step("название на картинке — в одну строку, и со стрелками годов")
    p.evaluate("__db.k_ny.push({id:'p0',year:2027,kind:'person',name:'Папа',emoji:'',section:'',ord:1,list:[]})")
    a.reload()
    for w in (360, 375):
        p.set_viewport_size(dict(width=w, height=720))
        a.eq(lambda: p.evaluate("(()=>{const h=document.querySelector('.nyhero').getBoundingClientRect(),q=s=>document.querySelector(s).getBoundingClientRect(),t=q('.nyhero h1'),d=q('.nyhero>span');return [document.querySelectorAll('.nyyr').length,t.height<40,t.right<=h.right-10,d.right<=h.right-10,d.top>=h.top]})()"),
             [2, True, True, True, True], f"Ширина {w}: название на картинке не помещается")

    a.step("сообщение не ложится на нижнюю кнопку: ни на 🎄, ни после смены вкладки")
    over = "(()=>{const r=s=>document.querySelector(s).getBoundingClientRect(),t=r('.toast'),b=r('%s');return t.bottom<=b.top||t.top>=b.bottom})()"
    p.set_viewport_size(dict(width=375, height=420))
    a.click('[data-ny="sec"][data-s="p"]')
    tall = p.evaluate("document.querySelector('.nyprod').offsetHeight")
    a.click('[data-ny="send"]')
    a.eq(p.evaluate("document.querySelector('.nyprod').offsetHeight"), tall, "После отправки строка подросла")
    a.eq(p.evaluate(over % ".nygo .btn"), True, "Сообщение закрыло кнопку «В «Купить»»")
    a.click('[data-ny="sec"][data-s="m"]')
    a.click(p.locator('[data-ny="ingdel"]').first)
    a.tab("buy")
    a.eq(p.evaluate(over % "#share"), True, "После смены вкладки сообщение легло на нижнюю полосу")
    p.set_viewport_size(dict(width=375, height=720))

    a.step("нет таблицы k_ny — Корзинка работает, 🎄 нет")
    p.evaluate("delete __db.k_ny")
    a.tab("buy")
    a.reload()
    a.tab("cat")
    expect(a.row("Яйца"), "Справочник не открылся").to_have_count(1)


# --- без интернета (offline.js, offline-korzinka.js)
def net(a, off):
    """выключить или включить связь (включить — как событие «online» в браузере)"""
    a.p.evaluate("off=>{__offline=off;dispatchEvent(new Event(off?'offline':'online'))}", off)
    expect(a.p.locator("#net-chip"), "Нет пометки «Нет связи»" if off else "Пометка «Нет связи» не ушла").to_have_count(1 if off else 0)


def reopen(a, off=True, login=True):
    """закрыть и открыть приложение"""
    a.p.evaluate("([off,login])=>{localStorage.setItem('sb-mock-auth-token',JSON.stringify({user:{id:'u1',email:'t@example.com'}}));__offline=off;__login=login;mockKeep()}", [off, login])
    a.p.wait_for_timeout(500)
    a.p.reload()
    expect(a.p.locator(".viewbar").first, "Не открылось").to_be_visible()


def waits(a, n):
    """сколько изменений ждёт отправки"""
    a.eq(lambda: a.p.evaluate("()=>OFF.count()"), n, "Ждёт отправки")


def quick(a, name):
    a.tab("buy")
    a.fill("#quickName", name)
    a.click("#quick button[type=submit], #quick button:not([type])")
    a.see(a.row(name), 1, f"«{name}» нет на экране")


def other(a, title, minutes, **k):
    """правка с другого устройства: minutes — сколько минут назад (0 — сейчас, отрицательное — позже)"""
    a.p.evaluate("([n,m,k])=>{for(const t of ['k_items','k_ny']){const r=__db[t].find(x=>x.name===n);if(r)Object.assign(r,k,{updated_at:new Date(Date.now()-m*6e4).toISOString()})}}", [title, minutes, k])


def c14(a):
    p = a.p
    a.seed([item("i1", "Молоко", need=True, qty=2), item("i2", "Хлеб", need=True), item("i3", "Сыр")])
    top = p.locator("#main").bounding_box()["y"]
    net(a, True)
    a.step("без связи: добавить, «Купила», снять, изменить")
    a.eq(p.locator("#main").bounding_box()["y"], top, "Экран сдвинулся")
    quick(a, "Свечи")
    a.click(a.row("Молоко").locator(".check"))
    a.click(a.row("Хлеб").locator(".check"))
    a.click(a.row("Хлеб").locator(".check"))
    waits(a, 4)
    expect(p.locator("#net-chip"), "Нет счёта").to_have_text("Нет связи · отправлю позже: 4")
    a.eq(a.db("k_items", "Свечи"), None, "До связи в базе")
    r = p.evaluate("()=>{const b=s=>document.querySelector(s).getBoundingClientRect(),c=b('#net-chip'),n=b('#share');return [c.bottom<=n.top,c.left>=0&&c.right<=innerWidth]}")
    a.eq(r, [True, True], "Пометка: над нижней полосой и в экране")
    a.step("закрыть и открыть без связи, вход истёк")
    reopen(a, login=False)
    a.see(p.locator("#email"), 0, "Выкинуло на экран входа")
    a.see(a.row("Свечи"), 1, "Новый товар не пережил закрытие")
    expect(a.row("Молоко"), "«Купила» не пережила закрытие").to_have_class(re.compile(r"\bdone\b"))
    expect(a.row("Хлеб"), "Снятая отметка вернулась").not_to_have_class(re.compile(r"\bdone\b"))
    a.step("правка ещё не отправленного и «Убрать купленное»")
    a.click(a.row("Свечи").locator("[data-act=editItem]"))
    a.fill("#iName", "Свечи большие")
    a.save()
    a.see(a.row("Свечи большие"), 1, "Правки не видно")
    a.click(p.locator("#btnFinish:visible, #main [data-act=finish]:visible").first)
    a.see(a.row("Молоко"), 0, "Купленное не ушло")
    a.step("связь вернулась — всё в базе по одному разу")
    net(a, False)
    waits(a, 0)
    a.eq(len([x for x in a.db("k_items") if x["name"].startswith("Свечи")]), 1, "Новый товар в базе")
    a.eq(a.db("k_items", "Свечи большие")["need"], True, "Свечи в базе")
    m = a.db("k_items", "Молоко")
    a.eq([m["need"], m["in_cart"], m["qty"], len(m["history"])], [False, False, None, 1], "Молоко в базе")
    a.eq(a.db("k_items", "Хлеб")["in_cart"], False, "Хлеб в базе")
    expect(p.locator(".toast"), "Не сказано об отправке").to_contain_text("отправлено")


def c15(a):
    p = a.p
    a.seed([item("i1", "Корм", need=True, qty=2, norm=5, stock=3, in_cart=True), item("i2", "Хлеб", need=True)])
    a.step("ответ потерялся: «Убрать купленное» и новый товар не удваиваются")
    a.tab("buy")
    a.pause()
    p.evaluate("window.__lose=1")
    a.click("#main [data-act=finish]")
    a.eq(lambda: p.evaluate("__lose"), 0, "Запись не дошла до базы")
    p.evaluate("window.__offline=true")
    expect(p.locator("#net-chip"), "Нет пометки").to_be_visible()
    a.eq(a.db("k_items", "Корм")["stock"], 5, "База приняла")
    waits(a, 1)
    net(a, False)
    waits(a, 0)
    k = a.db("k_items", "Корм")
    a.eq([k["stock"], len(k["history"]), k["need"]], [5, 1, False], "Корм после повтора")
    p.evaluate("window.__lose=1")
    quick(a, "Соль")
    a.eq(lambda: p.evaluate("__lose"), 0, "Запись не дошла до базы")
    p.evaluate("window.__offline=true")
    expect(p.locator("#net-chip"), "Нет пометки").to_be_visible()
    reopen(a)
    waits(a, 1)
    net(a, False)
    waits(a, 0)
    a.eq(len([x for x in a.db("k_items") if x["name"] == "Соль"]), 1, "Соль в базе")
    a.step("база отказала — товар не пропадает, «Не отправлено», потом уходит")
    net(a, True)
    quick(a, "Перец")
    p.evaluate("async()=>{__refuse=(await OFF.overlay()).k_items.find(x=>x.name==='Перец').id;__offline=false;dispatchEvent(new Event('online'))}")
    expect(p.locator("#net-chip"), "Не сказано о неотправленном").to_have_text("Не отправлено: 1")
    a.see(a.row("Перец"), 1, "Перец пропал с экрана")
    asked = """async()=>{const t=[];Object.defineProperty(navigator.serviceWorker,'ready',{value:Promise.resolve({sync:{register:async x=>{t.push(x)}},getNotifications:async()=>[]}),configurable:true});
        Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));await new Promise(r=>setTimeout(r,300));delete document.hidden;return t.join()}"""
    a.eq(p.evaluate(asked), "", "База отказала — напоминание «открой, и отправятся» было бы неправдой")
    a.bad.clear()  # отказ базы нарочно пишется в журнал
    p.evaluate("window.__refuse=null")
    a.click("#net-chip")
    waits(a, 0)
    a.eq(a.db("k_items", "Перец")["need"], True, "Перец в базе")
    a.step("база отказала при связи — на экране как в базе, следующая правка этого товара сохраняется")
    plus = a.row("Хлеб").locator("[data-d='1']")
    p.evaluate("window.__refuse='i2'")
    a.click(plus)
    expect(p.locator(".toast"), "Отказ базы промолчали").to_contain_text("Не удалось сохранить")
    p.evaluate("window.__refuse=null")
    a.see(p.locator("#net-chip"), 0, "Отказанная правка осталась ждать отправки")
    a.click(plus)
    a.eq(lambda: a.db("k_items", "Хлеб")["qty"], 2, "После отказа товар больше не сохраняется")
    a.bad.clear()  # и этот отказ — нарочно


def c16(a):
    p = a.p
    a.seed([item("i1", "Молоко"), item("i2", "Хлеб"), item("i3", "Сыр"), item("i4", "Рис"), item("i5", "Соль"), item("i6", "Чай", one_off=True, need=True)])
    a.tab("cat")
    net(a, True)
    a.step("спор: правки на двух устройствах")
    for n in ("Молоко", "Хлеб", "Рис", "Соль"):
        a.click(a.row(n).locator(".tog"))
    a.click(a.row("Сыр").locator("[data-act=editItem]"))
    a.fill("#iNote", "твёрдый")
    a.save()
    a.tab("buy")
    a.click(a.row("Чай").locator("[data-d='-1']"))
    waits(a, 6)
    other(a, "Молоко", 60, note="старая правка другого поля")
    other(a, "Хлеб", -5, name="Хлеб чёрный")
    other(a, "Сыр", -5, name="Сыр гауда", note="")
    other(a, "Рис", -5, need=True, qty=4)
    p.evaluate("__db.k_items=__db.k_items.filter(x=>x.name!=='Соль')")
    other(a, "Чай", -5, note="уже нужен")
    net(a, False)
    waits(a, 0)
    r = a.db("k_items", "Молоко")
    a.eq([r["need"], r["note"]], [True, "старая правка другого поля"], "Молоко: обе правки")
    a.eq(a.db("k_items", "Хлеб чёрный")["need"], True, "Хлеб: отметка и новое имя")
    r = a.db("k_items", "Сыр гауда")
    a.eq(r and r["note"], "твёрдый", "Сыр: окно правки не стёрло чужое имя, заметка наша")
    a.eq([a.db("k_items", "Рис")[k] for k in ("need", "qty")], [True, 4], "Рис: новее — чужое")
    a.eq(a.db("k_items", "Соль"), None, "Удалённое там не воскресло")
    a.eq((a.db("k_items", "Чай") or {}).get("need"), True, "Поправленное позже не удалено")
    a.step("правка с другого устройства при связи видна сразу, свои нажатия не откатываются, без связи — тоже новая")
    p.evaluate("()=>{const r=__db.k_items.find(x=>x.name==='Молоко');r.note='с телефона';__live.find(l=>l[0]==='k_items')[1]({eventType:'UPDATE',new:{...r}})}")
    a.tab("cat")
    expect(a.row("Молоко"), "Живая правка не видна").to_contain_text("с телефона")
    reopen(a)
    a.tab("cat")
    expect(a.row("Молоко"), "Живая правка не попала в снимок").to_contain_text("с телефона")
    a.step("товар в новую группу без связи; удалённая группа")
    a.click("[data-act=addGroup]")
    a.fill("#gName", "Дача")
    a.save()
    a.click(p.locator("section.group", has_text="Дача").locator("[data-act=addItem]"))
    a.fill("#iName", "Лопата")
    a.save()
    a.click(p.locator("section.group", has_text="Питомцы").locator("[data-act=addItem]"))
    a.fill("#iName", "Игрушка")
    a.save()
    p.evaluate("__db.k_groups=__db.k_groups.filter(g=>g.name!=='Питомцы')")
    net(a, False)
    waits(a, 0)
    a.eq(a.db("k_items", "Лопата")["group_id"], a.db("k_groups", "Дача")["id"], "Лопата в новой группе")
    a.eq(a.db("k_items", "Игрушка")["group_id"], None, "Игрушка без удалённой группы")


def c17(a):
    p = a.p
    a.seed([item("i1", "Яйца")])
    ny_day(a, "2027-12-20T12:00:00")

    def put(key, text):
        p.locator(f'[data-nyadd="{key}"] input').fill(text)
        p.keyboard.press("Enter")
    a.click("#tabNy")
    put("who", "Мама")
    a.eq(lambda: bool(a.db("k_ny", "Мама")), True, "Мама в базе")
    put("g" + a.db("k_ny", "Мама")["id"], "Шарф")
    a.eq(lambda: len(a.db("k_ny", "Мама")["list"]), 1, "Подарок в базе")
    a.step("«Новый год» без связи")
    net(a, True)
    put("g" + a.db("k_ny", "Мама")["id"], "Чай")
    put("who", "Папа")
    a.step("тем временем на ПК добавили маме другой подарок")
    p.evaluate("()=>{const r=__db.k_ny.find(x=>x.name==='Мама');r.list=[...r.list,{n:'Книга',s:0}];r.updated_at=new Date(Date.now()+3e5).toISOString()}")
    reopen(a)
    ny_day(a, "2027-12-20T12:00:00")
    a.click("#tabNy")
    expect(p.locator(".nyhd", has_text="Папа"), "Папа не пережил закрытие").to_be_visible()
    net(a, False)
    waits(a, 0)
    a.eq(sorted(g["n"] for g in a.db("k_ny", "Мама")["list"]), ["Книга", "Чай", "Шарф"], "Подарки с двух устройств")
    a.eq(len([x for x in a.db("k_ny") if x["name"] == "Папа"]), 1, "Папа в базе")
    a.step("пометка не закрывает «В «Купить»»")
    a.click('[data-ny="sec"][data-s="m"]')
    put("dsalad", "Оливье")
    a.eq(lambda: bool(a.db("k_ny", "Оливье")), True, "Блюдо в базе")
    put("i" + a.db("k_ny", "Оливье")["id"], "Горошек")
    a.click('[data-ny="sec"][data-s="p"]')
    net(a, True)
    r = p.evaluate("()=>document.querySelector('#net-chip').getBoundingClientRect().bottom<=document.querySelector('.nygo').getBoundingClientRect().top||document.querySelector('#net-chip').getBoundingClientRect().top>=document.querySelector('.nygo').getBoundingClientRect().bottom")
    a.eq(r, True, "Пометка закрыла кнопку")
    net(a, False)
    a.step("настройки без связи — честный отказ")
    net(a, True)
    a.click("[data-act=settings]")
    a.click("#out")
    expect(p.locator(".toast"), "Нет честного отказа").to_contain_text("Нет связи")
    a.see(p.locator("#email"), 0, "Вышла из аккаунта без связи")


def c18(a):
    p = a.p
    a.seed([item("i%d" % n, "Товар %02d" % n, need=True) for n in range(5)])
    pal = lambda: p.evaluate("()=>document.documentElement.dataset.palette")
    bg = lambda s: p.evaluate("s=>getComputedStyle(document.querySelector(s)).backgroundColor", s)
    a.step("шрифты — свои, из папки приложения")
    a.eq(p.evaluate("async()=>{await document.fonts.ready;return [...document.fonts].filter(f=>f.status=='error').length}"), 0, "Шрифт не загрузился")
    a.eq(p.evaluate("()=>document.fonts.check('16px \"Sofia Sans\"','Молоко')&&document.fonts.check('800 20px \"Sofia Sans Extra Condensed\"','Молоко')"), True, "Нет шрифта ценника")
    a.step("не выбирала — светлая или тёмная вслед за телефоном")
    a.eq((pal(), bg("header")), ("own", "rgb(255, 220, 31)"), "Светлая «Ценники»")
    p.emulate_media(color_scheme="dark")
    a.eq(pal, "dark", "Телефон стал тёмным, Корзинка — нет")
    a.step("пять тем в ⚙, цвета меняются сразу, выбор помнится")
    a.click("[data-act=settings]")
    a.see(p.locator(".thm button"), 5, "Кружков тем должно быть пять")
    seen = set()
    for k in ("sage", "blue", "night", "dark", "own"):
        a.click(f".thm [data-th={k}]")
        a.eq(pal, k, "Тема не включилась")
        a.eq(p.evaluate("()=>localStorage.getItem('theme:korz_theme')"), k, "Выбор темы не запомнился")
        a.eq(p.evaluate("()=>(window.__meta||{}).korz_theme"), k, "Выбор темы не ушёл в аккаунт")
        seen.add(p.evaluate("()=>getComputedStyle(document.body).getPropertyValue('--bg')").strip())
    a.eq(len(seen), 5, "Темы не отличаются цветом")
    p.emulate_media(color_scheme="light")
    p.wait_for_timeout(200)
    p.emulate_media(color_scheme="dark")
    p.wait_for_timeout(200)
    a.eq(pal(), "own", "Выбрала светлую, а телефон её сменил")
    a.click("#modalRoot [data-close]")
    a.see(p.locator(".modal"), 0, "Окно не ушло с экрана")
    a.step("галочка «куплено» на плитке читается во всех темах, не бледнеет")
    a.click(".vsw2 [data-view=tiles]")
    a.click(p.locator("#main .tile .pic").first)
    MARK = """()=>{const h=document.querySelector('.tile.done .hit'),s=getComputedStyle(h,'::after');
      const L=c=>{const v=c.match(/[\\d.]+/g).slice(0,3).map(x=>x/255).map(x=>x<=.03928?x/12.92:((x+.055)/1.055)**2.4);return .2126*v[0]+.7152*v[1]+.0722*v[2]};
      const a=L(s.color),b=L(s.backgroundColor);let o=+s.opacity;for(let e=h;e;e=e.parentElement)o*=getComputedStyle(e).opacity;
      return s.content.includes('✓')&&o===1&&(Math.max(a,b)+.05)/(Math.min(a,b)+.05)>=4.5}"""
    for k in ("sage", "blue", "night", "dark", "own"):
        p.evaluate("k=>Themes.apply(k)", k)
        a.still()
        a.eq(p.evaluate(MARK), True, f"Галочка на плитке бледная ({k})")
    a.click(p.locator("#main .tile.done .pic").first)
    a.see(p.locator("#main .tile.done"), 0, "Галочка на плитке не снимается")
    a.click(".vsw2 [data-view=list]")
    a.still()
    a.step("движение: выделение вкладки переезжает, нажатий не держит, следов не оставляет")
    run = "()=>document.getAnimations().filter(x=>x.effect.target.classList.contains('slider')).length"
    a.pause()
    a.eq(p.evaluate("()=>{document.querySelector('#tabCat').click();return (" + run + ")()}"), 1, "Выделение вкладки не едет")
    p.evaluate("()=>{for(const t of ['#tabBuy','#tabStock','#tabCat','#tabBuy'])document.querySelector(t).click()}")
    a.eq(p.evaluate("()=>document.querySelector('#tabBuy').getAttribute('aria-pressed')"), "true", "Быстрые нажатия по вкладкам потерялись")
    a.pause()
    a.eq(lambda: p.evaluate("()=>document.querySelectorAll('.melt,.flying,.strike,.ov').length"), 0, "После движения остались следы")
    a.count(5)
    a.step("анимация в системе выключена — движения нет")
    a.still()
    p.emulate_media(reduced_motion="reduce")
    a.pause()
    a.eq(p.evaluate("()=>{document.querySelector('#tabCat').click();return document.getAnimations().length}"), 0, "Движение при выключенной анимации")
    a.step("украшения не загрузились — список всё равно работает")
    lost = lambda r: r.abort()
    for f in ("motion.js", "themes.js", "vid.js"):
        p.route("**/" + f, lost)
    p.reload()
    a.eq(p.evaluate("()=>document.documentElement.classList.contains('nomo')"), True, "Проба без украшений не получилась")
    a.seed([item("i%d" % n, "Товар %02d" % n, need=True) for n in range(5)])
    a.click("#tabBuy")
    a.see(p.locator("#main .row"), 5, "Без украшений список не открылся")
    a.eq(p.evaluate("()=>{const c=e=>getComputedStyle(e).backgroundColor;return c(document.querySelector('#tabBuy'))!=c(document.querySelector('#tabCat'))}"), True, "Не видно, какая вкладка открыта")
    a.click("[data-act=settings]")
    a.click("#modalRoot [data-close]")
    a.see(p.locator("#modalRoot .modal"), 0, "Окно не закрылось")
    for f in ("motion.js", "themes.js", "vid.js"):
        p.unroute("**/" + f, lost)


# --- количество в 🎄 (kolvo.js)
def kol_open(a, items):
    p = a.p
    a.seed(items)
    p.evaluate("""()=>__db.k_ny.push(
      {id:'d1',year:2028,kind:'dish',name:'Оливье',emoji:'',section:'salad',ord:1,list:['Картофель','Яйца','Лук','Горошек']},
      {id:'d2',year:2028,kind:'dish',name:'Запечённый',emoji:'',section:'hot',ord:2,list:['картофель','Яйцо','Лук','Сливки','Сыр твёрдый','Сыр плавленый']})""")
    ny_day(a, "2027-12-20T12:00:00")
    a.click("#tabNy")


def kol_set(a, dish, name, q, unit=None):
    w = a.p.locator(f'.nyq[data-id="{dish}"][data-n="{name}"]')
    a.pause()
    w.locator("input").fill(q)
    if unit:
        w.locator("select").select_option(unit)
    a.p.locator(f'.nyq[data-id="{dish}"] input').first.focus()


def kol_sum(a, name):
    return a.p.evaluate("n=>{const b=[...document.querySelectorAll('.nyprod')].find(b=>b.querySelector('.nyt').firstChild.data===n);const s=b&&b.querySelector('.nysum');return b?(s?s.textContent:''):null}", name)


def c19(a):
    p = a.p
    kol_open(a, [item("i1", "Яйца"), item("i2", "Картофель", need=True, note="молодой"), item("i3", "Лук")])
    lst = lambda d: next(r for r in a.db("k_ny") if r["id"] == d)["list"]
    it = lambda n: a.db("k_items", n) or {}
    send = '[data-ny="send"]'

    a.step("вписать количество; прежние продукты без количества целы")
    a.click('[data-ny="sec"][data-s="m"]')
    a.click('[data-ny="open"][data-id="d1"]')
    kol_set(a, "d1", "Картофель", "600", "г")
    kol_set(a, "d1", "Яйца", "6", "шт")
    kol_set(a, "d1", "Лук", "1", "шт")
    a.eq(lambda: kol_sum(a, "Яйца"), "6 шт + ?", "Сумма не обновилась, пока открыто поле")
    a.eq(lambda: lst("d1"), ["Картофель — 600 г", "Яйца — 6 шт", "Лук — 1 шт", "Горошек"], "Количество записалось не так")
    a.click('[data-ny="open"][data-id="d2"]')
    kol_set(a, "d2", "картофель", "1,5", "кг")
    kol_set(a, "d2", "Яйцо", "3", "шт")
    kol_set(a, "d2", "Лук", "150", "г")
    kol_set(a, "d2", "Сливки", "0,3", "л")
    a.eq(lambda: lst("d2")[:4], ["картофель — 1,5 кг", "Яйцо — 3 шт", "Лук — 150 г", "Сливки — 0,3 л"], "Количество второго блюда")

    a.step("не число — не записывается")
    kol_set(a, "d2", "Сливки", "1/2")
    expect(p.locator(".toast"), "Нет сообщения о неверном числе").to_contain_text("числом")
    a.eq(lst("d2")[3], "Сливки — 0,3 л", "Неверное число испортило запись")

    a.step("впечатать сразу словами; повтор обновляет, а не удваивает")
    f = p.locator('[data-nyadd="id2"] input')
    f.fill("сметана 200 г, молоко 2,5%, Сливки 100 мл")
    p.keyboard.press("Enter")
    a.eq(lambda: lst("d2"), ["картофель — 1,5 кг", "Яйцо — 3 шт", "Лук — 150 г", "Сливки — 100 мл", "Сыр твёрдый", "Сыр плавленый", "сметана — 200 г", "молоко 2,5%"], "Разобрано не так")

    a.step("сумма: г с кг вместе, разные единицы рядом, разные продукты не слиты")
    for n, want in (("Картофель", "2,1 кг"), ("Яйца", "9 шт"), ("Лук", "1 шт + 150 г"), ("Горошек", ""), ("Сыр твёрдый", ""), ("Сыр плавленый", ""), ("Сливки", "100 мл")):
        a.eq(lambda: kol_sum(a, n), want, f"Сумма «{n}»")
    expect(p.locator(".nyprod", has_text="Яйца").locator(".nyfrom"), "Не видно, из чего сложено").to_have_text("Оливье («Яйца») 6 шт · Запечённый («Яйцо») 3 шт")
    a.eq(p.evaluate("[KOL.total([{q:300,u:'мл'},{q:1.2,u:'л'}]),KOL.total([{q:.1,u:'кг'},{q:200,u:'г'}]),KOL.total([{q:0,u:''}])]"), ["1,5 л", "300 г", ""], "Перевод единиц")

    a.step("в «Купить» — с количеством, своя заметка цела")
    a.click('[data-ny="sec"][data-s="p"]')
    a.click(send)
    a.eq(lambda: [it(n).get("note") for n in ("Картофель", "Яйца", "Лук", "Сливки", "Горошек")], ["молодой · 🎄 2,1 кг", "🎄 9 шт", "🎄 1 шт + 150 г", "🎄 100 мл", ""], "Количество ушло не так")
    a.eq(len([r for r in a.db("k_items") if r["name"].lower() in ("яйца", "яйцо", "картофель")]), 2, "Похожий товар добавился вторым")
    expect(p.locator(send), "Можно отправить второй раз").to_be_disabled()

    a.step("количество поменялось — заменяется, а не прибавляется; купленное снова надо купить")
    p.evaluate("()=>{__db.k_items.find(x=>x.name==='Яйца').in_cart=true}")
    a.reload()
    a.click('[data-ny="sec"][data-s="m"]')
    kol_set(a, "d2", "Яйцо", "5", "шт")
    a.click('[data-ny="sec"][data-s="p"]')
    expect(p.locator(send), "Кнопка не предлагает исправить").to_have_text("В «Купить»: 1")
    a.click(send)
    a.eq(lambda: (it("Яйца")["note"], it("Яйца")["in_cart"]), ("🎄 11 шт", False), "Количество не заменилось")
    expect(p.locator(".toast"), "Сообщение не то").to_contain_text("Количество исправлено: 1")
    a.click(p.locator(".toast .tact"))
    a.eq(lambda: it("Яйца")["note"], "🎄 9 шт", "«Вернуть» не вернуло прежнее количество")
    expect(p.locator(send), "После «Вернуть» не предлагает исправить").to_have_text("В «Купить»: 1")
    a.click(send)

    a.step("вкладка «Купить» и текст списка")
    a.tab("buy")
    expect(a.row("Яйца").locator(".qn"), "В «Купить» нет количества").to_have_text("11 шт")
    expect(a.row("Картофель").locator(".note-t"), "Заметка не та").to_have_text("молодой")
    a.click("#btnCopy")
    a.eq(lambda: "• Картофель — 2,1 кг (молодой)" in (p.evaluate("__copied") or ""), True, "В тексте списка нет количества")

    a.step("переключатель прячет количество везде и ничего не стирает")
    was = a.db("k_ny"), a.db("k_items")
    a.click("#tabNy")
    a.click('[data-ny="kol"]')
    a.see(p.locator(".nyq,.nysum"), 0, "Количество не спряталось")
    a.click('[data-ny="sec"][data-s="m"]')
    expect(p.locator(".nychips").first, "Продукты блюда пропали").to_contain_text("Яйцо")
    expect(p.locator(send), "Без количества предлагает исправлять").to_be_disabled()
    a.tab("buy")
    expect(a.row("Яйца").locator(".qn"), "В «Купить» количество не спряталось").to_have_text("1")
    a.see(p.locator("#main .note-t", has_text="🎄"), 0, "Количество осталось в подписи")
    a.eq((a.db("k_ny"), a.db("k_items")), was, "Переключатель изменил данные")
    a.click("#tabNy")
    a.click('[data-ny="kol"]')

    a.step("куплено или убрано — количество уходит вместе с покупкой, заметка остаётся")
    a.tab("buy")
    a.click(a.row("Картофель").locator(".check"))
    a.click("[data-act=finish]")
    a.eq(lambda: (it("Картофель")["need"], it("Картофель")["note"]), (False, "молодой"), "После покупки осталось старое количество")
    a.click(a.row("Яйца").locator("[data-d='-1']"))
    a.eq(lambda: it("Яйца")["note"], "", "Убрали из списка, а количество осталось")
    a.click(p.locator(".toast .tact"))
    a.eq(lambda: it("Яйца")["note"], "🎄 11 шт", "«Вернуть» потеряло количество")


def c20(a):
    p = a.p
    kol_open(a, [item("i1", "Яйца")])
    lst = lambda: next(r for r in a.db("k_ny") if r["id"] == "d1")["list"]
    a.click('[data-ny="sec"][data-s="m"]')
    a.click('[data-ny="open"][data-id="d1"]')
    a.step("нажатие сразу после числа не теряется, экран под пальцем не меняется")
    a.pause()
    w = p.locator('.nyq[data-n="Картофель"]')
    w.locator("input").fill("2")
    p.evaluate("window.__s=document.querySelector('.nyq[data-n=\"Картофель\"] select')")
    w.locator("select").click()
    a.eq(p.evaluate("__s.isConnected"), True, "Поле единицы пересоздалось под пальцем")
    w.locator("select").select_option("кг")
    a.reload()
    a.eq(p.evaluate("__s.isConnected"), True, "Обновление из базы сбило выбор единицы")
    a.click('[data-ny="sec"][data-s="p"]')
    a.eq(lambda: kol_sum(a, "Картофель"), "2 кг + ?", "После ухода из поля сумма не та")
    a.eq(lambda: lst()[0], "Картофель — 2 кг", "Число не записалось")
    a.step("единица, выбранная до числа, не сбрасывается")
    a.click('[data-ny="sec"][data-s="m"]')
    p.locator('.nyq[data-n="Яйца"] select').select_option("шт")
    a.click('[data-ny="sec"][data-s="p"]')
    a.click('[data-ny="sec"][data-s="m"]')
    expect(p.locator('.nyq[data-n="Яйца"] select'), "Единица сбросилась").to_have_value("шт")
    a.step("телефон: всё помещается")
    for s in "mp":
        a.click(f'[data-ny="sec"][data-s="{s}"]')
        for wd in (360, 375):
            p.set_viewport_size(dict(width=wd, height=720))
            a.still()
            a.eq(p.evaluate("[...document.querySelectorAll('.nysec *')].filter(b=>b.offsetParent&&b.getBoundingClientRect().right>innerWidth+.5).length"), 0, f"{s}, ширина {wd}: вылезает за край")
    a.step("без связи: число здесь и продукт, добавленный на другом устройстве, — оба целы")
    a.click('[data-ny="sec"][data-s="m"]')
    net(a, True)
    kol_set(a, "d1", "Яйца", "10")
    p.evaluate("()=>{const r=__db.k_ny.find(x=>x.id==='d1');r.list=[...r.list,'Укроп'];r.updated_at=new Date(Date.now()+3e5).toISOString()}")
    waits(a, 1)
    net(a, False)
    waits(a, 0)
    a.eq(lambda: sorted(lst()), sorted(["Картофель — 2 кг", "Яйца — 10 шт", "Лук", "Горошек", "Укроп"]), "Слияние двух устройств")


CHECKS = [("Группа и товар", c1, 1280, 800), ("Закончилось и «Купила»", c2, 1280, 800), ("Количество", c3, 1280, 800),
          ("Отправить список", c4, 1280, 800), ("Удаление с вопросом", c5, 1280, 800), ("Телефон 375", c6, 375, 667),
          ("Заначка: норма − есть", c7, 1280, 800), ("Пройтись по дому", c8, 1280, 800), ("Загрузка файла без дублей", c9, 1280, 800),
          ("Нет связи и очередь записи", c10, 1280, 800), ("Поиск и «Вернуть»", c11, 375, 667),
          ("Новый год: подарки, меню, продукты", c12, 1280, 800), ("Новый год на телефоне", c13, 375, 720),
          ("Без связи: список и отметки", c14, 375, 720), ("Без связи: ответ потерялся, база отказала", c15, 1280, 800),
          ("Без связи: спор устройств", c16, 1280, 800), ("Без связи: Новый год и отказы", c17, 375, 720),
          ("Вид, темы и движение", c18, 375, 720),
          ("🎄 Количество: сумма, единицы, повтор, переключатель", c19, 1280, 800), ("🎄 Количество на телефоне и без связи", c20, 375, 720)]


# ---------------- запуск ----------------
class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64  # у стандартного 5: страница просит два десятка файлов разом, лишние соединения рвались (25.12.2026)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def reason(e):
    s = re.sub(r"\x1b\[[0-9;]*m", "", str(e)).strip()
    lines = [l.strip() for l in s.splitlines() if l.strip()]
    head = lines[0] if lines else type(e).__name__
    act = next((l for l in lines if l.startswith("Actual value:")), "")
    if isinstance(e, PWError):
        loc = next((l for l in lines if "waiting for" in l), "")
        return "не удалось нажать или дождаться: " + (loc.replace("waiting for", "").strip(" -") or head)
    now = act[13:].strip()[:120]
    return head + ("" if not act else " (сейчас: " + ("такого на экране нет" if now == "None" else now) + ")")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--docs", default=DOCS)
    ap.add_argument("--only", type=int, choices=range(1, len(CHECKS) + 1))
    ap.add_argument("--limit", type=float, default=LIMIT)
    ap.add_argument("--channel", default="msedge")
    o = ap.parse_args()
    if not os.path.exists(os.path.join(o.docs, "test-mock.html")):
        print("Нет тестовой страницы:", os.path.join(o.docs, "test-mock.html"))
        return 2
    try:
        html = page_html(o.docs)
    except RuntimeError as e:
        print(e)
        return 2

    def too_long():
        print(f"Не уложились в {o.limit:g} с — остановлено, проверки не закончены", flush=True)
        os._exit(2)
    w = threading.Timer(o.limit, too_long)
    w.daemon = True
    w.start()

    App.docs, App.tmp = o.docs, tempfile.mkdtemp(prefix="korzinka-proverki-")  # свои файлы для загрузки — во временной папке
    srv = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=o.docs))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"
    t0, bad, done = time.time(), 0, 0
    with sync_playwright() as pw:
        try:
            br = pw.chromium.launch(channel=o.channel, headless=True)
        except PWError as e:
            print("Браузер не запустился:", str(e).splitlines()[0])
            return 2
        for n, (title, fn, width, height) in enumerate(CHECKS, 1):
            if o.only and o.only != n:
                continue
            a, t, err = None, time.time(), None
            try:
                a = App(br, base, html, width, height)
                fn(a)
                if a.bad:
                    err = "; ".join(dict.fromkeys(a.bad))
            except (AssertionError, PWError) as e:
                err = reason(e) + (" | " + "; ".join(dict.fromkeys(a.bad)) if a and a.bad else "")
            except Exception as e:  # сбой в самой проверке (например, в базе нет того, что искали) — тоже «не прошла»
                err = f"{type(e).__name__}: {e}"
            done += 1
            if err:
                bad += 1
                print(f"НЕ ПРОШЛА {n}. {title} — шаг «{a.where if a else 'открытие'}»: {err}", flush=True)
            else:
                print(f"прошла    {n}. {title} ({time.time() - t:.1f} с)", flush=True)
            if a:
                a.ctx.close()
        br.close()
    print(f"\n{'Всё прошло' if not bad else 'Не прошло: %d' % bad} — проверок {done}, {time.time() - t0:.0f} с")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
