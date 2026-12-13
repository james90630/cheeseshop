0<0# : ^
r'''
@echo off
rem ===== GetCharts: one-click free chart loader for OpenCPN on Android =====
rem Windows: double-click this file with the phone's SD card in a card reader.
rem Linux:   python3 GetCharts.cmd
setlocal
set "PYDIR=%LOCALAPPDATA%\GetCharts\python"
if exist "%PYDIR%\python.exe" goto run
echo Getting a private copy of Python (about 11 MB, one time only)...
mkdir "%PYDIR%" 2>nul
curl.exe -L --fail --retry 3 -o "%PYDIR%\py.zip" "https://www.python.org/ftp/python/3.13.17/python-3.13.17-embed-amd64.zip"
if errorlevel 1 goto fail
tar.exe -xf "%PYDIR%\py.zip" -C "%PYDIR%"
if errorlevel 1 goto fail
del "%PYDIR%\py.zip"
:run
"%PYDIR%\python.exe" "%~f0" %*
echo.
pause
exit /b
:fail
echo.
echo Could not download Python. Check the internet connection and run this again.
pause
exit /b 1
'''
# ---------------------------------------------------------------------------
# GetCharts - downloads every free OpenCPN-ready chart set worth having for
# world navigation, in priority order, straight into OpenCPN's own folder on
# an Android phone's SD card (the only SD card folder OpenCPN for Android can
# read on Android 11 and later).
#
# Run it again any time to update: finished files that have not changed are
# skipped, and an interrupted download resumes.
#
# Phone (Termux):  python ~/storage/downloads/GetCharts.cmd --phone
#                  puts everything in a Charts folder on the SD card.
# Options:  --phone       run in Termux on the phone, save to the SD card
#           --internal    with --phone: save to the phone's own storage instead
#           --dest PATH   card root (e.g. E:\ or /media/me/SDCARD)
#           --yes         no questions (use the only card found)
#           --list        show the plan and stop
# ---------------------------------------------------------------------------
import concurrent.futures as cf
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import threading
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

VERSION = "1.0 (2026-12-13)"
UA = "GetCharts/1.0 (OpenCPN chart loader)"
GB = 1024 ** 3
MB = 1024 ** 2
HEADROOM = int(1.0 * GB)          # always leave this much free on the card
OCPN_SUB = os.path.join("Android", "data", "org.opencpn.opencpn", "files", "Charts")
CC = "https://raw.githubusercontent.com/chartcatalogs/catalogs/master/"
OSM_KAP = "https://ftp.gwdg.de/pub/misc/openstreetmap/openseamap/charts/kap/"

