# Phase 3 verification: Дневник, ⌘K palette, blog editor, batch-enrich button,
# Отхвърли flow. Presence/behavior only — never confirms paid or write actions.
# Run: PYTHONIOENCODING=utf-8 python.exe .audit/verify-phase3.py
import re, sys
from playwright.sync_api import sync_playwright

BASE = "http://localhost:3000"
EMAIL = "nicky@drinkbring.dev"
PASSWORD = "DrinkBring-Dev-2026!"
OUT = ".audit/screens"

checks = []

def check(name, ok, detail=""):
    checks.append((name, ok, detail))
    print(("OK  " if ok else "FAIL") + f" {name}" + (f" — {detail}" if detail else ""))

with sync_playwright() as p:
    b = p.chromium.launch()
    page = b.new_page(viewport={"width": 1440, "height": 900})

    page.goto(BASE + "/login")
    page.get_by_role("textbox", name="Имейл").fill(EMAIL)
    page.get_by_role("textbox", name="Парола").fill(PASSWORD)
    page.get_by_role("button", name="Влез").click()
    page.wait_for_url(BASE + "/", timeout=15000)
    page.wait_for_load_state("networkidle")

    # ---- ⌘K palette
    pal_btn = page.locator("header button, header [role=button]").filter(has_text=re.compile("Търси"))
    check("palette: topbar trigger present", pal_btn.count() >= 1)
    page.keyboard.press("Control+k")
    page.wait_for_timeout(500)
    combo = page.locator('[role="combobox"]')
    check("palette: Ctrl+K opens combobox", combo.count() >= 1)
    if combo.count():
        combo.first.fill("уиски")
        page.wait_for_timeout(1200)
        listbox = page.locator('[role="listbox"]')
        opts = listbox.locator('[role="option"]').count() if listbox.count() else 0
        check("palette: product results", opts >= 1, f"{opts} options")
        page.screenshot(path=f"{OUT}/phase3-01-palette.png")
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)

    # ---- Дневник page + nav
    nav_log = page.locator('nav a[href="/log"]')
    check("nav: Дневник item", nav_log.count() >= 1)
    page.goto(BASE + "/log")
    page.wait_for_load_state("networkidle")
    body = page.content()
    check("log: page renders", "Дневник" in body)
    check("log: filter chips", "Описания" in body and "Цени" in body)
    rows = page.locator("main table tr, main [data-log-row]").count()
    check("log: feed has rows (push/price logs exist)", rows >= 1, f"{rows} rows")
    check("log: mode badges", ("проба" in body) or ("тренировка" in body) or ("на живо" in body))
    page.screenshot(path=f"{OUT}/phase3-02-log.png", full_page=True)

    # ---- Catalog: Обработи всички (presence + dialog open + CANCEL only)
    page.goto(BASE + "/catalog")
    page.wait_for_load_state("networkidle")
    batch_all = page.get_by_role("button", name=re.compile("Обработи всички"))
    check("catalog: 'Обработи всички' present", batch_all.count() >= 1)
    if batch_all.count():
        batch_all.first.click()
        page.wait_for_timeout(500)
        dlg = page.locator('[role="dialog"], [role="alertdialog"]')
        dlg_txt = dlg.inner_text() if dlg.count() else page.content()
        check("catalog: batch confirm warns about cost/time", "струва" in dlg_txt or "отнема" in dlg_txt)
        page.screenshot(path=f"{OUT}/phase3-03-batch-confirm.png")
        cancel = page.get_by_role("button", name=re.compile("Откажи|Отказ|Затвори"))
        if cancel.count():
            cancel.first.click()
        else:
            page.keyboard.press("Escape")
        page.wait_for_timeout(300)

    # ---- Competitors: Отхвърли (dialog opens; degraded 503 notice acceptable)
    page.goto(BASE + "/competitors")
    page.wait_for_load_state("networkidle")
    rej = page.get_by_role("button", name=re.compile("Отхвърли"))
    check("competitors: Отхвърли buttons", rej.count() >= 1, f"{rej.count()}")
    if rej.count():
        rej.first.click()
        page.wait_for_timeout(500)
        dlg = page.locator('[role="dialog"]').last
        dtxt = dlg.inner_text() if dlg.count() else ""
        check("competitors: reject dialog with reason", "ричина" in dtxt or "съвпадение" in dtxt, dtxt[:60].replace("\n", " "))
        page.screenshot(path=f"{OUT}/phase3-04-reject.png")
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)

    # ---- Blog: inline editor + [ДАННИ] fill-in
    page.goto(BASE + "/blog")
    page.wait_for_load_state("networkidle")
    item = page.locator("main button").filter(has_text=re.compile("Уиски за подарък"))
    if item.count():
        item.first.click()
        page.wait_for_timeout(800)
        body = page.content()
        check("blog: editable meta fields", page.locator('main input[id], main input[aria-label]').count() >= 2)
        check("blog: body editor (textarea)", page.locator("main textarea").count() >= 1)
        check("blog: [ДАННИ] fill-in form", "Попълни" in body)
        page.screenshot(path=f"{OUT}/phase3-05-blog-edit.png", full_page=True)
    else:
        check("blog: article found", False, "list item not found")

    # ---- Mobile drawer counts
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(BASE + "/")
    page.wait_for_load_state("networkidle")
    burger = page.locator("header button").first
    burger.click()
    page.wait_for_timeout(500)
    drawer_txt = page.locator('[role="dialog"], aside, nav').last.inner_text()
    check("mobile: drawer has count badge", bool(re.search(r"Каталог\s*\d+", drawer_txt)), drawer_txt[:60].replace("\n", " "))
    page.screenshot(path=f"{OUT}/phase3-06-mobile-drawer.png")

    b.close()

fails = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(fails)}/{len(checks)} checks passed")
sys.exit(1 if fails else 0)
