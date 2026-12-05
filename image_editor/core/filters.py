from PIL import Image, ImageFilter

def gaussian_blur(image, radius=2):
    return image.filter(ImageFilter.GaussianBlur(float(radius)))
