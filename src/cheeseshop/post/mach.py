from .base import Post


class MachPost(Post):
    """Mach3 and Mach4. Arc centres are written incremental and the file says so (G91.1: Mach3 can be
    set to absolute arc centres). G4 dwell P is in seconds (Mach4 always; Mach3 unless its General
    Config is set to milliseconds). Tool changes pause with M0, as on GRBL. The touch plate is Mach's
    own (Auto Tool Zero): the program pauses for it rather than probing with G38.2 / G10 L20, which
    Mach doesn't read the way GRBL and LinuxCNC do."""
    name = "mach"
    label = "Mach3 / Mach4"
    program_end = "M30"

    def header(self, title):
        return super().header(title) + ["G91.1", "G40 G49 G80",
                                        self.comment("G4 dwell P is in seconds: Mach3's General Config must not be set to milliseconds")]

    def probe_lines(self, m, start):
        mode = self.probe_start if start else ("Z" if self.probe_change else "none")
        if mode == "none":
            return []
        what = "X, Y and Z on the stock's front-left corner" if mode == "XYZ corner" else "Z on the stock top"
        return [self.comment(f"Zero {what} with Mach's touch plate (Auto Tool Zero), then resume"), "M0"]
