import math
from PIL import Image, ImageDraw, ImageFilter, ImageChops


def validate_effects(value):
    if not isinstance(value, dict): raise ValueError('マスク設定が不正です。')
    result = {'replace': bool(value.get('replace')), 'drift': bool(value.get('drift'))}
    for key, default, low, high in [('speed', 1, .1, 5), ('strength', 2, 0, 10), ('feather', 1, 0, 5)]:
        n = float(value.get(key, default))
        if not math.isfinite(n) or not low <= n <= high: raise ValueError('エフェクト設定が不正です。')
        result[key] = n
    strokes = value.get('strokes', [])
    if not isinstance(strokes, list) or len(strokes)>3000: raise ValueError('マスクが複雑すぎます。')
    result['strokes'] = []
    for s in strokes:
        mode=s['mode']; points=s['points']; radius=float(s['radius'])
        if mode not in ('replace','freeze','motion','erase','erase_replace','erase_drift') or not .001<=radius<=.25 or not 1<=len(points)<=4000: raise ValueError('ブラシ設定が不正です。')
        pts=[]
        for x,y in points:
            x,y=float(x),float(y)
            if not 0<=x<=1 or not 0<=y<=1: raise ValueError('座標が不正です。')
            pts.append((x,y))
        item=dict(mode=mode,points=pts,radius=radius)
        if mode=='motion':
            for key,low,high in [('speed',.1,5),('strength',0,10)]:
                n=float(s.get(key,result[key]))
                if not math.isfinite(n) or not low<=n<=high: raise ValueError('Motion設定が不正です。')
                item[key]=n
        result['strokes'].append(item)
    return result


def effect_map(size, config):
    import numpy as np
    w,h=size
    scale=min(1,1024/max(size)); w,h=max(1,round(w*scale)),max(1,round(h*scale))
    size=(w,h)
    mask,freeze,motion=[Image.new('L',size) for _ in range(3)]
    dx,dy=[Image.new('L',size,128) for _ in range(2)]
    speed=Image.new('L',size,round(config['speed']/5*255))
    strength=Image.new('L',size,round(config['strength']/10*255))
    for s in config['strokes']:
        pts=[(x*w,y*h) for x,y in s['points']]; r=max(1,s['radius']*min(size))
        def paint(im,val):
            d=ImageDraw.Draw(im); d.line(pts,fill=val,width=max(1,round(2*r)),joint='curve')
            for x,y in pts: d.ellipse((x-r,y-r,x+r,y+r),fill=val)
        mode=s['mode']
        if mode=='replace': paint(mask,255)
        elif mode=='freeze': paint(freeze,255)
        elif mode in ('erase','erase_replace','erase_drift'):
            if mode in ('erase','erase_replace'): paint(mask,0)
            if mode=='erase_replace': continue
            for im in (freeze,motion): paint(im,0)
            for im in (dx,dy): paint(im,128)
            for im in (speed,strength): paint(im,0)
        else:
            x,y=pts[0]; a,b=pts[-1]; length=math.hypot(a-x,b-y)
            if length:
                paint(speed,round(s.get('speed',config['speed'])/5*255)); paint(strength,round(s.get('strength',config['strength'])/10*255))
                paint(motion,255); paint(dx,round(128+127*(a-x)/length)); paint(dy,round(128+127*(b-y)/length))
    if config['feather']: mask=mask.filter(ImageFilter.GaussianBlur(config['feather']*min(size)/100))
    active=ImageChops.multiply(motion.filter(ImageFilter.GaussianBlur(max(1,min(size)*.008))),ImageChops.invert(freeze))
    if config['replace']: active=ImageChops.multiply(active,ImageChops.invert(mask))
    return np.stack([np.asarray(i) for i in (dx,dy,active,mask,speed,strength)],axis=-1)


class Effects:
    def __init__(self,size,config,base):
        import numpy as np
        import cv2
        self.config=config; self.base=np.asarray(base); self.size=size
        w,h=size
        m=cv2.resize(effect_map(size,config).astype(np.float32),size,interpolation=cv2.INTER_LINEAR)
        self.active=m[:,:,2:3]/255; self.mask=m[:,:,3:4]/255
        self.speed=m[:,:,4]/255*5
        strength=m[:,:,5]/255*10
        self.dx=(m[:,:,0]-128)/127*min(size)*strength/100
        self.dy=(m[:,:,1]-128)/127*min(size)*strength/100
        self.x,self.y=np.meshgrid(np.arange(w,dtype=np.float32),np.arange(h,dtype=np.float32))

    def frame(self,image,t):
        import numpy as np
        import cv2
        current=np.asarray(image); base=self.base if self.config['replace'] else current
        out=base
        if self.config['drift']:
            p=(t*self.speed)%1; q=(p+.5)%1; a=(1-abs(2*p-1))[:,:,None]
            def sample(phase):
                return cv2.remap(base,self.x-self.dx*phase,self.y-self.dy*phase,cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
            moved=sample(p)*a+sample(q)*(1-a)
            out=base*(1-self.active)+moved*self.active
        if self.config['replace']: out=out*(1-self.mask)+current*self.mask
        return Image.fromarray(np.clip(np.rint(out),0,255).astype(np.uint8))
