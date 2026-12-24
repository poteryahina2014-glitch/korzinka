r"""Проверка «нет интернета» по-настоящему: настоящая страница, настоящие supabase-js и sw.js, а сервер программы
и сервер базы (поддельный, на этом ПК) действительно выключаются. Настоящей базы не касается.

Запуск:  py -3.12 -X utf8 tests\bez_interneta.py      (≈70 с, нужен интернет: supabase-js берётся с cdn.jsdelivr.net)
Ответ: 0 — всё прошло, 1 — ошибка.
"""
import functools, http.server, json, os, sys, threading, time, urllib.parse, uuid
from playwright.sync_api import sync_playwright, expect

sys.stdout.reconfigure(encoding="utf-8")
DOCS = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "docs")
USER = dict(id="00000000-0000-0000-0000-0000000000aa", aud="authenticated", role="authenticated", email="t@example.com",
            user_metadata=dict(name="Проба"))
KEY = "sb_publishable_proba"
DB = {}
SEEN = []          # запросы к базе: (метод, путь, ключ входа)
HANG = threading.Event()   # связь «есть, но не отвечает»


def session(ttl):
    return dict(access_token="token-" + uuid.uuid4().hex, refresh_token="r", token_type="bearer", expires_in=ttl, expires_at=int(time.time()) + ttl, user=USER)


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 64
    allow_reuse_address = True


class Site(http.server.SimpleHTTPRequestHandler):
    base = ""

    def log_message(self, *a):
        pass

    def do_GET(self):
        if HANG.is_set():
            time.sleep(9)
        if self.path.split("?")[0].endswith("/config.js"):
            b = f"const CONFIG={{url:'{self.base}',key:'{KEY}',vapid:''}};".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript")
            self.send_header("Content-Length", str(len(b)))
            self.end_headers()
            return self.wfile.write(b)
        super().do_GET()


