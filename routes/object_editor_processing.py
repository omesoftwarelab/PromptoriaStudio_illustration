import cv2 as cv
import numpy as np
import base64

def decode(data, flags):
    return cv.imdecode(np.frombuffer(base64.b64decode(data.split(',')[-1]),np.uint8),flags)

def segment(img,rect,strokes):
    h,w=img.shape[:2]; x,y,rw,rh=map(int,rect)
    if not (0<=x<w and 0<=y<h and rw>0 and rh>0 and x+rw<=w and y+rh<=h and rw*rh<w*h):
        raise ValueError('画像全体ではなく対象を囲んでください')
    mask=np.zeros((h,w),np.uint8); mask[y:y+rh,x:x+rw]=cv.GC_PR_FGD
    initial=mask.copy()
    for s in strokes:
        pts=[tuple(map(int,p)) for p in s['points']]; radius=max(1,int(s['size']/2)); value=cv.GC_FGD if s['mode']=='fg' else cv.GC_BGD
        if not pts: continue
        if s['mode']=='erase':
            area=np.zeros_like(mask)
            cv.circle(area,pts[0],radius,1,-1)
            for a,b in zip(pts,pts[1:]): cv.line(area,a,b,1,2*radius)
            mask[area!=0]=initial[area!=0]
        else:
            cv.circle(mask,pts[0],radius,value,-1)
            for a,b in zip(pts,pts[1:]): cv.line(mask,a,b,value,2*radius)
    if not np.any(mask%2) or not np.any(mask%2==0): raise ValueError('前景と背景の両方を指定してください')
    bg=np.zeros((1,65),np.float64); fg=bg.copy()
    cv.grabCut(img,mask,None,bg,fg,3,cv.GC_INIT_WITH_MASK)
    return (mask%2*255).astype(np.uint8)
