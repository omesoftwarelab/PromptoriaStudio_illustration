from io import BytesIO
import base64
from PIL import Image, PngImagePlugin

STEP = 64

def aligned(width, height):
    return width % STEP == 0 and height % STEP == 0

def padding_box(width, height):
    w, h = ((n + STEP - 1) // STEP * STEP for n in (width, height))
    if not (64 <= width <= 4096 and 64 <= height <= 4096 and w*h <= 16000000):
        raise ValueError('画像サイズは64～4096、余白追加後も最大1600万画素です。')
    x, y = (w-width)//2, (h-height)//2
    return (w,h), (x,y,x+width,y+height)

def pad_image(image, size, box, mask=False):
    x,y,right,bottom = box
    w,h = size
    out = Image.new('L' if mask else 'RGB', size)
    im = image.convert(out.mode)
    out.paste(im,(x,y))
    if not mask:
        if x: out.paste(im.crop((0,0,1,im.height)).resize((x,im.height)),(0,y))
        if right<w: out.paste(im.crop((im.width-1,0,im.width,im.height)).resize((w-right,im.height)),(right,y))
        if y: out.paste(out.crop((0,y,w,y+1)).resize((w,y)),(0,0))
        if bottom<h: out.paste(out.crop((0,bottom-1,w,bottom)).resize((w,h-bottom)),(0,bottom))
    return out

def encode_png(im, parameters=None):
    buf=BytesIO(); meta=PngImagePlugin.PngInfo()
    if isinstance(parameters,str): meta.add_text('parameters',parameters)
    im.save(buf,format='PNG',pnginfo=meta)
    return base64.b64encode(buf.getvalue()).decode('ascii')