class Base(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def out(self, code, data):
        b = json.dumps(data).encode()
        self.send_response(code)
        for k, v in (("Access-Control-Allow-Origin", "*"), ("Access-Control-Allow-Headers", "*, authorization"), ("Access-Control-Allow-Methods", "*"),
                     ("Content-Type", "application/json"), ("Content-Length", str(len(b)))):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(b)

    def go(self):
        if HANG.is_set():
            time.sleep(9)
        u = urllib.parse.urlparse(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        n = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(n) or "null") if n else None
        m = self.command
        if m == "OPTIONS":
            return self.out(200, {})
        if u.path.startswith("/auth/v1/"):
            return self.out(200, session(3600) if u.path.endswith("/token") else USER if u.path.endswith("/user") else {})
        SEEN.append((m, u.path, self.headers.get("Authorization")))
        t = u.path.rsplit("/", 1)[1]
        rows = DB.setdefault(t, [])
        ids = q.get("id", "")
        hit = lambda r: ids == "eq." + str(r.get("id")) or (ids.startswith("in.(") and str(r.get("id")) in ids[4:-1].split(","))
        if m == "GET":
            return self.out(200, [r for r in rows if not ids or hit(r)])
        if m == "POST":
            new = [r for r in (body if isinstance(body, list) else [body]) if not any(x["id"] == r["id"] for x in rows)]
            rows += [dict(dict(created_at="2026-12-22T00:00:00Z", updated_at=None), **r) for r in new]
            one = "vnd.pgrst.object" in (self.headers.get("Accept") or "")
            return self.out(201, new[0] if one else new)
        if m == "PATCH":
            for r in filter(hit, rows):
                r.update(body)
        if m == "DELETE":
            DB[t] = [r for r in rows if not hit(r)]
        self.out(200, [])

    do_GET = do_POST = do_PATCH = do_DELETE = do_OPTIONS = go


def up(cls, port=0):
    s = Server(("127.0.0.1", port), cls)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    return s, s.server_address[1]


def down(*ss):
    for s in ss:
        s.shutdown()
        s.server_close()


def ok(cond, text):
    print(("прошла    " if cond else "НЕ ПРОШЛА ") + text, flush=True)
    if not cond:
        raise SystemExit(1)


def asked(p):
    """приложение свернули или закрыли: попросило ли оно браузер разбудить sw.js"""
    return p.evaluate("""async()=>{const t=[];SyncManager.prototype.register=async x=>{t.push(x)};
        Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));
        await new Promise(r=>setTimeout(r,500));delete document.hidden;return t.join()}""")


def main():
    row = lambda n, **k: dict(dict(id=str(uuid.uuid4()), name=n, note="", group_id=None, store_id=None, emoji="🛒", image="", price=0, need=True, in_cart=False,
                                   one_off=False, history=[], norm=0, check_every=14, stock=None, checked_at=None, qty=None, created_at="2026-12-01T00:00:00Z", updated_at=None), **k)
    DB.update(k_items=[row("Молоко"), row("Хлеб")], k_groups=[], k_stores=[], k_ny=[])
    base, bp = up(Base)
    Site.base = f"http://127.0.0.1:{bp}"
    site, sp = up(functools.partial(Site, directory=DOCS))
    url = f"http://127.0.0.1:{sp}/"
    with sync_playwright() as pw:
        br = pw.chromium.launch(channel="msedge", headless=True)
        ctx = br.new_context(viewport=dict(width=375, height=812))
        ctx.set_default_timeout(20000)
        expect.set_options(timeout=20000)
        ctx.add_init_script("if(!localStorage.getItem('sb-127-auth-token'))localStorage.setItem('sb-127-auth-token'," + json.dumps(json.dumps(session(3600))) + ")")
        crash = []

        def page():
            p = ctx.new_page()
            p.on("pageerror", lambda e: crash.append(str(e)))
            return p

        def item(p, n):
            return p.locator("#main .row", has=p.locator(f'.nm:text-is("{n}")'))

        chip = lambda p: expect(p.locator("#net-chip"))
        p = page()
        p.goto(url + "manifest.json")
        p.evaluate("async()=>{await (await caches.open('tasks-v4')).put('/tasks/',new Response('чужое'));await (await caches.open('korzinka-v1')).put('/x',new Response('старое'))}")
        p.goto(url)
        expect(item(p, "Молоко")).to_be_visible()
        ready = """async()=>{const k=await caches.keys();if(!k.includes('korzinka-v5')||k.includes('korzinka-v1')||!navigator.serviceWorker.controller)return false;
            return (await (await caches.open('korzinka-v5')).keys()).length>=26}"""
        for _ in range(100):  # wait_for_function обещаний (async) не дожидается — спрашиваем сами
            if p.evaluate(ready):
                break
            p.wait_for_timeout(150)
        ok(not any(k == "Bearer " + KEY for _, _, k in SEEN), "со связью: открылось, программа в кэше, без входа в базу не ходим")
        keys = p.evaluate("()=>caches.keys()")
        ok("tasks-v4" in keys and "korzinka-v1" not in keys, "кэш другого приложения цел, свой старый убран")

        down(site, base)
        p.evaluate("()=>{const k='sb-127-auth-token',s=JSON.parse(localStorage[k]);s.expires_at=1;localStorage[k]=JSON.stringify(s)}")
        p.close()
        p = page()
        t = time.time()
        p.goto(url)
        expect(item(p, "Молоко")).to_be_visible()
        ok(time.time() - t < 5, f"серверы выключены, вход истёк: открылось с данными за {time.time() - t:.1f} с")
        chip(p).to_contain_text("Нет связи")
        p.fill("#quickName", "Свечи")
        p.locator("#quick button").last.click()
        chip(p).to_contain_text("отправлю позже: 1")
        p.wait_for_timeout(1000)
        item(p, "Молоко").locator(".check").click()
        chip(p).to_contain_text("отправлю позже: 2")
        p.wait_for_timeout(35000)  # supabase-js полминуты пробует обновить вход и сдаётся
        ok(p.locator("#email").count() == 0 and item(p, "Свечи").count() == 1, "через 35 с не выкинуло на экран входа")
        p.close()
        p = page()
        p.goto(url)
        chip(p).to_contain_text("отправлю позже: 2")
        ok(item(p, "Свечи").count() == 1 and "done" in item(p, "Молоко").get_attribute("class"), "закрыли и открыли: новый товар и отметка на месте")

        # напоминание: приложение закрыто, очередь не пуста (sw.js, tellUnsent)
        ok(asked(p) == "unsent", "без связи свернули: попросило напомнить")
        p.close()
        sw = ctx.service_workers[-1]
        sw.evaluate("async()=>{self.told=[];self.registration.showNotification=async(t,o)=>{told.push(t+'|'+o.tag)};self.perm='denied';Object.defineProperty(Notification,'permission',{get:()=>perm,configurable:true});await tellUnsent(false,50)}")
        ok(sw.evaluate("()=>told.length") == 0, "уведомления не разрешены: тихо")
        ok(sw.evaluate("async()=>{perm='granted';await tellUnsent(false,50);return told}") == ["Есть неотправленные покупки|unsent"], "приложение закрыто, записи ждут: уведомление")
        p = page()
        p.goto(url)
        chip(p).to_contain_text("отправлю позже: 2")
        p.bring_to_front()
        ok(sw.evaluate("async()=>{told=[];try{await tellUnsent(false,50);return 'тихо'}catch(e){return told.length?'уведомление':'позже'}}") == "позже", "приложение открыто: без уведомления, спросим позже")

        SEEN.clear()
        base, _ = up(Base, bp)
        site, _ = up(functools.partial(Site, directory=DOCS), sp)
        chip(p).to_have_count(0, timeout=60000)
        p.wait_for_timeout(1500)
        ok(len([r for r in DB["k_items"] if r["name"] == "Свечи"]) == 1 and DB["k_items"][0]["in_cart"] is True, "серверы включены: само отправилось, по одному разу")
        ok(not any(k == "Bearer " + KEY for _, _, k in SEEN), "в базу ходили только после обновления входа")
        ok(sw.evaluate("async()=>{told=[];await tellUnsent(false,50);return told.length}") == 0 and asked(p) == "", "всё отправлено: не просит и не напоминает")
        # связь есть, но запись ещё в пути, а приложение уже закрывают
        p.route(Site.base + "/**", lambda r: r.continue_() if r.request.method in ("GET", "HEAD", "OPTIONS") else None)
        p.fill("#quickName", "Спички")
        p.locator("#quick button").last.click()
        p.wait_for_timeout(300)
        ok(asked(p) == "unsent", "связь есть, запись не успела уйти: попросило напомнить")

        HANG.set()
        p.close()
        p = page()
        t = time.time()
        p.goto(url)
        expect(item(p, "Молоко")).to_be_visible()
        ok(time.time() - t < 8, f"связь есть, но не отвечает: список на экране за {time.time() - t:.1f} с")
        chip(p).to_contain_text("Нет связи")
        ok(not crash, "без сбоев" + (": " + "; ".join(crash) if crash else ""))
        br.close()
    os._exit(0)


main()
