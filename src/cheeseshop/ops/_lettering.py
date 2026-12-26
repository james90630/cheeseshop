"""Lettering fields, shared by the Lettering op, Shape cutout and V-carve inlay.

The text is shaped, drawn and laid out in JavaScript (adapters/lettering.js, bundled with the
V-carve engine): HarfBuzz shapes outline fonts (kerning, ligatures, contextual alternates,
swashes, stylistic sets, joined and right-to-left scripts) and the letters are merged into
clean outlines; single-line fonts come back as strokes. The text can follow a circle, ellipse,
rounded rectangle, polygon, wave or a line from your own SVG / DXF. The fonts are picked in
the page's font picker (fonts/catalog.json lists about 2,000 open-licensed families) and the
page fetches what a job needs before it runs; see adapters/fontlib.js."""

DEFAULT_FONT = {"src": "google", "n": "Great Vibes", "l": "o", "f": "GreatVibes-|400"}
LAYOUTS = ["straight", "circle", "ellipse", "rectangle", "polygon", "wave", "own line"]
CLOSED = ["circle", "ellipse", "rectangle", "polygon"]
CURVED = LAYOUTS[1:]

FIELDS = {
    "text": {"type": "longtext", "label": "Text", "default": "Cheese Shop",
             "help": "new lines start new lines of lettering"},
    "font": {"type": "font", "label": "Font", "default": DEFAULT_FONT,
             "help": "About 2,000 free fonts, single-line engraving fonts, or your own font file (TTF / OTF)."},
    "fontWeight": {"type": "int", "label": "Weight", "default": 400, "min": 100, "max": 900,
                   "help": "100 thin to 900 black; the nearest the font has is used"},
    "italic": {"type": "bool", "label": "Italic", "default": False},
    "height": {"type": "length", "label": "Capital height", "default": 15, "min": 0.5,
               "help": "the height of a capital letter; script capitals and swashes reach beyond it"},
    "tracking": {"type": "length", "label": "Letter spacing", "default": 0, "min": -50, "max": 50,
                 "help": "added between letters; keep 0 for joined script faces"},
    "lineSpacing": {"type": "number", "label": "Line spacing", "default": 1, "min": 0.3, "max": 5,
                    "help": "1 = the font's own spacing"},
    "align": {"type": "choice", "label": "Align lines", "default": "centre", "options": ["centre", "left", "right"],
              "labels": {"centre": "center"}},
    "vAlign": {"type": "choice", "label": "Text sits on", "default": "centre", "options": ["centre", "baseline", "top"],
               "labels": {"centre": "center"},
               "help": "Where Center Y is on the text: the middle of the capitals, the line the first row stands on, or the top."},
    "kerning": {"type": "bool", "label": "Kerning", "default": True},
    "ligatures": {"type": "bool", "label": "Ligatures", "default": True},
    "contextual": {"type": "bool", "label": "Contextual alternates", "default": True,
                   "help": "script faces use them to join letters naturally"},
    "swash": {"type": "bool", "label": "Swashes", "default": False, "help": "flourished letters, where the font has them"},
    "salt": {"type": "bool", "label": "Stylistic alternates", "default": False},
    "ss": {"type": "int", "label": "Stylistic set", "default": 0, "min": 0, "max": 20, "help": "0 = none; 1 to 20 where the font has them"},
    "features": {"type": "text", "label": "Font feature codes (advanced)", "default": "",
                 "help": "Extra OpenType codes for outline fonts, e.g. dlig, onum, cv02=3. Leave empty if unsure."},
    "layout": {"type": "choice", "label": "Text follows", "default": "straight", "options": LAYOUTS},
    "radius": {"type": "length", "label": "Radius", "default": 50, "min": 1, "when": {"layout": ["circle", "polygon"]}},
    "shapeW": {"type": "length", "label": "Shape width", "default": 140, "min": 1, "when": {"layout": ["ellipse", "rectangle"]}},
    "shapeH": {"type": "length", "label": "Shape height", "default": 70, "min": 1, "when": {"layout": ["ellipse", "rectangle"]}},
    "corner": {"type": "length", "label": "Corner radius", "default": 10, "min": 0, "when": {"layout": ["rectangle"]}},
    "sides": {"type": "int", "label": "Sides", "default": 6, "min": 3, "max": 24, "when": {"layout": ["polygon"]}},
    "at": {"type": "angle", "label": "Text centered at", "default": 90, "when": {"layout": CLOSED},
           "help": "degrees round the shape: 90 = top, 270 = bottom, 0 = right"},
    "direction": {"type": "choice", "label": "Reading", "default": "clockwise", "options": ["clockwise", "anticlockwise"],
                  "when": {"layout": CLOSED},
                  "help": "clockwise: letters stand on the outside (tops of rings); counterclockwise: they hang inside, "
                          "upright along the bottom"},
    "waveAmp": {"type": "length", "label": "Wave height", "default": 6, "min": 0, "when": {"layout": ["wave"]}},
    "waveLen": {"type": "length", "label": "Wave length", "default": 80, "min": 5, "when": {"layout": ["wave"]}},
    "guide": {"type": "file", "label": "Guide line (SVG / DXF)", "default": "", "accept": ".svg,.dxf",
              "when": {"layout": ["own line"]}, "help": "the longest line or shape in the file; it is centered on Center X / Y"},
    "guideAt": {"type": "percent", "label": "Text centered at", "default": 50, "min": 0, "max": 100,
                "when": {"layout": ["own line"]}, "help": "% along the line"},
    "flip": {"type": "bool", "label": "Run the line the other way", "default": False, "when": {"layout": ["own line"]}},
    "guideOffset": {"type": "length", "label": "Lift off the line", "default": 0, "when": {"layout": CURVED},
                    "help": "moves the baseline off the shape: + = out (the letters' up side)"},
    "letters": {"type": "choice", "label": "Letters", "default": "bend", "options": ["bend", "rigid"], "when": {"layout": CURVED},
                "help": "bend with the curve (script joins stay joined) or stay straight and turn to it"},
}

PLACE = ("cx", "cy", "rotate", "mirror")


def fields(when=None):
    """The lettering fields; with `when` ({field: [values]}) they show only under it as well."""
    out = {}
    for k, spec in FIELDS.items():
        spec = dict(spec)
        if when:
            spec["when"] = {**when, **spec.get("when", {})}
        out[k] = spec
    return out


def engine_params(p, res=0.05):
    """What the lettering engine needs from a step's params (Lettering fields, placement)."""
    q = {k: p[k] for k in FIELDS}
    q["layout"] = "path" if p["layout"] == "own line" else p["layout"]
    q["direction"] = p["direction"]
    for k in PLACE:
        q[k] = p.get(k, 0)
    q["res"] = res
    q["source"] = "lettering"
    return q
