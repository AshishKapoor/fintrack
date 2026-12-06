from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, cast

from attrs import define as _attrs_define
from attrs import field as _attrs_field
from typing_extensions import Self

from ..types import UNSET, Unset

T = TypeVar("T", bound="LedgerPostingRead")


@_attrs_define
class LedgerPostingRead:
    """
    Attributes:
        id (int):
        account_name (str):
        account_type (str):
        account_currency_code (str):
        category_name (str):
        subcategory_name (str):
        amount (str):
        account (int | None | Unset):
        category (int | None | Unset):
        subcategory (int | None | Unset):
        memo (str | Unset):
        sort_order (int | Unset):
    """

    id: int
    account_name: str
    account_type: str
    account_currency_code: str
    category_name: str
    subcategory_name: str
    amount: str
    account: int | None | Unset = UNSET
    category: int | None | Unset = UNSET
    subcategory: int | None | Unset = UNSET
    memo: str | Unset = UNSET
    sort_order: int | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)

    def to_dict(self) -> dict[str, Any]:
        id = self.id

        account_name = self.account_name

        account_type = self.account_type

        account_currency_code = self.account_currency_code

        category_name = self.category_name

        subcategory_name = self.subcategory_name

        amount = self.amount

        account: int | None | Unset
        if isinstance(self.account, Unset):
            account = UNSET
        else:
            account = self.account

        category: int | None | Unset
        if isinstance(self.category, Unset):
            category = UNSET
        else:
            category = self.category

        subcategory: int | None | Unset
        if isinstance(self.subcategory, Unset):
            subcategory = UNSET
        else:
            subcategory = self.subcategory

        memo = self.memo

        sort_order = self.sort_order

        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update(
            {
                "id": id,
                "account_name": account_name,
                "account_type": account_type,
                "account_currency_code": account_currency_code,
                "category_name": category_name,
                "subcategory_name": subcategory_name,
                "amount": amount,
            }
        )
        if account is not UNSET:
            field_dict["account"] = account
        if category is not UNSET:
            field_dict["category"] = category
        if subcategory is not UNSET:
            field_dict["subcategory"] = subcategory
        if memo is not UNSET:
            field_dict["memo"] = memo
        if sort_order is not UNSET:
            field_dict["sort_order"] = sort_order

        return field_dict

    @classmethod
    def from_dict(cls, src_dict: Mapping[str, Any]) -> Self:
        d = dict(src_dict)
        id = d.pop("id")

        account_name = d.pop("account_name", "")

        account_type = d.pop("account_type")

        account_currency_code = d.pop("account_currency_code")

        category_name = d.pop("category_name", "")

        subcategory_name = d.pop("subcategory_name")

        amount = d.pop("amount")

        def _parse_account(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        account = _parse_account(d.pop("account", UNSET))

        def _parse_category(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        category = _parse_category(d.pop("category", UNSET))

        def _parse_subcategory(data: object) -> int | None | Unset:
            if data is None:
                return data
            if isinstance(data, Unset):
                return data
            return cast(int | None | Unset, data)

        subcategory = _parse_subcategory(d.pop("subcategory", UNSET))

        memo = d.pop("memo", UNSET)

        sort_order = d.pop("sort_order", UNSET)

        ledger_posting_read = cls(
            id=id,
            account_name=account_name,
            account_type=account_type,
            account_currency_code=account_currency_code,
            category_name=category_name,
            subcategory_name=subcategory_name,
            amount=amount,
            account=account,
            category=category,
            subcategory=subcategory,
            memo=memo,
            sort_order=sort_order,
        )

        ledger_posting_read.additional_properties = d
        return ledger_posting_read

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
