#!/usr/bin/env bash
# Build the Yoichi/Nikka origin-story video: Ken Burns on each still, then concat.
# Silent first cut (VO + music layered later).
set -euo pipefail
cd "$(dirname "$0")"

W=1080; H=1920; FPS=30; DUR=4            # 4s per shot, 9:16
FRAMES=$((FPS*DUR))
mkdir -p clips

# Per-shot Ken Burns moves (subtle, documentary). z = zoom expr, x/y = pan.
# 1 push-in center, 2 push-in, 3 pan-right, 4 push-in, 5 tilt-up, 6 pan-right(dolly), 7 push-in, 8 zoom-out reveal
zexpr=(
  "min(zoom+0.0009,1.18)"
  "min(zoom+0.0009,1.18)"
  "min(zoom+0.0007,1.14)"
  "min(zoom+0.0009,1.18)"
  "min(zoom+0.0008,1.16)"
  "min(zoom+0.0007,1.14)"
  "min(zoom+0.0010,1.20)"
  "if(eq(on,0),1.18,max(zoom-0.0009,1.0))"
)
xexpr=(
  "iw/2-(iw/zoom/2)"
  "iw/2-(iw/zoom/2)"
  "(iw-iw/zoom)*on/$FRAMES"
  "iw/2-(iw/zoom/2)"
  "iw/2-(iw/zoom/2)"
  "(iw-iw/zoom)*on/$FRAMES"
  "iw/2-(iw/zoom/2)"
  "iw/2-(iw/zoom/2)"
)
yexpr=(
  "ih/2-(ih/zoom/2)"
  "ih/2-(ih/zoom/2)"
  "ih/2-(ih/zoom/2)"
  "ih/2-(ih/zoom/2)"
  "(ih-ih/zoom)*(1-on/$FRAMES)"
  "ih/2-(ih/zoom/2)"
  "ih/2-(ih/zoom/2)"
  "ih/2-(ih/zoom/2)"
)

for i in $(seq 1 8); do
  n=$(printf "%02d" "$i")
  idx=$((i-1))
  echo "Ken Burns shot-$n ..."
  ffmpeg -y -loglevel error -loop 1 -i "shot-$n.png" -t $DUR -r $FPS \
    -filter_complex "scale=$W:$H:force_original_aspect_ratio=increase,crop=$W:$H,scale=5400:9600,zoompan=z='${zexpr[$idx]}':x='${xexpr[$idx]}':y='${yexpr[$idx]}':d=$FRAMES:s=${W}x${H}:fps=$FPS,format=yuv420p" \
    -c:v libx264 -preset medium -crf 18 "clips/clip-$n.mp4"
done

# Concatenate with 0.4s crossfades between shots
echo "Concatenating with crossfades ..."
inputs=(); for i in $(seq 1 8); do n=$(printf "%02d" "$i"); inputs+=(-i "clips/clip-$n.mp4"); done

# Build xfade chain
fc=""; prev="0:v"; offset=0; xf=0.4
for i in $(seq 1 7); do
  offset=$(python3 -c "print(round($DUR*$i - $xf*$i,3))")
  cur="$i:v"
  if [ "$i" -eq 1 ]; then
    fc="[$prev][$cur]xfade=transition=fade:duration=$xf:offset=$offset[v$i];"
    prev="v$i"
  else
    fc="$fc[$prev][$cur]xfade=transition=fade:duration=$xf:offset=$offset[v$i];"
    prev="v$i"
  fi
done
fc="${fc%;}"

ffmpeg -y -loglevel error "${inputs[@]}" -filter_complex "$fc" -map "[$prev]" \
  -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p yoichi-silent.mp4

echo "Done -> $(pwd)/yoichi-silent.mp4"
ffprobe -v error -show_entries format=duration -of default=nk=1:nw=1 yoichi-silent.mp4
