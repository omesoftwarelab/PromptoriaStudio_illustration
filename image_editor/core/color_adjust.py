from PIL import Image, ImageEnhance

def adjust(image, brightness=1.0, contrast=1.0, saturation=1.0):
    result = ImageEnhance.Brightness(image).enhance(float(brightness))
    result = ImageEnhance.Contrast(result).enhance(float(contrast))
    return ImageEnhance.Color(result).enhance(float(saturation))
