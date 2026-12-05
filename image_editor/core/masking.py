from PIL import Image

def apply_mask(image: Image.Image, mask: Image.Image):
    result = image.convert("RGBA").copy()
    result.putalpha(mask.convert("L").resize(result.size))
    return result
