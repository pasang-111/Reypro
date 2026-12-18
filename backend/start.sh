
#!/bin/sh
# Container start. Migrations run here only when RUN_MIGRATIONS=1 (the default, so docker-compose
# keeps working). On Render set RUN_MIGRATIONS=0 and let preDeployCommand migrate once per deploy,
# so restarts and scale-outs come up in seconds instead of re-running migrate on every boot.
set -e
if [ "${RUN_MIGRATIONS:-1}" = "1" ]; then
  python manage.py migrate --noinput
fi
# gthread: 2 processes x 4 threads handle slow I/O (DB, image reads) without one request blocking
# everything the way the old 3 sync workers did. Recycling workers keeps memory flat on small plans.
exec gunicorn config.wsgi:application \
  --bind 0.0.0.0:${PORT:-8000} \
  --workers ${GUNICORN_WORKERS:-2} \
  --worker-class gthread \
  --threads ${GUNICORN_THREADS:-4} \
  --timeout ${GUNICORN_TIMEOUT:-60} \
  --keep-alive 5 \
  --max-requests 1000 --max-requests-jitter 100 \
  --access-logfile -
