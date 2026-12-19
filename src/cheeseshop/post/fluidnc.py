from .base import Post


class FluidNCPost(Post):
    """FluidNC: GRBL-compatible. Uses M0 pauses for tool changes so it works
    without an ATC/toolchange config. Switch to fluidnc_m6 if you have one."""
    name = "fluidnc"
    label = "FluidNC"


class FluidNCM6Post(Post):
    name = "fluidnc_m6"
    label = "FluidNC (M6 tool change)"

    def tool_change(self, m):
        return [self.comment(f"T{m.number} {m.name} D{self.n(m.diameter)}"),
                f"T{m.number} M6"]
