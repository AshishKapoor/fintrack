from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.paginated_subcategory_list import PaginatedSubcategoryList
from ...types import UNSET, Response, Unset


def _get_kwargs(
    *,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
) -> dict[str, Any]:

    params: dict[str, Any] = {}

    params["budget_file"] = budget_file

    params["category"] = category

    params["page"] = page

    params["page_size"] = page_size

    params = {k: v for k, v in params.items() if v is not UNSET and v is not None}

    _kwargs: dict[str, Any] = {
        "method": "get",
        "url": "/api/v1/finance/subcategories/",
        "params": params,
    }

    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> PaginatedSubcategoryList | None:
    if response.status_code == 200:
        response_200 = PaginatedSubcategoryList.from_dict(response.json())

        return response_200

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[PaginatedSubcategoryList]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
) -> Response[PaginatedSubcategoryList]:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        budget_file (int | Unset):
        category (str | Unset):
        page (int | Unset):
        page_size (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PaginatedSubcategoryList]
    """

    kwargs = _get_kwargs(
        budget_file=budget_file,
        category=category,
        page=page,
        page_size=page_size,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
) -> PaginatedSubcategoryList | None:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        budget_file (int | Unset):
        category (str | Unset):
        page (int | Unset):
        page_size (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PaginatedSubcategoryList
    """

    return sync_detailed(
        client=client,
        budget_file=budget_file,
        category=category,
        page=page,
        page_size=page_size,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
) -> Response[PaginatedSubcategoryList]:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        budget_file (int | Unset):
        category (str | Unset):
        page (int | Unset):
        page_size (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[PaginatedSubcategoryList]
    """

    kwargs = _get_kwargs(
        budget_file=budget_file,
        category=category,
        page=page,
        page_size=page_size,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    budget_file: int | Unset = UNSET,
    category: str | Unset = UNSET,
    page: int | Unset = UNSET,
    page_size: int | Unset = UNSET,
) -> PaginatedSubcategoryList | None:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        budget_file (int | Unset):
        category (str | Unset):
        page (int | Unset):
        page_size (int | Unset):

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        PaginatedSubcategoryList
    """

    return (
        await asyncio_detailed(
            client=client,
            budget_file=budget_file,
            category=category,
            page=page,
            page_size=page_size,
        )
    ).parsed
