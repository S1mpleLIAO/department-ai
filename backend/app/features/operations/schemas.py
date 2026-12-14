from datetime import date
from typing import Annotated, Literal
from uuid import UUID
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

Label = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Note = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=8000)]
Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
Parts = Annotated[list[Label], Field(max_length=256)]
Condition = Literal["可用","待核实","故障"]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Node(Input):
    name: Label
    site: Label
    parts: Parts | None = None
    revision: int = Field(default=0, ge=0)


class Evidence(Input):
    name: Label
    data: str = Field(max_length=2_800_000)


class StagedEvidence(Input):
    name: Label
    upload_id: UUID


class Step(Input):
    operator: Label
    performed: AwareDatetime
    body: Note
    next_step: Short = ""
    owner_name: Short = ""
    parts: Parts | None = None
    images: list[Evidence | StagedEvidence] = Field(default_factory=list)


class StepUpdate(Step):
    record_title: Short = ""


class Ticket(Step):
    node_id: UUID
    title: Label
    owner_name: Label
    next_step: Label


class TicketEdit(Input):
    title: Label
    owner_name: Label
    next_step: Label
    last_step: UUID


class Material(Input):
    name: Label
    measure: Label
    tracked: bool
    note: Short = ""


class Unit(Input):
    serial: Short = ""
    vendor: Short = ""
    warranty_end: date | None = None
    revision: int = Field(ge=1)


class Movement(Input):
    id: UUID
    material_id: UUID
    kind: Literal["期初","入库","领用","故障交回","送修","原件修回","厂家换新","盘盈","盘亏","状态核实","冲销"]
    qty: int = Field(ge=1,le=9999)
    condition: Condition = "待核实"
    result: Condition = "可用"
    unit_id: UUID | None = None
    original_id: UUID | None = None
    ticket_id: UUID | None = None
    serial: Short = ""
    recipient: Short = ""
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=8000)] = ""
    expected_count: int | None = Field(default=None, ge=0)
    serials: Annotated[list[Label], Field(max_length=9999)] | None = None

    @model_validator(mode="after")
    def validate_movement(self):
        if self.serials is not None:
            if self.kind != "入库" or self.serial or self.unit_id or self.original_id:
                raise ValueError("批量序列号仅用于普通入库")
            if len(self.serials) > self.qty:
                raise ValueError("序列号条数超过实收数量")
            if len({s.casefold() for s in self.serials}) != len(self.serials):
                raise ValueError("本次入库包含重复序列号")
        if self.expected_count is not None and self.kind not in ("盘盈", "盘亏"):
            raise ValueError("仅清点数量时需要核对系统库存")
        if self.kind == "冲销" and not self.note:
            raise ValueError("请填写撤销原因")
        return self
