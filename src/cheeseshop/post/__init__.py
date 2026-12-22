from .grbl import GrblPost
from .fluidnc import FluidNCPost, FluidNCM6Post
from .linuxcnc import LinuxCNCPost
from .mach import MachPost

POSTS = {p.name: p for p in (GrblPost, FluidNCPost, FluidNCM6Post, LinuxCNCPost, MachPost)}


def get(name):
    if name not in POSTS:
        raise KeyError(f"unknown post '{name}'. Options: {', '.join(POSTS)}")
    return POSTS[name]
