"""Browser check of the Lettering op and the font picker (Edge via Playwright: pip install playwright).

    python tests/ui_lettering.py out/cheeseshop.html

A Lettering step runs with its default font (fetched, with HarfBuzz, on first use); the picker
opens, finds a family by name and sets it; the single-line tab draws its fonts; a font file of
your own loads and is used; text on a circle runs. Needs the internet (Pyodide, HarfBuzz and the
fonts come from CDNs the first time)."""
import pathlib
import sys
from playwright.sync_api import sync_playwright

page_file = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "out/cheeseshop.html").resolve()
own_font = pathlib.Path(__file__).resolve().parent / "fonts" / "PinyonScript-Regular.ttf"
fails = 0


def check(ok, msg):
    global fails
    print(("ok  " if ok else "FAIL") + "  " + msg)
    fails += 0 if ok else 1


with sync_playwright() as pw:
    b = pw.chromium.launch(channel="msedge", headless=True)
    pg = b.new_page(viewport={"width": 1280, "height": 800})
    errors = []
    pg.on("pageerror", lambda e: errors.append(str(e)))
    pg.goto(page_file.as_uri())
    pg.wait_for_function("document.querySelector('#status').dataset.state === 'ready'", timeout=180000)

    def rerun():   # run the job as it stands and wait for its answer
        pg.evaluate("window.__id = runId; run()")
        pg.wait_for_function("!busy && runId > window.__id", timeout=180000)
        return pg.evaluate("({ok: result.ok, error: result.error || '', lines: result.lines || 0})")

    pg.evaluate("""() => {
      job.stock_w = 200; job.stock_d = 100;
      const t = +Object.keys(job.tools)[0] || 1;
      job.steps = [{ id: uid(), op: 'text.lettering', tool: t, enabled: true, params: { text: 'Ahoy', angle: 60, cx: 100, cy: 50 } }];
      open.add(job.steps[0].id); section = 'ops'; renderJob();
    }""")
    r = rerun()
    check(r["ok"], f"Lettering runs with its default font, fetched on first use ({r['lines']} lines {r['error'][:120]})")

    pg.click('[data-act="pickfont"]')
    pg.wait_for_selector(".fp-back:not([hidden])")
    n = pg.locator(".fp-row").count()
    check(n > 40, f"the picker opens on the Calligraphy families ({n})")
    pg.fill("#fp-q", "pinyon")
    pg.wait_for_function("document.querySelectorAll('.fp-row').length === 1", timeout=5000)
    pg.click(".fp-row")
    check(pg.evaluate("job.steps[0].params.font.n") == "Pinyon Script", "picking a family sets the step's font")
    r = rerun()
    check(r["ok"], f"Lettering runs in Pinyon Script ({r['error'][:120]})")

    pg.click('[data-act="pickfont"]')
    pg.click('[data-fp="tab"][data-v="single"]')
    pg.wait_for_function("document.querySelectorAll('.fp-row .pv svg').length >= 3", timeout=30000)
    check(pg.locator(".fp-row").count() == 18, "the single-line tab lists 18 fonts, drawn from their strokes")
    pg.click('[data-fp="tab"][data-v="own"]')
    pg.set_input_files("#fontfile", str(own_font))
    pg.wait_for_selector('.fp-row[data-fp="own"]', timeout=10000)
    pg.click('.fp-row[data-fp="own"]')
    check(pg.evaluate("job.steps[0].params.font.src") == "own", "a font file of your own loads and is picked")
    r = rerun()
    check(r["ok"], f"Lettering runs in your own font ({r['error'][:120]})")

    pg.evaluate("job.steps[0].params.layout = 'circle'; job.steps[0].params.radius = 40; renderJob()")
    r = rerun()
    check(r["ok"], f"text on a circle runs ({r['error'][:120]})")
    pg.screenshot(path=str(page_file.parent / "ui_lettering.png"))
    check(not errors, f"no page errors ({errors[:2]})")
    b.close()

print("\n" + (f"{fails} FAILED" if fails else "all passed"))
sys.exit(1 if fails else 0)