# kind: cat = OpenCPN chart-downloader catalog XML, file = one direct file.
# grow = how much bigger the charts get on the card than the download.
# est  = fallback card size in GB when the server does not report sizes.
SETS = [
    dict(id="01_World_coastlines_GSHHG", kind="cat", url=CC + "GSHHG_Catalog.xml", grow=2.0, est=0.3,
         note="World coastline basemap"),
    dict(id="02_USA_NOAA_ENC", kind="file", url="https://charts.noaa.gov/ENCs/All_ENCs.zip", grow=2.3, est=1.8,
         note="Official, all US waters, updated every weekday"),
    dict(id="03_NewZealand_SWPacific_RNC", kind="cat", url=CC + "NZ_RNC_Catalog.xml", grow=1.1, est=1.5,
         note="Official LINZ, base 2023/24 (archived)"),
    dict(id="04_Brazil_RNC", kind="cat", url=CC + "BR_RNC_Catalog.xml", grow=1.6, est=1.2,
         note="Official DHN, Nov 2025 copy"),
    dict(id="05_Peru_RNC", kind="cat", url=CC + "PE_RNC_Catalog.xml", grow=1.1, est=0.15,
         note="Official DHN, partial, 2024"),
    dict(id="06_Argentina_RNC_2023_archive", kind="cat", url=CC + "AR_RNC_Catalog.xml", grow=1.1, est=0.6,
         note="Official SHN, frozen 2023 archive"),
    dict(id="07_SouthChinaSea_ENC", kind="cat", url=CC + "SCS_ENC_Catalog.xml", grow=2.3, est=0.05,
         note="Official EAHC, small scale, 2019"),
    dict(id="08_World_Pilot_Charts", kind="cat", url=CC + "PILOT_Catalog.xml", grow=1.6, est=0.8,
         skip_title="reduced", note="US pilot charts, winds and currents by month"),
    dict(id="09_World_GEBCO_relief", kind="cat", url=CC + "GEBCO_MBTiles_Catalog.xml", grow=1.05, est=1.6,
         note="World depth shading (no soundings)"),
    dict(id="10_USA_rivers_IENC_USACE", kind="cat",
         url="https://ienccloud.us/ienc/products/catalog/IENCU37ProductsCatalog.xml", grow=2.3, est=0.5,
         note="US Army Corps inland rivers"),
    dict(id="11_USA_rivers_buoys_USACE", kind="cat",
         url="https://ienccloud.us/ienc/products/catalog/IENCBuoyProductsCatalog.xml", grow=2.3, est=0.05,
         note="Buoy overlay for the US rivers"),
    dict(id="12_USA_SWPass_USACE", kind="cat",
         url="https://ienccloud.us/ienc/products/catalog/IENCSWPassProductsCatalog.xml", grow=2.3, est=0.02,
         note="Mississippi SW Pass overlay"),
    dict(id="13_Europe_rivers_IENC_EuRIS", kind="cat", url=CC + "EURIS_IENC_Catalog.xml", grow=2.3, est=0.9,
         workers=4, note="Official inland charts, 13 countries"),
    dict(id="14_Switzerland_IENC", kind="cat", url=CC + "CH_IENC_Catalog.xml", grow=2.3, est=0.03, note=""),
    dict(id="15_Poland_IENC", kind="cat", url=CC + "PL_IENC_Catalog.xml", grow=2.3, est=0.05, note=""),
    dict(id="16_France_Rhone_IENC", kind="cat", url=CC + "FR_IENC_RHONE_Catalog.xml", grow=2.3, est=0.05, note=""),
    dict(id="17_Brazil_rivers_IENC", kind="cat", url=CC + "BR_IENC_Catalog.xml", grow=2.3, est=0.02,
         note="Prototype"),
    dict(id="18_World_OSM_basemap", kind="cat", url=CC + "OSMSHP_Catalog.xml", grow=2.0, est=1.0,
         note="Land, roads and place names"),
]
# OpenSeaMap crowd-sourced KAP charts, rebuilt May-June 2026. Aid to navigation only.
for i, region in enumerate([
        "NorthernAtlantic", "Caribbean", "USWestCoast", "SouthPacificIslands", "MediWest", "MediEast",
        "Adria", "Channel", "NorthSea", "GulfOfBiscay", "Baltic", "Europa1", "ArabianSea",
        "GulfOfBengal", "SouthChineseSea", "EastChineseSea", "MagellanStrait", "NorthWestPassage",
        "GreatLakes", "Niederlande-Binnen", "Germany-NorthEast", "Saimaa", "Bodensee", "Lake_Balaton"]):
    SETS.append(dict(id="%02d_OpenSeaMap_%s" % (30 + i, region.replace("-", "_")), kind="file",
                     url=OSM_KAP + "OSM-OpenCPN2-KAP-%s.7z" % region, grow=1.25, est=0.6,
                     note="OpenSeaMap 2026, crowd-sourced"))


# ---------------------------------------------------------------- helpers --
def say(*a):
    print(*a, flush=True)


def gb(n):
    return "%.2f GB" % (n / GB) if n >= GB else "%.0f MB" % (n / MB)


def safe_name(name):
    """OpenCPN on Android chokes on spaces and special characters."""
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_")
    return name or "x"


def req(url, method="GET", headers=None):
    h = {"User-Agent": UA}
    if headers:
        h.update(headers)
    return urllib.request.Request(url, headers=h, method=method)


def fetch_bytes(url, tries=3):
    last = None
    for t in range(tries):
        try:
            with urllib.request.urlopen(req(url), timeout=60) as r:
                return r.read()
        except Exception as e:  # noqa
            last = e
            time.sleep(2 * (t + 1))
    raise last


def probe(url):
    """Return (size_or_None, last_modified_or_'') without downloading the file."""
    try:
        with urllib.request.urlopen(req(url, headers={"Range": "bytes=0-0"}), timeout=45) as r:
            cr = r.headers.get("Content-Range", "")
            lm = r.headers.get("Last-Modified", "") or r.headers.get("ETag", "")
            m = re.search(r"/(\d+)\s*$", cr)
            if m:
                return int(m.group(1)), lm
            cl = r.headers.get("Content-Length")
            return (int(cl) if cl and r.status == 200 else None), lm
    except Exception:
        return None, ""


