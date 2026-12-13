import cv2 as cv
import numpy as np
import base64

def decode(data, flags):
    return cv.imdecode(np.frombuffer(base64.b64decode(data.split(',')[-1]),np.uint8),flags)

def segment(img,rect,strokes,lasso=None):
    h,w=img.shape[:2]; x,y,rw,rh=map(int,rect)
    if not (0<=x<w and 0<=y<h and rw>0 and rh>0 and x+rw<=w and y+rh<=h and (lasso is not None or rw*rh<w*h)):
        raise ValueError('画像全体ではなく対象を囲んでください')
    mask=np.zeros((h,w),np.uint8); mask[y:y+rh,x:x+rw]=cv.GC_PR_FGD
    allowed=None
    if lasso is not None:
        pts=np.asarray(lasso,dtype=np.int32)
        if pts.ndim!=2 or pts.shape[1]!=2 or len(pts)<3 or np.any(pts<0) or np.any(pts[:,0]>=w) or np.any(pts[:,1]>=h):
            raise ValueError('投げ縄の範囲が不正です')
        allowed=np.zeros((h,w),np.uint8)
        cv.fillPoly(allowed,[pts],1)
        if not np.any(allowed) or np.all(allowed):
            raise ValueError('画像全体ではなく対象を囲んでください')
        mask[:]=0
        mask[allowed!=0]=cv.GC_PR_FGD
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
    if allowed is not None: mask[allowed==0]=cv.GC_BGD
    if not np.any(mask%2) or not np.any(mask%2==0): raise ValueError('前景と背景の両方を指定してください')
    bg=np.zeros((1,65),np.float64); fg=bg.copy()
    cv.grabCut(img,mask,None,bg,fg,3,cv.GC_INIT_WITH_MASK)
    return (mask%2*255).astype(np.uint8)


def remove_background(image, blur=0, shrink=0, white=False):
    from PIL import Image
    rgba = np.array(image.convert('RGBA'))
    h, w = rgba.shape[:2]
    if min(h,w)<3: raise ValueError('画像が小さすぎます。')
    if np.any(rgba[:,:,3]<255):
        alpha = rgba[:,:,3].copy()
    else:
        rgb = rgba[:,:,:3].copy()
        # Estimate the flat background from the dominant outer-edge colour.
        border = np.concatenate((rgb[0], rgb[-1], rgb[1:-1,0], rgb[1:-1,-1]))
        bins = border.astype(np.int32) // 16
        keys = bins[:,0]*256 + bins[:,1]*16 + bins[:,2]
        dominant = np.bincount(keys, minlength=4096).argmax()
        colour = np.median(border[keys == dominant], axis=0)
        distance = np.max(np.abs(rgb.astype(np.float32)-colour), axis=2)

        def connected_to_border(candidate):
            # A connected white region inside the subject is not a background seed.
            padded = np.pad(candidate.astype(np.uint8), 1, constant_values=1)
            cv.floodFill(padded, None, (0,0), 2, flags=4)
            return padded[1:-1,1:-1] == 2

        probable_bg = connected_to_border(distance <= 30)
        sure_bg = connected_to_border(distance <= 8)
        if not np.any(sure_bg):
            raise ValueError('背景を検出できませんでした。')
        if not np.any(distance > 30):
            raise ValueError('前景を検出できませんでした。')
        mask = np.full((h,w), cv.GC_PR_FGD, np.uint8)
        mask[probable_bg] = cv.GC_PR_BGD
        mask[(distance <= 8) & ~probable_bg] = cv.GC_FGD
        # Keep hard background seeds away from antialiased boundaries.
        core = cv.erode(sure_bg.astype(np.uint8), np.ones((3,3),np.uint8)) != 0
        mask[core if np.any(core) else sure_bg] = cv.GC_BGD
        if not np.any(mask % 2):
            raise ValueError('前景を検出できませんでした。')
        bg = np.zeros((1,65), np.float64); fg = bg.copy()
        cv.grabCut(cv.cvtColor(rgb,cv.COLOR_RGB2BGR),mask,None,bg,fg,3,cv.GC_INIT_WITH_MASK)
        alpha = (mask % 2 * 255).astype(np.uint8)
    if shrink:
        alpha = cv.erode(alpha, cv.getStructuringElement(cv.MORPH_ELLIPSE,(2*shrink+1,2*shrink+1)))
    if blur:
        alpha = cv.GaussianBlur(alpha,(2*blur+1,2*blur+1),0)
    alpha = np.minimum(alpha, rgba[:,:,3])
    if white:
        # Remove white matte only at the foreground boundary, not inside the object.
        edge = (alpha>0) & (cv.erode(alpha,np.ones((3,3),np.uint8))<255)
        a = np.maximum(alpha[edge].astype(np.float32)/255, 0.01)[:,None]
        rgba[:,:,:3][edge] = np.clip((rgba[:,:,:3][edge].astype(np.float32)-255*(1-a))/a,0,255).astype(np.uint8)
    if not np.any(alpha):
        raise ValueError('前景を検出できませんでした。')
    if np.all(alpha == 255):
        raise ValueError('背景を除去できませんでした。')
    rgba[:,:,3] = alpha
    return Image.fromarray(rgba)
