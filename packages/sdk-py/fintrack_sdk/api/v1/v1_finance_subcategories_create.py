from http import HTTPStatus
from typing import Any

import httpx

from ... import errors
from ...client import AuthenticatedClient, Client
from ...models.subcategory import Subcategory
from ...types import Response


def _get_kwargs(
    *,
    body: Subcategory,
) -> dict[str, Any]:
    headers: dict[str, Any] = {}

    _kwargs: dict[str, Any] = {
        "method": "post",
        "url": "/api/v1/finance/subcategories/",
    }

    _kwargs["json"] = body.to_dict()

    headers["Content-Type"] = "application/json"

    _kwargs["headers"] = headers
    return _kwargs


def _parse_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Subcategory | None:
    if response.status_code == 201:
        response_201 = Subcategory.from_dict(response.json())

        return response_201

    if client.raise_on_unexpected_status:
        raise errors.UnexpectedStatus(response.status_code, response.content)
    else:
        return None


def _build_response(
    *, client: AuthenticatedClient | Client, response: httpx.Response
) -> Response[Subcategory]:
    return Response(
        status_code=HTTPStatus(response.status_code),
        content=response.content,
        headers=response.headers,
        parsed=_parse_response(client=client, response=response),
    )


def sync_detailed(
    *,
    client: AuthenticatedClient,
    body: Subcategory,
) -> Response[Subcategory]:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        body (Subcategory): A child of exactly one Category, in that category's budget file.

            `budget_file` is read-only and always taken from `category` (see
            Subcategory.save), so there is no way to ask for a subcategory whose
            parent lives in another workspace - the only id a caller supplies is the
            category's, and that is ownership-checked below.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Subcategory]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = client.get_httpx_client().request(
        **kwargs,
    )

    return _build_response(client=client, response=response)


def sync(
    *,
    client: AuthenticatedClient,
    body: Subcategory,
) -> Subcategory | None:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        body (Subcategory): A child of exactly one Category, in that category's budget file.

            `budget_file` is read-only and always taken from `category` (see
            Subcategory.save), so there is no way to ask for a subcategory whose
            parent lives in another workspace - the only id a caller supplies is the
            category's, and that is ownership-checked below.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Subcategory
    """

    return sync_detailed(
        client=client,
        body=body,
    ).parsed


async def asyncio_detailed(
    *,
    client: AuthenticatedClient,
    body: Subcategory,
) -> Response[Subcategory]:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        body (Subcategory): A child of exactly one Category, in that category's budget file.

            `budget_file` is read-only and always taken from `category` (see
            Subcategory.save), so there is no way to ask for a subcategory whose
            parent lives in another workspace - the only id a caller supplies is the
            category's, and that is ownership-checked below.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Response[Subcategory]
    """

    kwargs = _get_kwargs(
        body=body,
    )

    response = await client.get_async_httpx_client().request(**kwargs)

    return _build_response(client=client, response=response)


async def asyncio(
    *,
    client: AuthenticatedClient,
    body: Subcategory,
) -> Subcategory | None:
    """Subcategories - see the Subcategory model for why these are a separate
    two-level table rather than a parent pointer on Category.

    Args:
        body (Subcategory): A child of exactly one Category, in that category's budget file.

            `budget_file` is read-only and always taken from `category` (see
            Subcategory.save), so there is no way to ask for a subcategory whose
            parent lives in another workspace - the only id a caller supplies is the
            category's, and that is ownership-checked below.

    Raises:
        errors.UnexpectedStatus: If the server returns an undocumented status code and Client.raise_on_unexpected_status is True.
        httpx.TimeoutException: If the request takes longer than Client.timeout.

    Returns:
        Subcategory
    """

    return (
        await asyncio_detailed(
            client=client,
            body=body,
        )
    ).parsed
