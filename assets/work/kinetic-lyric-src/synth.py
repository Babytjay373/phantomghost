import numpy as np, wave
SR=44100; T=12.0; N=int(SR*T); bpm=110; beat=60/bpm
t=np.arange(N)/SR; out=np.zeros(N)
def add(sig,at):
    i=int(at*SR); j=min(N,i+len(sig))
    if i<N: out[i:j]+=sig[:j-i]
rng=np.random.default_rng(1)
# kick every beat
k=np.arange(int(.35*SR))/SR
kick=np.sin(2*np.pi*(45*k+ 90*(1-np.exp(-k*30))/30*1))*np.exp(-k*9)
kick=np.sin(2*np.pi*np.cumsum(50+110*np.exp(-k*28))/SR)*np.exp(-k*8)
# hat on off-beats, clap on 2&4
h=np.arange(int(.08*SR))/SR; hat=rng.standard_normal(len(h))*np.exp(-h*60)*.25
hat=np.diff(np.concatenate([[0],hat]))*3
c=np.arange(int(.22*SR))/SR; clap=rng.standard_normal(len(c))*np.exp(-c*22)*.5
b=0;
while b*beat<T:
    at=b*beat
    add(kick*.9,at); add(hat,at+beat/2)
    if b%2==1: add(clap,at)
    b+=1
# bass: A minor loop A F C G, one chord per bar (4 beats), sidechained
roots=[55.0,43.65,65.41,49.0]; pad=[(220,261.63,329.63),(174.61,220,261.63),(261.63,329.63,392),(196,246.94,293.66)]
bar=4*beat
for n in range(int(T/bar)+1):
    s=n*bar; m=(t>=s)&(t<s+bar)
    if not m.any(): continue
    tt=t[m]-s; r=roots[n%4]
    env=np.minimum(tt/.02,1)*np.exp(-tt*.6)
    out[m]+=.38*np.sin(2*np.pi*r*tt)*env + .08*np.sin(2*np.pi*2*r*tt)*env
    p=sum(np.sin(2*np.pi*f*tt)+.5*np.sin(2*np.pi*f*2.003*tt) for f in pad[n%4])/6
    out[m]+=.16*p*np.minimum(tt/.4,1)*np.minimum((bar-tt)/.3,1)
# sidechain duck on kick
ph=(t%beat)/beat; out*=1-.45*np.exp(-ph*7)
# intro fade-in, end fade-out
out*=np.minimum(t/.3,1)*np.minimum((T-t)/.9,1)
out/=np.abs(out).max()/0.85
w=wave.open('beat.wav','wb'); w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
w.writeframes((out*32767).astype(np.int16).tobytes()); w.close()
