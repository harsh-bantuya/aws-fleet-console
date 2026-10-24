# AWS Console

A centralized dashboard for managing EC2 instances across multiple AWS accounts and regions.

- `backend/` — FastAPI service holding encrypted per-account access keys, fanning out
  EC2 calls (list / start / stop) across every registered account and region in parallel.
- `frontend/` — Next.js + Tailwind dashboard: account sidebar, aggregated instance table,
  start/stop actions.

## Quick start

1. Follow `backend/README.md` to get the API running on `:8000`.
2. Follow `frontend/README.md` to get the dashboard running on `:3000`.
3. Add your first AWS account from the sidebar — you'll need an access key pair scoped
   to the EC2 permissions listed in `backend/README.md`.

## Running with Docker

Each app has its own `Dockerfile`, and a `docker-compose.yml` at the root wires them
together.

```bash
# generate a key and drop it in a .env file next to docker-compose.yml
python3 -c "from cryptography.fernet import Fernet; print('ENCRYPTION_KEY=' + Fernet.generate_key().decode())" > .env

docker compose up --build
```

- Backend: http://localhost:8000 (docs at `/docs`), SQLite data persisted in the
  `backend_data` named volume so it survives container restarts.
- Frontend: http://localhost:3000, built with `NEXT_PUBLIC_API_BASE` baked in at build
  time (Next.js inlines `NEXT_PUBLIC_*` vars into the client bundle, so this can't be
  swapped at container-start time — rebuild with a different `--build-arg` if the
  backend moves).

To build and run an image standalone instead of through compose:

```bash
# backend
docker build -t aws-console-backend ./backend
docker run -p 8000:8000 -e ENCRYPTION_KEY=<your-key> aws-console-backend

# frontend
docker build -t aws-console-frontend --build-arg NEXT_PUBLIC_API_BASE=http://localhost:8000 ./frontend
docker run -p 3000:3000 aws-console-frontend
```

## Where this goes next

This scaffold covers EC2 (list, start, stop) as the first service, as agreed. The
account/credential model and the aggregation pattern in `aws_service.py` are written so
adding another service (S3, RDS, VPC) is mostly a new router + a new `*_service.py`
module that reuses the same per-account boto3 client builder — not a rearchitecture.
