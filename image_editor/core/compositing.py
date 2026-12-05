from PIL import Image

def composite(base: Image.Image, overlay: Image.Image, position):
    result = base.convert("RGBA").copy()
    result.alpha_composite(overlay.convert("RGBA"), tuple(map(int, position)))
    return result
