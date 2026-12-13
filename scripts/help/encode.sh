#!/bin/sh
# Turns the output of capture.cjs into the files the Help pages use (needs ffmpeg with libwebp and libx264):
#   public/help/img/<name>.webp, public/help/video/<name>.mp4 and a poster frame <name>.jpg.
#   sh scripts/help/encode.sh <capture output folder> <repository folder>
set -eu
IN=$1; REPO=$2
mkdir -p "$REPO/public/help/img" "$REPO/public/help/video"
for f in "$IN"/img/*.png; do
  [ -e "$f" ] || continue
  n=$(basename "$f" .png)
  ffmpeg -loglevel error -y -i "$f" -c:v libwebp -quality 82 -compression_level 6 "$REPO/public/help/img/$n.webp"
done
for d in "$IN"/video/*/; do
  [ -e "$d/list.txt" ] || continue
  n=$(basename "$d")
  ( cd "$d" && ffmpeg -loglevel error -y -f concat -safe 0 -i list.txt \
      -vf "fps=30,scale='min(1280,iw)':-2:flags=lanczos,format=yuv420p" -c:v libx264 -crf 24 -preset slow -tune stillimage -movflags +faststart -an "$REPO/public/help/video/$n.mp4" )
  ffmpeg -loglevel error -y -ss 0.3 -i "$REPO/public/help/video/$n.mp4" -frames:v 1 -q:v 4 "$REPO/public/help/video/$n.jpg"
done
du -sh "$REPO/public/help/img" "$REPO/public/help/video"
