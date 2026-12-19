import numpy as np, wave
SR=44100; T=16.0; N=int(SR*T); BPM=120; B=60/BPM; S16=B/4
rng=np.random.default_rng(7); out=np.zeros(N); t=np.arange(N)/SR
def add(sig,at,g=1.0):
    i=int(at*SR)
    if i>=N or i<0: return
    j=min(N,i+len(sig)); out[i:j]+=sig[:j-i]*g
def env(n,d): return np.exp(-np.arange(n)/SR*d)
# drums
n=int(.4*SR); k=np.arange(n)/SR
kick=np.sin(2*np.pi*np.cumsum(48+120*np.exp(-k*30))/SR)*np.exp(-k*7.5)
n=int(.2*SR); clap=rng.standard_normal(n)*env(n,20)
clap=np.convolve(clap,np.ones(6)/6,'same')*.6
n=int(.06*SR); hat=np.diff(np.r_[0,rng.standard_normal(n)])*env(n,70)*.35
n=int(.25*SR); kk=np.arange(n)/SR
conga=np.sin(2*np.pi*np.cumsum(190+60*np.exp(-kk*40))/SR)*env(n,16)*.5
bell=lambda f:(np.sin(2*np.pi*f*np.arange(int(.5*SR))/SR)+.5*np.sin(2*np.pi*f*2.76*np.arange(int(.5*SR))/SR))*env(int(.5*SR),9)*.15
# karplus-strong pluck
def pluck(f,dur=.7,bright=.996):
    n=int(dur*SR); p=int(SR/f); buf=rng.uniform(-1,1,p); y=np.zeros(n)
    for i in range(n):
        y[i]=buf[i%p]; buf[i%p]=bright*.5*(buf[i%p]+buf[(i+1)%p])
    return y*np.exp(-np.arange(n)/SR*2.2)
C=lambda m:440*2**((m-69)/12)
prog=[(48,[60,64,67,72]),(45,[57,60,64,69]),(41,[53,57,60,65]),(43,[55,59,62,67])]  # C Am F G
pat_conga=[0,3,6,8,11,14]   # tresillo-ish
pat_arp=[0,2,3,5,7,8,10,12,14,15]
nb=int(T/(4*B))
cache={}
def pl(m):
    if m not in cache: cache[m]=pluck(C(m))
    return cache[m]
for bar in range(nb):
    s=bar*4*B; root,ch=prog[bar%4]
    full= bar>=1
    # kick: four on floor from bar 1; bar 0 sparse
    for b in range(4):
        if full or b==0: add(kick,s+b*B,.9)
    for b in (1,3): 
        if full: add(clap,s+b*B,.55)
    if full:
        for i in range(16):
            add(hat,s+i*S16+ (S16*.5 if False else 0), .55 if i%4==2 else .25)
        for i in pat_conga: add(conga,s+i*S16,.7)
        for j,i in enumerate(pat_arp): add(pl(ch[j%4]+12*(j%3==2)),s+i*S16,.28)
        # bass: root on 1, and-of-2, 4
        for at,l in ((0,1),(5,1),(10,1),(14,0.5)):
            m=root-12 if l==1 else root-5
            n=int(.4*SR); kk=np.arange(n)/SR
            add((np.sin(2*np.pi*C(m)*kk)+.3*np.sin(2*np.pi*2*C(m)*kk))*np.minimum(kk/.01,1)*np.exp(-kk*4),s+at*S16,.5)
    else:
        for j,i in enumerate([0,4,8,12]): add(pl(ch[j]),s+i*S16,.35)
        add(bell(C(84)),s+B*3,.5)
    # sustained pad
    m=(t>=s)&(t<s+4*B); tt=t[m]-s
    pad=sum(np.sin(2*np.pi*C(x)*tt)+.4*np.sin(2*np.pi*C(x)*1.004*tt) for x in ch[:3])/6
    out[m]+=.12*pad*np.minimum(tt/.3,1)*np.minimum((4*B-tt)/.25,1)
# whooshes into each wipe (boundaries every 2s, wipe covers b-.3..b+.4)
for bnd in range(2,16,2):
    n=int(.55*SR); w=rng.standard_normal(n); r=np.arange(n)/n
    # crude sweep: moving-average filter whose width shrinks (brightens)
    y=np.zeros(n); 
    for seg in range(10):
        a,b_=int(seg*n/10),int((seg+1)*n/10); wd=max(2,int(40-seg*3.6))
        y[a:b_]=np.convolve(w,np.ones(wd)/wd,'same')[a:b_]
    add(y*np.sin(np.pi*r)**1.5*1.4,bnd-.35,.5)
# impact on end card at 14.0
n=int(2.0*SR); k=np.arange(n)/SR
boom=np.sin(2*np.pi*np.cumsum(70*np.exp(-k*1.2)+30)/SR)*np.exp(-k*2.2)
crash=np.diff(np.r_[0,rng.standard_normal(n)])*np.exp(-k*3)*.3
add(boom*1.1+crash,14.0,.9)
for f in (C(72),C(76),C(79),C(84)): add(pluck(f,1.8,.9985),14.02,.3)
# sparse the final bar: pull drums back after 14.8 via fade
out*=np.minimum(t/.1,1)*np.minimum((T-t)/.7,1)
# sidechain pad slightly, soft limit
ph=(t%B)/B; out*=1-.25*np.exp(-ph*8)
out=np.tanh(out*1.4); out/=np.abs(out).max()/.9
w=wave.open('ghana-beat.wav','wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((out*32767).astype(np.int16).tobytes()); w.close()
