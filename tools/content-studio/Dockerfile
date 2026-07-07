# DrinkBring Content Studio render worker.
# Build context = this directory (tools/content-studio). On Railway set the
# service's Root Directory to `tools/content-studio` so this Dockerfile is used.
FROM python:3.12-slim

# ffmpeg (+ ffprobe) drives the whole video assembly; fontconfig lets libass
# find the caption font the pipeline drops next to the subtitle file.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg fontconfig \
 && rm -rf /var/lib/apt/lists/*

# Lay the tree out so generate.py's REPO (= content-studio/../..) resolves to a
# writable /app, where it writes public/studio/jobs/<job>/final.mp4.
WORKDIR /app/tools/content-studio

# Python deps first, for layer caching.
COPY worker/requirements.txt worker/requirements.txt
RUN pip install --no-cache-dir -r worker/requirements.txt

# Pipeline + assets + worker (.dockerignore trims what the render never touches).
COPY . .

RUN mkdir -p /app/public/studio/jobs

ENV PYTHONUNBUFFERED=1
EXPOSE 8080
# Railway injects $PORT; fall back to 8080 for local `docker run`.
CMD ["sh", "-c", "uvicorn worker.server:app --host 0.0.0.0 --port ${PORT:-8080}"]
