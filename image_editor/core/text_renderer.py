from PIL import Image, ImageDraw, ImageFont

def render_text(text, font_path, font_size, fill=(255, 255, 255, 255)):
    """文字を透過RGBA画像として描画する基本関数。"""
    font = ImageFont.truetype(font_path, int(font_size))
    probe = Image.new("RGBA", (1, 1))
    draw = ImageDraw.Draw(probe)
    bounds = draw.textbbox((0, 0), text, font=font, stroke_width=0)
    width = max(1, bounds[2] - bounds[0])
    height = max(1, bounds[3] - bounds[1])
    image = Image.new("RGBA", (width + 4, height + 4), (0, 0, 0, 0))
    ImageDraw.Draw(image).text((2 - bounds[0], 2 - bounds[1]), text, font=font, fill=fill)
    return image
