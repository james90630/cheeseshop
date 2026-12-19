"""Browser check of the Job pane flow (Edge via Playwright: pip install playwright).

    python tests/ui_flow.py out/cheeseshop.html

A fresh page opens on 1 Stock; setting the stock draws it in the preview; Next walks to Tools and
Operations; adding steps works; the ✕ deletes a step at once with no confirm dialog; a cut off the
stock is warned about. Needs the internet once (Pyodide from the CDN)."""
import pathlib
import re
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

    # the picker: groups of plain rows; an empty job shows it open
    check(pg.locator(".picker").count() == 1, "an empty job shows the operation picker")
    groups = pg.eval_on_selector_all(".pgrp .pgh", "es => es.map(e => e.firstChild.textContent.trim())")
    check(groups[:2] == ["Cut out", "Pockets & holes"], f"picker groups in plain words ({groups})")
    check(pg.locator('.oprow[data-op="profile.rect"]').count() == 0 and pg.locator('.oprow[data-op="profile.shape"]').count() == 0,
          "the old rectangle profile and shape cutout are not offered (Profile cut does both)")
    pg.fill(".opq", "oval")
    vis = pg.eval_on_selector_all(".oprow:not([hidden])", "es => es.map(e => e.dataset.op)")
    check("profile.cut" in vis and "pocket.rect" not in vis, f"typing 'oval' finds Profile cut ({vis})")
    pg.fill(".opq", "")
    closed = pg.eval_on_selector('.pgrp[data-g="projects"]', "e => !e.classList.contains('open')")
    pg.click('.pgh[data-g="projects"]')
    opened = pg.eval_on_selector('.pgrp[data-g="projects"]', "e => e.classList.contains('open')")
    check(closed and opened, "the Projects group starts folded and opens with a click")
    pg.click('button[data-act="add"][data-op="pocket.rect"]')
    check(pg.locator(".picker").count() == 0 and pg.locator('[data-act="addop"]').count() == 1, "after adding, the picker folds into Add operation")
    pg.click('[data-act="addop"]')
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

    # Profile cut: pick a shape, its own size fields show
    pg.click('[data-act="addop"]')
    pg.click('button[data-act="add"][data-op="profile.cut"]')
    pg.select_option('select[data-path="steps.1.params.shape"]', "oval")
    check(pg.locator('input[data-path="steps.1.params.size_x"]').count() == 1 and pg.locator('input[data-path="steps.1.params.diameter"]').count() == 0,
          "Profile cut: oval shows width and height, not a diameter")
    pg.wait_for_function("document.querySelector('#status').dataset.state === 'ready' && result && result.ok", timeout=60000)
    check(pg.locator(".step .flag.ok, .step .flag.warn").count() >= 1, "closed steps show a status mark")
    dro = pg.inner_text("#dro")
    check("STOCK" in dro.upper() and "200×100×19" in dro, f"the header readout shows the stock ({dro!r})")
    name = pg.evaluate("job.name = ''; fileName('nc')")
    check(re.fullmatch(r"drill-holes\+1_\d{4}-\d\d-\d\d_\d{4}\.nc", name) is not None, f"save name: first step, count, date and time ({name})")
    name = pg.evaluate("job.name = 'Oak sign'; fileName('json')")
    check(re.fullmatch(r"oak-sign_\d{4}-\d\d-\d\d_\d{4}\.json", name) is not None, f"save name: the job name when set ({name})")

    # bits change on the fly: from a step, from the Tools list, and a tool in use can be deleted
    pg.select_option('.step.open select.bitpick', "v60")
    t = pg.evaluate("[job.steps[1].tool, job.tools[job.steps[1].tool].type, job.tools[job.steps[1].tool].angle, job.steps[0].tool]")
    check(t[1] == "vbit" and t[2] == 60 and t[0] != t[3], f"Change bit in a shared-tool step gives that step its own V-bit, the other step keeps its tool ({t})")
    check(pg.locator("#undo:not([hidden])").count() == 1, "the change says what it did, with Undo")
    pg.click("#undo button")
    t2 = pg.evaluate("[job.steps[1].tool, Object.keys(job.tools).length]")
    check(t2 == [t[3], 1], f"Undo puts the step back on its tool and removes the new one ({t2})")
    pg.click('.menu button[data-v="tools"]') if pg.locator('.menu button[data-v="tools"]').count() else pg.evaluate("section = 'tools'; renderJob()")
    pg.click('button[data-act="addtool"]')
    pg.select_option('select.bitpick[data-tool="2"]', "flat-1/8")
    check(pg.evaluate("job.tools[2].diameter") == 3.175, "Change bit on T2 in the Tools list sets its size")
    pg.evaluate("job.steps[0].tool = 2; renderJob()")
    pg.click('button[data-act="deltool"][data-n="2"]')
    t3 = pg.evaluate("[Object.keys(job.tools), job.steps[0].tool]")
    check(t3 == [["1"], 1] and not dialogs, f"deleting T2 while a step uses it works: the step moves to T1, no dialog ({t3})")
    pg.click('button[data-act="deltool"][data-n="1"]')
    t4 = pg.evaluate("[Object.keys(job.tools), job.steps.every(s => s.tool == 1)]")
    check(t4 == [["1"], True], f"deleting the last tool leaves a fresh T1 and the steps on it ({t4})")
    pg.click("#undo button")
    pg.evaluate("section = 'ops'; renderJob()")
    # a new step gets a bit that suits it: lettering with only flat end mills adds a 60° V-bit
    pg.click('[data-act="addop"]')
    pg.click('button[data-act="add"][data-op="text.lettering"]')
    lt = pg.evaluate("(t => [t.type, t.angle])(job.tools[job.steps.at(-1).tool])")
    check(lt == ["vbit", 60] and pg.locator("#undo:not([hidden])").count() == 1, f"Lettering on a job with only a flat end mill gets a 60° V-bit added ({lt})")
    pg.click("#undo button")
    back = pg.evaluate("[job.steps.length, Object.keys(job.tools).length]")
    check(back == [2, 1], f"Undo takes the step and its new bit back out ({back})")
    pg.click('[data-act="addop"]')
    pg.click('button[data-act="add"][data-op="pocket.rect"]')
    check(pg.evaluate("job.steps.at(-1).tool") == 1 and pg.evaluate("Object.keys(job.tools).length") == 1, "a pocket uses the flat end mill already there")
    pg.click(f'button[data-act="del"][data-i="2"]')

    # a job without a stock size nudges to the Stock step
    pg.evaluate("job.stock_w = 0; renderJob()")
    check(pg.locator("text=No stock size yet").count() == 1, "without a stock size the Operations step points back to Stock")
    pg.screenshot(path=str(page_file.parent / "ui_flow.png"))
    check(not errors, f"no page errors ({errors[:2]})")
    b.close()

print("\n" + (f"{fails} FAILED" if fails else "all passed"))
sys.exit(1 if fails else 0)
