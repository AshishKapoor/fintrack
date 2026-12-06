import datetime
from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.paginated_ledger_transaction_list import PaginatedLedgerTransactionList
from ...models.v1_finance_transactions_list_tags_match import (
    V1FinanceTransactionsListTagsMatch,
)
from ...models.v1_finance_transactions_list_type import V1FinanceTransactionsListType
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    account: str | Unset = UNSET,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    end_date: datetime.date | Unset = UNSET,
    ordering: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
    search: str | Unset = UNSET,
    start_date: datetime.date | Unset = UNSET,
    subcategory: str | Unset = UNSET,
    tags: str | Unset = UNSET,
    tags_match: V1FinanceTransactionsListTagsMatch | Unset = UNSET,
    type_: V1FinanceTransactionsListType | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["account"] = account

    params["budget_file"] = budget_file

    params["category"] = category

    json_end_date: str | Unset = UNSET
    if not isinstance(end_date, Unset):
        json_end_date = end_date.isoformat()
    params["end_date"] = json_end_date

    params["ordering"] = ordering

    params["page"] = page

    params["page_size"] = page_size

    params["search"] = search

    json_start_date: str | Unset = UNSET
    if not isinstance(start_date, Unset):
        json_start_date = start_date.isoformat()
    params["start_date"] = json_start_date

    params["subcategory"] = subcategory

    params["tags"] = tags

    json_tags_match: str | Unset = UNSET
    if not isinstance(tags_match, Unset):
        json_tags_match = tags_match.value

    params["tags_match"] = json_tags_match

    json_type_: str | Unset = UNSET
    if not isinstance(type_, Unset):
        json_type_ = type_.value

    params["type"] = json_type_

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api/v1/finance/transactions/",
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> PaginatedLedgerTransactionList | None:
    if response.status_code == 200:
        response_200 = PaginatedLedgerTransactionList.from_dict(response.json())

        return response_200

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[PaginatedLedgerTransactionList]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    end_date: datetime.date | Unset = UNSET,
    ordering: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
    search: str | Unset = UNSET,
    start_date: datetime.date | Unset = UNSET,
    subcategory: str | Unset = UNSET,
    tags: str | Unset = UNSET,
    tags_match: V1FinanceTransactionsListTagsMatch | Unset = UNSET,
    type_: V1FinanceTransactionsListType | Unset = UNSET,
) -> Response[PaginatedLedgerTransactionList]:
    """Base class for the finance viewsets.

    Enforces authentication and, on unsafe methods, that the target budget
    file admits writes for this user (viewers are read-only). Every subclass
    remains responsible for scoping its own get_queryset() through
    tenancy.budget_file_q - see ARCHITECTURE.md.

    Args:
        account (str | Unset):
        budget_file (int | Unset):
        category (str | Unset):
        end_date (datetime.date | Unset):
        ordering (str | Unset):
        page (int | Unset):
        page_size (int | Unset):
        search (str | Unset):
        start_date (datetime.date | Unset):
        subcategory (str | Unset):
        tags (str | Unset):
        tags_match (V1FinanceTransactionsListTagsMatch | Unset):
        type_ (V1FinanceTransactionsListType | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PaginatedLedgerTransactionList]
    """

    kwargs = _get_kwargs(
        account=account,
        budget_file=budget_file,
        category=category,
        end_date=end_date,
        ordering=ordering,
        page=page,
        page_size=page_size,
        search=search,
        start_date=start_date,
        subcategory=subcategory,
        tags=tags,
        tags_match=tags_match,
        type_=type_,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    end_date: datetime.date | Unset = UNSET,
    ordering: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
    search: str | Unset = UNSET,
    start_date: datetime.date | Unset = UNSET,
    subcategory: str | Unset = UNSET,
    tags: str | Unset = UNSET,
    tags_match: V1FinanceTransactionsListTagsMatch | Unset = UNSET,
    type_: V1FinanceTransactionsListType | Unset = UNSET,
) -> PaginatedLedgerTransactionList | None:
    """Base class for the finance viewsets.

    Enforces authentication and, on unsafe methods, that the target budget
    file admits writes for this user (viewers are read-only). Every subclass
    remains responsible for scoping its own get_queryset() through
    tenancy.budget_file_q - see ARCHITECTURE.md.

    Args:
        account (str | Unset):
        budget_file (int | Unset):
        category (str | Unset):
        end_date (datetime.date | Unset):
        ordering (str | Unset):
        page (int | Unset):
        page_size (int | Unset):
        search (str | Unset):
        start_date (datetime.date | Unset):
        subcategory (str | Unset):
        tags (str | Unset):
        tags_match (V1FinanceTransactionsListTagsMatch | Unset):
        type_ (V1FinanceTransactionsListType | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PaginatedLedgerTransactionList
    """

    return sync_detailed(
        client=client,
        account=account,
        budget_file=budget_file,
        category=category,
        end_date=end_date,
        ordering=ordering,
        page=page,
        page_size=page_size,
        search=search,
        start_date=start_date,
        subcategory=subcategory,
        tags=tags,
        tags_match=tags_match,
        type_=type_,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    end_date: datetime.date | Unset = UNSET,
    ordering: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
    search: str | Unset = UNSET,
    start_date: datetime.date | Unset = UNSET,
    subcategory: str | Unset = UNSET,
    tags: str | Unset = UNSET,
    tags_match: V1FinanceTransactionsListTagsMatch | Unset = UNSET,
    type_: V1FinanceTransactionsListType | Unset = UNSET,
) -> Response[PaginatedLedgerTransactionList]:
    """Base class for the finance viewsets.

    Enforces authentication and, on unsafe methods, that the target budget
    file admits writes for this user (viewers are read-only). Every subclass
    remains responsible for scoping its own get_queryset() through
    tenancy.budget_file_q - see ARCHITECTURE.md.

    Args:
        account (str | Unset):
        budget_file (int | Unset):
        category (str | Unset):
        end_date (datetime.date | Unset):
        ordering (str | Unset):
        page (int | Unset):
        page_size (int | Unset):
        search (str | Unset):
        start_date (datetime.date | Unset):
        subcategory (str | Unset):
        tags (str | Unset):
        tags_match (V1FinanceTransactionsListTagsMatch | Unset):
        type_ (V1FinanceTransactionsListType | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PaginatedLedgerTransactionList]
    """

    kwargs = _get_kwargs(
        account=account,
        budget_file=budget_file,
        category=category,
        end_date=end_date,
        ordering=ordering,
        page=page,
        page_size=page_size,
        search=search,
        start_date=start_date,
        subcategory=subcategory,
        tags=tags,
        tags_match=tags_match,
        type_=type_,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    account: str | Unset = UNSET,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    end_date: datetime.date | Unset = UNSET,
    ordering: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
    search: str | Unset = UNSET,
    start_date: datetime.date | Unset = UNSET,
    subcategory: str | Unset = UNSET,
    tags: str | Unset = UNSET,
    tags_match: V1FinanceTransactionsListTagsMatch | Unset = UNSET,
    type_: V1FinanceTransactionsListType | Unset = UNSET,
) -> PaginatedLedgerTransactionList | None:
    """Base class for the finance viewsets.

    Enforces authentication and, on unsafe methods, that the target budget
    file admits writes for this user (viewers are read-only). Every subclass
    remains responsible for scoping its own get_queryset() through
    tenancy.budget_file_q - see ARCHITECTURE.md.

    Args:
        account (str | Unset):
        budget_file (int | Unset):
        category (str | Unset):
        end_date (datetime.date | Unset):
        ordering (str | Unset):
        page (int | Unset):
        page_size (int | Unset):
        search (str | Unset):
        start_date (datetime.date | Unset):
        subcategory (str | Unset):
        tags (str | Unset):
        tags_match (V1FinanceTransactionsListTagsMatch | Unset):
        type_ (V1FinanceTransactionsListType | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PaginatedLedgerTransactionList
    """

    return (
        await asyncio_detailed(
            client=client,
            account=account,
            budget_file=budget_file,
            category=category,
            end_date=end_date,
            ordering=ordering,
            page=page,
            page_size=page_size,
            search=search,
            start_date=start_date,
            subcategory=subcategory,
            tags=tags,
            tags_match=tags_match,
            type_=type_,
        )
    ).parsed
