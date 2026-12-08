# Música de fondo original (sintetizada, libre de derechos): pad suave + arpegio tipo marimba. Uso: musica.py <seg> <salida.wav> [variante]
import numpy as np, wave, sys
SR=44100; DUR=float(sys.argv[1]) if len(sys.argv)>1 else 660
OUTF=sys.argv[2] if len(sys.argv)>2 else 'musica.wav'; VAR=int(sys.argv[3]) if len(sys.argv)>3 else 0
BPM=84; beat=60/BPM; bar=4*beat
n=lambda m: 440*2**((m-69)/12)
prog=[[48,55,59,64],[45,52,57,60],[41,48,53,57],[43,50,55,59]]  # Cmaj7 Am7 Fmaj7 G
TR=[0,2,-3,5,-1,3,-2,4][VAR%8]; prog=[[m+TR for m in c] for c in prog]; prog=prog[VAR%4:]+prog[:VAR%4]
T=int(DUR*SR); out=np.zeros((T,2))
rng=np.random.default_rng(4+VAR)
def env(L,a,r):
    e=np.ones(L); A=int(a*SR); R=int(r*SR)
    e[:A]=np.linspace(0,1,A); e[-R:]*=np.linspace(1,0,R); return e
t_bar=0.0; k=0
while t_bar<DUR:
    ch=prog[k%4]; L=int(2*bar*SR); s0=int(t_bar*SR)
    tt=np.arange(L)/SR
    pad=np.zeros(L)
    for m in ch:
        f=n(m)
        for det in (-0.12,0.12): pad+=np.sin(2*np.pi*f*(1+det/100)*tt)+0.3*np.sin(2*np.pi*2*f*tt)
    pad*=env(L,1.2,1.4)*0.035
    # arpegio
    arp=np.zeros(L); pat=[0,2,1,3,2,1,3,2]
    for i in range(16):
        st=int(i*beat/2*SR); m=ch[pat[i%8]]+12; Ln=int(0.9*SR); 
        if st+Ln>L: Ln=L-st
        tn=np.arange(Ln)/SR; f=n(m)
        tone=(np.sin(2*np.pi*f*tn)+0.25*np.sin(2*np.pi*3.01*f*tn))*np.exp(-tn*5.5)
        arp[st:st+Ln]+=tone*(0.05 if i%4==0 else 0.032)
    bass=np.sin(2*np.pi*n(ch[0]-12)*tt)*env(L,0.05,0.6)*np.exp(-tt*0.4)*0.07
    seg=np.stack([pad+bass+arp*0.8,pad+bass+arp*1.1],1)
    e=min(T,s0+L); out[s0:e]+=seg[:e-s0]
    t_bar+=2*bar; k+=1
# eco suave
d=int(0.36*SR); out[d:]+=0.25*out[:-d]
# fade in/out
fi=int(3*SR); out[:fi]*=np.linspace(0,1,fi)[:,None]; fo=int(5*SR); out[-fo:]*=np.linspace(1,0,fo)[:,None]
out/=np.abs(out).max()*1.12
w=wave.open(OUTF,'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((out*32767).astype('<i2').tobytes()); w.close()
print('ok',DUR)