def local(tag):
    return tag.rsplit("}", 1)[-1].lower()


def parse_catalog(data, skip_title=None):
    """Return [(url, filename, stamp)] from an OpenCPN chart catalog (NOAA, chartcatalogs or USACE style)."""
    root = ET.fromstring(data)
    out, seen = [], set()
    for el in root.iter():
        if local(el.tag) not in ("chart", "cell"):
            continue
        url = fname = title = None
        stamp = ""
        for ch in el.iter():
            t = local(ch.tag)
            txt = (ch.text or "").strip()
            if t == "zipfile_location" and txt and not url:
                url = txt
            elif t == "target_filename" and txt:
                fname = txt
            elif t == "title" and txt:
                title = txt
            elif t in ("zipfile_datetime_iso8601", "zipfile_datetime", "date_posted", "edition") and txt and not stamp:
                stamp = txt
        if not url:  # USACE style: <s57_file><location>url</location>
            for ch in el:
                if local(ch.tag) == "s57_file":
                    for g in ch:
                        if local(g.tag) == "location" and (g.text or "").strip().startswith("http"):
                            url = g.text.strip()
        if not url or not url.startswith("http") or url in seen:
            continue
        if skip_title and title and skip_title.lower() in title.lower():
            continue
        seen.add(url)
        if not fname:
            fname = url.split("?", 1)[0].rstrip("/").rsplit("/", 1)[-1] or "chart"
        out.append((url, safe_name(fname), stamp))
    return out


def dir_size(path):
    total = 0
    for d, _, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(d, f))
            except OSError:
                pass
    return total


def free(path):
    return shutil.disk_usage(path).free


# ------------------------------------------------------------- 7-Zip tool --
SEVEN = None
LOCK = threading.Lock()


def find_7z(workdir):
    global SEVEN
    if SEVEN:
        return SEVEN
    for n in ("7zz", "7z", "7za", "7zr"):
        p = shutil.which(n)
        if p:
            SEVEN = p
            return p
    ver = "26.06"
    try:
        page = fetch_bytes("https://www.7-zip.org/download.html").decode("utf-8", "replace")
        m = re.search(r"releases/download/([0-9.]+)/7zr\.exe", page)
        if m:
            ver = m.group(1)
    except Exception:
        pass
    base = "https://github.com/ip7z/7zip/releases/download/%s/" % ver
    os.makedirs(workdir, exist_ok=True)
    if os.name == "nt":
        exe = os.path.join(workdir, "7zr.exe")
        download(base + "7zr.exe", exe, quiet=True)
    else:
        tag = ver.replace(".", "")
        arch = "arm64" if os.uname().machine in ("aarch64", "arm64") else "x64"
        tx = os.path.join(workdir, "7z-linux.tar.xz")
        download(base + "7z%s-linux-%s.tar.xz" % (tag, arch), tx, quiet=True)
        with tarfile.open(tx) as t:
            m = [x for x in t.getmembers() if x.name.endswith("7zz") and x.isfile()][0]
            m.name = "7zz"
            t.extract(m, workdir)
        exe = os.path.join(workdir, "7zz")
        os.chmod(exe, 0o755)
    SEVEN = exe
    return exe


# ----------------------------------------------------------- downloading --
def download(url, dest, quiet=False, size=None, tries=6):
    """Resumable download. Returns the final path."""
    part = dest + ".part"
    for t in range(tries):
        have = os.path.getsize(part) if os.path.exists(part) else 0
        if size and have == size:
            break
        hdr = {"Range": "bytes=%d-" % have} if have else {}
        try:
            with urllib.request.urlopen(req(url, headers=hdr), timeout=90) as r:
                mode = "ab" if (have and r.status == 206) else "wb"
                total = size
                if not total:
                    cl = r.headers.get("Content-Length")
                    total = (int(cl) + (have if mode == "ab" else 0)) if cl else None
                done = have if mode == "ab" else 0
                last = 0
                with open(part, mode) as f:
                    while True:
                        b = r.read(1024 * 1024)
                        if not b:
                            break
                        f.write(b)
                        done += len(b)
                        if not quiet and total and time.time() - last > 2:
                            last = time.time()
                            print("\r      %5.1f%%  %s of %s   " % (100.0 * done / total, gb(done), gb(total)),
                                  end="", flush=True)
            if not quiet and total:
                print("\r      100.0%%  %s                    " % gb(total), flush=True)
            if total and os.path.getsize(part) < total:
                raise IOError("short download")
            break
        except urllib.error.HTTPError as e:
            if e.code == 416 and have:  # already complete
                break
            if e.code in (403, 404, 410) or t == tries - 1:
                raise
        except Exception:
            if t == tries - 1:
                raise
        time.sleep(3 * (t + 1))
    os.replace(part, dest)
    return dest


