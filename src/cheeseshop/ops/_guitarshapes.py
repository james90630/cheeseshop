"""Built-in electric guitar body outlines for the guitar op.

Each shape has a list of control points (a, v) for a closed Catmull-Rom spline:
  a = mm from the saddle line toward the neck (on the standard 25-1/2" bolt-on fit),
  v = mm off the centreline, + toward the bass side (seen from the front, neck up: left).
The neck leaves the body at a = J on the centreline (fret 16 of a 25-1/2" scale), so every
shape is placed by its neck joint, the same way the original shape and your own drawings are.

"cav" is the control cavity's usual spot (mm behind the saddle line, off centre with + = bass,
turned degrees); the op moves and turns it as little as it must to fit. "bevel" and "belly" are
where the arm bevel and the belly cut sit (as the op's own fields: + toward the tail / - toward
the neck from the saddle line); a shape without them gets none unless they are set by hand.

These are generic shapes laid out from published overall sizes (length, bout widths) and the
usual places of the horns, cutaways and waist. They are not traced from any maker's drawings or
templates, and the names only say which family of guitars a shape is like."""

import math

J = 257.8   # the neck joint on the centreline (saddle line to fret 16 on 25-1/2")

# the neck end: a straight edge across the pocket, 2 mm proud of the joint (same on every shape)
_NECK_T = [(260, -30), (259.6, -15)]
_NECK_B = [(259.6, 15), (260, 30)]


def _arc(ca, cv, r, d0=-90.0, d1=-270.0, step=20.0):
    """Points on a circle round (ca, cv) from d0 to d1 degrees (a = 0 degrees, v = 90): a round
    cutaway bottom. The default sweep goes from the -v side through -a to the +v side."""
    n = max(2, int(math.ceil(abs(d1 - d0) / step)))
    return [(ca + r * math.cos(math.radians(d0 + (d1 - d0) * k / n)),
             cv + r * math.sin(math.radians(d0 + (d1 - d0) * k / n))) for k in range(n + 1)]

