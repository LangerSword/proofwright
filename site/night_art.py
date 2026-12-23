from PIL import Image,ImageDraw
import random,math
from pathlib import Path
rng=random.Random(56)
im=Image.new('RGBA',(2048,940));d=ImageDraw.Draw(im);ink=(250,248,222)
for i in range(580):
 x=rng.randrange(2048);y=rng.randrange(780);r=rng.choice([1,1,1,2]);d.ellipse((x-r,y-r,x+r,y+r),ink+(rng.randint(60,213),))
for side in [0,1]:
 for layer in range(4):
  ph=rng.random()*5
  def wave(x):return 465+93*layer+min(x,730)*.47+sum(a*math.sin(x*b+ph) for a,b in [(51,.014),(20,.033),(7,.103),(2,.45)])
  for x in range(950):
   y=wave(x);xx=2047-x if side else x
   d.line((xx,y,xx,940),(0,0,0,0));d.line((xx,y,xx,y+2),ink+(190,))
   if x%4==0:
    for k in range(5):
     yy=y+k*31+rng.randint(0,9);d.line((xx,yy,xx+(10 if side else -10),yy+rng.randint(12,29)),ink+(max(14,138-22*k),),1)
  if layer==2:
   for x in range(1,472,8):
    y=wave(x)+9;h=rng.randrange(21,116)*(1-x/650);xx=2047-x if side else x
    d.line((xx,y,xx,y-h),ink+(190,));
    for j in range(1,int(h),2):
     w=rng.random()*j*.19;yy=y-h+j;d.line((xx-w,yy+w,xx,yy,xx+w,yy+w),ink+(165,))
im.save(Path(__file__).parent/'dist/night.webp',lossless=True)