from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field
from typing_extensions import Self

from ..types import UNSET, Unset

T = TypeVar("T", bound="Subcategory")


@_attrs_define
class Subcategory:
    """A child of exactly one Category, in that category's budget file.

    `budget_file` is read-only and always taken from `category` (see
    Subcategory.save), so there is no way to ask for a subcategory whose
    parent lives in another workspace - the only id a caller supplies is the
    category's, and that is ownership-checked below.

        Attributes:
            id (int):
            budget_file (int):
            category (int):
            category_name (str):
            kind (str):
            name (str):
            transaction_count (int):
            created_at (datetime.datetime):
            updated_at (datetime.datetime):
            is_archived (bool | Unset):
            sort_order (int | Unset):
    """

    id: int
    budget_file: int
    category: int
    category_name: str
    kind: str
    name: str
    transaction_count: int
    created_at: datetime.datetime
    updated_at: datetime.datetime
    is_archived: bool | Unset = UNSET
    sort_order: int | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        id = self.id

        budget_file = self.budget_file

        category = self.category

        category_name = self.category_name

        kind = self.kind

        name = self.name

        transaction_count = self.transaction_count

        created_at = self.created_at.isoformat()

        updated_at = self.updated_at.isoformat()

        is_archived = self.is_archived

        sort_order = self.sort_order

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "id": id,
                "budget_file": budget_file,
                "category": category,
                "category_name": category_name,
                "kind": kind,
                "name": name,
                "transaction_count": transaction_count,
                "created_at": created_at,
                "updated_at": updated_at,
            }
        )
        if is_archived is not UNSET:
            field_dict["is_archived"] = is_archived
        if sort_order is not UNSET:
            field_dict["sort_order"] = sort_order

        return field_dict

    @classmethod
    def from_dict(cls, src_dict: Mapping[str, Any]) -> Self:
        d = dict(src_dict)
        id = d.pop("id")

        budget_file = d.pop("budget_file")

        category = d.pop("category")

        category_name = d.pop("category_name")

        kind = d.pop("kind")

        name = d.pop("name")

        transaction_count = d.pop("transaction_count")

        created_at = datetime.datetime.fromisoformat(d.pop("created_at"))

        updated_at = datetime.datetime.fromisoformat(d.pop("updated_at"))

        is_archived = d.pop("is_archived", UNSET)

        sort_order = d.pop("sort_order", UNSET)

        subcategory = cls(
            id=id,
            budget_file=budget_file,
            category=category,
            category_name=category_name,
            kind=kind,
            name=name,
            transaction_count=transaction_count,
            created_at=created_at,
            updated_at=updated_at,
            is_archived=is_archived,
            sort_order=sort_order,
        )

        subcategory.additional_properties = d
        return subcategory

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
