"""Plane-wave sound model for the landscape stand: the phone's bottom speaker feeding a port and
a horn, against the same speaker playing on its own.

The bore is a chain of short lossy duct segments (Webster's horn equation as transfer
matrices, with viscous and thermal losses on the walls), ended by the radiation impedance of a
baffled piston the size of the mouth. The phone's micro speaker is a pressure source behind its
own moving mass, suspension and damping, seen through its grille. Gain = sound power out of the
mouth / sound power out of the bare grille. An estimate from typical micro-speaker values:
treat it as +-3 dB, and expect real builds to come out a few dB lower (seal, case, finish).

Units inside are SI; areas in and out of the public functions are mm², lengths mm.
"""
from __future__ import annotations
import cmath
import math

RHO, C = 1.204, 343.2                    # air at 20 °C
ETA, GAMMA, PR = 1.82e-5, 1.4, 0.71      # viscosity, ratio of specific heats, Prandtl number

# a typical phone loudspeaker (11 x 15 mm class module in its sealed back volume)
SPEAKER = {"Sd": 1.0e-4, "Mms": 0.07e-3, "f0": 850.0, "Q": 1.3}
GRILLE_STRIP = 1.0       # mm: the grille's open strip is about this wide along its length
GRILLE_OPEN = 0.45       # fraction of the strip that is open
GRILLE_T = 1.0           # mm: frame thickness the air passes through

FREQS = [round(200 * 2 ** (k / 6)) for k in range(33)]    # 200 Hz .. 8 kHz, 1/6 octave
QUICK = FREQS[::2]                                        # 1/3 octave, for searching
BASS = (300, 800)        # the "upper bass" a horn on a phone speaker can lift


def _j1(x):
    """Bessel J1 by its power series (x < 25 here)."""
    s, term, k = 0.0, x / 2, 0
    while True:
        s += term
        k += 1
        term *= -(x / 2) ** 2 / (k * (k + 1))
        if abs(term) < 1e-16 * max(1.0, abs(s)) and k > 3:
            return s


def _h1(x):
    """Struve H1 by its power series."""
    s, k = 0.0, 0
    term = (x / 2) ** 2 / (math.gamma(1.5) * math.gamma(2.5))
    while True:
        s += term
        k += 1
        term *= -(x / 2) ** 2 / ((k + 0.5) * (k + 1.5))
        if abs(term) < 1e-16 * max(1.0, abs(s)) and k > 3:
            return s


def z_rad(S, w):
    """Radiation impedance (Pa s / m³) of a baffled piston of area S (m²) at angular frequency w."""
    x = 2 * (w / C) * math.sqrt(S / math.pi)
    if x < 1e-6:
        return 0j
    return RHO * C / S * complex(1 - 2 * _j1(x) / x, 2 * _h1(x) / x)


def ellipse_perimeter(a, b):
    """Ramanujan's approximation."""
    if a <= 0 or b <= 0:
        return 4 * max(a, b)
    return math.pi * (3 * (a + b) - math.sqrt((3 * a + b) * (a + 3 * b)))


def d_perimeter(a, d):
    """Perimeter of a D section: half an ellipse (half-width a, depth d) closed by a flat lid."""
    return ellipse_perimeter(a, d) / 2 + 2 * a


def _duct(w, L, S, P):
    """Transfer matrix of a lossy duct: length L (m), area S (m²), perimeter P (m)."""
    k0 = w / C
    rh = 2 * S / P
    alpha = math.sqrt(w * ETA / (2 * RHO)) * (1 + (GAMMA - 1) / math.sqrt(PR)) / (rh * C)
    k = complex(k0 + alpha, -alpha)
    zc = RHO * C / S
    ck, sk = cmath.cos(k * L), cmath.sin(k * L)
    return (ck, 1j * zc * sk, 1j * sk / zc, ck)


def _mul(A, B):
    return (A[0] * B[0] + A[1] * B[2], A[0] * B[1] + A[1] * B[3],
            A[2] * B[0] + A[3] * B[2], A[2] * B[1] + A[3] * B[3])


