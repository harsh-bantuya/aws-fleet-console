import os
from dotenv import load_dotenv

load_dotenv()  # must run before crypto.py / auth.py read their env-based secrets

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from .database import Base, SessionLocal, engine
from .audit import AuditMiddleware
from .routers import accounts, ami, asg, audit, auth, billing, cost_agent, dlm, ec2, ecr, ecs, eks, exports, iam, keypairs, optimizers, permissions as permissions_router, rds, reports, route53, roles, s3, security_groups, snapshots, topology, users
from .seed import seed_roles_and_admin
from .services import audit_service, billing_service, cost_agent as cost_agent_service

Base.metadata.create_all(bind=engine)

with SessionLocal() as _db:
    seed_roles_and_admin(_db)
    audit_service.prune(_db)  # drop events older than AUDIT_RETENTION_DAYS

app = FastAPI(title="AWS Console", version="0.1.0")

origins = os.getenv("CORS_ORIGINS", "http://localhost:3000").split(",")
# Added before CORS so CORS stays outermost; audit sees every routed request, including denials.
app.add_middleware(AuditMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,  # required for the session cookie to survive cross-origin requests
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(accounts.router)
app.include_router(ec2.router)
app.include_router(asg.router)
app.include_router(ami.router)
app.include_router(snapshots.router)
app.include_router(dlm.router)
app.include_router(keypairs.router)
app.include_router(rds.router)
app.include_router(route53.router)
app.include_router(s3.router)
app.include_router(ecr.router)
app.include_router(ecs.router)
app.include_router(eks.router)
app.include_router(topology.router)
app.include_router(security_groups.router)
app.include_router(iam.router)
app.include_router(billing.router)
app.include_router(cost_agent.router)
app.include_router(optimizers.router)
app.include_router(roles.router)
app.include_router(users.router)
app.include_router(permissions_router.router)
app.include_router(reports.router)
app.include_router(audit.router)
app.include_router(exports.router)


@app.on_event("startup")
def _start_billing_sync() -> None:
    billing_service.start_auto_refresh()
    cost_agent_service.start_scheduler()


@app.get("/health")
def health():
    return {"status": "ok"}
