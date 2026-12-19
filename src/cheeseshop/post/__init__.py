from .grbl import GrblPost
from .fluidnc import FluidNCPost, FluidNCM6Post
from .linuxcnc import LinuxCNCPost

POSTS = {p.name: p for p in (GrblPost, FluidNCPost, FluidNCM6Post, LinuxCNCPost)}


def get(name):
    if name not in POSTS:
        raise KeyError(f"unknown post '{name}'. Options: {', '.join(POSTS)}")
    return POSTS[name]
