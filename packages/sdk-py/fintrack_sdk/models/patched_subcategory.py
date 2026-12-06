from __future__ import annotations

import datetime
from collections.abc import Mapping
from typing import Any, TypeVar

from attrs import define as _attrs_define
from attrs import field as _attrs_field
from typing_extensions import Self

from ..types import UNSET, Unset

T = TypeVar("T", bound="PatchedSubcategory")


@_attrs_define
class PatchedSubcategory:
    """A child of exactly one Category, in that category's budget file.

    `budget_file` is read-only and always taken from `category` (see
    Subcategory.save), so there is no way to ask for a subcategory whose
    parent lives in another workspace - the only id a caller supplies is the
    category's, and that is ownership-checked below.

        Attributes:
            id (int | Unset):
            budget_file (int | Unset):
            category (int | Unset):
            category_name (str | Unset):
            kind (str | Unset):
            name (str | Unset):
            is_archived (bool | Unset):
            sort_order (int | Unset):
            transaction_count (int | Unset):
            created_at (datetime.datetime | Unset):
            updated_at (datetime.datetime | Unset):
    """

    id: int | Unset = UNSET
    budget_file: int | Unset = UNSET
    category: int | Unset = UNSET
    category_name: str | Unset = UNSET
    kind: str | Unset = UNSET
    name: str | Unset = UNSET
    is_archived: bool | Unset = UNSET
    sort_order: int | Unset = UNSET
    transaction_count: int | Unset = UNSET
    created_at: datetime.datetime | Unset = UNSET
    updated_at: datetime.datetime | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        id = self.id

        budget_file = self.budget_file

        category = self.category

        category_name = self.category_name

        kind = self.kind

        name = self.name

        is_archived = self.is_archived

        sort_order = self.sort_order

        transaction_count = self.transaction_count

        created_at: str | Unset = UNSET
        if not isinstance(self.created_at, Unset):
            created_at = self.created_at.isoformat()

        updated_at: str | Unset = UNSET
        if not isinstance(self.updated_at, Unset):
            updated_at = self.updated_at.isoformat()

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({})
        if id is not UNSET:
            field_dict["id"] = id
        if budget_file is not UNSET:
            field_dict["budget_file"] = budget_file
        if category is not UNSET:
            field_dict["category"] = category
        if category_name is not UNSET:
            field_dict["category_name"] = category_name
        if kind is not UNSET:
            field_dict["kind"] = kind
        if name is not UNSET:
            field_dict["name"] = name
        if is_archived is not UNSET:
            field_dict["is_archived"] = is_archived
        if sort_order is not UNSET:
            field_dict["sort_order"] = sort_order
        if transaction_count is not UNSET:
            field_dict["transaction_count"] = transaction_count
        if created_at is not UNSET:
            field_dict["created_at"] = created_at
        if updated_at is not UNSET:
            field_dict["updated_at"] = updated_at

        return field_dict

    @classmethod
    def from_dict(cls, src_dict: Mapping[str, Any]) -> Self:
        d = dict(src_dict)
        id = d.pop("id", UNSET)

        budget_file = d.pop("budget_file", UNSET)

        category = d.pop("category", UNSET)

        category_name = d.pop("category_name", UNSET)

        kind = d.pop("kind", UNSET)

        name = d.pop("name", UNSET)

        is_archived = d.pop("is_archived", UNSET)

        sort_order = d.pop("sort_order", UNSET)

        transaction_count = d.pop("transaction_count", UNSET)

        _created_at = d.pop("created_at", UNSET)
        created_at: datetime.datetime | Unset
        if isinstance(_created_at, Unset):
            created_at = UNSET
        else:
            created_at = datetime.datetime.fromisoformat(_created_at)

        _updated_at = d.pop("updated_at", UNSET)
        updated_at: datetime.datetime | Unset
        if isinstance(_updated_at, Unset):
            updated_at = UNSET
        else:
            updated_at = datetime.datetime.fromisoformat(_updated_at)

        patched_subcategory = cls(
            id=id,
            budget_file=budget_file,
            category=category,
            category_name=category_name,
            kind=kind,
            name=name,
            is_archived=is_archived,
            sort_order=sort_order,
            transaction_count=transaction_count,
            created_at=created_at,
            updated_at=updated_at,
        )

        patched_subcategory.additional_properties = d
        return patched_subcategory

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
