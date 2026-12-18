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

# start.sh: optional migrate (RUN_MIGRATIONS) then gunicorn (gthread)
RUN chmod +x /app/start.sh
CMD ["/app/start.sh"]