# ------------------------------------------------------------- unpacking --
class CardFull(Exception):
    pass


def inside(base, target):
    base = os.path.realpath(base)
    target = os.path.realpath(target)
    return target == base or target.startswith(base + os.sep)


def clean_rel(name):
    parts = [safe_name(p) for p in re.split(r"[\\/]+", name) if p not in ("", ".", "..")]
    return os.path.join(*parts) if parts else None


def need_space(n, card):
    if free(card) - n < HEADROOM:
        raise CardFull()


def unpack(path, outdir, card, workdir):
    """Unpack (or copy) one downloaded file into outdir with safe names."""
    os.makedirs(outdir, exist_ok=True)
    low = path.lower()
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as z:
            need_space(sum(i.file_size for i in z.infolist()), card)
            for i in z.infolist():
                rel = clean_rel(i.filename)
                if not rel or i.is_dir():
                    continue
                dst = os.path.join(outdir, rel)
                if not inside(outdir, dst):
                    continue
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with z.open(i) as src, open(dst, "wb") as f:
                    shutil.copyfileobj(src, f, 1024 * 1024)
        return
    if low.endswith((".tar", ".tar.gz", ".tgz", ".tar.xz", ".txz", ".tar.bz2")):
        with tarfile.open(path) as t:
            for m in t:
                if not m.isfile():
                    continue
                rel = clean_rel(m.name)
                if not rel:
                    continue
                dst = os.path.join(outdir, rel)
                if not inside(outdir, dst):
                    continue
                need_space(m.size, card)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with t.extractfile(m) as src, open(dst, "wb") as f:
                    shutil.copyfileobj(src, f, 1024 * 1024)
        return
    if low.endswith(".7z"):
        exe = find_7z(workdir)
        lst = subprocess.run([exe, "l", "-ba", "-slt", path], capture_output=True, text=True)
        sizes = [int(x) for x in re.findall(r"^Size = (\d+)", lst.stdout, re.M)]
        need_space(sum(sizes), card)
        tmp = tempfile.mkdtemp(prefix="x7_", dir=workdir)
        try:
            r = subprocess.run([exe, "x", "-y", "-bso0", "-bsp0", "-o" + tmp, path])
            if r.returncode != 0:
                raise IOError("7-Zip could not unpack " + os.path.basename(path))
            for d, _, files in os.walk(tmp):
                for fn in files:
                    rel = clean_rel(os.path.relpath(os.path.join(d, fn), tmp))
                    if not rel:
                        continue
                    dst = os.path.join(outdir, rel)
                    os.makedirs(os.path.dirname(dst), exist_ok=True)
                    shutil.copyfile(os.path.join(d, fn), dst)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)
        return
    need_space(os.path.getsize(path), card)
    shutil.copyfile(path, os.path.join(outdir, safe_name(os.path.basename(path))))


# ------------------------------------------------------------ the card ----
def find_cards():
    cards = []
    if os.name == "nt":
        import ctypes
        mask = ctypes.windll.kernel32.GetLogicalDrives()
        for i in range(26):
            if mask & (1 << i):
                root = "%s:\\" % chr(65 + i)
                if ctypes.windll.kernel32.GetDriveTypeW(root) == 2:  # removable
                    try:
                        shutil.disk_usage(root)
                        cards.append(root)
                    except OSError:
                        pass
    else:
        user = os.environ.get("USER", "")
        for base in ("/media/" + user, "/run/media/" + user, "/media"):
            if os.path.isdir(base):
                for n in sorted(os.listdir(base)):
                    p = os.path.join(base, n)
                    if os.path.ismount(p):
                        cards.append(p)
                if cards:
                    break
    return cards


