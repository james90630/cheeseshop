# ---- round 8: STL files as a relief picture ----
# (exec'd by mk_html.py after round 7; `s` is the page, `rep` replaces exactly once)
# A picture field whose op accepts .stl (the guitar's face relief) can load an STL: it is read
# from above on the page (adapters/stlmap.js, bundled with the V-carve engine) into the same
# greyscale picture a loaded image becomes, with the model's size in mm kept beside it.

rep('''  if (type !== "image") {
    const text = await f.text(), out = { name: f.name, text };''', '''  if (type === "image" && /\\.stl$/i.test(f.name)) {   // an STL relief: its top, seen from above
    if (typeof CSEngine === "undefined" || !CSEngine.stlHeightmap)   // the reader, on the page
      (0, eval)(["csengine.js", "vcarve.js"].map(n => document.querySelector(`script[data-engine="${n}"]`).textContent).join("\\n;\\n"));
    return CSEngine.stlHeightmap(f.name, new Uint8Array(await f.arrayBuffer()));
  }
  if (type !== "image") {
    const text = await f.text(), out = { name: f.name, text };''')
