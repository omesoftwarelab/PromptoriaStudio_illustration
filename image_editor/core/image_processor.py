from PIL import Image

def image_info(image: Image.Image) -> dict:
    return {
        "width": image.width,
        "height": image.height,
        "mode": image.mode,
    }
