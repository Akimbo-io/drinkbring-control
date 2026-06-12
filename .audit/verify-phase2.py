# Phase 2 verification: login, walk key screens, screenshot, assert new affordances.
# Run: python.exe .audit/verify-phase2.py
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

    # login
    page.goto(BASE + "/login")
    page.get_by_role("textbox", name="Имейл").fill(EMAIL)
    page.get_by_role("textbox", name="Парола").fill(PASSWORD)
    page.get_by_role("button", name="Влез").click()
    page.wait_for_url(BASE + "/", timeout=15000)

    # ---- Пулс: за одобрение днес card + sidebar badges
    page.wait_for_load_state("networkidle")
    page.screenshot(path=f"{OUT}/phase2-01-pulse.png", full_page=True)
    body = page.content()
    check("pulse: 'За одобрение' card", "одобрение" in body)

    # ---- Конкуренти: sortable headers + external links + conveyor
    page.goto(BASE + "/competitors")
    page.wait_for_load_state("networkidle")
    page.screenshot(path=f"{OUT}/phase2-02-competitors.png", full_page=True)
    sort_buttons = page.locator("th button").count()
    check("competitors: sortable th buttons", sort_buttons >= 4, f"{sort_buttons} header buttons")
    ext = page.locator('a[target="_blank"][href*="drinkbring.com"]').count()
    check("competitors: drinkbring.com product links", ext >= 1, f"{ext} links")
    comp_links = page.locator('a[target="_blank"]:not([href*="drinkbring.com"])').count()
    check("competitors: competitor listing links", comp_links >= 1, f"{comp_links} links")
    # sort toggle works
    first_sortable = page.locator("th button").first
    if sort_buttons:
        first_sortable.click()
        page.wait_for_timeout(300)
        sorted_th = page.locator('th[aria-sort="ascending"], th[aria-sort="descending"]').count()
        check("competitors: aria-sort set after click", sorted_th >= 1)
    # conveyor: open modal, look for counter + next
    review = page.get_by_role("button", name="Прегледай").first
    review.click()
    page.wait_for_timeout(800)
    dlg = page.locator('[role="dialog"]')
    check("competitors: modal has role=dialog", dlg.count() >= 1)
    dlg_text = dlg.inner_text() if dlg.count() else ""
    check("competitors: modal position counter", bool(re.search(r"\d+\s+от\s+\d+", dlg_text)), dlg_text[:60].replace("\n", " "))
    check("competitors: modal has competitor link", dlg.locator('a[target="_blank"]').count() >= 1 if dlg.count() else False)
    page.screenshot(path=f"{OUT}/phase2-02b-competitors-modal.png")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(600)
    dlg_text2 = dlg.inner_text() if dlg.count() else ""
    check("competitors: ArrowRight advances", dlg_text2 != dlg_text)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # ---- Каталог: queue redesign + progress strip + conveyor
    page.goto(BASE + "/catalog")
    page.wait_for_load_state("networkidle")
    page.screenshot(path=f"{OUT}/phase2-03-catalog.png", full_page=True)
    body = page.content()
    check("catalog: progressbar present", page.locator('[role="progressbar"]').count() >= 1)
    rows_visible = page.get_by_role("button", name="Прегледай").count()
    check("catalog: queue capped (<=12 rows visible)", 0 < rows_visible <= 12, f"{rows_visible} Прегледай buttons")
    check("catalog: 'Покажи още' present", "Покажи още" in body)
    search = page.locator('input[aria-label]').first
    check("catalog: search input present", page.locator("input").count() >= 1)
    start = page.get_by_role("button", name=re.compile("Започни"))
    check("catalog: 'Започни прегледа' present", start.count() >= 1)
    if start.count():
        start.first.click()
        page.wait_for_timeout(800)
        dlg = page.locator('[role="dialog"]')
        dlg_text = dlg.inner_text() if dlg.count() else ""
        check("catalog: conveyor counter", bool(re.search(r"\d+\s+от\s+\d+", dlg_text)), dlg_text[:60].replace("\n", " "))
        page.screenshot(path=f"{OUT}/phase2-03b-catalog-modal.png")
        page.keyboard.press("Escape")

    # ---- height sanity: catalog page no longer a 7000px scroll
    height = page.evaluate("document.body.scrollHeight")
    check("catalog: page height < 5000px", height < 5000, f"{height}px")

    # ---- sidebar badges
    page.goto(BASE + "/")
    page.wait_for_load_state("networkidle")
    nav_text = page.locator("nav").first.inner_text()
    check("sidebar: numeric badge present", bool(re.search(r"Каталог\s*\d+", nav_text)) or bool(re.search(r"\d", nav_text)), nav_text[:80].replace("\n", " "))

    b.close()

fails = [c for c in checks if not c[1]]
print(f"\n{len(checks) - len(fails)}/{len(checks)} checks passed")
sys.exit(1 if fails else 0)
