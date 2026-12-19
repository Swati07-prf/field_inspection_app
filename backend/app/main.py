import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import RequestResponseEndpoint
from starlette.requests import Request
from starlette.responses import Response
from sqlalchemy import text

from app.config import get_settings
from app.database import engine
from app.dependencies import DbSession
from app.routers import attachments, auth, dashboard, inspections, reports, sites, sync, templates, users

settings = get_settings()
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("field_inspection.api")


@asynccontextmanager
async def lifespan(_: FastAPI):
    logger.info("Starting Field Inspection API in %s mode", settings.app_env)
    yield
    engine.dispose()


app = FastAPI(
    title="Field Inspection Management API",
    version="1.0.0",
    description="Role-secured field inspection and offline synchronization API.",
    docs_url="/docs" if settings.app_env == "development" else None,
    redoc_url=None,
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "If-Match", "Idempotency-Key"],
)

for api_router in (
    auth.router,
    users.router,
    sites.router,
    templates.router,
    inspections.router,
    attachments.router,
    dashboard.router,
    sync.router,
    reports.router,
):
    app.include_router(api_router)


@app.get("/health", tags=["health"])
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/ready", tags=["health"])
def readiness_check(db: DbSession) -> dict[str, str]:
    db.execute(text("SELECT 1"))
    return {"status": "ready", "database": "connected"}


@app.middleware("http")
async def log_request(request: Request, call_next: RequestResponseEndpoint) -> Response:
    response = await call_next(request)
    logger.info(
        "request method=%s path=%s status=%s",
        request.method,
        request.url.path,
        response.status_code,
    )
    return response
