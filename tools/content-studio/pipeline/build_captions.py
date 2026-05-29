#!/usr/bin/env python3
"""Generate timed Bulgarian captions (Lora, soft back glow) and burn them into the final video."""
import subprocess, pathlib

D = pathlib.Path.home() / "drinkbring-store" / ".video" / "yoichi"
FPS, XF, LEAD, TAIL = 30, 0.4, 0.3, 0.5
PLAYW, PLAYH = 1080, 1920
MAXCHARS = 34   # per caption chunk

BEATS = [
  (1, ["shot-01a","shot-01"]),(2, ["shot-02","shot-02b"]),(3, ["shot-03a","shot-03","shot-03b"]),
  (4, ["shot-04","shot-04b"]),(5, ["shot-05","shot-05b"]),(6, ["shot-06"]),(7, ["shot-07"]),(8, ["shot-08"]),
]
# caption text per beat (written form; cleaned of spoken 'точка ком')
CAP = {
 1:"Масатака Такецуру израства в Хирошима, в род, който вари саке от два века. Но мечтае за друго питие, шотландското уиски.",
 2:"През 1918, едва на 24 години, заминава сам за Шотландия, за да открадне тайна, която никой не споделя с чужденци.",
 3:"Учи химия в университета в Глазгоу и чиракува в дестилериите Лонгморн и Хейзълбърн. Изучава малцуването, ферментацията и дестилацията, и ги описва в тетрадки, които и до днес са библията на японското уиски.",
 4:"Докато живее у семейство Коуън, се влюбва в дъщерята Рита. Женят се тайно, против волята на двете семейства, и тя напуска Шотландия завинаги, за да го последва.",
 5:"През 1934 избира малкото рибарско градче Йоичи в Хокайдо, защото студът, мъглата и торфът му напомнят за Шотландия.",
 6:"Вдига дестилерията от нулата и оставя времето да свърши останалото, година след година в дъбови бъчви.",
 7:"Днес целият свят го нарича бащата на японското уиски.",
 8:"Nikka Taketsuru.\\NВкусът на човека, който повярва пръв.",
}

def probe(p):
    return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","default=nk=1:nw=1",str(p)]).strip())

# recompute segment timeline (must match build_final.py)
segments=[]; beat_first=[]; vo=[]
for vidx, imgs in BEATS:
    v=probe(D/f"vo-{vidx:02d}.mp3"); vo.append(v)
    seg=round((LEAD+v+TAIL)/len(imgs),3); beat_first.append(len(segments))
    for img in imgs: segments.append(seg)
seg_start=[0.0]
for i in range(1,len(segments)): seg_start.append(round(seg_start[-1]+segments[i-1]-XF,3))

def chunks(text):
    out=[]; cur=""
    for w in text.split(" "):
        if cur and len(cur)+1+len(w)>MAXCHARS:
            out.append(cur); cur=w
        else:
            cur=(cur+" "+w).strip()
    if cur: out.append(cur)
    return out

def ts(t):
    h=int(t//3600); m=int((t%3600)//60); s=t%60
    return f"{h}:{m:02d}:{s:05.2f}"

events=[]
for b,(vidx,_) in enumerate(BEATS):
    bstart=seg_start[beat_first[b]]+LEAD
    dur=vo[b]
    # split on hard breaks first, then char-chunk each
    raw=CAP[vidx].split("\\N") if "\\N" in CAP[vidx] else None
    cks = [CAP[vidx]] if raw else chunks(CAP[vidx])
    weights=[max(1,len(c)) for c in cks]; tot=sum(weights)
    acc=0.0
    for c,w in zip(cks,weights):
        seg_dur=dur*w/tot
        st=bstart+acc; en=st+seg_dur; acc+=seg_dur
        text=c.replace("\\N","\\N")  # keep literal newline tag
        events.append((st,en,text))

style=("Style: Cap,Lora,58,&H00FFFFFF,&H00FFFFFF,&H64000000,&H00000000,"
       "0,0,0,0,100,100,0,0,1,3,0,2,120,120,150,1")
header=(f"[Script Info]\nScriptType: v4.00+\nPlayResX: {PLAYW}\nPlayResY: {PLAYH}\nScaledBorderAndShadow: yes\n\n"
        "[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,"
        "Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,"
        "MarginL,MarginR,MarginV,Encoding\n"+style+"\n\n[Events]\n"
        "Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n")
lines=[]
for st,en,text in events:
    lines.append(f"Dialogue: 0,{ts(st)},{ts(en)},Cap,,0,0,0,,{{\\blur7\\fad(220,220)}}{text}")
(D/"captions.ass").write_text(header+"\n".join(lines)+"\n")
print(f"{len(events)} caption events written.")

# burn
total=probe(D/"yoichi-final.mp4")
subprocess.run(["ffmpeg","-y","-loglevel","error","-i",str(D/"yoichi-final.mp4"),
    "-vf",f"subtitles={D/'captions.ass'}:fontsdir={D/'fonts'}",
    "-c:v","libx264","-preset","medium","-crf","18","-pix_fmt","yuv420p",
    "-c:a","copy",str(D/"yoichi-captioned.mp4")],check=True)
print(f"DONE -> {D}/yoichi-captioned.mp4 ({probe(D/'yoichi-captioned.mp4'):.1f}s)")
