import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, model_validator
from typing_extensions import Annotated

Password = Annotated[str, StringConstraints(min_length=12, max_length=128)]


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int


class UserCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: Password
    role: Literal["supervisor", "staff"]


class UserUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    is_active: bool | None = None
    role: Literal["supervisor", "staff"] | None = None


class UserRead(BaseModel):
    id: uuid.UUID
    full_name: str
    email: EmailStr
    role: str
    is_active: bool
    created_at: datetime


class SiteCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    address: str = Field(min_length=3, max_length=500)
    description: str | None = Field(default=None, max_length=4000)


class SiteUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    address: str | None = Field(default=None, min_length=3, max_length=500)
    description: str | None = Field(default=None, max_length=4000)
    is_active: bool | None = None


class SiteRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    address: str
    description: str | None
    is_active: bool


class QuestionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    prompt: str
    question_type: str
    options: list[str]
    required: bool
    position: int


class TemplateCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=4000)


class TemplateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    description: str | None = Field(default=None, max_length=4000)
    is_active: bool | None = None


class QuestionCreate(BaseModel):
    prompt: str = Field(min_length=2, max_length=500)
    question_type: Literal["text", "boolean", "number", "choice"] = "text"
    options: list[str] = Field(default_factory=list, max_length=50)
    required: bool = True
    position: int = Field(ge=0)

    @model_validator(mode="after")
    def validate_choice_options(self) -> "QuestionCreate":
        if self.question_type == "choice" and not self.options:
            raise ValueError("Choice questions require at least one option")
        if self.question_type != "choice" and self.options:
            raise ValueError("Options are only valid for choice questions")
        return self


class TemplateRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    description: str | None
    is_active: bool
    questions: list[QuestionRead]


class InspectionCreate(BaseModel):
    site_id: uuid.UUID
    template_id: uuid.UUID | None = None
    assignee_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)


class ResponseInput(BaseModel):
    question_id: uuid.UUID
    value: Any = None


class InspectionUpdate(BaseModel):
    base_version: int = Field(gt=0)
    title: str | None = Field(default=None, min_length=2, max_length=200)
    observations: str | None = Field(default=None, max_length=20000)
    responses: list[ResponseInput] | None = None


class InspectionRead(BaseModel):
    id: uuid.UUID
    site_id: uuid.UUID
    site_name: str
    site_address: str
    site_description: str | None
    template_id: uuid.UUID | None
    assignee_id: uuid.UUID
    assignee_name: str
    title: str
    status: str
    observations: str
    correction_notes: str | None
    version: int
    updated_at: datetime
    responses: list[dict[str, Any]]


class ReviewRequest(BaseModel):
    correction_notes: str | None = Field(default=None, max_length=4000)


class ReopenRequest(BaseModel):
    reason: str = Field(min_length=5, max_length=4000)


class SyncInspectionPayload(BaseModel):
    observations: str = Field(max_length=20000)
    responses: list[ResponseInput] = Field(default_factory=list)
    local_updated_at: datetime
    submit: bool = False


class SyncOperationInput(BaseModel):
    operation_id: uuid.UUID
    inspection_id: uuid.UUID
    base_version: int = Field(gt=0)
    payload: SyncInspectionPayload


class SyncBatchRequest(BaseModel):
    operations: list[SyncOperationInput] = Field(min_length=1, max_length=50)


class ConflictResolutionRequest(BaseModel):
    choice: Literal["server", "client"]
    expected_version: int = Field(gt=0)
    merged_payload: SyncInspectionPayload | None = None


class DashboardRead(BaseModel):
    total_inspections: int
    assigned: int
    in_progress: int
    submitted: int
    approved: int
    rejected: int
    offline_pending: int = 0


class SyncHistoryRead(BaseModel):
    operation_id: uuid.UUID
    inspection_id: uuid.UUID | None
    status: str
    detail: dict[str, Any]
    created_at: datetime

