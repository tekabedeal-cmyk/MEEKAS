FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend ./backend
COPY frontend ./frontend
COPY docker-entrypoint.sh /usr/local/bin/meekas-entrypoint
RUN groupadd --system --gid 10001 appuser \
    && useradd --system --uid 10001 --gid appuser --no-create-home appuser \
    && mkdir -p /data \
    && chown -R appuser:appuser /app /data \
    && chmod +x /usr/local/bin/meekas-entrypoint

# On existing VPS bind mounts, run once before rebuilding:
#   sudo chown -R 10001:10001 /opt/meekas/app/data
USER appuser

EXPOSE 8000

ENTRYPOINT ["meekas-entrypoint"]
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "8000"]
