from __future__ import annotations

from collections.abc import Generator
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_settings
from app.utils.logger import get_logger

logger = get_logger("database")


class Base(DeclarativeBase):
    pass


def _build_engine(url: str):
    connect_args = {}
    if url.startswith("sqlite"):
        connect_args = {"check_same_thread": False, "timeout": 20}
    engine = create_engine(url, connect_args=connect_args, future=True, pool_pre_ping=True)

    if url.startswith("sqlite"):
        @event.listens_for(engine, "connect")
        def _set_sqlite_pragma(dbapi_connection, _connection_record):
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA busy_timeout=20000;")
            cursor.close()

    return engine


_engine = None
_SessionLocal = None


def get_engine():
    global _engine
    if _engine is None:
        settings = get_settings()
        url = settings.resolved_database_url
        _engine = _build_engine(url)
        logger.info("Database engine initialized (%s)", "PostgreSQL" if "postgresql" in url else "SQLite local")
    return _engine


def get_session_factory():
    global _SessionLocal
    if _SessionLocal is None:
        _SessionLocal = sessionmaker(bind=get_engine(), autoflush=False, autocommit=False, expire_on_commit=False)
    return _SessionLocal


def reset_engine(new_url: str | None = None):
    """Used by tests or database reconfiguration."""
    global _engine, _SessionLocal
    if _engine is not None:
        _engine.dispose()
    if new_url:
        _engine = _build_engine(new_url)
    else:
        _engine = None
    _SessionLocal = None


def ensure_schema_columns(engine) -> None:
    """Safely adds additive columns to existing SQLite/PostgreSQL tables without dropping data."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    is_pg = engine.dialect.name == "postgresql"

    additions: dict[str, list[tuple[str, str]]] = {
        "speaker_profiles": [
            ("enrollment_snr_db", "FLOAT DEFAULT 0.0"),
            ("voiced_duration_sec", "FLOAT DEFAULT 0.0"),
            ("quality_score", "FLOAT DEFAULT 0.0"),
        ],
        "uploaded_documents": [
            ("content_hash", "VARCHAR(64) DEFAULT ''"),
        ],
        "document_chunks": [
            ("topic_id", "VARCHAR(36)"),
            ("subtopic_id", "VARCHAR(36)"),
        ],
        "lecture_sessions": [
            ("require_teacher_approval", "BOOLEAN DEFAULT FALSE" if is_pg else "INTEGER DEFAULT 0"),
            ("visual_budget_max_cards", "INTEGER DEFAULT 3"),
            ("confidence_high_threshold", "FLOAT DEFAULT 0.78"),
            ("confidence_medium_threshold", "FLOAT DEFAULT 0.52"),
            ("manual_speaker_fallback", "BOOLEAN DEFAULT FALSE" if is_pg else "INTEGER DEFAULT 0"),
            ("active_board_index", "INTEGER DEFAULT 0"),
            ("manual_layout_overrides", "JSON DEFAULT '{}'" if not is_pg else "JSONB DEFAULT '{}'::jsonb"),
            ("audio_source_mode", "VARCHAR(32) DEFAULT 'laptop'"),
            ("wireless_pairing_id", "VARCHAR(64)"),
            ("class_id", "VARCHAR(36)"),
            ("section_id", "VARCHAR(36)"),
            ("syllabus_id", "VARCHAR(36)"),
            ("topic_id", "VARCHAR(36)"),
            ("subtopic_id", "VARCHAR(36)"),
            ("planned_concept_ids", "JSON DEFAULT '[]'" if not is_pg else "JSONB DEFAULT '[]'::jsonb"),
            ("discussed_concept_ids", "JSON DEFAULT '[]'" if not is_pg else "JSONB DEFAULT '[]'::jsonb"),
        ],
        "generated_contents": [
            ("concept_id", "VARCHAR(36)"),
            ("approval_status", "VARCHAR(32) DEFAULT 'approved'"),
        ],
        "transcript_segments": [
            ("stt_confidence", "FLOAT DEFAULT 0.0"),
        ],
        "concept_nodes": [
            ("teaching_state", "VARCHAR(32) DEFAULT 'PENDING'"),
            ("parent_concept_id", "VARCHAR(36)"),
            ("subtopic_id", "VARCHAR(36)"),
            ("teacher_explanation", "TEXT DEFAULT ''"),
            ("attached_figure_ids", "JSON DEFAULT '[]'" if not is_pg else "JSONB DEFAULT '[]'::jsonb"),
            ("associated_viz_type", "VARCHAR(40) DEFAULT ''"),
            ("is_approved", "BOOLEAN DEFAULT TRUE" if is_pg else "INTEGER DEFAULT 1"),
            ("source_scope", "VARCHAR(32) DEFAULT 'official_syllabus'"),
        ],
    }

    with engine.begin() as conn:
        for table, cols in additions.items():
            if table not in table_names:
                continue
            existing_cols = {c["name"] for c in inspector.get_columns(table)}
            for col_name, col_ddl in cols:
                if col_name not in existing_cols:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {col_ddl}"))
                    logger.info("Migrated %s.%s", table, col_name)


def init_db() -> None:
    from app.database import models  # noqa: F401

    engine = get_engine()
    Base.metadata.create_all(bind=engine)
    ensure_schema_columns(engine)


def get_db() -> Generator[Session, None, None]:
    db = get_session_factory()()
    try:
        yield db
    finally:
        db.close()


def check_db_health() -> dict[str, str]:
    try:
        engine = get_engine()
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        dialect = engine.dialect.name
        return {"status": "connected", "engine": dialect}
    except Exception as exc:
        return {"status": "error", "engine": "unknown", "detail": str(exc)}
