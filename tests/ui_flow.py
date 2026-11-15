"""Browser check of the Job pane flow (Edge via Playwright: pip install playwright).

    python tests/ui_flow.py out/cheeseshop.html

A fresh page opens on 1 Stock; setting the stock draws it in the preview; Next walks to Tools and
Operations; adding steps works; the ✕ deletes a step at once with no confirm dialog; a cut off the
stock is warned about. Needs the internet once (Pyodide from the CDN)."""
import pathlib
import sys
from playwright.sync_api import sync_playwright

page_file = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "out/cheeseshop.html").resolve()
fails = 0


def check(ok, msg):
    global fails
    print(("ok  " if ok else "FAIL") + "  " + msg)
    fails += 0 if ok else 1


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", headless=True)
    pg = b.new_page(viewport={"width": 1280, "height": 800})
    dialogs = []
    pg.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(page_file.as_uri())
    pg.wait_for_function("document.querySelector('#status').dataset.state === 'ready'", timeout=180000)

    on = lambda: pg.eval_on_selector(".menu .ib.on", "e => e.dataset.v")
    check(on() == "stock", f"a new job opens on the Stock step (on: {on()})")
    labels = pg.eval_on_selector_all(".menu .ib", "es => es.map(e => e.dataset.v)")
    check(labels == ["stock", "tools", "ops", "setup"], f"flow order Stock, Tools, Operations, then machine gear ({labels})")

    for path, v in (("stock_w", "200"), ("stock_d", "100"), ("stock_t", "19")):
        pg.fill(f'input[data-path="{path}"]', v)
    check(pg.evaluate("JSON.stringify(stockRect())") == "[0,0,200,100]", "stock size reaches the preview (stockRect)")

    pg.click('.wide-btn[data-v="tools"]')
    check(on() == "tools", "Next: tools")
    pg.click('.wide-btn[data-v="ops"]')
    check(on() == "ops", "Next: operations")
    check(pg.locator("text=No stock size yet").count() == 0, "no 'set the stock' hint once the stock is set")

    pg.click('button[data-act="add"][data-op="pocket.rect"]')
    pg.click('button[data-act="add"][data-op="drill.points"]')
    pg.wait_for_function("document.querySelector('#status').dataset.state === 'ready' && document.querySelectorAll('.step').length === 2")
    pg.click('button[data-act="del"][data-i="0"]')
    n = pg.locator(".step").count()
    check(n == 1 and not dialogs, f"✕ deletes the step at once, no dialog (steps {n}, dialogs {dialogs})")
    left = pg.eval_on_selector(".step .name", "e => e.textContent")
    check(left == "Drill holes", f"the other step is kept ({left})")

    # a hole outside the stock is warned about
    if not pg.locator(".step.open").count():
        pg.click(".step .step-h .name")
    pg.fill('textarea[data-path="steps.0.params.points"]', "250,50")
    pg.wait_for_function("[...document.querySelectorAll('#msgs .warn')].some(w => w.textContent.includes('off the'))", timeout=30000)
    check(True, "a hole at X250 on a 200 mm stock is warned about")

    # a job without a stock size nudges to the Stock step
    pg.evaluate("job.stock_w = 0; renderJob()")
    check(pg.locator("text=No stock size yet").count() == 1, "without a stock size the Operations step points back to Stock")
    pg.screenshot(path=str(page_file.parent / "ui_flow.png"))
    check(not errors, f"no page errors ({errors[:2]})")
    b.close()

print("\n" + (f"{fails} FAILED" if fails else "all passed"))
sys.exit(1 if fails else 0)
