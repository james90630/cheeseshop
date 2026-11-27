"""Browser check of the G-code scanner (Edge via Playwright: pip install playwright).

    python tests/ui_scan.py out

In Cheese Shop: the Scan button opens the scanner (before Python has loaded), the example file
shows its problems, a fix can be switched off and on, a line link jumps to the G-code pane, and
the preview draws the file, and ✕ unloads it. The scanner-only page (gscan.html) opens empty and
needs no network past the fonts."""
import pathlib
import sys
from playwright.sync_api import sync_playwright

out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "out").resolve()
fails = 0


def check(ok, msg):
    global fails
    print(("ok  " if ok else "FAIL") + "  " + msg)
    fails += 0 if ok else 1


def scan_flow(pg, label):
    pg.wait_for_selector(".scansum", timeout=60000)
    big = pg.inner_text(".scansum .big")
    check("error" in big, f"{label}: the example shows its errors ({big})")
    ids = pg.eval_on_selector_all(".iss .fixb", "es => es.map(e => e.dataset.id)")
    check({"rapid_cut", "rapid_plunge", "m6", "canned", "arc_radius"} <= set(ids), f"{label}: the usual mistakes are listed ({len(ids)} with fixes)")
    left = pg.inner_text(".scansum")
    check("0 errors" in left.replace("After the fixes: 0 errors", "0 errors"), f"{label}: no errors left after the fixes")
    n0 = pg.locator("#gcode .chg").count()
    check(n0 > 10, f"{label}: changed lines highlighted in the G-code ({n0})")
    pg.click('.fixb[data-id="canned"]')
    pg.wait_for_function("!document.querySelector('#gcode').textContent.includes('G1 Z-6 F200') || document.querySelector('.fixb[data-id=canned]').getAttribute('aria-pressed') === 'false'")
    pg.wait_for_function("document.querySelector('#gcode').textContent.includes('G81')", timeout=30000)
    check(True, f"{label}: switching the drilling-cycle fix off keeps G81 in the copy")
    pg.click('.fixb[data-id="canned"]')
    pg.wait_for_function("!document.querySelector('#gcode').textContent.includes('G81')", timeout=30000)
    check(True, f"{label}: and back on writes it out again")
    pg.click('.iss .lnk >> nth=3')
    pg.wait_for_timeout(300)
    check(pg.locator("#gcode .flash").count() == 1, f"{label}: a line link marks that line in the G-code")
    drawn = pg.evaluate("(() => { const c = document.querySelector('#cv'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 40) if (d[i]) n++; return n; })()")
    check(drawn > 200, f"{label}: the preview draws the file ({drawn} painted samples)")
    t = pg.locator(".fs").count()
    check(t == 2, f"{label}: feeds and speeds for both bits ({t})")


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", headless=True)
    for name in ("cheeseshop.html", "gscan.html"):
        pg = b.new_page(viewport={"width": 1280, "height": 860})
        errors = []
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto((out / name).as_uri())
        if name == "cheeseshop.html":
            pg.click("#scanbtn")
        else:
            pg.wait_for_selector("#scanres .empty", timeout=60000)
            check(pg.locator(".scansum").count() == 0 and pg.inner_text("#gcode").strip() == "", f"{name}: opens empty, no file loaded")
        pg.click('button[data-act="scansample"]')
        scan_flow(pg, name)
        pg.click('button[data-act="scanclear"]')
        pg.wait_for_selector("#scanres .empty")
        check(pg.inner_text("#gcode").strip() == "" and pg.locator(".scansum").count() == 0 and pg.locator('button[data-act="scansample"]').count() == 1,
              f"{name}: ✕ clears the file, the results and the G-code")
        pg.screenshot(path=str(out / (name.replace(".html", "") + "-scan.png")))
        check(not errors, f"{name}: no page errors ({errors[:2]})")
        pg.close()
    # phone width: nothing wider than the screen
    pg = b.new_page(viewport={"width": 400, "height": 800})
    pg.goto((out / "gscan.html").as_uri())
    pg.click('button[data-act="scansample"]')
    pg.wait_for_selector(".scansum", timeout=60000)
    w = pg.evaluate("document.documentElement.scrollWidth")
    check(w <= 400, f"gscan.html at 400 px: no sideways scroll ({w})")
    pg.screenshot(path=str(out / "gscan-phone.png"))
    b.close()

print("\n" + (f"{fails} FAILED" if fails else "all passed"))
sys.exit(1 if fails else 0)