def pick_card(args):
    if "--dest" in args:
        return args[args.index("--dest") + 1]
    cards = find_cards()
    for c in cards:
        u = shutil.disk_usage(c)
        say("   Found card: %s  (%s total, %s free)" % (c, gb(u.total), gb(u.free)))
    if len(cards) == 1 and ("--yes" in args or not sys.stdin.isatty()):
        return cards[0]
    if len(cards) == 1:
        a = input("\nUse %s ? Press Enter for yes, or type another drive/path: " % cards[0]).strip()
        return a or cards[0]
    if not cards:
        say("\nNo SD card found. Take the card out of the phone, put it in a card reader,")
        say("and run this again. (Or type the card's drive letter / path now.)")
    a = input("Card drive or path: ").strip()
    if not a:
        sys.exit(1)
    if os.name == "nt" and re.fullmatch(r"[A-Za-z]:?", a):
        a = a[0].upper() + ":\\"
    return a


# -------------------------------------------------------------- the plan ---
def resolve(s):
    if s["kind"] == "file":
        return [(s["url"], safe_name(s["url"].rsplit("/", 1)[-1]), "")]
    return parse_catalog(fetch_bytes(s["url"]), s.get("skip_title"))


def build_plan(state):
    say("\nChecking %d chart sets (catalogs and sizes)..." % len(SETS))

    def one(s):
        try:
            files = resolve(s)
        except Exception as e:
            return s, [], "catalog not reachable (%s)" % type(e).__name__
        with cf.ThreadPoolExecutor(12) as ex:
            probes = list(ex.map(lambda f: probe(f[0]), files))
        return s, [(u, n, sz, lm or st) for (u, n, st), (sz, lm) in zip(files, probes)], ""

    with cf.ThreadPoolExecutor(6) as ex:
        results = list(ex.map(one, SETS))
    plan = []
    for s, files, err in results:
        known = [f[2] for f in files if f[2]]
        dl = sum(known)
        if files and len(known) == len(files):
            card = int(dl * s["grow"])
        else:
            card = max(int(dl * s["grow"]), int(s["est"] * GB))
        todo = [f for f in files if not is_done(state, f)]
        plan.append(dict(s, files=files, todo=todo, dl=dl, card=card, err=err))
    return plan


def is_done(state, f):
    st = state.get(f[0])
    return bool(st and st.get("done") and st.get("size") == f[2] and st.get("lm", "") == f[3])


def choose(plan, charts_dir, card_root):
    budget = free(card_root) - HEADROOM
    chosen, left = [], []
    for p in plan:
        if p["err"] or not p["files"]:
            left.append((p, p["err"] or "no files listed"))
            continue
        here = dir_size(os.path.join(charts_dir, p["id"])) if os.path.isdir(os.path.join(charts_dir, p["id"])) else 0
        extra = 0 if not p["todo"] else max(p["card"] - here, int(p["card"] * 0.1))
        if extra <= budget:
            budget -= extra
            p["extra"] = extra
            chosen.append(p)
        else:
            left.append((p, "no room (needs about %s)" % gb(extra)))
    return chosen, left


# ---------------------------------------------------------------- state ----
def load_state(path):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return {}


def save_state(path, state):
    with LOCK:
        tmp = path + ".tmp"
        with open(tmp, "w") as f:
            json.dump(state, f, indent=0)
        os.replace(tmp, path)


def write_readme(charts_dir, results):
    lines = [
        "Free charts for OpenCPN, loaded by GetCharts %s on %s" % (VERSION, time.strftime("%Y-%m-%d %H:%M")),
        "",
        "If this is OpenCPN's folder: Options > Charts > Chart Files > Add Directory,",
        "pick this Charts folder on the SD card, then Apply.",
        "",
        "Warning: uninstalling the app that owns this folder (OpenCPN or Termux)",
        "makes Android delete the whole folder.",
        "Satellite, OpenSeaMap and archived sets are aids only, not official charts.",
        "",
        "Set | status | note",
    ]
    for sid, status, note in results:
        lines.append("%s | %s | %s" % (sid, status, note))
    with open(os.path.join(charts_dir, "README-GetCharts.txt"), "w") as f:
        f.write("\n".join(lines) + "\n")


