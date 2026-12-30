from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    create_engine,
)
from sqlalchemy.orm import declarative_base, relationship, sessionmaker
from .config import get_settings

settings = get_settings()

connect_args = {"check_same_thread": False} if settings.database_url.startswith("sqlite") else {}
engine = create_engine(settings.database_url, connect_args=connect_args)
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base = declarative_base()


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    name = Column(String(255), default="")
    wake_keyword = Column(String(100), default="hey nova")
    stop_keyword = Column(String(100), default="stop recording")
    google_access_token = Column(Text, default="")
    google_refresh_token = Column(Text, default="")
    google_token_expiry = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow)

    recordings = relationship("Recording", back_populates="user", cascade="all, delete-orphan")


class Recording(Base):
    __tablename__ = "recordings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(255), default="Untitled Recording")
    audio_filename = Column(String(255), nullable=False)
    duration_seconds = Column(Float, default=0.0)
    consent_confirmed = Column(Boolean, default=False)
    consent_statement = Column(Text, default="")
    transcript = Column(Text, default="")
    summary = Column(Text, default="")
    main_points_json = Column(Text, default="[]")
    pdf_filename = Column(String(255), default="")
    processing_ms = Column(Float, default=0.0)
    created_at = Column(DateTime, default=utcnow)

    user = relationship("User", back_populates="recordings")
    calendar_drafts = relationship(
        "CalendarEventDraft", back_populates="recording", cascade="all, delete-orphan"
    )


class CalendarEventDraft(Base):
    __tablename__ = "calendar_event_drafts"

    id = Column(Integer, primary_key=True, index=True)
    recording_id = Column(Integer, ForeignKey("recordings.id"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id"), nullable=False, index=True)
    title = Column(String(255), nullable=False)
    start_iso = Column(String(64), nullable=False)
    end_iso = Column(String(64), nullable=False)
    description = Column(Text, default="")
    source_quote = Column(Text, default="")
    status = Column(String(32), default="pending")  # pending | confirmed | dismissed
    google_event_id = Column(String(255), default="")
    created_at = Column(DateTime, default=utcnow)

    recording = relationship("Recording", back_populates="calendar_drafts")


def init_db() -> None:
    Base.metadata.create_all(bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
