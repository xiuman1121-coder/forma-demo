"""Isolated CPU worker. Files are written into a private staging directory."""
import sys, json, os
import cv2 as cv
import numpy as np
import onnxruntime as ort
from rapidocr_onnxruntime import RapidOCR

cv.setNumThreads(1)
image = cv.imread(sys.argv[1])
h,w = image.shape[:2]
if h*w > 18000000:
    raise ValueError('too large')
os.chdir(sys.argv[2])
def scaled(img, edge):
    f = min(1, edge/max(h,w))
    return cv.resize(img,(round(w*f),round(h*f)),interpolation=cv.INTER_AREA)

def save(name, img):
    if not cv.imwrite(name,img,[cv.IMWRITE_JPEG_QUALITY,97]):
        raise IOError(name)

def subject():
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    net = ort.InferenceSession(os.path.join(sys.prefix,'u2netp.onnx'),opts,providers=['CPUExecutionProvider'])
    rgb = cv.resize(image,(320,320))[:,:,::-1]/255.
    x = ((rgb-[.485,.456,.406])/[.229,.224,.225]).astype('float32')
    prob = net.run(None,{net.get_inputs()[0].name:x.transpose(2,0,1)[None]})[0][0,0]
    return cv.resize(prob,(w,h))

prob = subject()
engine = RapidOCR(intra_op_num_threads=2,inter_op_num_threads=1)
small = scaled(image,1280)
rows,_ = engine(small)
items = []
mask = np.zeros((h,w),np.uint8)
for points,text,score in (rows or [])[:48]:
    if float(score)<.65 or not text.strip():
        continue
    x,y,a,b = cv.boundingRect((np.array(points)*[w/small.shape[1],h/small.shape[0]]).astype('int32'))
    pad = max(2,b//10)
    x,y = max(0,x-pad),max(0,y-pad)
    a,b = min(w-x,a+2*pad),min(h-y,b+2*pad)
    if a*b<40 or a*b>w*h*.3:
        continue
    crop = image[y:y+b,x:x+a]
    gray = cv.cvtColor(crop,cv.COLOR_BGR2GRAY)
    edge = np.median(np.r_[gray[0],gray[-1],gray[:,0],gray[:,-1]])
    threshold,ink = cv.threshold(gray,0,255,cv.THRESH_OTSU)
    if edge>threshold: ink = 255-ink
    if not .005 < np.mean(ink>0) < .65: continue
    color = np.median(crop[ink>0],axis=0)[::-1]
    region = mask[y:y+b,x:x+a]
    region[:] |= cv.dilate(ink,np.ones((max(3,b//14),)*2,np.uint8))
    items.append(dict(kind='text',text=text,color='#%02x%02x%02x'%tuple(color.astype(int)),x=x,y=y,w=a,h=b))
# Remove text before extracting independent objects, including text on the product.
clean = image.copy()
if items:
    erase = cv.dilate(mask,np.ones((5,5),np.uint8))
    patch = cv.inpaint(scaled(image,768),scaled(erase,768),4,cv.INPAINT_NS)
    patch = cv.resize(cv.GaussianBlur(patch,(5,5),1),(w,h))
    clean[erase>0]=patch[erase>0]
binary = (prob>.45).astype('uint8')
# Repeated round detail insets can merge with nearby text in saliency maps.
gray = scaled(cv.cvtColor(image,cv.COLOR_BGR2GRAY),512)
f = w/gray.shape[1]
circles = cv.HoughCircles(cv.GaussianBlur(gray,(5,5),1),cv.HOUGH_GRADIENT,1,65,
                          param1=50,param2=35,minRadius=30,maxRadius=90)
if circles is not None and items:
    for x,y,r in np.round(circles[0]*f).astype(int):
        if not any(abs(y-t['y'])<r and 0<t['x']-x-r<r for t in items): continue
        if not any(abs(x-u*f)<r*.25 and abs(y-v*f)>r and abs(r-s*f)<r*.22 for u,v,s in circles[0]): continue
        cv.circle(binary,(x,y),int(r*1.12),0,-1)
        cv.circle(binary,(x,y),r+2,1,-1)
for t in items:
    x,y,a,b = (t[k] for k in ('x','y','w','h'))
    binary[y:y+b,x:x+a]=0
binary = cv.morphologyEx(binary,cv.MORPH_CLOSE,np.ones((7,7),np.uint8))
contours,_ = cv.findContours(binary,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)
removed = np.zeros_like(mask)
for c in sorted(contours,key=cv.contourArea,reverse=True)[:6]:
    x,y,a,b = cv.boundingRect(c)
    if cv.contourArea(c)<h*w*.009 or cv.contourArea(c)>h*w*.96: continue
    if np.mean(mask[y:y+b,x:x+a]>0)>.26: continue
    if cv.contourArea(c)<a*b*.32: continue
    if any(t['kind']=='text' and x<t['x']+t['w']/2<x+a and y<t['y']+t['h']/2<y+b
           and t['w']>a*.3 for t in items): continue
    alpha = np.zeros_like(mask)
    cv.drawContours(alpha,[c],-1,255,-1)
    removed |= alpha
    alpha = cv.GaussianBlur(alpha,(5,5),1)
    name = str(len(items))+'.png'
    part = np.dstack((clean[y:y+b,x:x+a],alpha[y:y+b,x:x+a]))
    part[part[:,:,3]==0]=0
    save(name,part)
    items.append(dict(kind='object',file=name,x=x,y=y,w=a,h=b))
if removed.any():
    hole = cv.dilate(removed,np.ones((max(9,min(w,h)//55),)*2,np.uint8))
    fill = cv.inpaint(scaled(clean,512),scaled(hole,512),5,cv.INPAINT_NS)
    fill = cv.resize(cv.GaussianBlur(fill,(9,9),2),(w,h))
    blend = cv.GaussianBlur(hole,(15,15),3)[:,:,None]/255.
    clean = (clean*(1-blend)+fill*blend).astype('uint8')
save('base.jpg',clean)
if items and any(i['kind']=='text' for i in items):
    image[mask==0]=0
    save('type.png',np.dstack((image,mask)))
print(json.dumps(dict(width=w,height=h,items=items)))
