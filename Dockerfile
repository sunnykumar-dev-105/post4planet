# syntax=docker/dockerfile:1
# Stage 1: build the web app (PWA) ------------------------------------------------
FROM node:24-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Python runtime serving the API and the built PWA ------------------------
FROM python:3.13-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1 \
    WEB_DIST=/app/web/dist EVIDENCE_ROOT=/data/evidence
# libglib/libgomp: OpenCV + ONNX Runtime (OCR). fonts-dejavu: synthetic-document experiments.
RUN apt-get update && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 fonts-dejavu-core curl \
    && rm -rf /var/lib/apt/lists/* && useradd --create-home --uid 10001 app
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install -r requirements.txt
COPY backend/ ./
COPY research/ /app/research/
COPY --from=web /web/dist /app/web/dist
RUN ALLOW_EPHEMERAL_SECRET_KEY=1 python manage.py collectstatic --noinput \
    && mkdir -p /data/evidence && chown -R app:app /data /app
COPY deploy/entrypoint.sh /entrypoint.sh
USER app
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fsS http://127.0.0.1:8000/api/health/ || exit 1
ENTRYPOINT ["sh", "/entrypoint.sh"]
CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "2", "--threads", "4", "--timeout", "120"]
