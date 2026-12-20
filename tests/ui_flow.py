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
    check(re.fullmatch(r"drill_\d{4}-\d{4}\.nc", name) is not None, f"save name: first step word, month-day and time ({name})")
    name = pg.evaluate("job.name = 'Oak sign'; fileName('json')")
    check(re.fullmatch(r"oak-sign_\d{4}-\d{4}\.json", name) is not None, f"save name: the job name when set ({name})")
    pg.evaluate("save()")
    check(pg.evaluate("JSON.parse(localStorage.getItem(SAVE_KEY)).name") == "", "job name is not kept between launches")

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

    # 0.12: no dead ends, sensible starting points
    ready = "document.querySelector('#status').dataset.state === 'ready' && result && (result.ok || result.error)"
    cut = pg.evaluate("(s => [s.op, s.params.cx, s.params.cy])(job.steps.find(s => s.op === 'profile.cut'))")
    check(cut == ["profile.cut", 100, 50], f"a new Profile cut starts in the middle of the 200 x 100 stock ({cut})")
    n0 = pg.evaluate("job.steps.length")
    pg.click('[data-act="addop"]')
    pg.click('button[data-act="add"][data-op="pocket.circle"]')
    pg.fill(f'input[data-path="steps.{n0}.params.diameter"]', "4")
    pg.locator(f'input[data-path="steps.{n0}.params.diameter"]').blur()
    pg.wait_for_function(f"result && result.ok && (result.step_errors || []).some(e => e.step === {n0 + 1})", timeout=60000)
    check(pg.locator(".msgs .err .fixit").count() == 1, "a step that can't be cut is left out, the rest still make G-code, and its message offers a fix")
    check(pg.locator(f".step:nth-child({n0 + 1}) .flag.err").count() == 1 or pg.evaluate(f"stepFlag({n0}).cls") == "err", "the step left out shows a red ✕")
    pg.click(".msgs .err .fixit")
    t = pg.evaluate(f"(t => [t.type, t.diameter])(job.tools[job.steps[{n0}].tool])")
    check(t[0] == "flat" and t[1] < 4, f"Use a smaller bit gives the 4 mm hole a bit that fits ({t})")
    pg.wait_for_function(f"result && result.ok && !(result.step_errors || []).length", timeout=60000)
    check(True, "and the hole is cut again")

    # messages name their step and open it
    pg.evaluate("open.clear(); renderJob()")
    lnk = pg.locator(".msgs .lnk").first
    if lnk.count():
        lnk.click()
        check(pg.locator(".step.open").count() == 1, "clicking 'Step N' in a message opens that step")

    # More settings: machining details are folded away
    pg.evaluate(f"open.clear(); open.add(job.steps[{n0}].id); renderJob()")
    feed_vis = pg.locator(f'.step.open input[data-path="steps.{n0}.params.feed"]').is_visible()
    pg.click(".step.open details.more > summary")
    feed_vis2 = pg.locator(f'.step.open input[data-path="steps.{n0}.params.feed"]').is_visible()
    check(not feed_vis and feed_vis2, "feeds, stepdown, entry and Origin wait under More settings")

    # a number out of range is limited when you leave it, with a notice
    pg.fill(f'input[data-path="steps.{n0}.params.depth"]', "-3")
    pg.locator(f'input[data-path="steps.{n0}.params.depth"]').blur()
    d = pg.evaluate(f"+job.steps[{n0}].params.depth")
    check(d > 0 and "can't be under" in pg.inner_text("#undo"), f"a depth of -3 is set to the least it can be ({d})")

    # clicking a cut in the preview opens its step
    pg.wait_for_function(ready, timeout=60000)
    pt = pg.evaluate("""(() => { const b = result.step_boxes.find(b => b.step === 1).box, r = cv.getBoundingClientRect();
        return [r.left + X((b[0] + b[2]) / 2), r.top + Y((b[1] + b[3]) / 2)]; })()""")
    pg.evaluate("open.clear(); renderJob()")
    pg.mouse.click(pt[0], pt[1])
    check(pg.evaluate("open.has(job.steps[0].id)"), "clicking a cut in the preview opens its step")

    # inches: every size converts, and back
    pg.evaluate("section = 'setup'; renderJob()")
    pg.click('button[data-path="units"][data-v="in"]')
    w = pg.evaluate("[job.stock_w, job.tools[1].diameter]")
    check(abs(w[0] - 7.874) < 1e-3 and abs(w[1] - 0.25) < 1e-3, f"switching to inches converts the stock and the bits ({w})")
    pg.click('button[data-path="units"][data-v="mm"]')
    w = pg.evaluate("[job.stock_w, job.tools[1].diameter]")
    check(abs(w[0] - 200) < 0.01 and abs(w[1] - 6.35) < 0.01, f"and back to millimetres ({w})")

    # material sets the feeds
    pg.evaluate("section = 'stock'; renderJob()")
    f0 = pg.evaluate("job.tools[1].feed")
    pg.click('button[data-path="material"][data-v="aluminium"]')
    f1 = pg.evaluate("job.tools[1].feed")
    check(f1 < f0, f"picking aluminium slows the feeds ({f0} → {f1})")
    pg.click("#undo button")

    # a new step that reuses your last settings says so
    pg.evaluate("opMem['surface.dome'] = {params: {height: 5}, tool: 1}; memSave(); section = 'ops'; renderJob()")
    pg.click('[data-act="addop"]')
    pg.click('button[data-act="add"][data-op="surface.dome"]')
    check(pg.locator(".step.open .memnote").count() == 1, "a step started from your last settings says so")
    pg.click('.step.open .memnote button[data-act="reset"]')
    h = pg.evaluate("job.steps.at(-1).params.height")
    check(h is None and pg.locator(".memnote").count() == 0, f"Defaults puts the op's own settings back ({h})")

    # a job without a stock size nudges to the Stock step
    pg.evaluate("job.stock_w = 0; renderJob()")
    check(pg.locator("text=No stock size yet").count() == 1, "without a stock size the Operations step points back to Stock")
    # Sim: the whole stock block, and wood left standing in a pocket shows (round corners leave some)
    def sim_with(corners):
        pg.evaluate("""c => { job.stock_w = 300; job.stock_d = 200; job.zero = 'front-left';
            job.steps = [{id: 'p1', op: 'pocket.shape', tool: 1, enabled: true,
                          params: {shape: 'rectangle', size_x: 80, size_y: 50, depth: 4, dogbone: c}}];
            result = {ok: false}; sim = null; renderJob(); schedule(); }""", corners)
        pg.wait_for_function("result && result.ok && (result.targets || []).length === 1", timeout=60000)
        pg.click('#viewmode button[data-v="sim"]')
        return pg.evaluate("(() => { const S = simulate(); return {left: S.leftArea, w: S.x1 - S.x0, h: S.y1 - S.y0}; })()")
    s0, s1 = sim_with("round"), sim_with("dogbone")
    check(s0["w"] >= 299 and s0["h"] >= 199, f"Sim covers the whole 300 x 200 stock, uncut wood included ({s0})")
    check(s0["left"] > 1 and s1["left"] < s0["left"] / 3, f"Sim marks the wood a round-cornered pocket leaves; dogbones clear it ({s0['left']:.1f} vs {s1['left']:.1f} mm²)")
    pg.click('#viewmode button[data-v="top"]')
    pg.screenshot(path=str(page_file.parent / "ui_flow.png"))
    check(not errors, f"no page errors ({errors[:2]})")
    b.close()

print("\n" + (f"{fails} FAILED" if fails else "all passed"))
sys.exit(1 if fails else 0)