# ----------------------------------------------------------------- main ----
def main(args):
    say("GetCharts %s - free charts for OpenCPN on Android\n" % VERSION)
    phone = "--phone" in args
    if phone:
        where = "~/storage/shared" if "--internal" in args else "~/storage/external-1"
        card = os.path.realpath(os.path.expanduser(where))
        if not os.path.isdir(card):
            say("Can't see the SD card yet. In Termux run:  termux-setup-storage")
            say("tap Allow, then run this again.")
            return 1
        if shutil.which("termux-wake-lock"):
            subprocess.run(["termux-wake-lock"])  # keep downloading with the screen off
        charts = os.path.join(card, "Charts")
    else:
        card = pick_card(args)
        if not os.path.isdir(card):
            say("Can't open %s" % card)
            return 1
        charts = os.path.join(card, OCPN_SUB)
    os.makedirs(charts, exist_ok=True)
    work = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~/.cache"), "GetCharts", "tmp")
    os.makedirs(work, exist_ok=True)
    state_path = os.path.join(charts, ".getcharts-state.json")
    state = load_state(state_path)

    plan = build_plan(state)
    chosen, left = choose(plan, charts, card)
    say("\nCard: %s   free now: %s   (keeping %s spare)" % (card, gb(free(card)), gb(HEADROOM)))
    say("\nWill load, in this order:")
    for p in chosen:
        tag = "up to date" if not p["todo"] else "%d files, about %s on card" % (len(p["todo"]), gb(p["card"]))
        say("   %-34s %s" % (p["id"], tag))
    if left:
        say("\nLeft out:")
        for p, why in left:
            say("   %-34s %s" % (p["id"], why))
    if "--list" in args:
        return 0
    if sys.stdin.isatty() and "--yes" not in args:
        input("\nPress Enter to start (close this window to cancel)...")

    results = []
    full = False
    for p in chosen:
        if full:
            results.append((p["id"], "skipped, card full", p["note"]))
            continue
        out = os.path.join(charts, p["id"])
        if not p["todo"]:
            results.append((p["id"], "up to date", p["note"]))
            continue
        say("\n== %s  (%s)" % (p["id"], p["note"]))
        fails = 0

        def do_file(f, quiet):
            url, name, size, lm = f
            tmp = os.path.join(work, p["id"] + "__" + name)
            download(url, tmp, quiet=quiet, size=size)
            try:
                unpack(tmp, out, card, work)
            finally:
                if os.path.exists(tmp):
                    os.remove(tmp)
            with LOCK:
                state[url] = dict(done=True, size=size, lm=lm, set=p["id"])

        workers = p.get("workers", 1) if len(p["todo"]) > 20 else 1
        if workers == 1:
            for i, f in enumerate(p["todo"], 1):
                say("   [%d/%d] %s" % (i, len(p["todo"]), f[1]))
                try:
                    do_file(f, quiet=False)
                except CardFull:
                    full = True
                    say("   Card is full, stopping here.")
                    break
                except Exception as e:
                    fails += 1
                    say("   failed: %s" % e)
                save_state(state_path, state)
        else:
            n = len(p["todo"])
            with cf.ThreadPoolExecutor(workers) as ex:
                futs = [ex.submit(do_file, f, True) for f in p["todo"]]
                for i, fu in enumerate(cf.as_completed(futs), 1):
                    try:
                        fu.result()
                    except CardFull:
                        full = True
                    except Exception:
                        fails += 1
                    if i % 25 == 0 or i == n:
                        say("   %d of %d files" % (i, n))
                        save_state(state_path, state)
                    if full:
                        for x in futs:
                            x.cancel()
        save_state(state_path, state)
        status = "card full, partly loaded" if full else ("done" if not fails else "done, %d files failed" % fails)
        results.append((p["id"], status, p["note"]))
    for p, why in left:
        results.append((p["id"], "left out: " + why, p["note"]))
    write_readme(charts, results)
    shutil.rmtree(work, ignore_errors=True)

    say("\n================ Finished ================")
    for sid, status, _ in results:
        say("   %-34s %s" % (sid, status))
    say("\nCharts are in: %s" % charts)
    say("Free on card:  %s" % gb(free(card)))
    if phone:
        if "--internal" in args:
            say("\nThey are in the phone's own storage, folder Charts. To put them in a normal")
            say("SD card folder: My Files > Internal storage > long-press Charts > Move > SD card.")
        else:
            say("\nOn the SD card these are in: Android/data/com.termux/files/Charts")
            say("Uninstalling Termux makes Android delete that folder.")
        if shutil.which("termux-wake-unlock"):
            subprocess.run(["termux-wake-unlock"])
    else:
        say("\nNext: put the card back in the phone. In OpenCPN: Options > Charts >")
        say("Chart Files > Add Directory > SD card > Android/data/org.opencpn.opencpn/files/Charts.")
    say("Run this again any time to update; unchanged files are skipped.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        say("\nStopped. Run again to resume where it left off.")
        sys.exit(1)
