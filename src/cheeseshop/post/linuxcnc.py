from .base import Post


class LinuxCNCPost(Post):
    name = "linuxcnc"
    label = "LinuxCNC"
    program_end = "M30"

    def header(self, title):
        return ["%"] + super().header(title) + ["G40 G49 G80"]

    def footer(self):
        return super().footer() + ["%"]

    def tool_change(self, m):
        return [self.comment(f"T{m.number} {m.name} D{self.n(m.diameter)}"),
                f"T{m.number} M6", f"G43 H{m.number}"]