def grille_area(length):
    """Open area (m²) of a grille strip `length` mm long."""
    return max(4.0, length * GRILLE_STRIP * GRILLE_OPEN) * 1e-6


def _source(w, Sg):
    """The speaker's own acoustic impedance seen from outside its grille."""
    sp = SPEAKER
    k_s = (2 * math.pi * sp["f0"]) ** 2 * sp["Mms"]
    r_s = 2 * math.pi * sp["f0"] * sp["Mms"] / sp["Q"]
    z_mech = complex(r_s, w * sp["Mms"] - k_s / w)
    rg = math.sqrt(Sg / math.pi)
    m_g = RHO * (GRILLE_T * 1e-3 + 1.7 * rg) / Sg
    return z_mech / sp["Sd"] ** 2 + 1j * w * m_g


def response(sections, grille_len, freqs=FREQS):
    """sections: [(length mm, area mm², perimeter mm)] from the grille to the mouth.
    -> [(f, gain dB)] against the bare grille."""
    Sg = grille_area(grille_len)
    segs = [(L * 1e-3, max(A, 0.5) * 1e-6, max(P, 1.0) * 1e-3) for L, A, P in sections if L > 1e-9]
    Sm = segs[-1][1]
    out = []
    for f in freqs:
        w = 2 * math.pi * f
        T = (1, 0, 0, 1)
        for L, S, P in segs:
            T = _mul(T, _duct(w, L, S, P))
        zm, zs = z_rad(Sm, w), _source(w, Sg)
        den = T[2] * zm + T[3]
        u_m = 1 / (zs + (T[0] * zm + T[1]) / den) / den
        zb = z_rad(Sg, w)
        p_horn = abs(u_m) ** 2 * zm.real
        p_bare = abs(1 / (zs + zb)) ** 2 * zb.real
        out.append((f, 10 * math.log10(max(p_horn, 1e-30) / max(p_bare, 1e-30))))
    return out


def band(resp, lo, hi):
    g = [d for f, d in resp if lo <= f <= hi]
    return sum(g) / len(g) if g else 0.0


def at(resp, f):
    """Gain at the nearest analysed frequency."""
    return min(resp, key=lambda q: abs(math.log(q[0] / f)))[1]


def score(resp):
    """Ranks bores: the bass band counts most, the rest of the phone's range too, less ripple."""
    g = [d for f, d in resp if 300 <= f <= 6000]
    m = sum(g) / len(g)
    sd = math.sqrt(sum((x - m) ** 2 for x in g) / len(g))
    return 0.5 * band(resp, *BASS) + 0.5 * band(resp, 800, 6000) - 0.3 * sd


def profile(kind, x, L, S0, Sm):
    """Area (mm²) x mm along a horn L long from throat S0 to mouth Sm."""
    t = min(1.0, max(0.0, x / L)) if L > 0 else 1.0
    if kind == "conical":
        return (math.sqrt(S0) + (math.sqrt(Sm) - math.sqrt(S0)) * t) ** 2
    if kind == "bass chamber":
        # a neck, a wide chamber (a Helmholtz lift in the upper bass), then a flare to the mouth
        Sc, Sn = min(5.0 * S0, Sm), S0
        if t < 0.15:
            return Sn
        if t < 0.25:
            return Sn + (Sc - Sn) * (1 - math.cos(math.pi * (t - 0.15) / 0.10)) / 2
        if t < 0.55:
            return Sc
        if t < 0.65:
            return Sc + (1.5 * S0 - Sc) * (1 - math.cos(math.pi * (t - 0.55) / 0.10)) / 2
        return 1.5 * S0 * (Sm / (1.5 * S0)) ** ((t - 0.65) / 0.35)
    return S0 * (Sm / S0) ** t                     # exponential


def cutoff(L, S0, Sm):
    """An exponential horn's cut-off frequency (Hz): f = m c / 4 pi."""
    return math.log(Sm / S0) / (L * 1e-3) * C / (4 * math.pi) if L > 0 and Sm > S0 else 0.0
