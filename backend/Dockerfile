FROM python:3.12-slim

WORKDIR /app

# Keep image layers small and avoid writing .pyc/__pycache__ into the container
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY app ./app

EXPOSE 8000

# ENCRYPTION_KEY and DATABASE_URL are expected to be passed in at runtime
# (docker run -e / --env-file, or via docker-compose), not baked into the image.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
