from .base import Post


class GrblPost(Post):
    """GRBL 1.1: no canned cycles or M6. Tool changes pause with M0."""
    name = "grbl"
    label = "GRBL 1.1"
