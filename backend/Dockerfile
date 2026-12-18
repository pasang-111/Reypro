FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# System deps for psycopg2 + Pillow
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    libjpeg62-turbo-dev \
    zlib1g-dev \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .

# Collect static at build time (WhiteNoise serves them)
RUN python manage.py collectstatic --noinput || true

EXPOSE 8000

# No start script file: the start command is inline, so there is nothing that can be mangled by
# Windows line endings, a missing shebang or a lost executable bit ("exec format error").
# RUN_MIGRATIONS=1 (default) migrates on boot; Render sets it to 0 and migrates in preDeployCommand.
CMD ["sh", "-c", "if [ \"${RUN_MIGRATIONS:-1}\" = \"1\" ]; then python manage.py migrate --noinput; fi; exec gunicorn config.wsgi:application --bind 0.0.0.0:${PORT:-8000} --workers ${GUNICORN_WORKERS:-2} --worker-class gthread --threads ${GUNICORN_THREADS:-4} --timeout ${GUNICORN_TIMEOUT:-60} --keep-alive 5 --max-requests 1000 --max-requests-jitter 100 --access-logfile -"]
