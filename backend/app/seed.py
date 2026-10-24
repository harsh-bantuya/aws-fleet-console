from sqlalchemy.orm import Session

from . import models
from .auth import SUPERUSER_USERNAME, SUPERUSER_PASSWORD, hash_password
from .permissions import DEFAULT_ROLES


def seed_roles_and_admin(db: Session) -> None:
    """Runs once at startup. Creates the built-in Admin role plus the starter
    Operator/Viewer roles if they don't exist yet, and — only on a brand new
    database with no users at all — creates the first Admin user from the
    SUPERUSER_USERNAME/SUPERUSER_PASSWORD env vars so there's always a way in.
    From then on, all logins are real per-user rows managed via the Users page."""
    admin_role = db.query(models.Role).filter_by(name="Admin").first()
    if admin_role is None:
        admin_role = models.Role(name="Admin", is_admin=True)
        db.add(admin_role)
        db.flush()

    for role_name, perms in DEFAULT_ROLES.items():
        role = db.query(models.Role).filter_by(name=role_name).first()
        if role is None:
            role = models.Role(name=role_name, is_admin=False)
            db.add(role)
            db.flush()
            for perm in perms:
                db.add(models.RolePermission(role_id=role.id, permission=perm))

    db.commit()

    if db.query(models.User).count() == 0:
        db.add(models.User(
            username=SUPERUSER_USERNAME,
            password_hash=hash_password(SUPERUSER_PASSWORD),
            role_id=admin_role.id,
        ))
        db.commit()