SHAPES = {
    "original": {
        "label": "Offset double-cut (original)",
        "pts": [(-197, 0), (-186, -70), (-152, -125), (-96, -156), (-30, -162), (30, -150), (80, -135),
                (140, -127), (210, -127), (255, -116), (285, -100), (303, -86), (307, -72),
                (298, -59), (280, -49), (266, -40), (260, -30), (259.6, -15), (260, 0), (259.6, 15),
                (260, 30), (267, 40), (285, 50), (311, 61), (331, 74), (337, 88), (329, 102), (305, 114),
                (268, 126), (215, 139), (145, 137), (80, 144), (20, 156), (-40, 166),
                (-100, 160), (-150, 130), (-184, 76)],
        "bevel": 40, "belly": -120,
        "cav": (40, -95, 0),
        "about": "the original shape, about 534 x 328 mm",
    },
    "single": {
        "label": "Single-cut, carved top (LP style)",
        # 438 x 330: 13" lower bout, ~9-1/2" upper bout, the waist close to the upper bout
        "pts": [(-150, 0), (-146, -47), (-130, -95), (-98, -136), (-52, -159), (0, -165), (48, -154),
                (92, -131), (128, -116), (162, -114), (196, -118), (224, -121), (244, -117),
                (256, -106), (256, -94), (244, -88)] + _arc(220, -62, 26) + [(240, -36), (254, -35)] +
               _NECK_T + [(260, 0)] + _NECK_B +
               [(267, 40), (279, 50), (286, 64), (287, 80), (280, 97), (266, 110), (244, 118),
                (214, 121), (180, 116), (148, 111), (115, 115), (75, 134), (30, 155), (-20, 165),
                (-66, 158), (-104, 134), (-131, 95), (-146, 47)],
        "cav": (70, -85, 30),
        "about": "about 438 x 330 mm (17-1/4\" x 13\"); for the carved top set Top arch height "
                 "(10 to 15 mm) and run the top carve Works; this style has no arm bevel or belly cut "
                 "(set their depths to 0)",
    },
    "double_pointed": {
        "label": "Double-cut, pointed horns (SG style)",
        # ~455 x 324, two sharp horns either side of the neck
        "pts": [(-132, 0), (-127, -55), (-107, -108), (-68, -148), (-16, -162), (36, -155), (78, -136),
                (110, -118), (140, -110), (175, -111), (215, -112), (255, -111), (288, -106),
                (305, -98), (300, -88), (284, -81), (262, -74)] + _arc(236, -54, 18) + [(252, -35)] +
               _NECK_T + [(260, 0)] + _NECK_B + [(252, 35)] + _arc(236, 54, 18) +
               [(262, 74), (290, 86), (312, 96), (322, 106), (314, 113), (290, 116), (255, 117), (215, 115),
                (175, 113), (140, 113), (110, 120), (78, 138), (36, 156), (-16, 162), (-68, 148),
                (-107, 108), (-127, 55)],
        "cav": (60, -80, 25),
        "about": "about 455 x 324 mm, two pointed horns; bevel the edges with the round-overs or by hand",
    },
    "offset_s": {
        "label": "Offset double-cut (S style)",
        # 460 x 322 (18" horn to tail, 12-5/8" wide), long bass horn, shorter treble horn
        "pts": [(-135, 0), (-129, -60), (-107, -114), (-64, -151), (-12, -161), (40, -151), (86, -136),
                (126, -129), (166, -130), (206, -127), (240, -117), (266, -103), (284, -89),
                (290, -76), (283, -66), (264, -63)] + _arc(244, -50, 14) + [(254, -35)] +
               _NECK_T + [(260, 0)] + _NECK_B + [(254, 35)] + _arc(246, 50, 15) +
               [(268, 67), (292, 77), (313, 90), (325, 104), (320, 117), (300, 127), (265, 135),
                (225, 139), (185, 137), (150, 132), (110, 138), (65, 150), (15, 160), (-35, 160),
                (-80, 145), (-112, 112), (-130, 60)],
        "bevel": 50, "belly": -100,
        "cav": (40, -95, 0),
        "about": "about 460 x 322 mm (18\" x 12-5/8\") with the arm bevel and belly cut it is known for",
    },
    "single_slab": {
        "label": "Single-cut slab (T style)",
        # 400 x 324 (15-3/4" x 12-3/4"), flat slab, square-ish bass shoulder, one round cutaway
        "pts": [(-122, 0), (-116, -60), (-97, -115), (-60, -151), (-12, -162), (38, -156), (84, -141),
                (124, -129), (160, -124), (190, -122), (204, -115), (204, -98), (203, -80),
                (207, -62), (216, -48), (230, -39), (246, -35)] + _NECK_T + [(260, 0)] + _NECK_B +
               [(267, 40), (275, 58), (278, 82), (273, 108), (258, 128), (232, 141), (194, 148),
                (154, 149), (112, 151), (66, 157), (16, 162), (-34, 159), (-78, 144), (-106, 112),
                (-119, 60)],
        "cav": (30, -95, 0),
        "about": "about 400 x 324 mm (15-3/4\" x 12-3/4\"), a flat slab: set the round-overs, arm bevel "
                 "and belly cut to 0 for the plain look",
    },
    "offset_waist": {
        "label": "Offset waist (JM style)",
        # ~495 x 352: a big offset body, the treble side's waist and lower bout sit toward the tail
        "pts": [(-162, 0), (-168, -52), (-160, -106), (-134, -150), (-90, -175), (-36, -178), (14, -166),
                (52, -148), (86, -136), (122, -135), (162, -141), (204, -140), (240, -128),
                (265, -110), (280, -93), (282, -79), (272, -67), (256, -62)] + _arc(242, -50, 14) +
               [(254, -35)] + _NECK_T + [(260, 0)] + _NECK_B + [(254, 35)] + _arc(246, 50, 15) +
               [(270, 71), (298, 82), (322, 94), (334, 110), (329, 126), (310, 140), (278, 150),
                (238, 155), (200, 150), (165, 143), (128, 147), (84, 162), (34, 174), (-22, 176),
                (-78, 162), (-120, 132), (-146, 87), (-158, 42)],
        "bevel": 50, "belly": -100,
        "cav": (30, -110, 0),
        "about": "about 495 x 352 mm, the waist offset toward the tail on the treble side",
    },
    "double_round": {
        "label": "Double-cut, carved top (modern, rounded horns)",
        # ~452 x 330, two rounded horns that curl toward the neck, like many modern carved tops
        "pts": [(-140, 0), (-135, -56), (-115, -108), (-75, -148), (-22, -165), (32, -160), (80, -141),
                (118, -126), (156, -123), (196, -125), (234, -118), (266, -103), (286, -86),
                (291, -71), (282, -62), (264, -60)] + _arc(246, -49, 13) + [(254, -35)] +
               _NECK_T + [(260, 0)] + _NECK_B + [(254, 35)] + _arc(246, 49, 13) +
               [(266, 63), (292, 74), (309, 88), (312, 103), (302, 117), (280, 127), (246, 133),
                (204, 134), (162, 130), (124, 131), (86, 144), (36, 161), (-20, 166), (-72, 150),
                (-113, 112), (-134, 58)],
        "cav": (45, -90, 20),
        "about": "about 452 x 330 mm; set Top arch height for a carved top",
    },
    "angular": {
        "label": "Angular offset (EX style)",
        # ~535 x 438: a long pointed bass horn, the treble lower point sweeping back, notched tail
        "pts": [(-100, 0), (-108, -30), (-130, -80), (-165, -140), (-193, -190), (-205, -212),
                (-198, -222), (-178, -216), (-60, -188), (60, -160), (160, -136), (230, -118),
                (262, -106), (270, -96), (262, -86), (246, -78)] + _arc(226, -56, 20) + [(246, -35)] +
               _NECK_T + [(260, 0)] + _NECK_B + [(250, 35)] + _arc(234, 52, 17) +
               [(255, 86), (285, 112), (315, 135), (330, 150), (327, 162), (310, 166), (220, 180),
                (120, 196), (20, 210), (-48, 218), (-60, 210), (-74, 170), (-87, 110), (-96, 55),
                (-100, 22)],
        "cav": (120, -140, 35),
        "about": "about 535 x 438 mm, a big blank: check the machine's travel",
    },
    "vee": {
        "label": "V (V style)",
        # ~520 x 424: two wings swept back from the neck, a rounded notch between them
        "pts": [(-80, 0), (-86, -22), (-102, -45), (-140, -96), (-188, -150), (-226, -188),
                (-236, -202), (-230, -212), (-212, -212), (-120, -184), (0, -150), (120, -114),
                (220, -84), (264, -68), (282, -60), (285, -50), (267, -40)] + _NECK_T + [(260, 0)] +
               _NECK_B + [(267, 40), (285, 50), (282, 60), (264, 68), (220, 84), (120, 114), (0, 150),
                          (-120, 184), (-212, 212), (-230, 212), (-236, 202), (-226, 188), (-188, 150),
                          (-140, 96), (-102, 45), (-86, 22)],
        "cav": (120, -125, 40),
        "about": "about 520 x 424 mm, two wings; the controls sit in the treble wing",
    },
}

ORDER = ["original", "single", "double_pointed", "offset_s", "single_slab", "offset_waist",
         "double_round", "angular", "vee"]
LABELS = [SHAPES[k]["label"] for k in ORDER]
OWN = "Own drawing (SVG / DXF)"
BY_LABEL = {SHAPES[k]["label"]: k for k in ORDER}
